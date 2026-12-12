/**
 * Scene sync: incrementally reconciles three.js objects with the scene
 * document. Documents are immutable, so an entity object keeps its identity
 * unless it changed and the sync can diff by reference:
 *
 *   - entity added    -> create a transform group (+ mesh / light)
 *   - entity changed  -> update only the parts whose sub-objects changed
 *   - entity removed  -> remove and dispose its objects
 *   - parent changed  -> re-attach the group under its new parent
 *
 * Each entity is a Group holding its local transform; meshes, sprites and
 * lights are children of that group, child entities are child groups.
 * `enabled: false` hides the group, and with it the whole subtree.
 *
 * Sprites come from the shared sprite module (`@runtime/render/sprites`),
 * so they look exactly like in the running game. The editor shows the
 * component's `frame`, or the first frame of its `animation` (no playback).
 *
 * Models come from the shared model module (`@runtime/render/models`) the
 * same way: the editor shows the chosen animation's first frame; previews
 * advance it (`animateModels`) without changing the document.
 */
import { removeWaterArea, syncWaterArea } from '@runtime/water/area'
import {
  AmbientLight,
  Box3,
  BufferGeometry,
  Color,
  DirectionalLight,
  Group,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Sphere,
  Vector3,
  type Light,
} from 'three'
import type { Entity, LightComponent, LightKind, MeshComponent, MeshShape, ModelComponent, SceneDoc, SpriteComponent } from '@shared/scene'
import { ModelAssets, ModelView, type ModelAssetIO } from '@runtime/render/models'
import { KIND_BEHAVIOR } from '@shared/animator/rpc'
import { SpriteAssets, SpriteView, type SpriteAsset, type SpriteAssetIO } from '@runtime/render/sprites'
import { layerPickFilter } from '@/layers2d/picking'
import type { Camera, WebGLRenderer } from 'three'
import { applyLightComponent, applyMeshComponent, createLight, fitDirectionalShadow } from '@runtime/render/look'
import { LAYER_HOVER, LAYER_SELECTED } from './constants'
import { PrimitiveLibrary } from './primitives'
import { isSharedMaterial, MaterialLibrary } from '@runtime/render/materials/library'
import { EditorTerrains, isTerrainPart, type TerrainSource } from '@/terrain/terrain-views'
import { EditorTilemaps, type TilemapSource } from '@/tilemap/views'
import { EditorEffects } from '@/effects/editor-effects'
import { SwaySystem } from '@runtime/sway'
import { swayWindOf } from '@shared/sway'
import { SurfaceSystem } from '@runtime/render/surfaces/system'
import { setSurfaceQuality } from '@runtime/render/surfaces/settings'

export interface EntityView {
  readonly id: string
  entity: Entity
  readonly group: Group
  mesh: Mesh<BufferGeometry, MeshStandardMaterial> | null
  meshShape: MeshShape | null
  light: Light | null
  lightKind: LightKind | null
  lightTarget: Object3D | null
  sprite: SpriteView | null
  model: ModelView | null
}

export interface SceneSyncOptions {
  /** Let a viewport finish outstanding shader links before deleting a program. */
  retireMaterial?(material: MeshStandardMaterial): void
  /** URL of a project file (sprite images and sheets). */
  url(path: string): string
  /** How files are read (tests pass fakes). */
  io?: SpriteAssetIO
  /** A sprite asset finished loading, failed or reloaded: bounds and the picture changed. */
  onAssetChange?(asset: SpriteAsset): void
  /** Model cache to use (the editor shares one); created (and disposed) by the sync when omitted. */
  models?: ModelAssets
  /** How model files are read when the sync creates its own cache (tests). */
  modelIO?: ModelAssetIO
  /** A model of the scene finished loading, failed or reloaded. */
  onModelChange?(view: ModelView): void
  /** A named material or one of its textures loaded or changed. */
  onMaterialChange?(): void
  onMaterialError?(message: string): void
  /** An effect file loaded or changed: draw again. */
  onEffectChange?(): void
  /** A terrain loaded or changed (brush strokes, agent edits): draw again. */
  onTerrainChange?(): void
  /** Where terrains come from (the terrain store); without it terrains are not shown (tests). */
  terrains?: TerrainSource
  /** Where tilemaps come from (the tilemap store); without it tilemaps are not shown (tests). */
  tilemaps?: TilemapSource
  /** A tilemap loaded, changed or animated: draw again. */
  onTilemapChange?(): void
}

const _meshBox = new Box3()
const _modelBox = new Box3()

/** Entities whose model is a character (it stands in its Standing pose in the editor). */
const CHARACTER_BEHAVIORS = [...Object.values(KIND_BEHAVIOR), 'Wanderer']
function isCharacter(entity: Entity): boolean {
  const behaviors = entity.components.behaviors
  return !!behaviors && CHARACTER_BEHAVIORS.some((name) => name in behaviors)
}
const _sphere = new Sphere()
const _v = new Vector3()

export class SceneSync {
  /** Root of all entity objects. */
  readonly root = new Group()
  /** Scene-wide ambient light from `environment`. */
  readonly ambient = new AmbientLight(0xffffff, 0.35)
  readonly views = new Map<string, EntityView>()
  readonly background = new Color('#15171c')
  doc: SceneDoc | null = null
  /** Bumped whenever anything that affects rendering changed. */
  version = 0
  /** Radius of everything that casts shadows (from the last `fitShadows`); big worlds get cascaded sun shadows. */
  casterRadius = 0

  /** Mesh shapes' geometry (shared; the "colliders" picture plans torus colliders from it). */
  readonly primitives = new PrimitiveLibrary()
  /** Terrains of `terrain` components (see renderer/src/terrain). */
  readonly terrains: EditorTerrains
  /** Tilemaps of `tilemap` components (see renderer/src/tilemap). */
  readonly tilemaps: EditorTilemaps
  /** Materials named by mesh components (built-ins, material files, images), shared with the game's code. */
  readonly materials: MaterialLibrary
  /** Hidden in the editor only (H, the eye in Objects): not drawn or picked here, unchanged in the game (world/hidden.ts). */
  private editorHidden: ReadonlySet<string> = new Set()
  /** Images and sprite sheets, shared by every sprite of the scene. */
  readonly spriteAssets: SpriteAssets
  /** Sprites that turn toward the camera (updated before every render). */
  private readonly billboards = new Set<SpriteView>()
  /** Glb / gltf models, shared by every model of the scene. */
  readonly modelAssets: ModelAssets
  private readonly ownsModels: boolean
  private readonly onModelChange: ((view: ModelView) => void) | undefined
  private readonly retireMaterial: (material: MeshStandardMaterial) => void
  private selected = new Set<string>()
  private hovered: string | null = null

  constructor(options: SceneSyncOptions) {
    this.retireMaterial = options.retireMaterial ?? (material => material.dispose())
    this.spriteAssets = new SpriteAssets({
      url: options.url,
      io: options.io,
      onChange: (asset) => {
        this.version++
        options.onAssetChange?.(asset)
      },
    })
    this.ownsModels = !options.models
    this.modelAssets = options.models ?? new ModelAssets({ url: options.url, io: options.modelIO })
    this.onModelChange = options.onModelChange
    this.terrains = new EditorTerrains({
      url: options.url,
      models: this.modelAssets,
      source: options.terrains ?? null,
      onChange: () => {
        this.version++
        options.onTerrainChange?.()
      },
    })
    this.tilemaps = new EditorTilemaps({
      source: options.tilemaps ?? null,
      onChange: () => {
        this.version++
        options.onTilemapChange?.()
      },
    })
    this.materials = new MaterialLibrary({
      url: options.url,
      onChange: () => {
        this.version++
        options.onMaterialChange?.()
      },
      onError: options.onMaterialError,
    })
    // Decals, model material overrides, paint masks, objects sitting in the ground (render/surfaces).
    this.surfaces = new SurfaceSystem({
      materials: this.materials,
      url: options.url,
      editor: true,
      onChange: () => {
        this.version++
        options.onMaterialChange?.()
      },
      onError: (message) => options.onMaterialError?.(message),
      terrains: () => this.terrains.ids().flatMap((id) => {
        const view = this.terrains.view(id)
        return view ? [{ uniforms: view.uniforms, object: view.object }] : []
      }),
    })
    // Particle effects and weather (renderer/src/effects), drawn by the runtime like in Play.
    this.effects = new EditorEffects(this.root, {
      url: options.url,
      onChange: () => {
        this.version++
        options.onEffectChange?.()
      },
    })
    this.root.name = 'Entities'
    this.ambient.layers.enableAll()
  }

  /** Effects of `effect` components, and the weather. */
  readonly effects: EditorEffects

  /** Wind and touch for sprites with `sway` and plant tiles: they move while every effect plays in the view, as in Play. */
  readonly sway = new SwaySystem()
  private swayShown = false

  /**
   * Steps sway by `dt` while "Play effects in the view" is on (dragging a character through bushes
   * pushes them aside). Returns true when the view must be drawn again; once the preview stops,
   * everything is drawn as made again.
   */
  tickSway(dt: number, camera: Camera): boolean {
    const on = this.effects.previewAll
    if (!on && !this.swayShown) return false
    if (on) this.sway.advance(dt)
    this.root.updateMatrixWorld()
    const at = camera.matrixWorld.elements
    const count = this.sway.update(this.swaySprites(), swayWindOf(this.effects.host.wind), this.effects.host.topDown, on, { x: at[12]!, y: at[13]! })
    this.tilemaps.setSwayField(this.sway.field)
    const moving = on && (count > 0 || this.tilemaps.hasSway())
    const draw = moving || this.swayShown
    this.swayShown = moving
    if (draw) this.version++
    return draw
  }

  private *swaySprites(): Generator<SpriteView> {
    for (const view of this.views.values()) if (view.sprite) yield view.sprite
  }

  /** Surfaces of the scene (decals, overrides, paint, ground blending). */
  readonly surfaces: SurfaceSystem

  private surfaceInput(view: EntityView) {
    return { id: view.id, object: view.group, components: view.entity.components, mesh: view.mesh, model: view.model }
  }

  /** Reconciles with `doc`. Returns true when something changed. */
  sync(doc: SceneDoc | null): boolean {
    if (doc === this.doc) return false
    const prev = this.doc
    this.doc = doc
    this.version++

    if (!doc) {
      for (const view of this.views.values()) this.destroyView(view)
      this.views.clear()
      return true
    }

    if (!prev || prev.environment !== doc.environment) {
      const env = doc.environment
      this.background.set(env.background)
      this.ambient.color.set(env.ambientColor)
      this.ambient.intensity = env.ambientIntensity
      if (doc.mode === '3d') setSurfaceQuality(env.quality ?? 'medium')
    }

    this.effects.setScene(doc.environment, doc.mode, scenePixelsPerUnit(doc), doc.mode === '2d' && Math.hypot(doc.gravity[0], doc.gravity[1], doc.gravity[2]) < 1e-6)
    this.effects.host.setLayers(doc.mode === '2d' ? doc.layers : undefined)
    if (prev && prev.entities === doc.entities) return true
    this.effects.sceneChanged()

    // Create / update.
    const alive = new Set<string>()
    for (const entity of doc.entities) {
      alive.add(entity.id)
      const view = this.views.get(entity.id)
      if (!view) this.views.set(entity.id, this.createView(entity))
      else if (view.entity !== entity) this.updateView(view, entity)
    }

    // Remove.
    for (const [id, view] of this.views) {
      if (alive.has(id)) continue
      this.destroyView(view)
      this.views.delete(id)
    }

    // Parenting. Runs after creation because parents may come after children.
    for (const entity of doc.entities) {
      const view = this.views.get(entity.id)!
      const parentView = entity.parent !== null ? this.views.get(entity.parent) : undefined
      const desired = parentView ? parentView.group : this.root
      if (view.group.parent !== desired) desired.add(view.group)
    }

    this.surfaces.setOrder(doc.entities.map((e) => e.id))
    this.applyHighlightLayers()
    this.root.updateMatrixWorld(true)
    return true
  }

  // --- views ----------------------------------------------------------------

  private createView(entity: Entity): EntityView {
    const group = new Group()
    group.userData.entityId = entity.id
    const view: EntityView = {
      id: entity.id,
      entity,
      group,
      mesh: null,
      meshShape: null,
      light: null,
      lightKind: null,
      lightTarget: null,
      sprite: null,
      model: null,
    }
    this.applyTransform(view, entity)
    group.name = entity.name
    group.visible = entity.enabled && !this.editorHidden.has(entity.id)
    // 2D layers: the layer compositor reads it (render/layers2d).
    if (entity.layer) group.userData.layer2d = entity.layer
    this.applyMesh(view, entity.components.mesh)
    this.applyLight(view, entity.components.light)
    this.applySprite(view, entity.components.sprite)
    this.applyModel(view, entity.components.model)
    view.model?.setStanding(isCharacter(entity))
    this.terrains.apply(view.id, view.group, entity.components.terrain)
    this.tilemaps.apply(view.id, view.group, entity.components.tilemap)
    this.effects.apply(view.id, view.group, entity.components.effect, () => view.model)
    syncWaterArea(view.group, entity.components.water, entity.id)
    this.surfaces.apply(this.surfaceInput(view))
    return view
  }

  private updateView(view: EntityView, entity: Entity): void {
    const prev = view.entity
    view.entity = entity
    if (prev.transform !== entity.transform) this.applyTransform(view, entity)
    if (prev.name !== entity.name) view.group.name = entity.name
    if (prev.enabled !== entity.enabled) view.group.visible = entity.enabled && !this.editorHidden.has(entity.id)
    if (prev.layer !== entity.layer) {
      if (entity.layer) view.group.userData.layer2d = entity.layer
      else delete view.group.userData.layer2d
    }
    if (prev.components !== entity.components) {
      if (prev.components.mesh !== entity.components.mesh) this.applyMesh(view, entity.components.mesh)
      if (prev.components.light !== entity.components.light) this.applyLight(view, entity.components.light)
      if (prev.components.sprite !== entity.components.sprite) this.applySprite(view, entity.components.sprite)
      if (prev.components.model !== entity.components.model) this.applyModel(view, entity.components.model)
      view.model?.setStanding(isCharacter(entity))
      if (prev.components.terrain !== entity.components.terrain) this.terrains.apply(view.id, view.group, entity.components.terrain)
      if (prev.components.tilemap !== entity.components.tilemap) this.tilemaps.apply(view.id, view.group, entity.components.tilemap)
      if (prev.components.effect !== entity.components.effect) this.effects.apply(view.id, view.group, entity.components.effect, () => view.model)
      if (prev.components.water !== entity.components.water) syncWaterArea(view.group, entity.components.water, entity.id)
      this.surfaces.apply(this.surfaceInput(view))
    }
    if (prev.transform !== entity.transform) this.surfaces.moved(view.id)
  }

  private applyTransform(view: EntityView, entity: Entity): void {
    const { position, rotation, scale } = entity.transform
    const g = view.group
    g.position.set(position[0], position[1], position[2])
    g.rotation.set(
      MathUtils.degToRad(rotation[0]),
      MathUtils.degToRad(rotation[1]),
      MathUtils.degToRad(rotation[2]),
      'XYZ',
    )
    g.scale.set(scale[0], scale[1], scale[2])
  }

  private applyMesh(view: EntityView, mesh: MeshComponent | undefined): void {
    if (!mesh) {
      if (view.mesh) {
        view.mesh.removeFromParent()
        if (!isSharedMaterial(view.mesh.material)) this.retireMaterial(view.mesh.material)
        view.mesh = null
        view.meshShape = null
      }
      return
    }
    // A named material is shared (MaterialLibrary); otherwise the mesh has its own plain one.
    const wanted = mesh.material ? this.materials.get(mesh.material, mesh.shape === 'plane') : null
    if (!view.mesh) {
      const material = wanted ?? new MeshStandardMaterial()
      const object = new Mesh(this.primitives.get(mesh.shape), material)
      object.userData.entityId = view.id
      view.group.add(object)
      view.mesh = object
      view.meshShape = mesh.shape
    } else {
      if (view.meshShape !== mesh.shape) {
        view.mesh.geometry = this.primitives.get(mesh.shape)
        view.meshShape = mesh.shape
      }
      const current = view.mesh.material
      if (wanted && current !== wanted) {
        if (!isSharedMaterial(current)) this.retireMaterial(current)
        view.mesh.material = wanted
      } else if (!wanted && isSharedMaterial(current)) view.mesh.material = new MeshStandardMaterial()
    }
    // Shared with the game runtime so both look the same.
    applyMeshComponent(view.mesh, view.mesh.material, mesh)
  }

  private applyLight(view: EntityView, light: LightComponent | undefined): void {
    if (view.light && (!light || light.kind !== view.lightKind)) {
      view.light.removeFromParent()
      view.lightTarget?.removeFromParent()
      view.light.dispose()
      view.light = null
      view.lightKind = null
      view.lightTarget = null
    }
    if (!light) return

    if (!view.light) {
      // Shared with the game runtime: shadow settings, and lights shine along the entity's local -Z axis.
      const { light: object, target } = createLight(light.kind)
      object.layers.enableAll()
      object.userData.entityId = view.id
      view.group.add(object)
      if (target) view.group.add(target)
      view.light = object
      view.lightKind = light.kind
      view.lightTarget = target
    }
    applyLightComponent(view.light, light)
  }

  private applySprite(view: EntityView, sprite: SpriteComponent | undefined): void {
    if (!sprite) {
      if (view.sprite) {
        this.billboards.delete(view.sprite)
        view.sprite.dispose()
        view.sprite = null
      }
      return
    }
    if (!view.sprite) {
      const spriteView = new SpriteView(this.spriteAssets)
      spriteView.object.userData.entityId = view.id
      spriteView.object.userData.sprite = spriteView
      view.group.add(spriteView.object)
      view.sprite = spriteView
    }
    // The editor never advances animations: an autoplaying animation shows its first frame, otherwise `frame`.
    view.sprite.apply(sprite)
    if (sprite.billboard !== 'none') this.billboards.add(view.sprite)
    else this.billboards.delete(view.sprite)
  }

  private applyModel(view: EntityView, model: ModelComponent | undefined): void {
    if (!model) {
      if (view.model) {
        view.model.dispose()
        view.model = null
        this.applyHighlightLayers()
      }
      return
    }
    if (!view.model) {
      const modelView = new ModelView(this.modelAssets, {
        entityId: view.id,
        onChange: (changed) => {
          this.version++
          // A new copy of the model: its meshes need the highlight layers again.
          this.applyHighlightLayers()
          this.onModelChange?.(changed)
        },
      })
      view.group.add(modelView.object)
      view.model = modelView
    }
    // The editor shows the first frame of the animation (previews advance it without changing the document).
    view.model.apply(model)
  }

  /** Objects that need a picture, model, map or terrain, and how many of them have it (or never will: a missing file). */
  loadProgress(): { done: number; total: number } {
    let done = 0
    let total = 0
    for (const view of this.views.values()) {
      for (const part of [view.sprite, view.model]) {
        if (!part) continue
        total++
        if (part.state !== 'loading') done++
      }
    }
    for (const part of [this.tilemaps.loadProgress(), this.terrains.loadProgress()]) {
      done += part.done
      total += part.total
    }
    return { done, total }
  }

  /** Some sprite or model is still loading its first file. */
  spritesLoading(): boolean {
    for (const view of this.views.values()) if (view.sprite?.state === 'loading' || view.model?.state === 'loading') return true
    return false
  }

  /** Advances the animations of previewed models by `dt` seconds. Returns true when any pose changed. */
  /** Sprites that cycle colors, and whether each shows now (the viewport moves their colors on; color-cycles.ts). */
  *spriteViewsForCycles(): Generator<{ view: SpriteView; visible: boolean }> {
    for (const [id, view] of this.views) {
      if (view.sprite?.cycling) yield { view: view.sprite, visible: this.isEffectivelyVisible(id) }
    }
  }

  animateModels(ids: Iterable<string>, dt: number): boolean {
    let any = false
    for (const id of ids) {
      const model = this.views.get(id)?.model
      if (model && this.isEffectivelyVisible(id) && model.update(dt)) any = true
    }
    if (any) this.version++
    return any
  }

  /** Shows a model's chosen animation from its first frame again (its preview ended). */
  resetModel(id: string): void {
    const model = this.views.get(id)?.model
    if (!model) return
    model.restart()
    this.version++
  }

  /** Terrains choose their detail for the camera; call right before rendering. */
  prepareTerrains(camera: Camera, renderer: WebGLRenderer): void {
    if (this.terrains.size) this.terrains.prepare(camera, renderer)
    if (this.tilemaps.size) this.tilemaps.prepare(camera)
    this.surfaces.prepare()
  }

  hasBillboards(): boolean {
    return this.billboards.size > 0
  }

  /** Turns billboard sprites toward the camera. Call after world matrices are current, before rendering. */
  faceCamera(camera: Camera): void {
    for (const sprite of this.billboards) sprite.faceCamera(camera)
  }

  /** Pixels per unit of every loaded sprite sheet in the scene. */
  *spritePixelsPerUnit(): Generator<number> {
    for (const view of this.views.values()) {
      const sheet = view.sprite?.sheet
      if (sheet) yield sheet.sheet.pixelsPerUnit
    }
  }

  private destroyView(view: EntityView): void {
    view.group.removeFromParent()
    if (view.mesh && !isSharedMaterial(view.mesh.material)) this.retireMaterial(view.mesh.material)
    view.light?.dispose()
    if (view.sprite) {
      this.billboards.delete(view.sprite)
      view.sprite.dispose()
    }
    view.model?.dispose()
    this.terrains.remove(view.id)
    this.tilemaps.remove(view.id)
    this.effects.remove(view.id)
    removeWaterArea(view.group)
    this.surfaces.remove(view.id)
  }

  // --- queries --------------------------------------------------------------

  /** True when the entity and all of its ancestors are enabled. */
  /** Entities hidden in the editor only. Returns true when something changed. */
  setEditorHidden(ids: ReadonlySet<string>): boolean {
    const before = this.editorHidden
    this.editorHidden = ids
    let changed = false
    for (const id of new Set([...before, ...ids])) {
      const view = this.views.get(id)
      if (!view) continue
      const visible = view.entity.enabled && !ids.has(id)
      if (view.group.visible !== visible) {
        view.group.visible = visible
        changed = true
      }
    }
    if (changed) this.version++
    return changed
  }

  isEffectivelyVisible(id: string): boolean {
    let object: Object3D | null = this.views.get(id)?.group ?? null
    if (!object) return false
    while (object && object !== this.root) {
      if (!object.visible) return false
      object = object.parent
    }
    return object === this.root
  }

  /** Meshes of the entity and its descendants that are currently visible. */
  collectMeshes(id: string, out: Mesh[] = []): Mesh[] {
    const view = this.views.get(id)
    if (!view || !this.isEffectivelyVisible(id)) return out
    view.group.traverseVisible((object) => {
      if ((object as Mesh).isMesh) out.push(object as Mesh)
    })
    return out
  }

  /** All visible entity meshes (for picking). */
  visibleMeshes(out: Mesh[] = []): Mesh[] {
    out.length = 0
    // 2D layers: hidden and locked layers are not picked (layers2d/picking.ts).
    const pickable = layerPickFilter(this.doc)
    this.root.traverseVisible((object) => {
      if ((object as Mesh).isMesh && (!pickable || pickable(object))) out.push(object as Mesh)
    })
    return out
  }

  /** World-space bounds of an entity subtree. Entities without meshes contribute a small box at their origin. */
  expandByEntity(id: string, box: Box3): boolean {
    const view = this.views.get(id)
    if (!view) return false
    const meshes = this.collectMeshes(id).filter((mesh) => !mesh.userData.modelMesh)
    if (this.isEffectivelyVisible(id) && this.expandByModels(view.group, box) && meshes.length === 0) return true
    if (meshes.length === 0) {
      view.group.getWorldPosition(_v)
      box.expandByPoint(_v.clone().addScalar(-0.5))
      box.expandByPoint(_v.clone().addScalar(0.5))
      return true
    }
    for (const mesh of meshes) {
      const geometry = mesh.geometry
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      _meshBox.copy(geometry.boundingBox!).applyMatrix4(mesh.matrixWorld)
      box.union(_meshBox)
    }
    return true
  }

  /**
   * Bounds of visible content. With `ignoreFlat`, planes are skipped so a big
   * ground does not dominate overviews (falls back to everything if that leaves nothing).
   */
  contentBounds(box: Box3, options: { ignoreFlat?: boolean; castersOnly?: boolean } = {}): boolean {
    box.makeEmpty()
    let any = false
    this.root.traverseVisible((object) => {
      const model = object.userData.model as ModelView | undefined
      if (model) {
        if (options.castersOnly && !(model.instance && model.component.castShadow)) return
        box.union(model.localBounds(_modelBox).applyMatrix4(model.object.matrixWorld))
        any = true
        return
      }
      const mesh = object as Mesh
      if (!mesh.isMesh || mesh.userData.modelMesh) return
      // A terrain counts by its ground (its water reaches far beyond, scattered things are instanced).
      if (isTerrainPart(mesh) && mesh.userData.entityId === undefined) return
      if (options.castersOnly && !mesh.castShadow) return
      const view = this.views.get(mesh.userData.entityId as string)
      if (options.ignoreFlat && view?.meshShape === 'plane') return
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      _meshBox.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld)
      box.union(_meshBox)
      any = true
    })
    if (!any && options.ignoreFlat) return this.contentBounds(box, { castersOnly: options.castersOnly })
    return any
  }

  /** Adds the rest-pose world bounds of every visible model under `group`. Returns whether there was one. */
  private expandByModels(group: Object3D, box: Box3): boolean {
    let found = false
    group.traverseVisible((object) => {
      const model = object.userData.model as ModelView | undefined
      if (!model) return
      box.union(model.localBounds(_modelBox).applyMatrix4(model.object.matrixWorld))
      found = true
    })
    return found
  }

  // --- highlight layers -----------------------------------------------------

  setHighlight(selected: readonly string[], hovered: string | null): void {
    const nextSelected = new Set(selected)
    const same =
      hovered === this.hovered &&
      nextSelected.size === this.selected.size &&
      [...nextSelected].every((id) => this.selected.has(id))
    if (same) return
    this.selected = nextSelected
    this.hovered = hovered
    this.surfaces.setSelection(nextSelected)
    this.applyHighlightLayers()
  }

  hasHighlight(): boolean {
    return this.selected.size > 0 || this.hovered !== null
  }

  private applyHighlightLayers(): void {
    for (const view of this.views.values()) {
      for (const object of [view.mesh, view.sprite?.object]) {
        if (!object) continue
        object.layers.disable(LAYER_SELECTED)
        object.layers.disable(LAYER_HOVER)
      }
      view.model?.object.traverse((object) => {
        object.layers.disable(LAYER_SELECTED)
        object.layers.disable(LAYER_HOVER)
      })
    }
    for (const id of this.selected) {
      const view = this.views.get(id)
      view?.group.traverse((object) => {
        if ((object as Mesh).isMesh && !isTerrainPart(object) && !object.userData.effectPart) object.layers.enable(LAYER_SELECTED)
      })
    }
    if (this.hovered && !this.selected.has(this.hovered)) {
      const view = this.views.get(this.hovered)
      view?.group.traverse((object) => {
        if ((object as Mesh).isMesh && !object.layers.isEnabled(LAYER_SELECTED) && !isTerrainPart(object) && !object.userData.effectPart) object.layers.enable(LAYER_HOVER)
      })
    }
  }

  // --- lighting -------------------------------------------------------------

  /**
   * Fits directional light shadow cameras around the shadow casters. Shadows
   * only depend on the scene, so this runs when the document changes, not
   * when the editor camera moves.
   */
  fitShadows(): void {
    const casters = new Box3()
    const all = new Box3()
    const hasCasters = this.contentBounds(casters, { castersOnly: true })
    this.contentBounds(all)
    const casterSphere = hasCasters ? casters.getBoundingSphere(new Sphere()) : new Sphere(new Vector3(), 1)
    this.casterRadius = hasCasters ? casterSphere.radius : 0
    const sceneSphere = all.isEmpty() ? casterSphere.clone() : all.getBoundingSphere(_sphere)

    for (const view of this.views.values()) {
      const light = view.light
      if (!(light instanceof DirectionalLight)) continue
      fitDirectionalShadow(light, casterSphere, sceneSphere)
    }
  }

  dispose(): void {
    for (const view of this.views.values()) this.destroyView(view)
    this.views.clear()
    this.primitives.dispose()
    this.materials.dispose()
    this.terrains.dispose()
    this.tilemaps.dispose()
    this.effects.dispose()
    this.spriteAssets.dispose()
    if (this.ownsModels) this.modelAssets.dispose()
    this.doc = null
  }
}

/** Art pixels per meter of a 2D scene: its first camera's, else 16 (pixel-art effects snap to it). */
function scenePixelsPerUnit(doc: SceneDoc): number {
  for (const entity of doc.entities) {
    const camera = entity.components.camera
    if (camera && camera.projection === 'orthographic') return camera.pixelsPerUnit
  }
  return 16
}
