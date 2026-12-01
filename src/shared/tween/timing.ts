/**
 * Timing of a tween or a group of them: where one play is at a given time,
 * with a delay, repeats and yoyo (ping-pong). Pure, so the runtime's tweens,
 * the editor's previews and sequences all agree on "the value at time t".
 *
 * Times are in seconds from when the tween was started. One play lasts
 * `duration`; `repeat` more plays follow (Infinity: forever); with `yoyo`
 * every other play runs backward. Ends are inclusive: exactly at the end of
 * a play the playhead shows that play's end, not the next one's start, so a
 * tween stopped right there rests on its end values.
 */
import { easeFunction, type EaseFunction, type EaseName } from './ease'

export interface PlaySpec {
  /** Seconds of one play (0: jumps to the end). */
  duration: number
  /** Seconds before the first play. Default 0. */
  delay?: number
  /** Extra plays after the first (Infinity: forever). Default 0. */
  repeat?: number
  /** Every other play runs backward (there and back). Default false. */
  yoyo?: boolean
}

export interface Playhead {
  /** Time inside the current play (0..duration); negative while waiting for the delay. */
  time: number
  /** Which play (0 = the first). */
  iteration: number
  /** This play runs backward (yoyo). */
  reversed: boolean
}

/** Plays in total (repeat + 1; Infinity for forever). Tolerates odd input (negatives, NaN). */
export function playCount(repeat: number | undefined): number {
  if (repeat === undefined || !(repeat > 0)) return 1
  return repeat === Infinity ? Infinity : Math.floor(repeat) + 1
}

/** Seconds from the start to the end of the last play (Infinity when it repeats forever). */
export function totalTime(spec: PlaySpec): number {
  const delay = Math.max(0, spec.delay ?? 0)
  const d = Math.max(0, spec.duration)
  if (d === 0) return delay
  return delay + d * playCount(spec.repeat)
}

/** Where the playhead is at `t` seconds. Writes into `out` when given (no allocation). */
export function playheadAt(spec: PlaySpec, t: number, out: Playhead = { time: 0, iteration: 0, reversed: false }): Playhead {
  const local = t - Math.max(0, spec.delay ?? 0)
  const d = Math.max(0, spec.duration)
  const count = playCount(spec.repeat)
  if (d === Infinity) {
    // A play that never ends (a group holding a tween that repeats forever).
    out.time = local
    out.iteration = 0
    out.reversed = false
    return out
  }
  if (local <= 0 || d === 0) {
    // Waiting (negative), at the very start, or a play of no length (at its end once started).
    out.time = local <= 0 ? local : 0
    out.iteration = local <= 0 || d > 0 ? 0 : count === Infinity ? 0 : count - 1
    out.reversed = false
    if (d === 0 && local > 0 && spec.yoyo && out.iteration % 2 === 1) out.reversed = true
    return out
  }
  let iteration: number
  let inner: number
  if (local >= d * count) {
    iteration = count - 1
    inner = d
  } else {
    iteration = Math.ceil(local / d) - 1
    inner = local - iteration * d
    // Floating point: keep inside (0, d].
    if (inner > d) inner = d
  }
  const reversed = !!spec.yoyo && iteration % 2 === 1
  out.time = reversed ? d - inner : inner
  out.iteration = iteration
  out.reversed = reversed
  return out
}

/**
 * How far along one play is at `t` (0..1, before easing): 0 before the start,
 * 1 at the end of a forward play, back to 0 at the end of a yoyo's return.
 */
export function progressAt(spec: PlaySpec, t: number): number {
  const head = playheadAt(spec, t)
  if (head.time < 0) return 0
  const d = Math.max(0, spec.duration)
  if (d === 0) return head.reversed ? 0 : 1
  return Math.min(1, Math.max(0, head.time / d))
}

/** Eased amount at `t`: what a tween from `a` to `b` shows is `a + (b - a) * amount`. */
export function amountAt(spec: PlaySpec & { ease?: EaseName | string | EaseFunction }, t: number): number {
  const fn = easeFunction(spec.ease) ?? easeFunction('linear')!
  return fn(progressAt(spec, t))
}

/** A number tween's value at `t` (the pure "value at time t"). */
export function valueAt(spec: PlaySpec & { ease?: EaseName | string | EaseFunction }, from: number, to: number, t: number): number {
  return from + (to - from) * amountAt(spec, t)
}
