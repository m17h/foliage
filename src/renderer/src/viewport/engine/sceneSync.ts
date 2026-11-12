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
 * Each entity is a Group holding its local transform; meshes and lights are
 * children of that group, child entities are child groups. `enabled: false`
 * hides the group, and with it the whole subtree.
 */
import {
  AmbientLight,
  Box3,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PointLight,
  Sphere,
  SpotLight,
  Vector3,
  type Light,
} from 'three'
import type { Entity, LightComponent, LightKind, MeshComponent, MeshShape, SceneDoc } from '@shared/scene'
import { LAYER_HOVER, LAYER_SELECTED } from './constants'
import { PrimitiveLibrary } from './primitives'

export interface EntityView {
  readonly id: string
  entity: Entity
  readonly group: Group
  mesh: Mesh<BufferGeometry, MeshStandardMaterial> | null
  meshShape: MeshShape | null
  light: Light | null
  lightKind: LightKind | null
  lightTarget: Object3D | null
}

const _meshBox = new Box3()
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

  private readonly primitives = new PrimitiveLibrary()
  private selected = new Set<string>()
  private hovered: string | null = null

  constructor() {
    this.root.name = 'Entities'
    this.ambient.layers.enableAll()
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
    }

    if (prev && prev.entities === doc.entities) return true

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
    }
    this.applyTransform(view, entity)
    group.name = entity.name
    group.visible = entity.enabled
    this.applyMesh(view, entity.components.mesh)
    this.applyLight(view, entity.components.light)
    return view
  }

  private updateView(view: EntityView, entity: Entity): void {
    const prev = view.entity
    view.entity = entity
    if (prev.transform !== entity.transform) this.applyTransform(view, entity)
    if (prev.name !== entity.name) view.group.name = entity.name
    if (prev.enabled !== entity.enabled) view.group.visible = entity.enabled
    if (prev.components !== entity.components) {
      if (prev.components.mesh !== entity.components.mesh) this.applyMesh(view, entity.components.mesh)
      if (prev.components.light !== entity.components.light) this.applyLight(view, entity.components.light)
    }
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
        view.mesh.material.dispose()
        view.mesh = null
        view.meshShape = null
      }
      return
    }
    if (!view.mesh) {
      const material = new MeshStandardMaterial()
      const object = new Mesh(this.primitives.get(mesh.shape), material)
      object.userData.entityId = view.id
      view.group.add(object)
      view.mesh = object
      view.meshShape = mesh.shape
    } else if (view.meshShape !== mesh.shape) {
      view.mesh.geometry = this.primitives.get(mesh.shape)
      view.meshShape = mesh.shape
    }
    const object = view.mesh
    const material = object.material
    material.color.set(mesh.color)
    material.metalness = mesh.metalness
    material.roughness = mesh.roughness
    // Single-sided quads still need both sides in the shadow pass to cast shadows.
    material.shadowSide = mesh.shape === 'plane' ? DoubleSide : null
    object.castShadow = mesh.castShadow
    object.receiveShadow = mesh.receiveShadow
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
      let object: Light
      switch (light.kind) {
        case 'directional': {
          const dir = new DirectionalLight()
          dir.shadow.mapSize.set(2048, 2048)
          dir.shadow.radius = 3
          object = dir
          break
        }
        case 'spot': {
          const spot = new SpotLight()
          spot.penumbra = 0.2
          spot.decay = 2
          spot.shadow.mapSize.set(1024, 1024)
          spot.shadow.radius = 2
          spot.shadow.bias = -0.0004
          spot.shadow.normalBias = 0.02
          object = spot
          break
        }
        case 'point': {
          const point = new PointLight()
          point.decay = 2
          point.shadow.mapSize.set(1024, 1024)
          point.shadow.radius = 2
          point.shadow.bias = -0.0005
          point.shadow.normalBias = 0.02
          object = point
          break
        }
        case 'ambient':
          object = new AmbientLight()
          break
      }
      // three places directional/spot lights at (0, 1, 0) by default; the entity transform is the light's.
      object.position.set(0, 0, 0)
      object.layers.enableAll()
      object.userData.entityId = view.id
      view.group.add(object)
      if (object instanceof DirectionalLight || object instanceof SpotLight) {
        // Lights shine along the entity's local -Z axis.
        const target = new Object3D()
        target.position.set(0, 0, -1)
        view.group.add(target)
        object.target = target
        view.lightTarget = target
      }
      view.light = object
      view.lightKind = light.kind
    }

    const object = view.light
    object.color.set(light.color)
    object.intensity = light.intensity
    if (object instanceof PointLight) {
      object.distance = light.range
    } else if (object instanceof SpotLight) {
      object.distance = light.range
      // The document stores the full cone angle; three uses the half angle.
      object.angle = MathUtils.degToRad(Math.min(179, Math.max(1, light.angle)) / 2)
    }
    object.castShadow = light.kind !== 'ambient' && light.castShadow
  }

  private destroyView(view: EntityView): void {
    view.group.removeFromParent()
    if (view.mesh) view.mesh.material.dispose()
    view.light?.dispose()
  }

  // --- queries --------------------------------------------------------------

  /** True when the entity and all of its ancestors are enabled. */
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
    this.root.traverseVisible((object) => {
      if ((object as Mesh).isMesh) out.push(object as Mesh)
    })
    return out
  }

  /** World-space bounds of an entity subtree. Entities without meshes contribute a small box at their origin. */
  expandByEntity(id: string, box: Box3): boolean {
    const view = this.views.get(id)
    if (!view) return false
    const meshes = this.collectMeshes(id)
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
      const mesh = object as Mesh
      if (!mesh.isMesh) return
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
    this.applyHighlightLayers()
  }

  hasHighlight(): boolean {
    return this.selected.size > 0 || this.hovered !== null
  }

  private applyHighlightLayers(): void {
    for (const view of this.views.values()) {
      if (!view.mesh) continue
      view.mesh.layers.disable(LAYER_SELECTED)
      view.mesh.layers.disable(LAYER_HOVER)
    }
    for (const id of this.selected) {
      const view = this.views.get(id)
      view?.group.traverse((object) => {
        if ((object as Mesh).isMesh) object.layers.enable(LAYER_SELECTED)
      })
    }
    if (this.hovered && !this.selected.has(this.hovered)) {
      const view = this.views.get(this.hovered)
      view?.group.traverse((object) => {
        if ((object as Mesh).isMesh && !object.layers.isEnabled(LAYER_SELECTED)) object.layers.enable(LAYER_HOVER)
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
    const sceneSphere = all.isEmpty() ? casterSphere.clone() : all.getBoundingSphere(_sphere)

    for (const view of this.views.values()) {
      const light = view.light
      if (!(light instanceof DirectionalLight)) continue
      const shadow = light.shadow
      const camera = shadow.camera
      shadow.updateMatrices(light)
      camera.updateMatrixWorld()
      const inv = camera.matrixWorldInverse
      const c = _v.copy(casterSphere.center).applyMatrix4(inv)
      const half = Math.min(150, Math.max(3, casterSphere.radius * 1.05 + 0.25))
      camera.left = c.x - half
      camera.right = c.x + half
      camera.bottom = c.y - half
      camera.top = c.y + half
      camera.near = -c.z - casterSphere.radius - 1
      const s = new Vector3().copy(sceneSphere.center).applyMatrix4(inv)
      camera.far = Math.max(-s.z + sceneSphere.radius + 1, -c.z + casterSphere.radius + 1)
      camera.updateProjectionMatrix()

      const texel = (half * 2) / shadow.mapSize.x
      shadow.normalBias = texel * (shadow.radius + 1.5)
      shadow.bias = -0.00015
    }
  }

  dispose(): void {
    for (const view of this.views.values()) this.destroyView(view)
    this.views.clear()
    this.primitives.dispose()
    this.doc = null
  }
}
