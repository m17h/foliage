/**
 * Game time: a fixed 60 Hz step for physics and `fixedUpdate`, a variable
 * frame step for `update`. Pure so the timing rules can be tested.
 *
 *   - real frame gaps are clamped (a stalled tab must not fast-forward the game)
 *   - at most MAX_STEPS fixed steps run per frame; leftover time is dropped
 *     instead of piling up (no spiral of death)
 *   - `scale` slows down or speeds up game time; fixed steps keep their size
 *   - while paused nothing advances; `step()` advances one fixed step
 *   - two kinds of pause, kept apart: `paused` is the editor's Play pause
 *     (everything stops, the game's menus too); `held` is the game pausing
 *     itself (`game.pause()`, its pause menu): game time stands still but
 *     frames go on with real seconds, so menus work
 *   - `hitStop` is a third channel: an effect's hit-stop (effects/impact.ts)
 *     makes game time crawl for a few milliseconds without touching `scale`,
 *     so code that saves and restores `scale` (slow motion) can never leave
 *     the game frozen, and a freeze never undoes the game's own `scale`
 */
import type { Time } from './api'

export const FIXED_DELTA = 1 / 60
/** Longest real frame gap that counts as game time, in seconds. */
export const MAX_FRAME_DELTA = 0.1
export const MAX_STEPS_PER_FRAME = 5
/** How fast game time runs during a hit-stop: not 0, so code dividing by `delta` stays well. */
export const HIT_STOP_RATE = 1e-4

export interface FramePlan {
  /** Fixed steps to run this frame. */
  steps: number
  /** Scaled frame delta for `update` / `lateUpdate`. */
  delta: number
}

export class GameClock implements Time {
  delta = 0
  readonly fixedDelta = FIXED_DELTA
  elapsed = 0
  frame = 0
  unscaledDelta = 0
  /** The editor paused Play (its Pause button): nothing runs. */
  paused = false
  /** The game paused itself (`game.pause()`): game time stands still; only `pausedUpdate` hooks run, with real seconds. */
  held = false
  /** An effect's hit-stop holds the game (effects/impact.ts): game time crawls at HIT_STOP_RATE; `scale` is left alone. */
  hitStop = false
  /**
   * How far rendering is between the last two fixed steps (0..1). Moving
   * bodies are drawn interpolated by this much so motion is smooth at any
   * refresh rate.
   */
  alpha = 1
  private _scale = 1
  private accumulator = 0
  private last: number | null = null
  private readonly plan: FramePlan = { steps: 0, delta: 0 }

  get scale(): number {
    return this._scale
  }
  set scale(value: number) {
    this._scale = Number.isFinite(value) && value > 0 ? value : 0
  }

  /** Forget the previous frame time (after the page was hidden or a scene load). */
  resetFrameTime(): void {
    this.last = null
  }

  /** Restart scene time. */
  reset(): void {
    this.delta = 0
    this.elapsed = 0
    this.frame = 0
    this.unscaledDelta = 0
    this.accumulator = 0
    this.last = null
    this.alpha = 1
  }

  /**
   * Plans a frame at timestamp `now` (milliseconds). Returns how many fixed
   * steps to run and the frame delta; the object is reused between calls.
   */
  advance(now: number, playbackSpeed = 1): FramePlan {
    const plan = this.plan
    const real = this.last === null ? 0 : Math.min(MAX_FRAME_DELTA, Math.max(0, (now - this.last) * playbackSpeed / 1000))
    this.last = now
    this.unscaledDelta = real
    if (this.paused || this.held) {
      plan.steps = 0
      plan.delta = 0
      this.delta = 0
      return plan
    }
    const delta = real * this._scale * (this.hitStop ? HIT_STOP_RATE : 1)
    this.accumulator += delta
    let steps = 0
    while (this.accumulator >= FIXED_DELTA - 1e-9 && steps < MAX_STEPS_PER_FRAME) {
      this.accumulator -= FIXED_DELTA
      steps++
    }
    if (steps === MAX_STEPS_PER_FRAME && this.accumulator > FIXED_DELTA) this.accumulator = 0
    if (this.accumulator < 0) this.accumulator = 0
    this.alpha = Math.min(1, this.accumulator / FIXED_DELTA)
    this.delta = delta
    this.elapsed += delta
    this.frame++
    plan.steps = steps
    plan.delta = delta
    return plan
  }

  /** A single fixed step while paused (the host's "step"): one fixed step and a frame of the same length. */
  singleStep(): FramePlan {
    const plan = this.plan
    if (this.held) {
      // The game paused itself: a frame of real time for its menus, no game time.
      this.delta = 0
      this.unscaledDelta = FIXED_DELTA
      plan.steps = 0
      plan.delta = 0
      return plan
    }
    this.delta = FIXED_DELTA
    this.unscaledDelta = FIXED_DELTA
    this.elapsed += FIXED_DELTA
    this.frame++
    this.accumulator = 0
    this.alpha = 1
    plan.steps = 1
    plan.delta = FIXED_DELTA
    return plan
  }
}
