/**
 * The surface of side-view water: a row of spring columns (classic 2D water).
 * Each column bobs on a spring and pulls on its neighbours, so a push spreads
 * out as two waves that bounce off the ends and settle. Small idle waves from
 * the scene's wind are a pure function of x and time on top (the same here
 * and in the water shader), so still water costs nothing.
 *
 * Units are meters; x runs along the surface from its left end. Pure and unit
 * tested; the runtime steps it in Play and draws it (runtime/water).
 */

/** Columns per meter (8: two art pixels apart at 16 pixels per meter). */
export const COLUMNS_PER_METER = 8
/** Highest a wave can rise or sink (m); water geometry reaches this far above the surface. */
export const MAX_WAVE = 0.45
/** Step of the simulation (s): small steps keep it stable whatever the frame rate. */
const STEP = 1 / 120
/** Most steps per update (a long hitch does not freeze the game catching up). */
const MAX_STEPS = 12

export interface WaveTuning {
  /** How fast waves travel (m/s). */
  speed: number
  /** Pull of each column back to rest (1/s²). */
  tension: number
  /** How quickly waves die down (1/s). */
  damping: number
}

/** The springs for a "waves" setting (0 still .. 1 lively): lively water carries waves further. */
export function waveTuning(waves: number): WaveTuning {
  const w = Math.min(1, Math.max(0, waves))
  return { speed: 2.0 + 1.4 * w, tension: 30 + 30 * w, damping: 2.8 - 1.6 * w }
}

/** Idle waves from the wind at x (m) and time t (s): `wind` 0..1, `toward` -1..1 (its sideways direction), `waves` the setting. */
export function idleWave(x: number, t: number, wind: number, toward: number, waves: number): number {
  const amp = idleAmplitude(wind, waves)
  if (amp <= 0) return 0
  const s = toward >= 0 ? 1 : -1
  return amp * (0.6 * Math.sin(1.7 * x - s * 2.1 * t) + 0.4 * Math.sin(3.1 * x - s * 3.3 * t + 1.3))
}

/** How high idle waves rise (m) for a wind and a waves setting. */
export function idleAmplitude(wind: number, waves: number): number {
  const w = Math.min(1, Math.max(0, waves))
  if (w <= 0) return 0
  return (0.012 + 0.07 * Math.min(1, Math.max(0, wind))) * (0.25 + w)
}

export class WaveColumns {
  readonly h: Float32Array
  readonly v: Float32Array
  /** Meters between columns. */
  readonly spacing: number
  private tuning: WaveTuning
  private leftover = 0
  /** Nothing moves (stepping is skipped until the next push). */
  settled = true

  constructor(
    readonly length: number,
    waves: number,
  ) {
    const count = Math.max(2, Math.round(length * COLUMNS_PER_METER) + 1)
    this.h = new Float32Array(count)
    this.v = new Float32Array(count)
    this.spacing = length / (count - 1)
    this.tuning = waveTuning(waves)
  }

  get count(): number {
    return this.h.length
  }

  setWaves(waves: number): void {
    this.tuning = waveTuning(waves)
  }

  /**
   * Pushes the surface at x (m from the left end): `velocity` m/s (negative pushes it down, as
   * something falling in does), spread over `radius` m with a smooth edge.
   */
  push(x: number, velocity: number, radius = 0.4): void {
    if (!Number.isFinite(x) || !Number.isFinite(velocity) || velocity === 0) return
    const r = Math.max(this.spacing, radius)
    const i0 = Math.max(0, Math.floor((x - r) / this.spacing))
    const i1 = Math.min(this.count - 1, Math.ceil((x + r) / this.spacing))
    const limit = 8
    const dv = Math.max(-limit, Math.min(limit, velocity))
    for (let i = i0; i <= i1; i++) {
      const d = Math.abs(i * this.spacing - x) / r
      if (d >= 1) continue
      this.v[i]! += dv * (0.5 + 0.5 * Math.cos(d * Math.PI))
    }
    this.settled = false
  }

  /** Steps the springs by `dt` seconds (fixed small steps). */
  step(dt: number): void {
    if (this.settled || !(dt > 0)) return
    this.leftover = Math.min(this.leftover + dt, STEP * MAX_STEPS)
    const { speed, tension, damping } = this.tuning
    const h = this.h
    const v = this.v
    const n = this.count
    const c2 = (speed * speed) / (this.spacing * this.spacing)
    while (this.leftover >= STEP) {
      this.leftover -= STEP
      // Velocities from the neighbours' pull (ends reflect), then heights.
      for (let i = 0; i < n; i++) {
        const left = h[i > 0 ? i - 1 : 0]!
        const right = h[i < n - 1 ? i + 1 : n - 1]!
        const a = c2 * (left + right - 2 * h[i]!) - tension * h[i]! - damping * v[i]!
        v[i]! += a * STEP
      }
      for (let i = 0; i < n; i++) {
        const next = h[i]! + v[i]! * STEP
        h[i] = next > MAX_WAVE ? MAX_WAVE : next < -MAX_WAVE ? -MAX_WAVE : next
      }
    }
    let most = 0
    for (let i = 0; i < n; i++) most = Math.max(most, Math.abs(h[i]!), Math.abs(v[i]!) * 0.1)
    if (most < 0.0015) {
      h.fill(0)
      v.fill(0)
      this.settled = true
      this.leftover = 0
    }
  }

  /** Height of the surface at x (m from the left end), between columns. */
  heightAt(x: number): number {
    const f = x / this.spacing
    if (!(f > 0)) return this.h[0]!
    if (f >= this.count - 1) return this.h[this.count - 1]!
    const i = Math.floor(f)
    const t = f - i
    return this.h[i]! * (1 - t) + this.h[i + 1]! * t
  }

  /** Back to still water. */
  reset(): void {
    this.h.fill(0)
    this.v.fill(0)
    this.settled = true
    this.leftover = 0
  }
}
