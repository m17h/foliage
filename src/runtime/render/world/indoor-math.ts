/**
 * Pure numbers behind indoor light (environment.indoor, render/world/indoor.ts):
 * which meshes count as cover, the region the cover map spans, when it must be
 * drawn again, the uniforms a setting becomes, the openness volume's layout,
 * and a CPU copy of the GPU's "how open is the sky here" estimate (tests
 * check rooms, open sides and open ground with it). No rendering here.
 */
import type { Indoor, Quality } from '@shared/look/schema'

/** Cover map size per quality (texels on a side). */
export const COVER_RESOLUTION: Record<Quality, number> = { low: 256, medium: 512, high: 512 }
/** Openness volume: cells on a horizontal side per quality. */
export const VOLUME_RESOLUTION: Record<Quality, number> = { low: 128, medium: 192, high: 256 }
/** Openness volume: target layer spacing (m) and layer count limits. */
export const LAYER_SPACING = 0.4
export const MIN_LAYERS = 4
export const MAX_LAYERS = 48
/** Largest square the cover map spans (m); bigger worlds get a window around the camera. */
export const MAX_COVER_SIZE = 192
/** Smallest span (m): a single hut still gets cells of a few centimeters, not less. */
export const MIN_COVER_SIZE = 16
/** Horizontal reach of the side rays' samples (m), and how steeply those rays rise (tan of ~35°). */
export const SIDE_REACH: readonly number[] = [0.8, 1.8, 3.5]
export const SIDE_RISE = 0.7
/** Ray directions within each quadrant (radians around its axis). */
export const QUADRANT_SPREAD: readonly number[] = [-0.52, 0, 0.52]
/** Share of the estimate from straight overhead (the rest from the sides). */
export const UP_SHARE = 0.45
/** Bounce: falloff softness as a share of the light's range, and its overall scale. */
export const BOUNCE_SOFT = 0.45
export const BOUNCE_SCALE = 0.55

/** What a scene's setting (null: off) gives the shader: x on (0/1), y sky share under cover, z bounce gain. */
export function indoorValues(indoor: Indoor | null | undefined): [number, number, number, number] {
  if (!indoor) return [0, 1, 0, 0]
  return [1, clamp01(indoor.sky), Math.max(0, indoor.bounce) * BOUNCE_SCALE, 0]
}

export interface MeshLike {
  isMesh?: boolean
  isSkinnedMesh?: boolean
  castShadow: boolean
  customDepthMaterial?: unknown
  userData: Record<string, unknown>
  material: MaterialLike | MaterialLike[]
}
interface MaterialLike {
  transparent?: boolean
  opacity?: number
  alphaTest?: number
  visible?: boolean
}

/**
 * Does a (visible) mesh keep the sky out? Solid things that cast shadows:
 * not characters (skinned), see-through or cut-out materials (glass, water,
 * leaves), helpers, or meshes drawn by rules of their own (terrain chunks
 * and scatter with custom depth materials; the terrain is never above
 * anything). `userData.indoorCover` true/false overrides.
 */
export function isCoverMesh(mesh: MeshLike): boolean {
  const own = mesh.userData.indoorCover
  if (own === false) return false
  if (!mesh.isMesh || mesh.isSkinnedMesh) return false
  if (own === true) return true
  if (!mesh.castShadow || mesh.customDepthMaterial) return false
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
  return materials.some((m) => m && m.visible !== false && !m.transparent && (m.opacity ?? 1) >= 0.99 && !(m.alphaTest && m.alphaTest > 0))
}

export interface CoverRegion {
  /** Corner (smallest x and z) and side of the square, meters. */
  minX: number
  minZ: number
  size: number
  /** Height range of the cover (m), with a margin. */
  minY: number
  maxY: number
  /** Cover map texels on a side. */
  resolution: number
  /** Openness volume cells: on a horizontal side, and layers. */
  cells: number
  layers: number
  /** True when the region is a window around the camera (the world is bigger). */
  follows: boolean
}

export interface Bounds {
  min: [number, number, number]
  max: [number, number, number]
}

/**
 * The square the cover map spans: all cover when it fits in MAX_COVER_SIZE,
 * else a window centered near the camera, snapped to a quarter of its size so
 * small camera moves keep it.
 */
export function coverRegion(bounds: Bounds | null, camera: readonly [number, number, number], quality: Quality): CoverRegion | null {
  if (!bounds || !(bounds.max[0] >= bounds.min[0]) || !(bounds.max[2] >= bounds.min[2]) || !(bounds.max[1] >= bounds.min[1])) return null
  const minY = bounds.min[1] - 0.5
  const maxY = bounds.max[1] + 0.5
  const layers = Math.max(MIN_LAYERS, Math.min(MAX_LAYERS, Math.ceil((maxY - minY) / LAYER_SPACING)))
  const base = { minY, maxY, resolution: COVER_RESOLUTION[quality], cells: VOLUME_RESOLUTION[quality], layers }
  const w = bounds.max[0] - bounds.min[0]
  const d = bounds.max[2] - bounds.min[2]
  // A margin so side rays just outside the cover still read the ground.
  const span = Math.max(w, d) + 2 * SIDE_REACH[SIDE_REACH.length - 1]!
  if (span <= MAX_COVER_SIZE) {
    const size = Math.max(MIN_COVER_SIZE, span)
    const cx = (bounds.min[0] + bounds.max[0]) / 2
    const cz = (bounds.min[2] + bounds.max[2]) / 2
    return { minX: cx - size / 2, minZ: cz - size / 2, size, ...base, follows: false }
  }
  const size = MAX_COVER_SIZE
  const step = size / 4
  const cx = Math.round(camera[0] / step) * step
  const cz = Math.round(camera[2] / step) * step
  return { minX: cx - size / 2, minZ: cz - size / 2, size, ...base, follows: true }
}

/** A following region must move when the camera nears its edge (stays put while it is within the middle half). */
export function regionStale(region: CoverRegion, camera: readonly [number, number, number]): boolean {
  if (!region.follows) return false
  const cx = region.minX + region.size / 2
  const cz = region.minZ + region.size / 2
  return Math.abs(camera[0] - cx) > region.size / 4 || Math.abs(camera[2] - cz) > region.size / 4
}

/** The cover map's texture coordinates of a world point (it is drawn looking down with -z up: v grows toward -z). */
export function coverUv(region: Pick<CoverRegion, 'minX' | 'minZ' | 'size'>, x: number, z: number): [number, number] {
  return [(x - region.minX) / region.size, 1 - (z - region.minZ) / region.size]
}

/** The openness volume's texture coordinates of a world point (s along x, t along z, r up). */
export function volumeUvw(region: Pick<CoverRegion, 'minX' | 'minZ' | 'size' | 'minY' | 'maxY'>, x: number, y: number, z: number): [number, number, number] {
  return [(x - region.minX) / region.size, (z - region.minZ) / region.size, (y - region.minY) / (region.maxY - region.minY)]
}

/** Height of the cover at a point: the highest cover there, or -Infinity outside the map or where there is none. */
export type HeightAt = (x: number, z: number) => number

const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/** Quadrant axes: +x, -x, +z, -z (the volume's four channels). */
export const QUADRANTS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]]

/**
 * How open the sky is from a point, per quadrant (+x, -x, +z, -z), as the
 * volume stores it: straight up (shared), then rays rising at ~35° in three
 * directions within each quadrant, each blocked when cover at any of its
 * samples stands higher than the ray where that step began. 0 under a closed roof, 1 in the open.
 */
export function quadrantOpenness(heightAt: HeightAt, x: number, y: number, z: number): [number, number, number, number] {
  const up = smooth(-0.15, 0.15, y + 0.08 - heightAt(x, z))
  const out: [number, number, number, number] = [0, 0, 0, 0]
  QUADRANTS.forEach(([ax, az], q) => {
    const base = Math.atan2(az, ax)
    let side = 0
    for (const spread of QUADRANT_SPREAD) {
      const dx = Math.cos(base + spread)
      const dz = Math.sin(base + spread)
      let open = 1
      // Each sample against the ray's height where the step began: a ray starting under a roof never hops over it.
      let before = 0
      for (const reach of SIDE_REACH) {
        open = Math.min(open, smooth(-0.2, 0.2, y + before * SIDE_RISE - heightAt(x + dx * reach, z + dz * reach)))
        before = reach
      }
      side += open
    }
    out[q] = UP_SHARE * up + (1 - UP_SHARE) * (side / QUADRANT_SPREAD.length)
  })
  return out
}

/** Weights of the four quadrants for a surface facing `n`: the side it faces counts most. */
export function quadrantWeights(n: readonly [number, number, number]): [number, number, number, number] {
  return [0.35 + 0.65 * Math.max(0, n[0]), 0.35 + 0.65 * Math.max(0, -n[0]), 0.35 + 0.65 * Math.max(0, n[2]), 0.35 + 0.65 * Math.max(0, -n[2])]
}

/** How far a surface point is moved off its surface before reading the volume (m), for a cell size. */
export function lookupPush(cell: number): number {
  return cell * 1.5 + 0.05
}

/**
 * How open the sky is at a surface point (0 under a closed roof .. 1 in the
 * open), as a pixel reads it: moved off the surface along its normal, the
 * quadrants weighted toward the side it faces. `cell` is the volume's cell size (m).
 */
export function skyOpenness(heightAt: HeightAt, p: readonly [number, number, number], n: readonly [number, number, number], cell: number): number {
  const push = lookupPush(cell)
  const c = quadrantOpenness(heightAt, p[0] + n[0] * push, p[1] + n[1] * push, p[2] + n[2] * push)
  const w = quadrantWeights(n)
  return (c[0] * w[0] + c[1] * w[1] + c[2] * w[2] + c[3] * w[3]) / (w[0] + w[1] + w[2] + w[3])
}

/** Share of the sky's light at a point with openness `open` (the shader's mix). */
export function skyShare(open: number, sky: number): number {
  return sky + (1 - sky) * clamp01(open)
}

/** Soft bounce of one point light at distance `d` (irradiance per unit of the light's color x intensity). */
export function bounceFalloff(d: number, range: number): number {
  const r = range > 0 ? range : 10
  const s = BOUNCE_SOFT * r
  return (1 - smooth(r * 0.75, r * 1.5, d)) / (d * d + s * s)
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}
