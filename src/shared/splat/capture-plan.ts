/**
 * Where to put the cameras that photograph content for a splat
 * (`from-mesh.ts`). Pure math: positions, targets and lenses; the editor turns
 * them into three.js cameras.
 *
 * - Around: a ring of views at three heights plus one from above, all far
 *   enough to see the whole box, so every outside surface is seen from
 *   several sides (needed for view-dependent colour and for no holes).
 * - Inside (big, flat content such as a terrain or a village): views at eye
 *   height on a grid over the ground, looking out in four directions, so the
 *   sides of things a player walks between are covered too.
 */
import type { SplatBounds } from './data'

export interface CameraSpec {
  position: [number, number, number]
  target: [number, number, number]
  /** Vertical field of view in degrees. */
  fov: number
  near: number
  far: number
  /** Why this view (shown in progress and in tests). */
  kind: 'around' | 'above' | 'inside'
}

export interface PlanOptions {
  /** Views around at each height: default 8, 8, 4. */
  ring?: [number, number, number]
  /** Heights in degrees above the horizon: default 12, 38, 64. */
  elevations?: [number, number, number]
  /** Field of view of the views around, degrees (default 40). */
  fov?: number
  /** Ground height under (x, z), for the views inside; null where there is nothing. */
  groundAt?: (x: number, z: number) => number | null
  /** Eye height above the ground for the views inside (default 1.7 m). */
  eye?: number
  /** Most grid points for the views inside per side (default 4). */
  insideGrid?: number
}

const DEG = Math.PI / 180

function centreOf(b: SplatBounds): [number, number, number] {
  return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]
}

function radiusOf(b: SplatBounds): number {
  return Math.max(0.05, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) / 2)
}

/** True when the content is much wider than tall (a terrain, a town): it gets views inside as well. */
export function isWideContent(b: SplatBounds): boolean {
  const w = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2])
  const h = b.max[1] - b.min[1]
  return w > 12 && w > 2.5 * h
}

/** Every camera for content in `bounds` (world metres, Y up). */
export function planCaptureViews(bounds: SplatBounds, options: PlanOptions = {}): CameraSpec[] {
  const c = centreOf(bounds)
  const r = radiusOf(bounds)
  const fov = options.fov ?? 40
  const ring = options.ring ?? [8, 8, 4]
  const elevations = options.elevations ?? [12, 38, 64]
  const distance = (r / Math.sin((fov / 2) * DEG)) * 1.04
  const near = Math.max(0.02, distance - r * 1.3)
  const far = distance + r * 1.3
  const out: CameraSpec[] = []
  for (let h = 0; h < 3; h++) {
    const n = ring[h]!
    const el = elevations[h]! * DEG
    // Rings start half a step apart so the heights don't line up.
    const offset = h % 2 === 1 ? Math.PI / n : 0
    for (let k = 0; k < n; k++) {
      const az = offset + (k / n) * Math.PI * 2
      out.push({
        position: [c[0] + Math.sin(az) * Math.cos(el) * distance, c[1] + Math.sin(el) * distance, c[2] + Math.cos(az) * Math.cos(el) * distance],
        target: c,
        fov,
        near,
        far,
        kind: 'around',
      })
    }
  }
  // Straight down, a hair off so "up" is defined.
  out.push({ position: [c[0], c[1] + distance, c[2] + distance * 1e-3], target: c, fov, near, far, kind: 'above' })
  if (options.groundAt && isWideContent(bounds)) out.push(...insideViews(bounds, options))
  return out
}

/** Eye-height views on a grid over the ground, four directions each. */
export function insideViews(bounds: SplatBounds, options: PlanOptions = {}): CameraSpec[] {
  const groundAt = options.groundAt
  if (!groundAt) return []
  const eye = options.eye ?? 1.7
  const w = bounds.max[0] - bounds.min[0], d = bounds.max[2] - bounds.min[2]
  const most = options.insideGrid ?? 4
  // About one point every 25 m, at most `most` per side.
  const nx = Math.max(1, Math.min(most, Math.round(w / 25)))
  const nz = Math.max(1, Math.min(most, Math.round(d / 25)))
  const reach = Math.hypot(w, d)
  const out: CameraSpec[] = []
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const x = bounds.min[0] + ((i + 0.5) / nx) * w
      const z = bounds.min[2] + ((j + 0.5) / nz) * d
      const g = groundAt(x, z)
      if (g === null || !Number.isFinite(g)) continue
      const y = g + eye
      for (let k = 0; k < 4; k++) {
        // Turned 45° from the axes, slightly down: streets, walls and the ground nearby.
        const az = (k / 4) * Math.PI * 2 + Math.PI / 4
        out.push({ position: [x, y, z], target: [x + Math.sin(az) * 10, y - 2.2, z + Math.cos(az) * 10], fov: 90, near: 0.1, far: reach, kind: 'inside' })
      }
    }
  }
  return out
}
