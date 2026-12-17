/**
 * One screen shake for every camera (FollowCamera2D, AngleCamera, the view's
 * own in runtime/effects/impact.ts, and cameras a game writes itself): hits go
 * in as meters and seconds, the offset for this frame comes out.
 *
 *   - Each hit fades on its own from its full strength to nothing. A light hit
 *     while a big one fades adds a little; it never brings the big one back.
 *   - Hits from the same moment (a blade, its spark effect and the hurt enemy
 *     all ask for a shake) count as one: the strongest, not their sum. A
 *     rumble sent every frame is one long hit for the same reason.
 *   - Separate hits build up, to at most `SHAKE_BUILD_UP` times the strongest.
 *   - The view swings to one side and then the other by uneven amounts at
 *     uneven times (no steady buzz), starting at once with a full swing, so
 *     the shortest hit is felt too. It is the same every run (no Math.random):
 *     replays and tests see the same picture.
 */

/** How far separate hits build up: this many times the strongest one. */
export const SHAKE_BUILD_UP = 1.5

/** Hits closer together than this (seconds) are one moment. */
export const SHAKE_MOMENT = 0.08

/** Swings per second, sideways and up and down (never in step). */
const SWINGS_X = 22.6
const SWINGS_Y = 18.1

/** The biggest swing, as a share of the strength asked (the average one is 1). */
export const SHAKE_SWING_MAX = 1.3

interface Hit {
  strength: number
  seconds: number
  left: number
  moment: number
}

/** 0..1 from a whole number and a seed, always the same. */
function hash(n: number, seed: number): number {
  let h = Math.imul(n ^ Math.imul(seed, 0x9e3779b1), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** When swing `n` is at its farthest (around n, a little early or late). */
const peakAt = (n: number, seed: number) => n + 0.5 * (hash(n, seed + 7) - 0.5)

/** How far swing `n` goes, left and right in turn. */
const peakOf = (n: number, seed: number) => (n % 2 === 0 ? 1 : -1) * (2 - SHAKE_SWING_MAX + 2 * (SHAKE_SWING_MAX - 1) * hash(n, seed))

/** The swing at `t`: smooth from each peak to the next. */
function swing(t: number, seed: number): number {
  let n = Math.floor(t)
  if (t < peakAt(n, seed)) n--
  else if (t >= peakAt(n + 1, seed)) n++
  const from = peakAt(n, seed)
  const k = (1 - Math.cos((Math.PI * (t - from)) / (peakAt(n + 1, seed) - from))) / 2
  const a = peakOf(n, seed)
  return a + (peakOf(n + 1, seed) - a) * k
}

export class ScreenShake {
  /** This frame's offset in meters, along the camera's right and up. */
  x = 0
  y = 0
  private hits: Hit[] = []
  private moment = 0
  private sinceHit = Infinity
  /** Where in the swings this shake began (each one starts further on, so no two look alike). */
  private start = 0
  private time = 0

  /** Whether the view is shaking now. */
  get active(): boolean {
    return this.hits.length > 0
  }

  /** A hit: `strength` in meters (after the player's "Shaking and flashing" setting), fading over `seconds`. */
  add(strength: number, seconds: number): void {
    if (!(strength > 0) || !(seconds > 0) || !Number.isFinite(strength) || !Number.isFinite(seconds)) return
    if (!this.active) {
      this.start += 16
      this.time = 0
    }
    if (!this.active || this.sinceHit > SHAKE_MOMENT) this.moment++
    this.sinceHit = 0
    const moment = this.moment
    // Of one moment only what shows is kept: one stronger and longer than another hides it all the way.
    if (this.hits.some((h) => h.moment === moment && levelOf(h) >= strength && h.left >= seconds)) return
    this.hits = this.hits.filter((h) => h.moment !== moment || levelOf(h) > strength || h.left > seconds)
    this.hits.push({ strength, seconds, left: seconds, moment })
    this.place()
  }

  /** Moves it on by `dt` seconds and sets `x` and `y`. */
  step(dt: number): void {
    if (!this.active) return
    const d = Math.max(0, dt)
    this.time += d
    this.sinceHit += d
    for (const h of this.hits) h.left -= d
    this.hits = this.hits.filter((h) => h.left > 1e-6)
    this.place()
  }

  /** How strong it is now, in meters. */
  get strength(): number {
    const moments = new Map<number, number>()
    for (const h of this.hits) moments.set(h.moment, Math.max(moments.get(h.moment) ?? 0, levelOf(h)))
    let sum = 0
    let most = 0
    for (const level of moments.values()) {
      sum += level
      most = Math.max(most, level)
    }
    return Math.min(sum, most * SHAKE_BUILD_UP)
  }

  /** Still at once (a new scene, the game stopped). */
  reset(): void {
    this.hits = []
    this.sinceHit = Infinity
    this.x = 0
    this.y = 0
  }

  private place(): void {
    const s = this.strength
    this.x = s > 0 ? s * swing(this.start + this.time * SWINGS_X, 1) : 0
    this.y = s > 0 ? s * swing(peakAt(this.start, 2) + this.time * SWINGS_Y, 2) : 0
  }
}

function levelOf(h: Hit): number {
  return h.strength * Math.min(1, h.left / h.seconds)
}
