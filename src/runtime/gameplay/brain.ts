/**
 * What an enemy (or any character run by the game) decides to do, as plain
 * logic: what it senses goes in (is the target near, seen, heard, how hurt
 * is it, how far from home), an intent comes out (stand, patrol, chase,
 * attack, keep its distance, flee, go home). The Enemy behavior turns the
 * intent into movement with the same motors as the player, so walls,
 * ledges and paths stop it the same way.
 */

export type IdleMode = 'guard' | 'patrol' | 'wander'
export type AttackMode = 'melee' | 'ranged' | 'none'

export interface BrainSettings {
  /** What it does while it has noticed nobody. */
  idle: IdleMode
  /** It notices a target it can see this close (m; 0: never by sight). */
  sight: number
  /** It notices a target moving or fighting this close, seen or not (m; 0: never). */
  hearing: number
  /** Seconds it keeps chasing after losing sight of the target. */
  giveUp: number
  attack: AttackMode
  /** It attacks from this close (m). */
  attackRange: number
  /** Ranged: the distance it tries to keep (m). */
  keepAway: number
  /** It runs away below this fraction of its health (0: never). */
  fleeBelow: number
  /** It gives up and goes home past this distance from home (m; 0: no limit). */
  leash: number
  /** Seconds between noticing and acting (a "!" moment). */
  reaction: number
  /** Chases at all (false: only attacks what comes within reach). */
  chases: boolean
}

export const BRAIN_DEFAULTS: BrainSettings = {
  idle: 'patrol',
  sight: 6,
  hearing: 2.5,
  giveUp: 3,
  attack: 'melee',
  attackRange: 1,
  keepAway: 5,
  fleeBelow: 0,
  leash: 0,
  reaction: 0.35,
  chases: true,
}

export interface BrainSenses {
  /** There is a target at all (alive, in the scene). */
  hasTarget: boolean
  /** Distance to the target (m). */
  distance: number
  /** The target is within sight with nothing solid between. */
  sees: boolean
  /** The target is moving or fighting within hearing. */
  hears: boolean
  /** Own health, 0..1 (1 without Health). */
  health: number
  /** Distance from where it started (m). */
  fromHome: number
  /** Its attack is ready (not resting between attacks). */
  attackReady: boolean
}

export type BrainState = 'idle' | 'alert' | 'chase' | 'attack' | 'flee' | 'return'
export type BrainMove = 'idle' | 'toTarget' | 'awayFromTarget' | 'keepDistance' | 'home' | 'none'

export interface BrainIntent {
  state: BrainState
  /** How to move: its idle way, toward or away from the target, home, or stand. */
  move: BrainMove
  /** Attack now. */
  attack: boolean
  /** Face the target (while alert, attacking, keeping distance). */
  faceTarget: boolean
}

export class Brain {
  state: BrainState = 'idle'
  /** Seconds since it last sensed the target while chasing. */
  lostFor = 0
  private alertFor = 0

  constructor(public settings: BrainSettings = BRAIN_DEFAULTS) {}

  think(dt: number, s: BrainSenses): BrainIntent {
    const b = this.settings
    const noticed = s.hasTarget && ((b.sight > 0 && s.sees) || (b.hearing > 0 && s.hears && s.distance <= b.hearing))
    const inReach = s.hasTarget && s.distance <= b.attackRange && b.attack !== 'none'

    // Weak: run away from a target that is around.
    if (b.fleeBelow > 0 && s.health <= b.fleeBelow && s.hasTarget && (noticed || this.state !== 'idle') && s.distance < Math.max(b.sight, b.hearing) * 1.5) {
      this.state = 'flee'
      return { state: 'flee', move: 'awayFromTarget', attack: false, faceTarget: false }
    }

    // Too far from home: forget the target and go back.
    if (b.leash > 0 && s.fromHome > b.leash && this.state !== 'idle') {
      this.state = 'return'
      this.lostFor = 0
    }
    if (this.state === 'return') {
      if (s.fromHome < 0.5 || (b.idle !== 'guard' && s.fromHome < Math.min(2, b.leash || 2))) this.state = 'idle'
      else return { state: 'return', move: 'home', attack: false, faceTarget: false }
    }

    if (this.state === 'idle' || this.state === 'flee') {
      if (!noticed && !inReach) {
        if (this.state === 'flee') this.state = 'return'
        return this.state === 'return' ? { state: 'return', move: 'home', attack: false, faceTarget: false } : { state: 'idle', move: b.idle === 'guard' && s.fromHome > 0.5 ? 'home' : 'idle', attack: false, faceTarget: false }
      }
      this.state = b.reaction > 0 ? 'alert' : 'chase'
      this.alertFor = 0
      this.lostFor = 0
    }

    if (this.state === 'alert') {
      this.alertFor += dt
      if (this.alertFor < b.reaction) return { state: 'alert', move: 'none', attack: false, faceTarget: true }
      this.state = 'chase'
    }

    // Chasing or attacking: keep the target while it is sensed or was a moment ago.
    if (!s.hasTarget) {
      this.state = 'return'
      return { state: 'return', move: 'home', attack: false, faceTarget: false }
    }
    if (noticed || inReach) this.lostFor = 0
    else this.lostFor += dt
    if (this.lostFor > b.giveUp) {
      this.state = 'return'
      return { state: 'return', move: 'home', attack: false, faceTarget: false }
    }

    if (inReach) {
      this.state = 'attack'
      const move: BrainMove = b.attack === 'ranged' && s.distance < b.keepAway * 0.6 && b.chases ? 'keepDistance' : 'none'
      return { state: 'attack', move, attack: s.attackReady && (noticed || s.distance <= b.attackRange), faceTarget: true }
    }
    this.state = 'chase'
    if (!b.chases) return { state: 'chase', move: 'none', attack: false, faceTarget: true }
    return { state: 'chase', move: 'toTarget', attack: false, faceTarget: false }
  }

  /** Something hurt it: it turns on the attacker at once (no "!" moment). */
  provoke(): void {
    if (this.state === 'idle' || this.state === 'alert' || this.state === 'return') this.state = 'chase'
    this.lostFor = 0
  }

  reset(): void {
    this.state = 'idle'
    this.lostFor = 0
    this.alertFor = 0
  }
}
