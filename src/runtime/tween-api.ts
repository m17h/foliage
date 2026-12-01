/**
 * Public types of tweens (`game.tween`, `game.chain`, `game.parallel`): smooth,
 * eased changes of any number, vector, rotation or color over time.
 */
import type { Color, ColorRepresentation, Euler, Quaternion, Vector2, Vector3, Vector4 } from 'three'
import type { EaseFunction, EaseName } from '@shared/tween/ease'

export type { EaseFunction, EaseName } from '@shared/tween/ease'

/** An easing curve: a name (`'backOut'`, `'sineInOut'`...) or your own function from 0..1 to 0..1. */
export type Ease = EaseName | EaseFunction

/** A number to tween to: a value, or relative to where it is when the tween starts (`'+=1'`, `'-=0.5'`, `'*=2'`). */
export type TweenNumber = number | `+=${number}` | `-=${number}` | `*=${number}`

type VectorLike = Vector2 | Vector3 | Vector4 | Euler

/**
 * What a value can be tweened to. Numbers take a number (or `'+=1'`);
 * vectors and Euler rotations take a vector, `[x, y, z]`, one number for
 * every axis (`scale: 1.2`), or only some axes (`{ y: 2 }`); quaternions take
 * a quaternion or an Euler (slerp, the short way round); colors take a
 * color, `'#ff8800'` or `0xff8800`; objects take their own properties.
 */
export type TweenTo<T> = T extends Color
  ? Color | ColorRepresentation | readonly [number, number, number]
  : T extends Quaternion
    ? Quaternion | Euler | readonly number[]
    : T extends VectorLike
      ? VectorLike | readonly number[] | TweenNumber | { x?: TweenNumber; y?: TweenNumber; z?: TweenNumber; w?: TweenNumber }
      : TweenProps<T>

/** Properties of an object to tween: `{ opacity: 0, position: { y: 2 } }`. */
export type TweenProps<T> = {
  [K in keyof T]?: T[K] extends (...args: any[]) => any
    ? never
    : T[K] extends number
      ? TweenNumber
      : T[K] extends string
        ? string | number
        : T[K] extends object
          ? TweenTo<T[K]>
          : never
}

export interface TweenOptions<T = any> {
  /** How long it takes, in seconds. Default 0.5. */
  seconds?: number
  /** The curve: `'smooth'` (default: slow start and end), `'linear'`, `'easeOut'`, `'backOut'` (overshoots a little: pops), `'elasticOut'`, `'bounceOut'`, `'sineInOut'`... or a function. */
  ease?: Ease
  /** Seconds to wait before it starts. */
  delay?: number
  /** Plays again this many more times (`repeat: 1` plays twice); `true` repeats forever. */
  repeat?: number | boolean
  /** Every other play goes back (there and back: a bob, a pulse, a blink). Use with `repeat`. */
  yoyo?: boolean
  /** Start values, set at once (pop-in: `{ from: 0 }` on a scale); properties left out of `to` tween back to their current value. */
  from?: TweenTo<T>
  /** Runs on real time: it keeps going while the game is paused and ignores `time.scale` (menus). */
  unscaled?: boolean
  /** Every frame it changes, with the eased amount (0 at the start, 1 at the end; `back` and `elastic` go past). */
  onUpdate?: (amount: number) => void
  /** When it reaches its end (not when stopped, or when its object is destroyed). */
  onFinish?: () => void
}

/** Options of `game.chain` and `game.parallel`. */
export interface TweenGroupOptions {
  /** Seconds to wait before it starts. */
  delay?: number
  /** Plays the whole group again this many more times; `true` repeats forever. */
  repeat?: number | boolean
  /** Every other play runs the group backward (calls run only going forward). */
  yoyo?: boolean
  /** Runs on real time (keeps going while paused, ignores `time.scale`). */
  unscaled?: boolean
  /** When the whole group reaches its end. */
  onFinish?: () => void
}

/**
 * A step of `game.chain` / `game.parallel`: a tween (made in the same call,
 * e.g. `game.tween(...)` written inside the list), a number of seconds to
 * wait, a function to call, or a list of steps that run together.
 */
export type TweenStep = Tween | number | (() => void) | readonly TweenStep[]

/** Where `stop()` leaves the values: at the `'end'` (default), back at the `'start'`, or `'here'` as they are. */
export type TweenStopAt = 'end' | 'start' | 'here'

/**
 * A running tween (or chain). Await it (`await game.tween(...)`, true when it
 * reached its end, false when stopped or taken over) or use its controls. A
 * tween inside a chain is controlled through the chain.
 */
export interface Tween extends PromiseLike<boolean> {
  /** It reached its end (or `finish()` was called). */
  readonly finished: boolean
  /** It is running (not paused, finished or stopped). */
  readonly playing: boolean
  /** Holds it where it is until `resume()`. */
  pause(): void
  resume(): void
  /**
   * Stops it. Values go to the end by default (nothing is left half-way; a
   * looping tween rests where its loop starts or ends), or `'start'`, or stay
   * `'here'`. `onFinish` does not run. To change direction mid-way, simply
   * start a new tween on the same value: it takes over from where it is.
   */
  stop(at?: TweenStopAt): void
  /** Jumps to the end now and runs `onFinish` (and a chain's remaining calls). */
  finish(): void
}
