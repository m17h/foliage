/**
 * Surfaces of one scene, shared by the editor viewport and the game so
 * both draw the same thing: decals, model material overrides, paint masks
 * and objects sitting in the ground.
 *
 *   apply(entity)   after an entity's object was made or changed
 *   remove(id)      when it goes away
 *   prepare()       before each frame: moved decals, materials that appeared
 *                   (a model finished loading), the terrain under objects
 *
 * Every lit material takes the weather's wetness (wetness.ts; nothing
 * changes while it is 0). Objects without a `surface` component otherwise
 * keep their materials as they are.
 */
import {
  Box3,
  BoxGeometry,
  DataTexture,
  EdgesGeometry,
  LineBasicMaterial,
  LineSegments,
  LinearFilter,
  Matrix4,
  Mesh,
  RGBAFormat,
  UnsignedByteType,
  Vector3,
  Vector4,
  type Material,
  type Object3D,
} from 'three'
import type { MeshShape } from '@shared/scene'
import { DecalComponentSchema, type DecalComponent } from '@shared/surface/decal'
import { overrideFor, PAINT_SIZE, type SurfaceComponent } from '@shared/surface/component'
import { layersNeed } from '@shared/surface/layers'
import { isRichMaterial } from '@shared/material'
import type { MaterialLibrary } from '../materials/library'
import type { ModelView } from '../models/view'
import type { TerrainUniforms } from '../../terrain/material'
import { DecalTable, type DecalInstance } from './decals'
import { newGroundFeature, patchMaterial, type GroundFeature, type SurfaceFeatures } from './features'
import { tickSurfaceWeather } from './wetness'
import { ensureCurvature, markShapeGeometry } from './mesh-shape'
import { imagePixelsAt } from './rich'
import { decodePng } from '@shared/pixel/png'

export interface SurfaceEntity {
  id: string
  /** The entity's own object (transform). */
  object: Object3D
  components: { mesh?: { shape: MeshShape; material?: string }; model?: unknown; surface?: SurfaceComponent; decal?: unknown; terrain?: unknown }
  mesh: Mesh | null
  model: ModelView | null
}

export interface SurfaceSystemOptions {
  materials: MaterialLibrary
  url(path: string): string
  onChange(): void
  onError(message: string): void
  /** The scene's terrains (objects sit in the one under them). */
  terrains(): { uniforms: TerrainUniforms; object: Object3D }[]
  /** Editor: a selected decal shows its box. */
  editor?: boolean
}

interface Tracked {
  input: SurfaceEntity
  decal: DecalComponent | null
  decalMatrix: Matrix4
  helper: LineSegments | null
  ground: GroundFeature | null
  /** Materials this entity owns copies of (model materials with per-object features). */
  clones: Map<Material, Material>
  instance: Object3D | null
  /** Library variants this entity holds (released on change). */
  variants: Set<string>
  bottomDirty: boolean
}

interface PaintEntry {
  texture: DataTexture
  rev: number
  loading: boolean
}

const _box = new Box3()
const _v = new Vector3()
const _inv = new Matrix4()
let helperGeometry: EdgesGeometry | null = null
let helperMaterial: LineBasicMaterial | null = null

export class SurfaceSystem {
  /** The editor's system (the inspector reads model material slots from it). */
  static editor: SurfaceSystem | null = null
  private readonly slotNames = new Map<string, string[]>()
  private readonly slotListeners = new Set<() => void>()
  private readonly tracked = new Map<string, Tracked>()
  private readonly table: DecalTable
  private decalsDirty = false
  private decalsOn = false
  private readonly paints = new Map<string, PaintEntry>()
  private order: string[] = []
  private revision = -1

  /** Material slot names of a model object (as the file names them), once it has loaded. */
  slots(id: string): string[] {
    return this.slotNames.get(id) ?? []
  }

  onSlots(listener: () => void): () => void {
    this.slotListeners.add(listener)
    return () => this.slotListeners.delete(listener)
  }

  constructor(private readonly options: SurfaceSystemOptions) {
    if (options.editor) SurfaceSystem.editor = this
    this.table = new DecalTable({
      image: async (path, size) => imagePixelsAt(options.url(path), size),
      onChange: () => options.onChange(),
      onError: (message) => options.onError(message),
    })
  }

  /** Decals drawn now. */
  get decalCount(): number {
    return this.table.count
  }

  /** The order entities appear in the scene (decals later in the list draw over earlier ones). */
  setOrder(ids: string[]): void {
    if (ids.join('|') === this.order.join('|')) return
    this.order = ids
    this.decalsDirty = true
  }

  apply(input: SurfaceEntity): void {
    let t = this.tracked.get(input.id)
    if (!t) {
      t = { input, decal: null, decalMatrix: new Matrix4(), helper: null, ground: null, clones: new Map(), instance: null, variants: new Set(), bottomDirty: true }
      this.tracked.set(input.id, t)
    }
    t.input = input
    t.bottomDirty = true
    // Decal.
    const parsed = input.components.decal ? DecalComponentSchema.safeParse(input.components.decal) : null
    const decal = parsed?.success ? parsed.data : null
    if (JSON.stringify(decal) !== JSON.stringify(t.decal)) this.decalsDirty = true
    t.decal = decal
    if (decal && this.options.editor && !t.helper) {
      helperGeometry ??= new EdgesGeometry(new BoxGeometry(1, 1, 1))
      helperMaterial ??= new LineBasicMaterial({ color: '#7fb3ff', transparent: true, opacity: 0.85, depthTest: false })
      t.helper = new LineSegments(helperGeometry, helperMaterial)
      t.helper.name = 'Decal box'
      t.helper.userData.decalHelper = true
      t.helper.renderOrder = 10
      t.helper.visible = this.selected.has(input.id)
      t.helper.raycast = () => {}
      input.object.add(t.helper)
    } else if (!decal && t.helper) {
      t.helper.removeFromParent()
      t.helper = null
    }
    // Ground.
    const ground = input.components.surface?.ground
    if (ground) {
      t.ground ??= newGroundFeature()
      t.ground.uGroundBlend.value.x = ground.blend
      t.ground.uGroundBlend.value.y = ground.darken
    } else t.ground = null
    this.applyMaterials(t)
  }

  remove(id: string): void {
    const t = this.tracked.get(id)
    if (!t) return
    if (t.decal) this.decalsDirty = true
    t.helper?.removeFromParent()
    this.releaseVariants(t)
    for (const clone of t.clones.values()) clone.dispose()
    this.tracked.delete(id)
  }

  private releaseVariants(t: Tracked, keep?: string): void {
    for (const v of t.variants) {
      if (v === keep) continue
      const [ref, plane, key] = JSON.parse(v) as [string, boolean, string]
      this.options.materials.release(ref, plane, key)
      t.variants.delete(v)
    }
  }

  /**
   * Things that move (physics bodies that move, characters, animated models)
   * do not take decals: a path or a puddle must not paint whoever walks over it
   * (unless the object asks for them: surface.decals).
   */
  private receivesDecals(t: Tracked): boolean {
    if (t.input.components.surface?.decals) return true
    const c = t.input.components as { body?: { kind?: string }; behaviors?: Record<string, unknown> }
    if (c.body && c.body.kind !== 'static') return false
    if (c.behaviors && Object.keys(c.behaviors).some((name) => /character|player|wanderer|enemy|npc/i.test(name))) return false
    let skinned = false
    t.input.model?.instance?.traverse((o) => {
      if ((o as { isSkinnedMesh?: boolean }).isSkinnedMesh) skinned = true
    })
    return !skinned
  }

  /** Features of a material this entity owns. */
  private features(t: Tracked): SurfaceFeatures {
    return { decals: this.decalsOn && this.receivesDecals(t), ground: t.ground, wet: true }
  }

  private paintFor(t: Tracked): DataTexture | null {
    const paint = t.input.components.surface?.paint
    if (!paint) return null
    return this.paintTexture(paint.file, paint.rev)
  }

  /** The paint mask texture of a file (loaded once; the brush writes into it directly). */
  paintTexture(file: string, rev = 0): DataTexture {
    let entry = this.paints.get(file)
    if (!entry) {
      const data = new Uint8Array(PAINT_SIZE * PAINT_SIZE * 4)
      const texture = new DataTexture(data, PAINT_SIZE, PAINT_SIZE, RGBAFormat, UnsignedByteType)
      texture.magFilter = LinearFilter
      texture.minFilter = LinearFilter
      texture.flipY = false
      texture.needsUpdate = true
      entry = { texture, rev: -1, loading: false }
      this.paints.set(file, entry)
    }
    if (entry.rev !== rev && !entry.loading && !this.livePaint.has(file)) {
      entry.loading = true
      const target = entry
      const url = this.options.url(file)
      void fetch(`${url}${url.includes('?') ? '&' : '?'}r=${rev}`, { cache: 'no-store' })
        .then(async (response) => (response.ok ? decodePng(new Uint8Array(await response.arrayBuffer())) : null))
        .then((image) => {
          if (!image || this.livePaint.has(file)) return
          const data = target.texture.image.data as Uint8Array
          // Masks are PAINT_SIZE square; other sizes are resampled (nearest).
          for (let y = 0; y < PAINT_SIZE; y++) for (let x = 0; x < PAINT_SIZE; x++) {
            const sx = Math.floor((x / PAINT_SIZE) * image.width)
            const sy = Math.floor((y / PAINT_SIZE) * image.height)
            const s = (sy * image.width + sx) * 4
            data.set(image.data.subarray(s, s + 4), (y * PAINT_SIZE + x) * 4)
          }
          target.texture.needsUpdate = true
          this.options.onChange()
        })
        .catch(() => {})
        .finally(() => {
          target.loading = false
          target.rev = rev
        })
    }
    return entry.texture
  }

  /** Starts a mask file as a copy of another's pixels (a copy of a painted object forking its paint), as revision `rev`. */
  copyPaint(from: string, to: string, rev: number): void {
    const source = this.paintTexture(from).image.data as Uint8Array
    const target = this.paintTexture(to, rev)
    ;(target.image.data as Uint8Array).set(source)
    target.needsUpdate = true
    const entry = this.paints.get(to)
    if (entry) entry.rev = rev
    this.options.onChange()
  }

  /** Files the editor's brush owns right now (its pixels win over the file on disk). */
  readonly livePaint = new Set<string>()

  private applyMaterials(t: Tracked): void {
    const { mesh, model, components, id } = t.input
    const surface = components.surface
    const features = this.features(t)
    // A Shape with a material from the library: an own copy only when painted or sitting in the ground.
    if (mesh && components.mesh) {
      markShapeGeometry(mesh.geometry, components.mesh.shape)
      const ref = components.mesh.material
      const plane = components.mesh.shape === 'plane'
      if (ref) {
        const desc = this.options.materials.describe(ref)
        const painted = !!surface?.paint && !!desc && isRichMaterial(desc) && layersNeed(desc.layers).paint.length > 0
        const needsCopy = !!t.ground || painted || (!!surface?.paint && !desc) || (this.decalsOn && !this.receivesDecals(t))
        if (needsCopy) {
          const key = `e:${id}`
          const material = this.options.materials.get(ref, plane, {
            key,
            paint: surface?.paint ? { texture: this.paintFor(t)!, mode: 'box' } : null,
            features,
          })
          const variant = JSON.stringify([ref, plane, key])
          this.releaseVariants(t, variant)
          t.variants.add(variant)
          if (mesh.material !== material) mesh.material = material
        } else {
          this.releaseVariants(t)
          const shared = this.options.materials.get(ref, plane)
          if (mesh.material !== shared) mesh.material = shared
        }
      } else if (!Array.isArray(mesh.material)) {
        patchMaterial(mesh.material, features)
      }
    }
    // A model: material overrides by slot, and the per-object features.
    if (model) this.applyModel(t, model, surface, features)
    // The terrain draws decals too.
    if (components.terrain) {
      t.input.object.traverse((o) => {
        const m = o as Mesh
        if (m.isMesh && m.name === 'Terrain ground' && !Array.isArray(m.material)) patchMaterial(m.material, { decals: this.decalsOn, ground: null, wet: true })
      })
    }
  }

  private applyModel(t: Tracked, model: ModelView, surface: SurfaceComponent | undefined, features: SurfaceFeatures | undefined): void {
    const instance = model.instance
    t.instance = instance
    if (!instance) return
    const overrides = surface?.materials
    const needsShape = new Set<Mesh>()
    const names = new Set<string>()
    instance.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh || Array.isArray(mesh.material)) return
      const data = mesh.userData as { surfaceOriginal?: Material }
      const original = data.surfaceOriginal ?? mesh.material
      const slot = original.userData.surfaceCloneOf ? (original.userData.surfaceCloneOf as Material).name || mesh.name : original.name || mesh.name
      names.add(slot)
      const ref = overrideFor(overrides, slot)
      if (ref) {
        data.surfaceOriginal = original
        const key = `e:${t.input.id}:${slot}`
        const variantNeeded = !!t.ground || !!surface?.paint || (this.decalsOn && !this.receivesDecals(t))
        const material = variantNeeded
          ? this.options.materials.get(ref, false, { key, paint: surface?.paint ? { texture: this.paintFor(t)!, mode: 'uv' } : null, features })
          : this.options.materials.get(ref, false)
        if (variantNeeded) t.variants.add(JSON.stringify([ref, false, key]))
        const desc = this.options.materials.describe(ref)
        if (desc && layersNeed(desc.layers).shape) needsShape.add(mesh)
        if (mesh.material !== material) mesh.material = material
        return
      }
      if (data.surfaceOriginal) {
        mesh.material = data.surfaceOriginal
        delete data.surfaceOriginal
      }
      // The model's own material: a copy per object for ground blending, else the shared one patched for decals.
      let material = mesh.material
      if (t.ground) {
        const source = material.userData.surfaceCloneOf as Material | undefined
        const base = source ?? material
        let clone = t.clones.get(base)
        if (!clone) {
          clone = base.clone()
          clone.userData.surfaceCloneOf = base
          t.clones.set(base, clone)
        }
        material = clone
        if (mesh.material !== material) mesh.material = material
      }
      patchMaterial(material, features)
    })
    for (const mesh of needsShape) ensureCurvature(mesh.geometry)
    const list = [...names]
    if (list.join('|') !== (this.slotNames.get(t.input.id) ?? []).join('|')) {
      this.slotNames.set(t.input.id, list)
      for (const listener of this.slotListeners) listener()
    }
  }

  /** Before each frame. */
  prepare(): void {
    tickSurfaceWeather(performance.now() / 1000)
    const decalsNow = [...this.tracked.values()].some((t) => t.decal)
    if (decalsNow !== this.decalsOn) {
      this.decalsOn = decalsNow
      this.options.materials.setDecals(decalsNow)
      for (const t of this.tracked.values()) this.applyMaterials(t)
    } else if (this.revision !== this.options.materials.revision) {
      // Material files loaded: painted objects and model overrides may need their own copies now.
      for (const t of this.tracked.values()) if (t.input.components.surface) this.applyMaterials(t)
    }
    this.revision = this.options.materials.revision
    // Moved decals, and models that (re)loaded.
    for (const t of this.tracked.values()) {
      if (t.decal) {
        t.input.object.updateWorldMatrix(true, false)
        if (!t.decalMatrix.equals(t.input.object.matrixWorld)) {
          t.decalMatrix.copy(t.input.object.matrixWorld)
          this.decalsDirty = true
        }
      }
      if (t.input.model && t.input.model.instance !== t.instance) this.applyMaterials(t)
      if (t.ground && t.bottomDirty) {
        t.bottomDirty = false
        t.input.object.updateWorldMatrix(true, true)
        _box.setFromObject(t.input.object)
        t.ground.uGroundBlend.value.w = _box.isEmpty() ? t.input.object.getWorldPosition(_v).y : _box.min.y
      }
    }
    if (this.decalsDirty) {
      this.decalsDirty = false
      const index = new Map(this.order.map((id, i) => [id, i]))
      const decals: DecalInstance[] = []
      for (const t of this.tracked.values()) if (t.decal) decals.push({ id: t.input.id, matrix: t.decalMatrix, component: t.decal, index: index.get(t.input.id) ?? 0 })
      this.table.update(decals)
      this.options.onChange()
    }
    // Objects that sit in the ground take the terrain under them (any of the scene's terrains).
    let terrains: { uniforms: TerrainUniforms; object: Object3D; origin: Vector3 }[] | null = null
    for (const t of this.tracked.values()) {
      if (!t.ground) continue
      terrains ??= this.options.terrains().filter((x) => x.uniforms.tHeight.value).map((x) => ({ ...x, origin: x.object.getWorldPosition(new Vector3()) }))
      t.input.object.getWorldPosition(_v)
      const under = terrains.find((x) => Math.abs(_v.x - x.origin.x) <= x.uniforms.uTerrain.value.z && Math.abs(_v.z - x.origin.z) <= x.uniforms.uTerrain.value.z) ?? null
      const g = t.ground
      g.uGroundBlend.value.z = under ? 1 : 0
      if (!under) continue
      g.tGroundHeight.value = under.uniforms.tHeight.value
      g.tGroundSplat0.value = under.uniforms.tSplat0.value
      g.tGroundSplat1.value = under.uniforms.tSplat1.value
      g.tGroundLayers.value = under.uniforms.tLayers.value
      g.uGroundTerrain.value = under.uniforms.uTerrain.value
      g.uGroundTiling.value = under.uniforms.uLayerTiling.value
      under.uniforms.uLayerTint.value.forEach((c, i) => g.uGroundTint.value[i]?.set(c.r, c.g, c.b))
      g.uGroundOrigin.value.copy(under.origin)
    }
  }

  private selected = new Set<string>()

  /** Editor: the selection (selected decals show their box). */
  setSelection(ids: ReadonlySet<string>): void {
    this.selected = new Set(ids)
    for (const [id, t] of this.tracked) if (t.helper) t.helper.visible = ids.has(id)
  }

  /** The decal drawn on top at a world point (inside its box), for picking decals by where they show. */
  decalAt(point: Vector3): string | null {
    let best: { id: string; rank: number } | null = null
    const index = new Map(this.order.map((id, i) => [id, i]))
    for (const t of this.tracked.values()) {
      if (!t.decal) continue
      _inv.copy(t.decalMatrix).invert()
      _v.copy(point).applyMatrix4(_inv)
      if (Math.abs(_v.x) > 0.5 || Math.abs(_v.y) > 0.5 || Math.abs(_v.z) > 0.5) continue
      const rank = (t.decal.order ?? 0) * 1e6 + (index.get(t.input.id) ?? 0)
      if (!best || rank > best.rank) best = { id: t.input.id, rank }
    }
    return best?.id ?? null
  }

  /** An object moved (editor gizmo, game code): its ground height is measured again. */
  moved(id: string): void {
    const t = this.tracked.get(id)
    if (t) t.bottomDirty = true
  }

  dispose(): void {
    for (const t of this.tracked.values()) {
      t.helper?.removeFromParent()
      for (const clone of t.clones.values()) clone.dispose()
    }
    this.tracked.clear()
    this.table.dispose()
    for (const p of this.paints.values()) p.texture.dispose()
    this.paints.clear()
  }
}
