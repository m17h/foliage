/**
 * Level of detail for heavy models: simpler versions far away.
 *
 * A model's mesh with many triangles (a scanned rock, an AI-generated
 * statue: 100,000+ each, drawn again for every shadow cascade) gets up to
 * three simpler versions, made once per geometry by meshoptimizer's
 * simplifier (MIT; each from the one before, a yield between them, so no
 * single step blocks long). They share the original's vertices (only a new
 * index), so they cost little memory, and every copy of the model uses them.
 *
 * Each frame (WorldLook.beginFrame, editor and Play alike) every visible
 * model mesh draws the simplest version whose error, as seen on screen, stays
 * under a pixel or two (LOD_PIXELS per quality): the switch happens where it
 * cannot be seen, so nothing pops up close. Hysteresis keeps a mesh from
 * flickering between two versions at the boundary. Shadows use the same
 * version. Instanced drawing (render/crowd.ts) groups copies by the version
 * they draw.
 *
 * Left alone: skinned meshes (characters: their skinning and bounds change
 * every frame), meshes with morph targets or several material groups, light
 * meshes (under LOD_MIN_TRIANGLES), anything that is not a model's mesh, and
 * models whose component says `lod: false` (`userData.noLod`).
 */
import { BufferAttribute, BufferGeometry, Vector3, type Camera, type Mesh, type OrthographicCamera, type PerspectiveCamera } from 'three'
import type { Quality } from '@shared/look/schema'

/** Meshes with fewer triangles than this keep one version. */
export const LOD_MIN_TRIANGLES = 4000
/** Each version keeps this share of the triangles of the one before (30%, 9%, 2.7%). */
export const LOD_STEP = 0.3
export const LOD_LEVELS = 3
/** A version is not made when it would be farther than this from the original (share of the mesh's size). */
export const LOD_MAX_RELATIVE_ERROR = 0.05
/** A version with fewer triangles than this is the last one. */
export const MIN_LEVEL_TRIANGLES = 64
/** A version must have at most this share of the previous one's triangles to be worth keeping. */
const WORTH = 0.6
/** How much a change of the surface's normals counts as error (shading detail kept, not only the outline). */
export const NORMAL_WEIGHT = 1
/** Largest error on screen (pixels) a simpler version may show, per quality. */
export const LOD_PIXELS: Record<Quality, number> = { low: 2, medium: 1, high: 0.6 }
/** Hysteresis: a coarser version is taken below this share of the limit, the current one kept up to this multiple. */
export const LOD_COARSER = 0.8
export const LOD_KEEP = 1.25

export interface LodLevel {
  geometry: BufferGeometry
  /** Largest distance from the original surface (model units; 0 for the original). */
  error: number
  triangles: number
}

/** A geometry's versions, the original first. */
export interface LodSet {
  levels: LodLevel[]
}

// --- pure parts ---------------------------------------------------------------------------

/** A version's error on screen, in pixels: `error` (model units) x the mesh's scale, seen from `distance` with `pixelsPerUnit` at 1 m (perspective) or flat (orthographic: distance 1). */
export function errorPixels(error: number, scale: number, distance: number, pixelsPerUnit: number): number {
  return (error * scale * pixelsPerUnit) / Math.max(distance, 1e-3)
}

/**
 * The version to draw: the simplest whose error on screen is within
 * `threshold` pixels; a coarser one than `current` only below LOD_COARSER of
 * it, and `current` itself kept up to LOD_KEEP of it (no flicker at the edge).
 * `pixels[k]` is version k's error on screen (pixels[0] = 0).
 */
export function pickLod(pixels: readonly number[], current: number, threshold: number): number {
  for (let k = pixels.length - 1; k > 0; k--) {
    const limit = threshold * (k > current ? LOD_COARSER : k === current ? LOD_KEEP : 1)
    if (pixels[k]! <= limit) return k
  }
  return 0
}

/** Pixels per world unit at 1 m in front of a camera (perspective), or flat (orthographic), for a view `height` pixels tall. */
export function pixelsPerUnit(camera: Camera, height: number): { perUnit: number; flat: boolean } {
  const ortho = camera as OrthographicCamera
  if (ortho.isOrthographicCamera) return { perUnit: (height * ortho.zoom) / Math.max(1e-6, ortho.top - ortho.bottom), flat: true }
  const p = camera as PerspectiveCamera
  const fov = ((p.fov ?? 60) * Math.PI) / 180
  return { perUnit: (height * (p.zoom ?? 1)) / (2 * Math.tan(fov / 2)), flat: false }
}

export type Simplify = (index: Uint32Array, targetIndexCount: number, maxRelativeError: number) => [Uint32Array, number]

/**
 * Versions of an index buffer, each from the one before: `simplify` returns
 * the new index and its error relative to the mesh's size; errors add up
 * (a conservative bound). Stops when a step saves too little, would be too
 * far from the original, or gets small.
 */
export function planLevels(index: Uint32Array, simplify: Simplify, size: number): { index: Uint32Array; error: number; triangles: number }[] {
  const out: { index: Uint32Array; error: number; triangles: number }[] = []
  let source = index
  let total = 0
  for (let k = 0; k < LOD_LEVELS; k++) {
    const triangles = source.length / 3
    if (triangles < MIN_LEVEL_TRIANGLES * 2) break
    const target = Math.max(MIN_LEVEL_TRIANGLES, Math.floor(triangles * LOD_STEP)) * 3
    const room = LOD_MAX_RELATIVE_ERROR - total
    if (room <= 0) break
    const [next, error] = simplify(source, target, room)
    const nextTriangles = next.length / 3
    if (nextTriangles === 0 || nextTriangles > triangles * WORTH) break
    total += Math.max(0, error)
    out.push({ index: next, error: total * size, triangles: nextTriangles })
    source = next
  }
  return out
}

/** Can a geometry get simpler versions (and is it worth it)? */
export function lodEligible(geometry: BufferGeometry): boolean {
  const index = geometry.index
  const position = geometry.attributes.position
  if (!index || !position || position.itemSize !== 3) return false
  if (Object.keys(geometry.morphAttributes).length) return false
  if (geometry.groups.length > 1) return false
  return index.count / 3 >= LOD_MIN_TRIANGLES
}

// --- making versions ----------------------------------------------------------------------

const sets = new WeakMap<BufferGeometry, LodSet | null>()
const queue: BufferGeometry[] = []
const queued = new WeakSet<BufferGeometry>()
let running = false
interface Tool {
  simplify: Simplify
  scale(positions: Float32Array): number
}
let simplifier: Promise<Tool | null> | null = null

function loadSimplifier(): Promise<Tool | null> {
  simplifier ??= import('meshoptimizer/simplifier')
    .then(async ({ MeshoptSimplifier }): Promise<Tool | null> => {
      await MeshoptSimplifier.ready
      if (!MeshoptSimplifier.supported) return null
      return {
        simplify: (index: Uint32Array, target: number, error: number) =>
          currentNormals
            ? MeshoptSimplifier.simplifyWithAttributes(index, current!, 3, currentNormals, 3, [NORMAL_WEIGHT, NORMAL_WEIGHT, NORMAL_WEIGHT], null, target, error, [])
            : MeshoptSimplifier.simplify(index, current!, 3, target, error, []),
        scale: (p: Float32Array) => MeshoptSimplifier.getScale(p, 3),
      }
    })
    .catch(() => null)
  return simplifier
}
/** Positions (and normals) of the geometry being simplified (the simplifier reads them). */
let current: Float32Array | null = null
let currentNormals: Float32Array | null = null

const yieldToFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** The versions of a geometry: a set, null when it gets none, undefined while not known yet. */
export function lodSetOf(geometry: BufferGeometry): LodSet | null | undefined {
  return sets.get(geometry)
}

/** Starts making a geometry's versions (once; one geometry at a time, in the background). */
export function requestLods(geometry: BufferGeometry): void {
  if (sets.has(geometry) || queued.has(geometry)) return
  if (!lodEligible(geometry)) {
    sets.set(geometry, null)
    return
  }
  queued.add(geometry)
  queue.push(geometry)
  if (!running) void work()
}

async function work(): Promise<void> {
  running = true
  try {
    const tool = await loadSimplifier()
    while (queue.length) {
      const geometry = queue.shift()!
      if (!tool) {
        sets.set(geometry, null)
        queued.delete(geometry)
        continue
      }
      await yieldToFrame()
      let set: LodSet | null = null
      try {
        set = await makeSet(geometry, tool)
      } catch {
        set = null
      }
      sets.set(geometry, set)
      queued.delete(geometry)
    }
  } finally {
    running = false
  }
}

async function makeSet(geometry: BufferGeometry, tool: Tool): Promise<LodSet | null> {
  const position = geometry.attributes.position!
  const positions = new Float32Array(position.count * 3)
  for (let i = 0; i < position.count; i++) {
    positions[i * 3] = position.getX(i)
    positions[i * 3 + 1] = position.getY(i)
    positions[i * 3 + 2] = position.getZ(i)
  }
  const normal = geometry.attributes.normal
  let normals: Float32Array | null = null
  if (normal && normal.itemSize === 3 && normal.count === position.count) {
    normals = new Float32Array(normal.count * 3)
    for (let i = 0; i < normal.count; i++) {
      normals[i * 3] = normal.getX(i)
      normals[i * 3 + 1] = normal.getY(i)
      normals[i * 3 + 2] = normal.getZ(i)
    }
  }
  const index = geometry.index!
  const source = index.array instanceof Uint32Array ? new Uint32Array(index.array) : Uint32Array.from(index.array as ArrayLike<number>)
  const size = tool.scale(positions)
  // One step at a time, a frame between them.
  const levels: LodLevel[] = [{ geometry, error: 0, triangles: source.length / 3 }]
  const steps = planLevels(source, (idx, target, error) => {
    current = positions
    currentNormals = normals
    try {
      return tool.simplify(idx, target, error)
    } finally {
      current = null
      currentNormals = null
    }
  }, size)
  for (const step of steps) {
    await yieldToFrame()
    levels.push({ geometry: versionOf(geometry, step.index), error: step.error, triangles: step.triangles })
  }
  if (levels.length < 2) return null
  // The original going away takes its versions along (they share its vertices).
  geometry.addEventListener('dispose', () => {
    for (const level of levels.slice(1)) level.geometry.dispose()
  })
  return { levels }
}

/** A geometry drawing the same vertices with another index. */
function versionOf(base: BufferGeometry, index: Uint32Array): BufferGeometry {
  const g = new BufferGeometry()
  for (const [name, attribute] of Object.entries(base.attributes)) g.setAttribute(name, attribute)
  const small = base.attributes.position!.count < 65536
  g.setIndex(new BufferAttribute(small ? Uint16Array.from(index) : index, 1))
  if (!base.boundingBox) base.computeBoundingBox()
  if (!base.boundingSphere) base.computeBoundingSphere()
  g.boundingBox = base.boundingBox
  g.boundingSphere = base.boundingSphere
  g.name = `${base.name || 'mesh'} (simpler)`
  g.userData.lodOf = base
  return g
}

// --- choosing versions each frame ----------------------------------------------------------

const _center = new Vector3()
const _camera = new Vector3()

interface LodMesh extends Mesh {
  userData: { modelMesh?: boolean; noLod?: boolean; lodBase?: BufferGeometry; lodLevel?: number } & Record<string, unknown>
}

export class ModelLods {
  /** This frame: model meshes that have versions, those drawn simpler, triangles not drawn because of it, and version changes. */
  readonly stats = { meshes: 0, simpler: 0, saved: 0, switches: 0 }

  /** Before drawing: each visible model mesh takes the version its size on screen calls for. */
  update(meshes: readonly Mesh[], camera: Camera, viewHeight: number, quality: Quality): void {
    const stats = this.stats
    stats.meshes = 0
    stats.simpler = 0
    stats.saved = 0
    stats.switches = 0
    if (!(viewHeight > 0)) return
    const { perUnit, flat } = pixelsPerUnit(camera, viewHeight)
    const threshold = LOD_PIXELS[quality]
    camera.getWorldPosition(_camera)
    for (const m of meshes) {
      const mesh = m as LodMesh
      const data = mesh.userData
      if (!data.modelMesh) continue
      const base = data.lodBase ?? mesh.geometry
      if (data.noLod || (mesh as { isSkinnedMesh?: boolean }).isSkinnedMesh || mesh.morphTargetInfluences?.length) {
        if (data.lodBase) restore(mesh)
        continue
      }
      const set = sets.get(base)
      if (set === undefined) {
        requestLods(base)
        continue
      }
      if (set === null) continue
      stats.meshes++
      const sphere = base.boundingSphere!
      const e = mesh.matrixWorld.elements
      const scale = Math.sqrt(Math.max(e[0]! * e[0]! + e[1]! * e[1]! + e[2]! * e[2]!, e[4]! * e[4]! + e[5]! * e[5]! + e[6]! * e[6]!, e[8]! * e[8]! + e[9]! * e[9]! + e[10]! * e[10]!))
      _center.copy(sphere.center).applyMatrix4(mesh.matrixWorld)
      // From the nearest point of its bounds: never coarser than the closest part needs.
      const distance = flat ? 1 : Math.max(0.05, _center.distanceTo(_camera) - sphere.radius * scale)
      const levels = set.levels
      const current = Math.min(data.lodLevel ?? 0, levels.length - 1)
      const pixels = levels.map((l) => errorPixels(l.error, scale, distance, perUnit))
      const level = pickLod(pixels, current, threshold)
      if (level !== current) stats.switches++
      data.lodLevel = level
      const geometry = levels[level]!.geometry
      if (mesh.geometry !== geometry) {
        data.lodBase = base
        mesh.geometry = geometry
      }
      if (level > 0) {
        stats.simpler++
        stats.saved += levels[0]!.triangles - levels[level]!.triangles
      }
    }
  }
}

/** Back to the original (LOD turned off for this model). */
function restore(mesh: LodMesh): void {
  mesh.geometry = mesh.userData.lodBase!
  delete mesh.userData.lodBase
  delete mesh.userData.lodLevel
}
