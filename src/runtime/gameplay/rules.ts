/**
 * The rules of the gameplay kit as plain math, separate from entities and
 * physics so they can be tested and tuned: who may hurt whom (teams), how
 * health takes damage and heals, and the timing of a melee combo, a shot
 * and a dodge. The behaviors (builtin/Health, the character behaviors,
 * Enemy...) feed them time and button presses and act on what comes out.
 */

// --- teams ---------------------------------------------------------------------------

/**
 * Teams: things on the same team never hurt each other (enemies don't hurt
 * enemies, the player's arrows don't hurt the player). An empty team is on
 * nobody's side: it hurts and is hurt by everyone. "hazard" (spikes, lava)
 * hurts every team but is never hurt.
 */
export function canHurt(attacker: string | undefined | null, target: string | undefined | null): boolean {
  if (target === 'hazard') return false
  if (!attacker || !target) return true
  return attacker !== target
}

// --- health ----------------------------------------------------------------------------

export type DamageOutcome = 'hurt' | 'defeated' | 'safe' | 'blocked' | 'ignored'

export interface HealthSettings {
  max: number
  /** Seconds it can't be hurt again after a hit. */
  safeAfterHit: number
}

/** Health points with a moment of safety after each hit. */
export class HealthModel {
  amount: number
  /** Seconds left of safety (after a hit, a dodge, a respawn). */
  safeFor = 0
  defeated = false

  constructor(public settings: HealthSettings, start = settings.max) {
    this.amount = Math.max(0, Math.min(settings.max, start))
  }

  get max(): number {
    return this.settings.max
  }

  /** 0..1. */
  get fraction(): number {
    return this.max > 0 ? this.amount / this.max : 0
  }

  /** Takes damage unless defeated, safe, or the amount is not positive. */
  damage(amount: number, options: { ignoreSafe?: boolean; blocked?: boolean } = {}): DamageOutcome {
    if (this.defeated || !(amount > 0)) return 'ignored'
    if (this.safeFor > 0 && !options.ignoreSafe) return 'safe'
    if (options.blocked) return 'blocked'
    this.amount = Math.max(0, this.amount - amount)
    if (this.amount <= 1e-9) {
      this.amount = 0
      this.defeated = true
      return 'defeated'
    }
    this.safeFor = Math.max(this.safeFor, this.settings.safeAfterHit)
    return 'hurt'
  }

  /** Heals up to max; returns how much it gained. Defeated things don't heal (revive them). */
  heal(amount: number): number {
    if (this.defeated || !(amount > 0)) return 0
    const before = this.amount
    this.amount = Math.min(this.max, this.amount + amount)
    return this.amount - before
  }

  /** Back to full (or `amount`), not defeated, safe for a moment. */
  revive(amount = this.max, safe = 1): void {
    this.amount = Math.max(0.0001, Math.min(this.max, amount))
    this.defeated = false
    this.safeFor = Math.max(this.safeFor, safe)
  }

  tick(dt: number): void {
    if (this.safeFor > 0) this.safeFor = Math.max(0, this.safeFor - dt)
  }
}

// --- melee combo -------------------------------------------------------------------------

export interface MeleeSettings {
  /** Seconds one swing takes, from the press to being free again. */
  time: number
  /** Swings in a combo (1: no combo). */
  combo: number
  /** Fraction of a swing before the blade can hit (wind-up). */
  windup: number
  /** Fraction of a swing the blade can hit for, after the wind-up. */
  active: number
  /** A press this long before a swing ends still chains the next one (s). */
  buffer: number
  /** After a combo's last swing (or a pause), the next press starts over after this long (s). */
  reset: number
}

export const MELEE_DEFAULTS: MeleeSettings = { time: 0.34, combo: 3, windup: 0.25, active: 0.35, buffer: 0.2, reset: 0.45 }

export type MeleeEvent = { kind: 'swing'; step: number } | { kind: 'strike'; step: number } | { kind: 'end' }

/**
 * A melee attack with a combo: each press swings; a press during a swing
 * (or just before it ends) chains the next swing of the combo; the last
 * swing of a combo is longer and stronger. Feed it presses and time; it
 * says when a swing starts, when the blade strikes (hits are checked while
 * `striking`), and when it ends.
 */
export class MeleeCombo {
  /** Swing playing (0 = first of the combo), or -1 when not attacking. */
  step = -1
  /** Seconds into the swing playing. */
  time = 0
  private queued = false
  private sinceEnd = Infinity
  private nextStep = 0
  readonly events: MeleeEvent[] = []

  constructor(public settings: MeleeSettings = MELEE_DEFAULTS) {}

  get attacking(): boolean {
    return this.step >= 0
  }

  /** Length of a swing: the last of a combo takes a little longer. */
  swingTime(step = this.step): number {
    const last = this.settings.combo > 1 && step === this.settings.combo - 1
    return this.settings.time * (last ? 1.35 : 1)
  }

  /** The blade can hit now. */
  get striking(): boolean {
    if (this.step < 0) return false
    const t = this.time / this.swingTime()
    return t >= this.settings.windup && t <= this.settings.windup + this.settings.active
  }

  /** How strong the playing swing is: the combo's last hits harder. */
  get power(): number {
    return this.settings.combo > 1 && this.step === this.settings.combo - 1 ? 1.5 : 1
  }

  press(): void {
    if (this.step < 0) this.start(this.sinceEnd <= this.settings.reset ? this.nextStep : 0)
    else if (this.swingTime() - this.time <= Math.max(this.settings.buffer, this.swingTime() * 0.6)) this.queued = true
  }

  /** Stops the attack at once (hurt, dodge). */
  cancel(): void {
    if (this.step >= 0) this.events.push({ kind: 'end' })
    this.step = -1
    this.queued = false
    this.nextStep = 0
  }

  /** Moves time on. Events (from `press` and from here) collect in `events` until the caller clears them. */
  tick(dt: number): void {
    if (this.step < 0) {
      this.sinceEnd += dt
      return
    }
    const before = this.time / this.swingTime()
    this.time += dt
    const after = this.time / this.swingTime()
    if (before < this.settings.windup && after >= this.settings.windup) this.events.push({ kind: 'strike', step: this.step })
    if (this.time >= this.swingTime()) {
      const next = this.step + 1
      if (this.queued && next < this.settings.combo) {
        this.start(next)
        return
      }
      this.events.push({ kind: 'end' })
      this.nextStep = next < this.settings.combo ? next : 0
      this.step = -1
      this.queued = false
      this.sinceEnd = 0
    }
  }

  private start(step: number): void {
    this.step = Math.min(step, Math.max(0, this.settings.combo - 1))
    this.time = 0
    this.queued = false
    this.events.push({ kind: 'swing', step: this.step })
  }
}

// --- dodge -----------------------------------------------------------------------------

export interface DodgeSettings {
  /** Meters covered. */
  distance: number
  /** Seconds it takes. */
  time: number
  /** Seconds from the start it can't be hurt. */
  safe: number
  /** Seconds after a dodge before the next. */
  rest: number
}

export const DODGE_DEFAULTS: DodgeSettings = { distance: 3, time: 0.38, safe: 0.26, rest: 0.25 }

/**
 * A dodge roll or dash: a burst along a direction that eases out, safe
 * from hits at the start. `speed()` is the speed to move at now.
 */
export class Dodge {
  time = -1
  private rest = 0
  readonly direction = { x: 0, y: 0, z: 0 }

  constructor(public settings: DodgeSettings = DODGE_DEFAULTS) {}

  get active(): boolean {
    return this.time >= 0
  }

  get safe(): boolean {
    return this.time >= 0 && this.time < this.settings.safe
  }

  get ready(): boolean {
    return this.time < 0 && this.rest <= 0
  }

  /** Starts a dodge along (x, y, z) (normalized here). False while one plays or resting. */
  start(x: number, y: number, z = 0): boolean {
    if (!this.ready) return false
    const l = Math.hypot(x, y, z) || 1
    this.direction.x = x / l
    this.direction.y = y / l
    this.direction.z = z / l
    this.time = 0
    return true
  }

  /**
   * Speed now (m/s): eases out so the dodge starts fast and settles, covering
   * `distance` in `time`. With s(t) = 1 - (1 - t)^2 the start speed is 2 d / T.
   */
  speed(): number {
    if (this.time < 0) return 0
    const t = Math.min(1, this.time / this.settings.time)
    return ((2 * this.settings.distance) / this.settings.time) * (1 - t)
  }

  tick(dt: number): void {
    if (this.time >= 0) {
      this.time += dt
      if (this.time >= this.settings.time) {
        this.time = -1
        this.rest = this.settings.rest
      }
    } else if (this.rest > 0) this.rest = Math.max(0, this.rest - dt)
  }

  cancel(): void {
    if (this.time >= 0) this.rest = this.settings.rest
    this.time = -1
  }
}

// --- cool-downs ------------------------------------------------------------------------

/** A shot (or anything) that can only happen every `rest` seconds. */
export class Cooldown {
  left = 0
  constructor(public rest: number) {}
  get ready(): boolean {
    return this.left <= 0
  }
  /** Uses it if ready. */
  use(): boolean {
    if (this.left > 0) return false
    this.left = this.rest
    return true
  }
  tick(dt: number): void {
    if (this.left > 0) this.left = Math.max(0, this.left - dt)
  }
}
