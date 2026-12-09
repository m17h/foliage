/**
 * Fighting for the engine's characters, 2D and 3D: a melee attack with a
 * combo and a hit area that follows the facing, shooting (a reusable object
 * or the built-in bolt), blocking, and a dodge roll or dash with a moment of
 * safety. Each is on the default controls (`primary`, `secondary`, `dodge`),
 * switchable and tunable on the character's card (FIGHT_PARAMS), with sound
 * and effect hooks, and goes through Health and teams (rules.ts, kit.ts).
 *
 * The character behavior owns movement and animation: each fixed step it
 * calls `step(dt, aim)`, then reads what the actions want (`moveScale`, the
 * `velocity` of a lunge or dodge, `state` for which animation to show) and
 * `events` for the moments that matter (a swing starts, the blade strikes,
 * a shot leaves, a dodge starts).
 */
import { Quaternion, Vector3 } from 'three'
import type { Entity, Game, ParamSpecInput } from '../api'
import { Cooldown, Dodge, MeleeCombo, type MeleeSettings } from './rules'
import { damage, fire, healthOf, hitArea, teamOf } from './kit'
import { shakingAmount } from './settings-menu'
import type { DamageInfo } from './types'

const FIGHT = 'More: Fighting'
const melee = { attack: ['melee', 'both'] }
const ranged = { attack: ['ranged', 'both'] }

/** The fighting settings every engine character has on its card (defaults vary by character). */
export const FIGHT_PARAMS = {
  attack: { type: 'select', default: 'melee', options: [{ value: 'melee', label: 'Close up (sword, claws)' }, { value: 'ranged', label: 'Shoots' }, { value: 'both', label: 'Both' }, { value: 'none', label: 'Doesn’t attack' }], label: 'Attacks', description: 'How it fights with "primary" (and "secondary" for shooting when it does both).' },
  dodge: { type: 'boolean', default: true, label: 'Dodges', description: 'A quick roll or dash with "dodge": it can’t be hurt at the start of it.', group: FIGHT },
  block: { type: 'boolean', default: false, label: 'Blocks', description: 'Holding "secondary" raises a guard: hits from the front do nothing.', group: FIGHT, when: { attack: ['melee'] } },
  damage: { type: 'number', default: 1, min: 0, max: 1000, step: 0.5, label: 'Damage', description: 'Health a hit takes (1 = one heart).', group: FIGHT, when: melee },
  combo: { type: 'number', default: 3, min: 1, max: 5, step: 1, label: 'Hits in a combo', description: 'Pressing again during a swing chains the next one; the last hits harder.', group: FIGHT, when: melee },
  swingTime: { type: 'number', default: 0.34, min: 0.1, max: 2, step: 0.01, unit: 's', label: 'Swing time', description: 'How long one swing takes. The attack animation is fitted to it.', group: FIGHT, when: melee },
  attackReach: { type: 'number', default: 0, min: 0, max: 20, step: 0.05, unit: 'm', zero: 'Automatic', label: 'Reach', description: 'How far in front a swing hits (Automatic: from its size).', group: FIGHT, when: melee },
  lunge: { type: 'number', default: 1.5, min: 0, max: 20, step: 0.1, unit: 'm/s', label: 'Step into a swing', description: 'How fast it moves forward while swinging.', group: FIGHT, when: melee },
  knockback: { type: 'number', default: 1, min: 0, max: 5, step: 0.1, unit: '×', label: 'Knockback', description: 'How far its hits push (0: not at all).', group: FIGHT, when: { attack: ['melee', 'ranged', 'both'] } },
  shot: { type: 'object', default: '', label: 'Shoots', description: 'A reusable object it shoots (empty: a built-in bolt of light).', group: FIGHT, when: ranged },
  shotSpeed: { type: 'number', default: 12, min: 0.5, max: 200, step: 0.5, unit: 'm/s', label: 'Shot speed', group: FIGHT, when: ranged },
  shotDamage: { type: 'number', default: 1, min: 0, max: 1000, step: 0.5, label: 'Shot damage', group: FIGHT, when: ranged },
  shotRest: { type: 'number', default: 0.35, min: 0, max: 10, step: 0.05, unit: 's', label: 'Time between shots', group: FIGHT, when: ranged },
  dodgeDistance: { type: 'number', default: 0, min: 0, max: 30, step: 0.1, unit: 'm', zero: 'Automatic', label: 'Dodge distance', description: 'How far a dodge goes (Automatic: from its speed).', group: FIGHT, when: { dodge: [true] } },
  dodgeTime: { type: 'number', default: 0.36, min: 0.1, max: 2, step: 0.01, unit: 's', label: 'Dodge time', description: 'How long a dodge lasts. Its animation is fitted to it.', group: FIGHT, when: { dodge: [true] } },
  dodgeSafe: { type: 'number', default: 0.25, min: 0, max: 2, step: 0.01, unit: 's', label: 'Safe while dodging', description: 'How long at the start of a dodge it can’t be hurt.', group: FIGHT, when: { dodge: [true] } },
  attackAction: { type: 'action', kind: 'button', default: 'primary', label: 'Attack with', group: FIGHT, when: { attack: ['melee', 'ranged', 'both'] } },
  shootAction: { type: 'action', kind: 'button', default: 'secondary', label: 'Shoot with', description: 'Used when it both swings and shoots.', group: FIGHT, when: { attack: ['both'] } },
  blockAction: { type: 'action', kind: 'button', default: 'secondary', label: 'Block with', group: FIGHT, when: { block: [true] } },
  dodgeAction: { type: 'action', kind: 'button', default: 'dodge', label: 'Dodge with', group: FIGHT, when: { dodge: [true] } },
  attackSound: { type: 'sound', default: 'builtin:swing', label: 'Swing sound', group: FIGHT, when: { attack: ['melee', 'both'] } },
  hitSound: { type: 'sound', default: 'builtin:hit', label: 'Hit sound', group: FIGHT, when: { attack: ['melee', 'ranged', 'both'] } },
  hitEffect: { type: 'effect', default: 'hit', label: 'Hit effect', description: 'Effect where a hit lands (the built-in Hit has a little shake and hit-stop).', group: FIGHT, when: { attack: ['melee', 'ranged', 'both'] } },
} as const satisfies Record<string, ParamSpecInput & { when?: Record<string, readonly (string | boolean)[]> }>

/** The values of FIGHT_PARAMS a character passes in (its live params). */
export interface FightValues {
  attack: string
  dodge: boolean
  block: boolean
  damage: number
  combo: number
  swingTime: number
  attackReach: number
  lunge: number
  knockback: number
  shot: string
  shotSpeed: number
  shotDamage: number
  shotRest: number
  dodgeDistance: number
  dodgeTime: number
  dodgeSafe: number
  attackAction: string
  shootAction: string
  blockAction: string
  dodgeAction: string
  attackSound: string
  hitSound: string
  hitEffect: string
  /** Fraction of a swing before the blade hits (enemies wind up longer so the player can react). Default 0.22. */
  windup?: number
}

export type ActionState = 'attack' | 'shoot' | 'block' | 'dodge' | null

export type ActionEvent =
  | { kind: 'swing'; step: number }
  | { kind: 'strike'; step: number; hits: Entity[] }
  | { kind: 'shoot'; shot: Entity | null }
  | { kind: 'dodge' }
  | { kind: 'dodge-end' }
  | { kind: 'block' }

export interface ActionHost {
  game: Game
  entity: Entity
  /** '2d' works on the XY plane, '3d' on the ground (XZ). */
  plane: '2d' | '3d'
  /** The way it faces (world, unit; 2D: z = 0; 3D: y = 0). */
  facing(out: Vector3): Vector3
  /** Center of its body (world) and its size (m). */
  body(center: Vector3): { height: number; halfWidth: number }
  /** Its walking speed (for an automatic dodge distance). */
  speed(): number
  /** Side view (platformers): the hit area is in front, never above or below. */
  sideView?: boolean
}

const _c = new Vector3()
const _f = new Vector3()
const _size = new Vector3()
const _at = new Vector3()
const _q = new Quaternion()
const _up = new Vector3(0, 1, 0)

/** Runs a character's fighting: the combo, shots, the block and the dodge. */
export class CharacterActions {
  readonly combo = new MeleeCombo()
  readonly dodge = new Dodge()
  readonly shooting = new Cooldown(0.35)
  blocking = false
  readonly events: ActionEvent[] = []
  /** Objects already hit by the swing playing (each once). */
  private struck = new Set<Entity>()
  /** Direction of a dodge in progress (world). */
  readonly dodgeDirection = new Vector3()
  private shotFor = 0
  private health = healthOf(null)

  constructor(
    private readonly host: ActionHost,
    private readonly values: () => FightValues,
  ) {
    this.health = healthOf(host.entity)
  }

  private get game(): Game {
    return this.host.game
  }

  /** What it is doing (for the animation): attacking, shooting, blocking, dodging, or nothing. */
  get state(): ActionState {
    if (this.dodge.active) return 'dodge'
    if (this.combo.attacking) return 'attack'
    if (this.shotFor > 0) return 'shoot'
    if (this.blocking) return 'block'
    return null
  }

  /** How much of its walking speed it keeps now (slower while swinging and blocking). */
  get moveScale(): number {
    if (this.dodge.active) return 0
    if (this.combo.attacking) return 0.15
    if (this.blocking) return 0.35
    if (this.shotFor > 0) return 0.6
    return 1
  }

  /** Busy with an action that steers it (a dodge): the character should move by `velocity` instead of the stick. */
  get steering(): boolean {
    return this.dodge.active
  }

  /** The velocity the actions want this step (dodge or lunge), world m/s; zero otherwise. */
  velocity(out: Vector3): Vector3 {
    const v = this.values()
    if (this.dodge.active) return out.copy(this.dodgeDirection).multiplyScalar(this.dodge.speed())
    if (this.combo.attacking && v.lunge > 0) {
      const t = this.combo.time / this.combo.swingTime()
      const push = t < 0.55 ? v.lunge * (1 - t / 0.55) * this.combo.power : 0
      return this.host.facing(out).multiplyScalar(push)
    }
    return out.set(0, 0, 0)
  }

  /** Stops attacking, blocking and dodging (hurt, defeated, a dialog opened). */
  cancel(): void {
    this.combo.cancel()
    this.dodge.cancel()
    this.setBlocking(false)
  }

  /**
   * One fixed step: reads the player's buttons when `input` (false for
   * characters run by the game, which call `attack()` and friends), moves the
   * timers on and finds what the blade hits. `aim` is the wanted move direction
   * (for the dodge; zero: where it faces).
   */
  step(dt: number, aim: Vector3, input = true): void {
    const v = this.values()
    const game = this.game
    this.events.length = 0
    this.health ??= healthOf(this.host.entity)
    if (this.health?.defeated) {
      this.cancel()
      return
    }
    this.combo.settings = comboSettings(v)
    this.dodge.settings.time = v.dodgeTime
    this.dodge.settings.safe = v.dodgeSafe
    this.dodge.settings.distance = v.dodgeDistance > 0 ? v.dodgeDistance : Math.max(1.5, this.host.speed() * v.dodgeTime * 1.6)
    this.shooting.rest = v.shotRest
    const swings = v.attack === 'melee' || v.attack === 'both'
    const shoots = v.attack === 'ranged' || v.attack === 'both'
    if (input) {
      const pressed = (a: string) => !!a && game.input.pressed(a)
      if (v.dodge && pressed(v.dodgeAction)) this.startDodge(aim)
      if (!this.dodge.active) {
        if (swings && pressed(v.attackAction)) this.attack()
        const shootWith = v.attack === 'both' ? v.shootAction : v.attackAction
        if (shoots && pressed(shootWith)) this.shoot()
        this.setBlocking(v.block && !this.combo.attacking && !!v.blockAction && game.input.down(v.blockAction) && !(shoots && v.blockAction === (v.attack === 'both' ? v.shootAction : v.attackAction)))
      }
    }
    this.shooting.tick(dt)
    this.shotFor = Math.max(0, this.shotFor - dt)
    const wasDodging = this.dodge.active
    this.dodge.tick(dt)
    if (wasDodging && !this.dodge.active) this.events.push({ kind: 'dodge-end' })
    this.combo.tick(dt)
    for (const e of this.combo.events) {
      if (e.kind === 'swing') {
        this.struck.clear()
        this.events.push({ kind: 'swing', step: e.step })
        if (v.attackSound) game.sound.play(v.attackSound, { at: this.host.entity, volume: 0.7, pitch: 1 + e.step * 0.06 })
        fire(game, this.host.entity, 'attack', { step: e.step })
      }
    }
    if (this.combo.striking) {
      const hits = this.strike(v)
      if (hits.length || this.combo.events.some((e) => e.kind === 'strike')) this.events.push({ kind: 'strike', step: this.combo.step, hits })
    }
    this.combo.events.length = 0
  }

  /** Swings (or chains the next swing of the combo). */
  attack(): void {
    if (this.dodge.active || this.health?.defeated) return
    this.setBlocking(false)
    this.combo.press()
  }

  /** Starts a dodge toward `aim` (or where it faces). */
  startDodge(aim: Vector3): boolean {
    if (this.health?.defeated) return false
    const dir = aim.lengthSq() > 0.02 ? _f.copy(aim) : this.host.facing(_f)
    if (this.host.plane === '2d') dir.z = 0
    else dir.y = 0
    if (dir.lengthSq() < 1e-6) return false
    if (!this.dodge.start(dir.x, dir.y, dir.z)) return false
    this.dodgeDirection.copy(dir).normalize()
    this.combo.cancel()
    this.setBlocking(false)
    this.health?.makeSafe(this.dodge.settings.safe)
    this.events.push({ kind: 'dodge' })
    this.game.sound.play('builtin:whoosh', { at: this.host.entity, volume: 0.55 })
    fire(this.game, this.host.entity, 'dodge', {})
    return true
  }

  /** Shoots now if the shot is ready. Returns the shot (null without one). */
  shoot(direction?: Vector3): Entity | null {
    const v = this.values()
    if (this.dodge.active || this.health?.defeated || !this.shooting.use()) return null
    this.setBlocking(false)
    this.shotFor = 0.22
    const dir = direction ? _f.copy(direction) : this.host.facing(_f)
    if (this.host.plane === '2d') dir.z = 0
    dir.normalize()
    const b = this.host.body(_c)
    _at.copy(_c).addScaledVector(dir, b.halfWidth + 0.15)
    const shot = spawnShot(this.game, {
      from: this.host.entity,
      at: _at,
      direction: dir,
      speed: v.shotSpeed,
      damage: v.shotDamage,
      knockback: v.knockback,
      team: teamOf(this.host.entity),
      object: v.shot,
      plane: this.host.plane,
      hitSound: v.hitSound,
      hitEffect: v.hitEffect,
    })
    this.events.push({ kind: 'shoot', shot })
    fire(this.game, this.host.entity, 'shoot', {})
    return shot
  }

  setBlocking(on: boolean): void {
    if (on === this.blocking) return
    this.blocking = on
    const health = this.health ?? healthOf(this.host.entity)
    if (!health) return
    if (on) {
      this.events.push({ kind: 'block' })
      // Hits from the front are blocked.
      health.blocker = (hit) => {
        const from = hit.from
        if (!from) return true
        const p = from instanceof Vector3 ? from : from.getWorldPosition(new Vector3())
        const me = this.host.entity.getWorldPosition(new Vector3())
        const to = p.sub(me)
        if (this.host.plane === '2d') to.z = 0
        else to.y = 0
        if (to.lengthSq() < 1e-6) return true
        return to.normalize().dot(this.host.facing(new Vector3())) > 0.2
      }
    } else if (health.blocker) health.blocker = null
  }

  /** The blade's area this step: hits each object once per swing. */
  private strike(v: FightValues): Entity[] {
    const host = this.host
    const b = host.body(_c)
    const facing = host.facing(_f)
    const reach = v.attackReach > 0 ? v.attackReach : Math.max(0.6, b.height * 0.75, b.halfWidth * 2.2)
    const width = Math.max(b.height * (host.sideView ? 0.9 : 1.1), b.halfWidth * 3)
    _at.copy(_c).addScaledVector(facing, b.halfWidth * 0.6 + reach / 2)
    if (host.plane === '2d') {
      // A box along the facing on the game plane.
      const across = Math.abs(facing.x) > Math.abs(facing.y)
      _size.set(across ? reach : width, across ? width : reach, 1)
      if (host.sideView) _size.set(reach, b.height * 0.9, 1)
      _q.identity()
      if (Math.abs(facing.x) > 0.2 && Math.abs(facing.y) > 0.2) _q.setFromAxisAngle(new Vector3(0, 0, 1), Math.atan2(facing.y, facing.x)).normalize(), _size.set(reach, width, 1)
    } else {
      _size.set(width, b.height * 0.9, reach)
      _q.setFromAxisAngle(_up, Math.atan2(-facing.x, -facing.z))
    }
    const found = hitArea(this.game, _at, _size, { attacker: host.entity, rotation: _q })
    const hits: Entity[] = []
    for (const target of found) {
      if (this.struck.has(target)) continue
      this.struck.add(target)
      const info: DamageInfo = { amount: v.damage * this.combo.power, from: host.entity, knockback: v.knockback * this.combo.power, kind: 'melee' }
      const outcome = damage(this.game, target, info)
      if (outcome === 'ignored' || outcome === 'safe') continue
      hits.push(target)
      const where = target.getWorldPosition(new Vector3()).lerp(_at, 0.5)
      if (host.plane === '2d') where.z = target.getWorldPosition(new Vector3()).z + 0.01
      else where.y = _c.y
      if (v.hitEffect) this.game.effects?.spawn(v.hitEffect, where, { size: host.plane === '2d' ? 0.6 : 1 })
      if (v.hitSound) this.game.sound.play(outcome === 'blocked' ? 'builtin:hit-metal' : v.hitSound, { at: where, volume: 0.85 })
    }
    if (hits.length) this.game.events.emit('camera-shake', { strength: 0.06 * this.combo.power * shakingAmount(this.game), seconds: 0.12, scaled: true })
    return hits
  }
}

function comboSettings(v: FightValues): MeleeSettings {
  return { time: v.swingTime, combo: Math.max(1, Math.round(v.combo)), windup: v.windup ?? 0.22, active: 0.4, buffer: 0.2, reset: 0.45 }
}

// --- shots ---------------------------------------------------------------------------------

export interface ShotOptions {
  from: Entity | null
  at: Vector3
  direction: Vector3
  speed: number
  damage: number
  knockback?: number
  team: string
  /** A reusable object to shoot (empty: the built-in bolt). */
  object?: string
  plane: '2d' | '3d'
  hitSound?: string
  hitEffect?: string
  /** Seconds it flies at most. */
  life?: number
}

/**
 * Spawns a shot: the object given (with its own Projectile behavior if it
 * has one, else one is added) or the built-in bolt (a glowing effect that
 * needs no art), flying straight until it hits something.
 */
export function spawnShot(game: Game, o: ShotOptions): Entity | null {
  const params = {
    speed: o.speed,
    damage: o.damage,
    knockback: o.knockback ?? 1,
    team: o.team,
    life: o.life ?? 2.5,
    hitSound: o.hitSound ?? '',
    hitEffect: o.hitEffect ?? 'impact',
    direction: [o.direction.x, o.direction.y, o.direction.z] as [number, number, number],
  }
  try {
    if (o.object) {
      const shot = game.spawn(o.object, { position: o.at })
      const api = shot.get('Projectile') as { launch?: (p: typeof params, by: Entity | null) => void } | null
      if (api?.launch) api.launch(params, o.from)
      else console.warn(`The shot "${o.object}" has no Projectile behavior: add one to it so it flies and hits.`)
      return shot
    }
    const yaw = o.plane === '2d' ? Math.atan2(o.direction.y, o.direction.x) * (180 / Math.PI) : 0
    const shot = game.spawn({
      name: 'Bolt',
      transform: { position: [o.at.x, o.at.y, o.at.z + (o.plane === '2d' ? 0.05 : 0)], rotation: [0, 0, yaw] },
      components: {
        collider: { shape: 'sphere', size: [0.3, 0.3, 0.3], trigger: true },
        body: { kind: 'kinematic' },
        effect: { effect: 'builtin:magic-sparkle', size: o.plane === '2d' ? 0.35 : 0.5, loop: true },
        behaviors: { Projectile: {} },
      } as never,
    })
    const api = shot.get('Projectile') as { launch?: (p: typeof params, by: Entity | null) => void } | null
    api?.launch?.(params, o.from)
    return shot
  } catch (error) {
    console.warn(`Could not shoot: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}
