/**
 * Blend spaces: weights of clips from a parameter, pure math.
 *
 *   1D, by speed: idle (0) → walk (1.0 m/s) → run (5.5) → sprint (8.5).
 *   2D, by movement direction and speed (strafing): each clip has a
 *   direction (forward, left, back, right...) and a speed; the two
 *   directions on either side of the movement are blended by angle, each
 *   by speed, and clips at speed 0 (idle) are shared.
 *
 * Weights are written into a caller's array (no allocation) and sum to 1.
 */

export interface BlendPoint1D {
  /** Where the clip sits on the axis (e.g. its ground speed). */
  at: number
}

/** Weights for `x` along points sorted by `at` (ascending). Outside the range the nearest end gets everything. */
export function weights1D(points: readonly BlendPoint1D[], x: number, out: Float32Array | number[]): void {
  const n = points.length
  for (let i = 0; i < n; i++) out[i] = 0
  if (n === 0) return
  if (n === 1 || !(x > points[0]!.at)) {
    out[0] = 1
    return
  }
  if (x >= points[n - 1]!.at) {
    out[n - 1] = 1
    return
  }
  for (let i = 0; i < n - 1; i++) {
    const a = points[i]!.at
    const b = points[i + 1]!.at
    if (x >= a && x <= b) {
      const t = b > a ? (x - a) / (b - a) : 0
      out[i] = 1 - t
      out[i + 1] = t
      return
    }
  }
}

export interface BlendPoint2D {
  /** Movement the clip shows: forward (+) and right (+), in the same units as the input (m/s). Idle: 0, 0. */
  forward: number
  right: number
}

const TAU = Math.PI * 2
const wrap = (a: number) => ((a % TAU) + TAU) % TAU

/**
 * Weights for a movement (forward, right) over directional clips. Clips are
 * grouped by direction (within 10°); each group is a 1D space by speed that
 * starts at the shared still clips.
 */
export class BlendSpace2D {
  /** Directions (radians, 0 forward, π/2 right) with their clips sorted by speed. */
  private readonly groups: { angle: number; clips: number[]; speeds: number[] }[] = []
  private readonly still: number[] = []
  private readonly scratch: Float32Array

  constructor(readonly points: readonly BlendPoint2D[]) {
    points.forEach((p, i) => {
      const speed = Math.hypot(p.forward, p.right)
      if (speed < 1e-3) {
        this.still.push(i)
        return
      }
      const angle = wrap(Math.atan2(p.right, p.forward))
      let g = this.groups.find((x) => Math.abs(Math.atan2(Math.sin(x.angle - angle), Math.cos(x.angle - angle))) < (10 * Math.PI) / 180)
      if (!g) {
        g = { angle, clips: [], speeds: [] }
        this.groups.push(g)
      }
      g.clips.push(i)
      g.speeds.push(speed)
    })
    for (const g of this.groups) {
      const order = g.clips.map((_, k) => k).sort((a, b) => g.speeds[a]! - g.speeds[b]!)
      g.clips = order.map((k) => g.clips[k]!)
      g.speeds = order.map((k) => g.speeds[k]!)
    }
    this.groups.sort((a, b) => a.angle - b.angle)
    this.scratch = new Float32Array(points.length + 1)
  }

  /** Directions covered, in radians (0 forward, π/2 right, π back, 3π/2 left). */
  get directions(): number[] {
    return this.groups.map((g) => g.angle)
  }

  weights(forward: number, right: number, out: Float32Array | number[]): void {
    const n = this.points.length
    for (let i = 0; i < n; i++) out[i] = 0
    if (n === 0) return
    const speed = Math.hypot(forward, right)
    const groups = this.groups
    if (groups.length === 0 || speed < 1e-4) {
      const s = this.still.length ? this.still : [0]
      for (const i of s) out[i] = 1 / s.length
      return
    }
    const angle = wrap(Math.atan2(right, forward))
    // Neighbours: the groups just before and after the angle (wrapping); one group covers everything.
    let a = groups.length - 1
    for (let i = 0; i < groups.length; i++) if (groups[i]!.angle <= angle) a = i
    const b = (a + 1) % groups.length
    let t = 0
    if (a !== b) {
      const ga = groups[a]!.angle
      const span = wrap(groups[b]!.angle - ga) || TAU
      // Gaps wider than 180° (e.g. only forward and left): clamp to the nearest instead of sweeping through the back.
      const into = wrap(angle - ga)
      t = span > Math.PI + 1e-6 ? (into < span / 2 ? 0 : 1) : Math.min(1, into / span)
    }
    this.addGroup(groups[a]!, speed, 1 - t, out)
    if (a !== b && t > 0) this.addGroup(groups[b]!, speed, t, out)
  }

  private addGroup(g: { clips: number[]; speeds: number[] }, speed: number, scale: number, out: Float32Array | number[]): void {
    if (scale <= 0) return
    const pts = this.scratch
    // Axis: still (0) then the group's speeds.
    const still = this.still.length > 0
    const axis: BlendPoint1D[] = AXIS
    axis.length = g.clips.length + (still ? 1 : 0)
    let k = 0
    if (still) {
      axis[k] = point(k, 0)
      k++
    }
    for (let i = 0; i < g.speeds.length; i++, k++) axis[k] = point(k, g.speeds[i]!)
    weights1D(axis, speed, pts)
    k = 0
    if (still) {
      const w = (pts[k++]! * scale) / this.still.length
      for (const i of this.still) out[i] = (out[i] as number) + w
    }
    for (let i = 0; i < g.clips.length; i++) out[g.clips[i]!] = (out[g.clips[i]!] as number) + pts[k++]! * scale
  }
}

// Reused axis points (no allocation per call).
const AXIS: BlendPoint1D[] = []
const POOL: BlendPoint1D[] = []
function point(slot: number, at: number): BlendPoint1D {
  const p = (POOL[slot] ??= { at: 0 })
  p.at = at
  return p
}

/** A clip on a gait axis: its ground speed (0 for standing) and cycle length. */
export interface GaitPoint {
  /** Ground speed at playback rate 1 (0: standing still). */
  at: number
  /** Seconds per cycle. */
  duration: number
}

export interface GaitOptions {
  /** Slowest and fastest a gait plays before the next one takes over. Default 0.6 and 1.5. */
  minRate?: number
  maxRate?: number
  /** Half width of the blend between two gaits, as a share of the speed where they meet. Default 0.15. */
  band?: number
}

/**
 * Weights and playback rate for moving at `speed` over gaits sorted by speed
 * (standing first, at 0): one gait plays alone, faster or slower, as long as
 * its rate stays within [minRate, maxRate], so its planted feet keep up with
 * the ground; two gaits blend only in a narrow band where they meet (blends of
 * strides of different lengths slide), at the rate their synchronized cycle
 * needs. Below the slowest gait's slowest rate it blends with standing
 * (shorter steps at that rate). Writes `out`; returns the playback rate for
 * the stack's synchronized blend.
 */
export function gaitBlend(points: readonly GaitPoint[], speed: number, out: Float32Array | number[], options: GaitOptions = {}): number {
  const n = points.length
  for (let i = 0; i < n; i++) out[i] = 0
  if (n === 0) return 1
  const minRate = options.minRate ?? 0.6
  const maxRate = options.maxRate ?? 1.5
  const bandShare = options.band ?? 0.15
  const v = speed > 0 ? speed : 0
  const first = points[0]!
  if (v === 0 || (n === 1 && first.at === 0)) {
    out[0] = 1
    return 1
  }
  const last = points[n - 1]!
  if (v >= last.at) {
    out[n - 1] = 1
    return last.at > 0 ? v / last.at : 1
  }
  for (let i = 0; i < n - 1; i++) {
    const a = points[i]!
    const b = points[i + 1]!
    if (v > b.at) continue
    if (v < a.at) {
      // Slower than the first gait and nothing to stand with: it plays slower.
      out[i] = 1
      return a.at > 0 ? v / a.at : 1
    }
    if (a.at === 0) {
      const lo = b.at * minRate
      if (v >= lo) {
        out[i + 1] = 1
        return v / b.at
      }
      // Shorter steps: the gait at its slowest, blended toward standing.
      const t = v / lo
      out[i] = 1 - t
      out[i + 1] = t
      return syncRate(points, out, v)
    }
    const hi = a.at * maxRate
    const lo = b.at * minRate
    const meet = hi >= lo ? (hi + lo) / 2 : Math.sqrt(hi * lo)
    const half = hi >= lo ? Math.min((hi - lo) / 2, bandShare * meet) : bandShare * meet
    if (v <= meet - half) {
      out[i] = 1
      return v / a.at
    }
    if (v >= meet + half) {
      out[i + 1] = 1
      return v / b.at
    }
    const t = (v - (meet - half)) / (2 * half)
    out[i] = 1 - t
    out[i + 1] = t
    return syncRate(points, out, v)
  }
  out[n - 1] = 1
  return 1
}

/**
 * Playback rate at which a synchronized blend moves its planted feet at
 * `speed`: the shared cycle advances at the gaits' mean cycle rate (see the
 * stack), each clip moving its feet at its ground speed times its own time rate.
 */
function syncRate(points: readonly GaitPoint[], w: Float32Array | number[], speed: number): number {
  let gw = 0
  let cycles = 0
  let travel = 0
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!
    const wi = w[i] as number
    if (!(p.at > 0) || !(p.duration > 0) || wi <= 0) continue
    gw += wi
    cycles += wi / p.duration
    travel += wi * p.at * p.duration
  }
  if (gw <= 0 || travel <= 0) return 1
  return speed / ((cycles / gw) * travel)
}
