/**
 * Many of the same thing, drawn cheaply — shared by the editor viewport and
 * the game so both draw (and cost) the same:
 *
 *   - instancing: meshes that would draw identically (same shape and the
 *     same material; copies of a reusable object with no differences are
 *     exactly that) are drawn as one InstancedMesh per kind instead of one
 *     draw call each. The real meshes stay where they are for picking,
 *     physics, selection outlines and game code; they are only skipped
 *     while the frame is drawn. Built-in shapes far from the camera use a
 *     version with fewer segments. A layered material's shader takes seconds
 *     to build and an instanced draw needs its own, so once one kind of
 *     mesh draws such a shader instanced, every mesh using it does.
 *   - a light budget: a scene full of torch posts would otherwise ask every
 *     pixel to add up thousands of point lights (and fail to compile). Past
 *     the budget, the nearest lights to the camera shine; the farthest kept
 *     ones fade as they approach the cut, so nothing pops. Lights that cast
 *     shadows always stay, so the count of shadow casters never changes.
 *
 *   begin(camera)  just before the scene is drawn (world matrices current)
 *   end()          right after; everything is as it was
 */
import { Group, InstancedMesh, Sphere, Vector3, type BufferGeometry, type Camera, type Light, type Material, type Object3D, type Mesh, type MeshStandardMaterial } from 'three'
import type { MeshShape } from '@shared/scene'
import { isSharedMaterial } from './materials/library'
import { buildPrimitive } from './primitives'
import { matrixVersion } from './scan'

/** At least this many alike meshes are drawn as one instanced mesh. */
const MIN_BATCH = 4
/** Point and spot lights that may shine at once past which the nearest are kept. */
export const LIGHT_BUDGET = 12
/** Farther than this many of its own radii from the camera, a built-in shape draws with fewer segments. */
const LOW_DETAIL_RADII = 30
/** Frames an unused instanced mesh is kept before it is freed. */
const IDLE_FRAMES = 240

export interface CrowdStats {
  /** Instanced draws this frame. */
  batches: number
  /** Meshes drawn by them. */
  instanced: number
  /** Point and spot lights in view of the budget, and how many shone. */
  lights: number
  lightsOn: number
  /** Milliseconds spent finding alike meshes, filling the instanced draws and choosing lights (CPU). */
  collectMs: number
  drawMs: number
  lightsMs: number
}

interface Bucket {
  key: string
  list: Mesh[]
}

interface Batch {
  mesh: InstancedMesh
  capacity: number
  idle: number
  /** What was copied into the instance matrices last time, and the matrix versions then (see scan.ts): unchanged, nothing is copied or uploaded. */
  members: Mesh[]
  versions: number[]
}

/** What the frame's scene walk found (render/scan.ts), so the crowd needs no walk of its own. */
export interface CrowdScan {
  readonly meshes: readonly Mesh[]
  readonly pointAndSpot: readonly Light[]
}

interface ChangedLight {
  light: Light
  visible: boolean
  intensity: number
}

const _a = new Vector3()
/** Set on the object itself (not inherited): someone patched it for this one material or mesh. The world fog patches the prototype for all. */
const own = (object: object, name: string) => Object.prototype.hasOwnProperty.call(object, name)

function hasKeys(record: object): boolean {
  for (const _ in record) return true
  return false
}

function canInstance(mesh: Mesh): boolean {
  const m = mesh as Mesh & { isInstancedMesh?: boolean; isSkinnedMesh?: boolean; isBatchedMesh?: boolean }
  if (m.isInstancedMesh || m.isSkinnedMesh || m.isBatchedMesh) return false
  const material = mesh.material as Material & { isShaderMaterial?: boolean }
  // Custom shaders (effects, terrain) and geometry that is instanced already draw their own way.
  if (Array.isArray(material) || material.transparent || material.alphaHash || material.isShaderMaterial) return false
  if ((mesh.geometry as { isInstancedBufferGeometry?: boolean }).isInstancedBufferGeometry) return false
  if (mesh.morphTargetInfluences?.length || hasKeys(mesh.geometry.morphAttributes)) return false
  if (mesh.layers.mask !== 1 || mesh.renderOrder !== 0 || own(mesh, 'onBeforeRender')) return false
  return !mesh.userData.noInstancing && !mesh.userData.layer2d
}

/**
 * What makes two meshes draw identically. A shared material (built-ins,
 * material files, a model's own) is the same object; a plain material each
 * mesh owns compares by its settings, so plain colored Shapes batch too.
 */
function batchKey(mesh: Mesh): string {
  const cached = (mesh as KeyedMesh).__crowdKey
  const material = mesh.material as Material
  if (cached && cached.geometry === mesh.geometry && cached.material === material && cached.cast === mesh.castShadow && cached.receive === mesh.receiveShadow && cached.surface === material.userData.surfaceKey && (!cached.plain || samePlain(cached.plain, material as MeshStandardMaterial))) return cached.key
  const key = computeKey(mesh)
  const plain = key.includes('|plain:') ? plainPrint(material as MeshStandardMaterial) : null
  ;(mesh as KeyedMesh).__crowdKey = { geometry: mesh.geometry, material, cast: mesh.castShadow, receive: mesh.receiveShadow, surface: material.userData.surfaceKey as string | undefined, plain, key }
  return key
}

/** The shader of a layered material, which is worth having only once (materials/library.ts); null for the others. */
function heavyShader(material: Material): string | null {
  return material.userData.heavy === true ? (material.userData.programKey as string) : null
}

/** Mirrored meshes draw their other side: an instanced draw cannot. */
function mirrored(list: readonly Mesh[]): boolean {
  for (const mesh of list) if (mesh.matrixWorld.determinant() < 0) return true
  return false
}

/** Set by the program gate (render/warmup.ts) once an object has been on screen. */
type SeenMesh = Mesh & { __drawn?: boolean }

/** Keys are worked out once per mesh and kept on it while what they depend on stays the same (strings every frame add up). */
type KeyedMesh = Mesh & { __crowdKey?: { geometry: BufferGeometry; material: Material; cast: boolean; receive: boolean; surface: string | undefined; plain: number[] | null; key: string } }

function plainPrint(m: MeshStandardMaterial): number[] {
  return [m.color.r, m.color.g, m.color.b, m.emissive.r, m.emissive.g, m.emissive.b, m.emissiveIntensity, m.roughness, m.metalness, m.opacity, m.side, m.alphaTest, m.flatShading ? 1 : 0, m.fog ? 1 : 0, m.toneMapped ? 1 : 0]
}

function samePlain(print: number[], m: MeshStandardMaterial): boolean {
  return print[0] === m.color.r && print[1] === m.color.g && print[2] === m.color.b && print[3] === m.emissive.r && print[4] === m.emissive.g && print[5] === m.emissive.b &&
    print[6] === m.emissiveIntensity && print[7] === m.roughness && print[8] === m.metalness && print[9] === m.opacity && print[10] === m.side && print[11] === m.alphaTest &&
    print[12] === (m.flatShading ? 1 : 0) && print[13] === (m.fog ? 1 : 0) && print[14] === (m.toneMapped ? 1 : 0)
}

function computeKey(mesh: Mesh): string {
  const material = mesh.material as Material
  const shadow = `${mesh.castShadow ? 1 : 0}${mesh.receiveShadow ? 1 : 0}`
  if (isSharedMaterial(material) || material.userData.modelMaterial || !(material as MeshStandardMaterial).isMeshStandardMaterial) {
    return `${mesh.geometry.uuid}|${material.uuid}|${shadow}`
  }
  const m = material as MeshStandardMaterial
  // Own materials changed by code we do not know about (patched shaders, textures) only batch with themselves.
  // The surfaces' scene-wide features (wet weather, decals) use shared uniforms; "ground" is per object.
  const surface = m.userData as { surfaceWrapped?: boolean; surfaceKey?: string; surfaceFeatures?: { ground?: unknown } }
  const sceneWide = !!surface.surfaceWrapped && !surface.surfaceFeatures?.ground
  if ((own(m, 'onBeforeCompile') && !sceneWide) || surface.surfaceFeatures?.ground || m.map || m.normalMap || m.roughnessMap || m.metalnessMap || m.emissiveMap || m.aoMap || m.alphaMap || m.envMap || m.vertexColors || m.wireframe) {
    return `${mesh.geometry.uuid}|${material.uuid}|${shadow}`
  }
  return `${mesh.geometry.uuid}|plain:${m.type}:${m.color.getHexString()}:${m.emissive.getHexString()}:${m.emissiveIntensity}:${m.roughness}:${m.metalness}:${m.opacity}:${m.side}:${m.flatShading ? 1 : 0}:${m.fog ? 1 : 0}:${m.toneMapped ? 1 : 0}:${m.alphaTest}:${surface.surfaceKey ?? ''}|${shadow}`
}

export class CrowdRenderer {
  /** Instanced meshes live here (beside the scene's own objects, never inside them). */
  readonly group = new Group()
  /** Off: everything draws one by one (for comparing). */
  instancing = true
  /** 2D scenes draw through the layer compositor, one by one. */
  paused = false
  /** Point and spot lights that may shine at once (Infinity: all of them). */
  lightBudget = LIGHT_BUDGET
  readonly stats: CrowdStats = { batches: 0, instanced: 0, lights: 0, lightsOn: 0, collectMs: 0, drawMs: 0, lightsMs: 0 }

  private readonly batches = new Map<string, Batch>()
  /** Meshes by what makes them draw alike; also in a list, in first-seen order (no Map iterators every frame). */
  private readonly buckets = new Map<string, Bucket>()
  private readonly bucketList: Bucket[] = []
  private readonly lights: Light[] = []
  private readonly skipped: Mesh[] = []
  private readonly changed: ChangedLight[] = []
  private changedCount = 0
  private readonly others: Light[] = []
  private distances = new Float64Array(64)
  private readonly order: number[] = []
  /** Nearest first; equal distances keep scene order (as a stable sort of the lights would). */
  private readonly byDistance = (a: number, b: number) => this.distances[a]! - this.distances[b]! || a - b
  private readonly used = new Set<string>()
  /** Shaders of layered materials drawn instanced this frame. */
  private readonly heavy = new Set<string>()
  /**
   * New instanced draws are tried beside the meshes they stand for until their shader is ready (the
   * game, where render/warmup.ts leaves out what is not): the fourth coin does not freeze the picture.
   */
  gentle = false
  private active = false

  constructor(
    private readonly root: Object3D,
    parent: Object3D,
  ) {
    this.group.name = 'Instanced copies'
    this.group.matrixAutoUpdate = false
    this.group.visible = false
    // For measuring from game code: scene → 'Instanced copies' → userData.crowd.
    this.group.userData.crowd = this
    parent.add(this.group)
  }

  /** `scan`: the visible meshes and lights the frame's walk found (render/scan.ts); without it the scene is walked here. */
  begin(camera: Camera, scan?: CrowdScan): void {
    if (this.active) this.end()
    this.active = true
    const bucketList = this.bucketList
    for (let i = 0; i < bucketList.length; i++) bucketList[i]!.list.length = 0
    const lights = this.lights
    lights.length = 0
    const instancing = this.instancing && !this.paused
    const t0 = performance.now()
    if (scan) {
      for (const light of scan.pointAndSpot) lights.push(light)
      if (instancing) {
        for (const mesh of scan.meshes) {
          if (!canInstance(mesh)) continue
          const key = batchKey(mesh)
          this.bucketFor(key).push(mesh)
        }
      }
    } else this.root.traverseVisible((object) => {
      if (object === this.group) return
      const light = object as Light & { isPointLight?: boolean; isSpotLight?: boolean }
      if (light.isPointLight || light.isSpotLight) {
        lights.push(light)
        return
      }
      if (!instancing || !(object as Mesh).isMesh || !canInstance(object as Mesh)) return
      const key = batchKey(object as Mesh)
      this.bucketFor(key).push(object as Mesh)
    })
    const t1 = performance.now()
    this.drawInstanced(camera)
    const t2 = performance.now()
    this.budgetLights(camera)
    const stats = this.stats
    stats.collectMs = t1 - t0
    stats.drawMs = t2 - t1
    stats.lightsMs = performance.now() - t2
  }

  end(): void {
    if (!this.active) return
    this.active = false
    for (const mesh of this.skipped) mesh.visible = true
    this.skipped.length = 0
    for (let i = 0; i < this.changedCount; i++) {
      const c = this.changed[i]!
      c.light.visible = c.visible
      c.light.intensity = c.intensity
    }
    this.changedCount = 0
    this.group.visible = false
  }

  private drawInstanced(camera: Camera): void {
    const stats = this.stats
    stats.batches = 0
    stats.instanced = 0
    const used = this.used
    used.clear()
    camera.getWorldPosition(_a)
    const near = this.near
    const far = this.far
    const buckets = this.bucketList
    const heavy = this.heavy
    heavy.clear()
    for (let b = 0; b < buckets.length; b++) {
      const list = buckets[b]!.list
      const shader = list.length >= MIN_BATCH ? heavyShader(list[0]!.material as Material) : null
      if (shader !== null) heavy.add(shader)
    }
    let kept = 0
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b]!
      const { key, list } = bucket
      // Kinds of mesh not seen this frame are forgotten (a color that changes every frame would grow the map without end).
      if (list.length === 0) {
        this.buckets.delete(key)
        continue
      }
      buckets[kept++] = bucket
      const first = list[0]!
      if (list.length < MIN_BATCH && (heavy.size === 0 || !this.sharesInstanced(first.material as Material) || mirrored(list))) continue
      // Built-in shapes far from the camera draw with fewer segments (a flame sphere is 4,000 triangles up close).
      const shape = first.geometry.userData.primitive as MeshShape | undefined
      const low = shape && shape !== 'box' && shape !== 'plane' ? this.lowDetail(shape) : null
      near.length = 0
      far.length = 0
      if (low) {
        const radius = first.geometry.boundingSphere?.radius ?? 0.5
        for (const mesh of list) {
          const e = mesh.matrixWorld.elements
          const scale = Math.sqrt(Math.max(e[0]! * e[0]! + e[1]! * e[1]! + e[2]! * e[2]!, e[4]! * e[4]! + e[5]! * e[5]! + e[6]! * e[6]!, e[8]! * e[8]! + e[9]! * e[9]! + e[10]! * e[10]!))
          const dx = e[12]! - _a.x, dy = e[13]! - _a.y, dz = e[14]! - _a.z
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
          ;(d > radius * scale * LOW_DETAIL_RADII ? far : near).push(mesh)
        }
      }
      if (!low) this.fill(key, first.geometry, first, list, used)
      else {
        if (near.length) this.fill(key, first.geometry, first, near, used)
        if (far.length) this.fill(this.lowKey(key), low, first, far, used)
      }
    }
    buckets.length = kept
    this.batches.forEach(this.sweep)
    this.group.visible = used.size > 0
    this.group.updateMatrixWorld(true)
  }

  private sharesInstanced(material: Material): boolean {
    const shader = heavyShader(material)
    return shader !== null && this.heavy.has(shader)
  }

  /** Whether a mesh not shown now would be drawn instanced by the frame just collected (compiling ahead). */
  wouldInstance(mesh: Mesh): boolean {
    return this.instancing && !this.paused && canInstance(mesh) && this.sharesInstanced(mesh.material as Material)
  }

  /** Meshes drawn by instanced copies this frame (between `begin` and `end`). */
  get replaced(): readonly Mesh[] {
    return this.skipped
  }

  private bucketFor(key: string): Mesh[] {
    let bucket = this.buckets.get(key)
    if (!bucket) {
      bucket = { key, list: [] }
      this.buckets.set(key, bucket)
      this.bucketList.push(bucket)
    }
    return bucket.list
  }

  /** Batches not drawn this frame hide, and go after a while unused. */
  private readonly sweep = (batch: Batch, key: string): void => {
    if (this.used.has(key)) return
    batch.mesh.visible = false
    if (++batch.idle > IDLE_FRAMES) {
      batch.mesh.removeFromParent()
      batch.mesh.dispose()
      this.batches.delete(key)
    }
  }

  private readonly lowKeys = new Map<string, string>()
  private lowKey(key: string): string {
    let low = this.lowKeys.get(key)
    if (low === undefined) {
      if (this.lowKeys.size > 4096) this.lowKeys.clear()
      this.lowKeys.set(key, (low = `${key}|low`))
    }
    return low
  }

  private readonly near: Mesh[] = []
  private readonly far: Mesh[] = []
  private readonly low = new Map<MeshShape, BufferGeometry>()

  private lowDetail(shape: MeshShape): BufferGeometry {
    let geometry = this.low.get(shape)
    if (!geometry) {
      geometry = buildPrimitive(shape, true)
      geometry.computeBoundingBox()
      geometry.computeBoundingSphere()
      this.low.set(shape, geometry)
    }
    return geometry
  }

  /** One instanced draw of `list` (meshes alike to `first`) with `geometry`. */
  private fill(key: string, geometry: BufferGeometry, first: Mesh, list: readonly Mesh[], used: Set<string>): void {
    let batch = this.batches.get(key)
    if (batch && (batch.capacity < list.length || batch.mesh.geometry !== geometry)) {
      batch.mesh.removeFromParent()
      batch.mesh.dispose()
      this.batches.delete(key)
      batch = undefined
    }
    if (!batch) {
      const capacity = Math.max(16, 2 ** Math.ceil(Math.log2(list.length * 1.25)))
      const mesh = new InstancedMesh(geometry, first.material, capacity)
      mesh.name = first.name || 'Instanced'
      mesh.matrixAutoUpdate = false
      mesh.castShadow = first.castShadow
      mesh.receiveShadow = first.receiveShadow
      mesh.userData.noInstancing = true
      this.group.add(mesh)
      batch = { mesh, capacity, idle: 0, members: [], versions: [] }
      this.batches.set(key, batch)
    }
    // Plain materials compare by settings: use the current one (the first may have been replaced).
    if (batch.mesh.material !== first.material) batch.mesh.material = first.material
    // Not drawn yet and its meshes are on screen: they stay until its shader is ready.
    const beside = this.gentle && !(batch.mesh as SeenMesh).__drawn && list.some((mesh) => (mesh as SeenMesh).__drawn)
    if (this.unchanged(batch, list)) {
      // The same meshes, none moved: the instance matrices and bounds are what they were.
      for (let i = 0; i < list.length && !beside; i++) {
        list[i]!.visible = false
        this.skipped.push(list[i]!)
      }
      batch.mesh.visible = true
      batch.idle = 0
      used.add(key)
      this.stats.batches++
      this.stats.instanced += list.length
      return
    }
    const members = batch.members
    const versions = batch.versions
    members.length = list.length
    versions.length = list.length
    const array = batch.mesh.instanceMatrix.array as Float32Array
    // Bounds for culling, from where the instances are (cheaper than three's per-instance sphere pass).
    if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    const g = geometry.boundingSphere!
    const reach = g.radius + g.center.length()
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity, size = 0
    for (let i = 0; i < list.length; i++) {
      const mesh = list[i]!
      const e = mesh.matrixWorld.elements
      array.set(e, i * 16)
      const x = e[12]!, y = e[13]!, z = e[14]!
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (z < minZ) minZ = z
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (z > maxZ) maxZ = z
      const scale = Math.max(e[0]! * e[0]! + e[1]! * e[1]! + e[2]! * e[2]!, e[4]! * e[4]! + e[5]! * e[5]! + e[6]! * e[6]!, e[8]! * e[8]! + e[9]! * e[9]! + e[10]! * e[10]!)
      if (scale > size) size = scale
      if (!beside) {
        mesh.visible = false
        this.skipped.push(mesh)
      }
      members[i] = mesh
      versions[i] = matrixVersion(mesh)
    }
    batch.mesh.count = list.length
    batch.mesh.instanceMatrix.needsUpdate = true
    const sphere = (batch.mesh.boundingSphere ??= new Sphere())
    sphere.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2)
    sphere.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2 + reach * Math.sqrt(size)
    batch.mesh.visible = true
    batch.idle = 0
    used.add(key)
    this.stats.batches++
    this.stats.instanced += list.length
  }

  private unchanged(batch: Batch, list: readonly Mesh[]): boolean {
    const members = batch.members
    if (members.length !== list.length || batch.mesh.count !== list.length) return false
    const versions = batch.versions
    for (let i = 0; i < list.length; i++) {
      const mesh = list[i]!
      const v = versions[i]!
      if (members[i] !== mesh || v < 0 || matrixVersion(mesh) !== v) return false
    }
    return true
  }

  private budgetLights(camera: Camera): void {
    const lights = this.lights
    const budget = this.lightBudget
    this.stats.lights = lights.length
    this.stats.lightsOn = lights.length
    if (lights.length <= budget) return
    camera.getWorldPosition(_a)
    // Reused arrays: a scene of torch posts has thousands of lights, every frame.
    let casters = 0
    const others = this.others
    others.length = 0
    let dist = this.distances
    if (dist.length < lights.length) dist = this.distances = new Float64Array(Math.max(64, lights.length * 2))
    for (const light of lights) {
      if (light.castShadow) casters++
      else {
        // World matrices are current here (no walk up the parents per light).
        const e = light.matrixWorld.elements
        const dx = e[12]! - _a.x, dy = e[13]! - _a.y, dz = e[14]! - _a.z
        dist[others.length] = Math.sqrt(dx * dx + dy * dy + dz * dz)
        others.push(light)
      }
    }
    const keep = Math.max(0, budget - casters)
    if (others.length <= keep) return
    const order = this.order
    order.length = others.length
    for (let i = 0; i < others.length; i++) order[i] = i
    order.sort(this.byDistance)
    const cut = dist[order[keep]!]!
    const band = Math.max(2, cut * 0.25)
    for (let i = 0; i < order.length; i++) {
      const light = others[order[i]!]!
      const d = dist[order[i]!]!
      const c = (this.changed[this.changedCount] ??= { light, visible: true, intensity: 0 })
      this.changedCount++
      c.light = light
      c.visible = light.visible
      c.intensity = light.intensity
      if (i >= keep) light.visible = false
      else light.intensity *= Math.min(1, Math.max(0, (cut - d) / band))
    }
    this.stats.lightsOn = casters + keep
  }

  dispose(): void {
    this.end()
    for (const batch of this.batches.values()) {
      batch.mesh.removeFromParent()
      batch.mesh.dispose()
    }
    this.batches.clear()
    for (const geometry of this.low.values()) geometry.dispose()
    this.low.clear()
    this.group.removeFromParent()
  }
}
