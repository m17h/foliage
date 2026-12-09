/**
 * Impact feel, the pure part (an effect's `impact`: shake, flash, hit-stop;
 * runtime/effects/impact.ts plays it): how strong each is after the player's
 * "Shaking and flashing" setting, and the hit-stop clock that keeps freezes
 * from stacking into a stutter.
 */
import { ImpactSchema, MAX_HIT_STOP_MS, type Impact } from './format'
import { isPlainObject } from './edit'

/** The player's setting (`game.settings`, key below): full, less, or none at all. */
export const SHAKING_SETTING = 'shaking'
export const SHAKING_LEVELS = ['full', 'less', 'off'] as const
export type ShakingLevel = (typeof SHAKING_LEVELS)[number]
export const SHAKING_LABELS: Record<ShakingLevel, string> = { full: 'Full', less: 'Less', off: 'Off' }

/** How much of every shake and flash shows at a setting (hit-stop is not shaking or flashing and stays). */
export function shakingScale(level: unknown): number {
  return level === 'off' ? 0 : level === 'less' ? 0.3 : 1
}

/** A setting value read back (anything unknown is full). */
export function shakingLevel(value: unknown): ShakingLevel {
  return value === 'less' || value === 'off' ? value : 'full'
}

/** Meters the view moves at shake strength 1 (a big explosion); the camera-shake event's strength is meters. */
export const SHAKE_METERS = 0.4

/** Most of the screen a flash covers (strength 1): it never whites out the game. */
export const MAX_FLASH = 0.75

/** What one impact does, after the player's setting. */
export interface ImpactAmounts {
  /** Camera shake: meters and seconds (0: none). */
  shake: number
  shakeSeconds: number
  /** Screen flash: color, opacity at its start (0: none) and seconds it fades over. */
  flashColor: string
  flash: number
  flashSeconds: number
  /** Milliseconds the game freezes (0: none). */
  hitStop: number
}

export function impactAmounts(impact: Impact, scale = 1): ImpactAmounts {
  const k = Math.max(0, Math.min(1, scale))
  const strength = impact.flash ? Math.max(0, Math.min(1, impact.flash.strength)) : 0
  return {
    shake: impact.shake * SHAKE_METERS * k,
    shakeSeconds: impact.shake > 0 ? impact.shakeTime : 0,
    flashColor: impact.flash?.color ?? '#ffffff',
    flash: strength * MAX_FLASH * k,
    // Brighter flashes fade a little slower, all well under a quarter second.
    flashSeconds: 0.08 + 0.14 * strength,
    hitStop: Math.max(0, Math.min(MAX_HIT_STOP_MS, impact.hitStop)),
  }
}

/** Frozen time a game may have within about a second: a fast combo freezes on each hit, never into a stall. */
export const HIT_STOP_BUDGET_MS = 400

/** After a freeze the game runs at least this long (ms), or as long as it was frozen, before the next one. */
export const HIT_STOP_REST_MS = 120

/**
 * When the game is frozen by hit-stops. A new one while frozen extends the
 * freeze to its own end, never past `MAX_HIT_STOP_MS` of one continuous
 * freeze. After a freeze the game runs for a moment (`HIT_STOP_REST_MS`, or
 * as long as it was frozen) before another may start, and frozen time comes
 * out of a budget that refills in real time: bursts every frame cannot stall
 * the game.
 */
export class HitStopClock {
  /** Real time (ms) the freeze ends, or -Infinity when not frozen. */
  private until = -Infinity
  private began = 0
  /** No new freeze before this (real time, ms). */
  private rest = -Infinity
  private budget = HIT_STOP_BUDGET_MS
  private last = 0

  /** Whether the game is frozen at real time `now` (ms). */
  frozen(now: number): boolean {
    return now < this.until
  }

  private refill(now: number): void {
    const dt = Math.max(0, now - this.last)
    this.last = now
    // Not frozen: the budget comes back at its own size per second.
    if (!this.frozen(now)) this.budget = Math.min(HIT_STOP_BUDGET_MS, this.budget + dt * (HIT_STOP_BUDGET_MS / 1000))
  }

  /** Asks for a freeze of `ms` at real time `now`. Returns the milliseconds of freeze it added (0: none). */
  request(ms: number, now: number): number {
    this.refill(now)
    const want = Math.max(0, Math.min(MAX_HIT_STOP_MS, ms))
    if (want <= 0) return 0
    if (!this.frozen(now)) {
      if (now < this.rest) return 0
      this.began = now
    }
    const end = Math.min(now + want, this.began + MAX_HIT_STOP_MS)
    const added = Math.min(Math.max(0, end - Math.max(now, this.until)), this.budget)
    if (added <= 0) return 0
    this.until = Math.max(this.until, now) + added
    this.budget -= added
    this.rest = this.until + Math.max(HIT_STOP_REST_MS, this.until - this.began)
    return added
  }

  /** Ends any freeze now (a scene change). */
  reset(): void {
    this.until = -Infinity
    this.rest = -Infinity
    this.budget = HIT_STOP_BUDGET_MS
  }
}

// --- changes by hand ------------------------------------------------------------------------------

export type ImpactChange = Partial<Omit<Impact, 'flash'>> & { flash?: Partial<NonNullable<Impact['flash']>> }

const NEUTRAL = ImpactSchema.parse({})

/** The `impact` the file gets after a hand change (the Effect section's Impact rows). */
export function nextImpact(written: unknown, change: ImpactChange): Record<string, unknown> | undefined {
  const base: Record<string, unknown> = isPlainObject(written) ? { ...written } : {}
  for (const [key, value] of Object.entries(change)) {
    if (key === 'flash') {
      const flash: Record<string, unknown> = isPlainObject(base.flash) ? { ...base.flash } : {}
      Object.assign(flash, value)
      base.flash = flash
    } else base[key] = value
  }
  const parsed = ImpactSchema.safeParse(base)
  if (!parsed.success) return isPlainObject(written) ? { ...written } : undefined
  const i = parsed.data
  const flash = i.flash && i.flash.strength > 0 ? i.flash : undefined
  if (i.shake <= 0 && !flash && i.hitStop <= 0) return undefined
  const out: Record<string, unknown> = {}
  if (i.shake > 0) out.shake = i.shake
  if (i.shake > 0 && i.shakeTime !== NEUTRAL.shakeTime) out.shakeTime = i.shakeTime
  if (flash) out.flash = { color: flash.color, strength: flash.strength }
  if (i.hitStop > 0) out.hitStop = Math.round(i.hitStop)
  if (i.when !== NEUTRAL.when) out.when = i.when
  return out
}

