/**
 * Movement of characters the game runs (Enemy, Companion), with the same
 * physics character as the player's behaviors: blocked by walls and
 * anything solid, sliding along them, stepping up small steps (3D), falling
 * by gravity (side view and 3D), turning toward where it goes. Knockback
 * from hits is added on top and fades. In 3D, one that falls off the world
 * (nothing below it) comes back where it started.
 */
import { Vector3 } from 'three'
import type { Character, Entity, Game } from '../api'
import { colliderExtent } from '../character2d/probe'
import { FallGuard } from './fall'

export type MoverPlane = '2d' | 'side' | '3d'

export interface MoverOptions {
  plane: MoverPlane
  /** m/s² toward the wanted velocity. */
  acceleration?: number
  /** Side view and 3D: m/s². */
  gravity?: number
  /** 3D: highest step it climbs (m). */
  stepHeight?: number
  /** 3D: steepest slope (radians). */
  maxSlope?: number
  /** 3D: turning speed (radians/s). */
  turnSpeed?: number
  /** 3D: falling this far off the world (nothing below) puts it back where it started (m; default 8, 0 never). */
  fallRespawn?: number
}

const _v = new Vector3()
const _from = new Vector3()
const _dir = new Vector3()

export class Mover {
  readonly character: Character
  /** Velocity it moves with (m/s, world); y is the fall speed in side view and 3D. */
  readonly velocity = new Vector3()
  /** Where it faces (unit; 2D: x/y, 3D: x/z). */
  readonly facing = new Vector3()
  private readonly knock = new Vector3()
  private yaw: number
  /** Seconds it has stood still (moves are skipped while it does). */
  private restFor = 0
  /** Objects its moves go through (see `Character.move`). */
  passThrough: ((entity: Entity) => boolean) | null = null
  /** 3D: where it started, and the watch for falling off the world. */
  private readonly home = new Vector3()
  private readonly fall: FallGuard | null

  constructor(
    private readonly game: Game,
    private readonly entity: Entity,
    public options: MoverOptions,
  ) {
    const o = options
    this.character =
      o.plane === '3d'
        ? game.physics.addCharacter(entity, { stepHeight: o.stepHeight ?? 0.35, maxSlope: o.maxSlope ?? 0.87 })
        : o.plane === 'side'
          ? game.physics.addCharacter(entity, { stepHeight: 0.15, maxSlope: 0.87, snapToGround: 0.2 })
          : game.physics.addCharacter(entity, { stepHeight: 0, maxSlope: Math.PI / 2, snapToGround: 0 })
    if (o.plane === '3d') {
      entity.getForward(this.facing).setY(0)
      if (this.facing.lengthSq() < 1e-6) this.facing.set(0, 0, -1)
      this.facing.normalize()
    } else if (o.plane === 'side') this.facing.set(entity.sprite?.flipX ? -1 : 1, 0, 0)
    else this.facing.set(0, -1, 0)
    this.yaw = Math.atan2(-this.facing.x, -this.facing.z)
    entity.getWorldPosition(this.home)
    this.fall = o.plane === '3d' ? new FallGuard(game, entity) : null
  }

  get grounded(): boolean {
    return this.character.grounded
  }

  /** Where it is now is where it started (moved by hand): off the edge of the world, it comes back here. */
  rehome(): void {
    this.entity.getWorldPosition(this.home)
  }

  /** Ground speed achieved by the last move (m/s). */
  get speed(): number {
    const v = this.character.velocity
    return this.options.plane === '3d' ? Math.hypot(v.x, v.z) : this.options.plane === 'side' ? Math.abs(v.x) : Math.hypot(v.x, v.y)
  }

  /** A push (world direction, unit) of `strength` m/s that fades over a moment. */
  push(direction: Vector3, strength: number): void {
    this.knock.copy(direction)
    if (this.options.plane === '3d') this.knock.y = 0
    else this.knock.z = 0
    if (this.knock.lengthSq() < 1e-8) return
    this.knock.normalize().multiplyScalar(strength)
    if (this.options.plane === 'side') this.velocity.y = Math.max(this.velocity.y, strength * 0.6)
  }

  /** Turns to face a world direction (3D turns at its turn speed in `move`). */
  face(direction: Vector3): void {
    _v.copy(direction)
    if (this.options.plane === '3d') _v.y = 0
    else _v.z = 0
    if (this.options.plane === 'side') _v.set(Math.sign(_v.x) || this.facing.x, 0, 0)
    if (_v.lengthSq() < 1e-8) return
    this.facing.copy(_v.normalize())
  }

  /**
   * One fixed step toward `wanted` (world m/s; in side view only x counts).
   * Faces where it goes unless `keepFacing`.
   */
  move(wanted: Vector3, dt: number, keepFacing = false): void {
    const o = this.options
    // Standing still on the ground with nothing pushing it: no need to ask physics (hundreds of idle enemies stay cheap).
    const still = wanted.lengthSq() < 1e-6 && this.knock.lengthSq() < 1e-6 && Math.abs(this.velocity.x) + Math.abs(this.velocity.z) + (o.plane === '2d' ? Math.abs(this.velocity.y) : 0) < 1e-4
    if (still && (o.plane === '2d' || this.character.grounded) && this.restFor > 0.05) {
      this.restFor += dt
      // Now and then anyway: what it stands on may have gone (3D, side view).
      if (o.plane === '2d' || this.restFor < 0.5) return
      this.restFor = 0.06
    } else if (still) this.restFor += dt
    else this.restFor = 0
    const accel = (o.acceleration ?? 30) * dt
    const v = this.velocity
    if (o.plane === '2d') {
      const dx = wanted.x - v.x
      const dy = wanted.y - v.y
      const d = Math.hypot(dx, dy)
      if (d <= accel) v.set(wanted.x, wanted.y, 0)
      else v.set(v.x + (dx / d) * accel, v.y + (dy / d) * accel, 0)
    } else {
      const ax = wanted.x - v.x
      const az = o.plane === '3d' ? wanted.z - v.z : 0
      const d = Math.hypot(ax, az)
      if (d <= accel) {
        v.x = wanted.x
        if (o.plane === '3d') v.z = wanted.z
      } else {
        v.x += (ax / d) * accel
        if (o.plane === '3d') v.z += (az / d) * accel
      }
      const g = o.gravity ?? (o.plane === 'side' ? 40 : 22)
      v.y = this.character.grounded && v.y <= 0 ? -1 : Math.max(-30, v.y - g * dt)
    }
    // Knockback on top, fading.
    _v.copy(v).add(this.knock)
    this.knock.multiplyScalar(Math.max(0, 1 - 9 * dt))
    if (this.knock.lengthSq() < 0.01) this.knock.set(0, 0, 0)
    this.character.move(_v, dt, this.passThrough ? { passThrough: this.passThrough } : undefined)
    if (o.plane !== '2d' && this.character.grounded && v.y < 0) v.y = 0
    if (this.fall?.check(this.character.grounded, o.fallRespawn ?? 8, dt)) {
      // Off the edge of the world: back where it started.
      if (this.entity.body) this.entity.body.teleport(this.home)
      else this.entity.position.copy(this.home)
      v.set(0, 0, 0)
      this.knock.set(0, 0, 0)
      this.fall.reset()
      return
    }
    if (this.fall?.takeRescued()) v.set(0, 0, 0)
    // Bumping into walls stops the push into them.
    const got = this.character.velocity
    if (o.plane === '2d') {
      if (Math.abs(got.x) < Math.abs(v.x) * 0.5) v.x = got.x
      if (Math.abs(got.y) < Math.abs(v.y) * 0.5) v.y = got.y
    }
    if (!keepFacing) {
      const moving = o.plane === '3d' ? Math.hypot(wanted.x, wanted.z) : o.plane === 'side' ? Math.abs(wanted.x) : Math.hypot(wanted.x, wanted.y)
      if (moving > 0.2) this.face(wanted)
    }
    if (o.plane === '3d') {
      const want = Math.atan2(-this.facing.x, -this.facing.z)
      const delta = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw))
      const max = (o.turnSpeed ?? 9) * dt
      this.yaw += Math.max(-max, Math.min(max, delta))
      this.entity.rotation.set(0, this.yaw, 0)
    }
  }

  /** Side view: no ground just ahead of its feet. */
  ledgeAhead(): boolean {
    const e = colliderExtent(this.entity)
    this.entity.getWorldPosition(_from)
    _from.set(_from.x + this.facing.x * (e.halfWidth + 0.15), _from.y + e.bottom + 0.2, 0)
    return !this.game.physics.raycast(_from, _dir.set(0, -1, 0), 0.7, { exclude: this.entity })
  }

  /** Something solid within `reach` ahead at body height (2D). */
  wallAhead(reach = 0.1): boolean {
    const e = colliderExtent(this.entity)
    this.entity.getWorldPosition(_from)
    _from.y += e.bottom + e.height * 0.5
    _from.z = 0
    _dir.copy(this.facing).setZ(0)
    if (_dir.lengthSq() < 1e-6) return false
    _dir.normalize()
    const size = Math.abs(_dir.y) > Math.abs(_dir.x) ? e.height / 2 : e.halfWidth
    const hit = this.game.physics.raycast(_from, _dir, size + reach, { exclude: this.entity })
    return !!hit && !hit.entity.collider?.trigger && (!hit.entity.body || hit.entity.body.kind === 'static')
  }
}
