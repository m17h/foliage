/**
 * Time and motion on the effect stage (stage.ts), pure so they are unit
 * tested without a GPU:
 *
 *   - `Timeline`: the effect is simulated in fixed steps from its start with a
 *     fixed seed, so a moment looks the same however it is reached: played,
 *     slowed down or scrubbed to (going back starts over from the start);
 *   - `motionAt`: "Move it", where the effect is at a moment when it travels
 *     a line (back and forth) or a circle, or swings like a blade in a hand
 *     (`motionTurn`), to judge trails and per-meter spawning;
 *   - `stageMotionKind`: whether an effect only shows while it moves (a
 *     trail of its path, a blade's swing, parts that emit per meter);
 *   - the moments a contact sheet shows: across the effect, and more of them
 *     just after each burst (where the action is).
 */
import type { EffectDoc } from '@shared/effects/format'

/** Seconds of one simulation step on the stage (as smooth as a 60 Hz game). */
export const STAGE_STEP = 1 / 60

/**
 * An effect played from its start in fixed steps. `make` builds it fresh (the
 * same seed every time), `step` advances it by one step ending at `time`.
 */
export class Timeline<T> {
  sim: T
  private steps = 0
  private carry = 0

  constructor(
    private readonly make: () => T,
    private readonly stepFn: (sim: T, dt: number, time: number) => void,
    private readonly dispose: (sim: T) => void = () => {},
  ) {
    this.sim = make()
  }

  /** Seconds since the start, in whole steps. */
  get time(): number {
    return this.steps * STAGE_STEP
  }

  /** Starts over from the start. */
  restart(): void {
    this.dispose(this.sim)
    this.sim = this.make()
    this.steps = 0
    this.carry = 0
  }

  private stepOnce(): void {
    this.steps++
    this.stepFn(this.sim, STAGE_STEP, this.steps * STAGE_STEP)
  }

  /** Shows the moment `seconds` after the start: forward from here, or over from the start when it lies behind. */
  seek(seconds: number): void {
    const target = Math.max(0, Math.round(seconds / STAGE_STEP))
    if (target < this.steps) this.restart()
    while (this.steps < target) this.stepOnce()
    this.carry = 0
  }

  /** Plays `realSeconds` of wall time at `speed` (0.25 is four times slower); at most `maxSteps` steps at once. Returns the steps taken. */
  advance(realSeconds: number, speed = 1, maxSteps = 12): number {
    this.carry += Math.max(0, realSeconds) * speed
    let n = Math.floor(this.carry / STAGE_STEP + 1e-6)
    this.carry -= n * STAGE_STEP
    if (n > maxSteps) {
      n = maxSteps
      this.carry = 0
    }
    for (let i = 0; i < n; i++) this.stepOnce()
    return n
  }

  close(): void {
    this.dispose(this.sim)
  }
}

// --- moving the effect ("Move it") ---------------------------------------------------------------

export type MotionPath = 'line' | 'circle' | 'swing'

export interface StageMotion {
  path: MotionPath
  /** Meters per second (swing: of a point a meter from where it turns, so radians per second). */
  speed: number
  /** Line: its length; circle: its width (meters); swing: unused (it turns in place). */
  span: number
}

/** How far a swing sweeps: from raised behind to low in front, as a blade is swung (200°). */
const SWING_ARC = (200 * Math.PI) / 180

/** A swing fast enough to draw a blade's trail, a little slower than a real one so the sweep is seen (radians per second). */
export const SWING_SPEED = 14

/**
 * How far the effect is turned around its Z axis (radians) `time` seconds after the start when it swings:
 * raised (+100°), a beat held, a fast sweep down through the front, held, then the sweep back (a backhand).
 * It turns in the picture's plane, so 2D shows it as 3D does. 0 for the other paths.
 */
export function motionTurn(motion: StageMotion | null, time: number): number {
  if (!motion || motion.path !== 'swing' || motion.speed <= 0) return 0
  const sweep = SWING_ARC / motion.speed
  const hold = Math.max(0.25, sweep * 1.2)
  const t = Math.max(0, time) % (2 * (sweep + hold))
  const ease = (k: number) => k * k * (3 - 2 * k)
  const half = SWING_ARC / 2
  if (t < hold / 2) return half
  if (t < hold / 2 + sweep) return half - SWING_ARC * ease((t - hold / 2) / sweep)
  if (t < hold * 1.5 + sweep) return -half
  if (t < hold * 1.5 + 2 * sweep) return -half + SWING_ARC * ease((t - hold * 1.5 - sweep) / sweep)
  return half
}

/** The object's world matrix (column-major, as three's Matrix4.elements) at `time` on the path: moved and turned, raised by `lift`. */
export function motionMatrix(motion: StageMotion | null, time: number, flat: boolean, lift = 0): number[] {
  const [x, y, z] = motionAt(motion, time, flat)
  const a = motionTurn(motion, time)
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, x, y + lift, z, 1]
}

/**
 * Whether the effect only shows while it moves, and how to move it to show it: `swing` for a blade (a trail
 * from the hand to an edge), `line` for a trail of its path or parts that emit only per meter travelled
 * (a fireball's trail, speed lines); null when it shows standing still.
 */
export function stageMotionKind(doc: EffectDoc): 'swing' | 'line' | null {
  if (doc.emitters.some((e) => e.ribbon?.edge)) return 'swing'
  const chained = new Set(doc.emitters.flatMap((e) => e.subEmitters.map((s) => s.emitter)))
  const perMeterOnly = doc.emitters.some((e) => !e.ribbon && !e.beam && !chained.has(e.name) && e.ratePerMeter > 0 && e.rate === 0 && e.bursts.length === 0)
  return doc.emitters.some((e) => e.ribbon) || perMeterOnly ? 'line' : null
}

/** A path sized for the effect: a few times its size, at least 2 m and at most 12 m. */
export function motionSpan(extent: number): number {
  return Math.min(12, Math.max(2, extent * 2.5))
}

/**
 * Where the effect is `time` seconds after the start. A line runs along X,
 * back and forth through the middle; a circle goes round the middle, flat on
 * the ground in 3D (`flat`), standing up in front of the camera in 2D (it
 * starts at its bottom, on the ground).
 */
export function motionAt(motion: StageMotion | null, time: number, flat: boolean): [number, number, number] {
  if (!motion || motion.speed <= 0 || motion.path === 'swing') return [0, 0, 0]
  const span = Math.max(0.1, motion.span)
  const travel = motion.speed * Math.max(0, time)
  if (motion.path === 'line') {
    const phase = travel % (2 * span)
    const x = phase <= span ? -span / 2 + phase : span / 2 - (phase - span)
    return [x, 0, 0]
  }
  const r = span / 2
  const angle = travel / r
  return flat ? [r * Math.sin(angle), 0, r * Math.cos(angle)] : [r * Math.sin(angle), r * (1 - Math.cos(angle)), 0]
}

/** How far the path reaches from the middle (to frame it). */
export function motionReach(motion: StageMotion | null): number {
  return motion && motion.speed > 0 && motion.path !== 'swing' ? motion.span / 2 : 0
}

// --- the moments a contact sheet shows ------------------------------------------------------------

/** Longest particle life in the effect (seconds): a beam never outlives a one-shot, a trail lasts its length. */
export function longestLife(doc: EffectDoc): number {
  let life = 0
  for (const e of doc.emitters) {
    let own = typeof e.lifetime === 'number' ? e.lifetime : Math.max(...e.lifetime)
    if (e.ribbon) own = e.ribbon.length
    else if (e.beam && !doc.loop) own = Math.min(own, Math.max(0, doc.duration - e.delay) + 0.15)
    life = Math.max(life, own)
  }
  return life
}

/** Moments across one cycle (or the whole of a one-shot). */
export function defaultTimes(doc: EffectDoc, count = 6): number[] {
  const life = longestLife(doc)
  const span = doc.loop ? Math.max(doc.duration, Math.min(6, life)) * (doc.prewarm ? 1 : 1.4) : Math.min(doc.duration, life + 0.6)
  const start = doc.loop ? 0.15 : 0.04
  return Array.from({ length: count }, (_, i) => Math.round((start + (span - start) * (i / (count - 1)) ** 1.3) * 100) / 100)
}

/** When the bursts of the effect's first cycle fire (parts started by chains not counted). */
export function burstTimes(doc: EffectDoc): number[] {
  const chained = new Set(doc.emitters.flatMap((e) => e.subEmitters.map((s) => s.emitter)))
  const out: number[] = []
  for (const e of doc.emitters) {
    if (chained.has(e.name)) continue
    for (const b of e.bursts) for (let c = 0; c < Math.min(b.cycles, 3); c++) out.push(Math.round((b.time + c * b.interval) * 1000) / 1000)
  }
  return [...new Set(out)].filter((t) => t < doc.duration).sort((a, b) => a - b)
}

/**
 * The moments of a contact sheet: `defaultTimes`, plus three just after each
 * burst (the flash, the spread, the fall) so fast impacts are seen, merged
 * where they are closer than 0.04 s; at most `max`, with at least four of the moments across.
 */
export function sheetTimes(doc: EffectDoc, max = 10): number[] {
  const base = defaultTimes(doc)
  const last = base[base.length - 1] ?? doc.duration
  const extra: number[] = []
  for (const t of burstTimes(doc).slice(0, 3)) for (const d of [0.03, 0.12, 0.3]) if (t + d <= last + 0.3) extra.push(Math.round((t + d) * 100) / 100)
  const merged: number[] = []
  const add = (t: number) => {
    if (merged.length < max && !merged.some((m) => Math.abs(m - t) < 0.04)) merged.push(t)
  }
  for (const t of extra.slice(0, Math.max(0, max - 4))) add(t)
  for (const t of base) add(t)
  return merged.sort((a, b) => a - b)
}

/** Seconds a moving thumbnail's strip of frames plays: a loop's cycle (1.2-3 s), a one-shot until it is gone (1-2.5 s). */
export function stripSeconds(doc: EffectDoc): number {
  const life = longestLife(doc)
  return doc.loop ? Math.max(1.2, Math.min(3, doc.duration)) : Math.min(2.5, Math.max(1, life + 0.4))
}

/**
 * The moments of a moving thumbnail's frames when they are not found by playing it (stage.ts
 * `stripPlan` plays one-shots to find their active part): a loop's cycle, warmed up, evenly (the
 * strip repeats seamlessly); a one-shot from just after it fires, more frames early.
 */
export function stripTimes(doc: EffectDoc, frames: number): number[] {
  const seconds = stripSeconds(doc)
  const life = longestLife(doc)
  const start = doc.loop ? Math.min(6, Math.max(doc.duration * 2, life)) : 0.05
  return Array.from({ length: frames }, (_, i) => {
    const k = i / frames
    return doc.loop ? start + seconds * k : start + seconds * k * k
  })
}

/** What a moving thumbnail shows: the moments of its frames and how long the strip plays. */
export interface StripPlan {
  times: number[]
  seconds: number
}

/** Frames across a one-shot's active part (`start` to `end` seconds), eased toward the start; played over at least 0.9 s. */
export function activeStripPlan(start: number, end: number, frames: number): StripPlan {
  const n = Math.max(1, frames)
  const out = Array.from({ length: n }, (_, i) => start + (end - start) * (n === 1 ? 0 : (i / (n - 1)) ** 1.35))
  return { times: out, seconds: Math.min(2.5, Math.max(0.9, (end - start) * 1.1 + 0.2)) }
}

