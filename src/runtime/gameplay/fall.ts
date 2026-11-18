/**
 * Falling off the world (3D): a character that walks or jumps off the edge
 * of a terrain, an arena floor or a level falls with nothing below it, for
 * ever. `FallGuard` notices that: a character more than `depth` meters
 * below the last ground it stood on, with no solid ground anywhere below
 * it, has left the world. A deep drop onto real ground (a pit with a floor,
 * a cliff) is not a fall out of the world and never counts.
 *
 * The engine's 3D characters (ThirdPersonCharacter, FirstPersonCharacter)
 * and walkers (Enemy, Companion, Wanderer) use it to come back; a
 * project's own behaviors can too:
 *
 *   const guard = new FallGuard(game, entity)
 *   // after moving, every fixed step:
 *   if (guard.check(character.grounded, 8)) respawn()
 */
import { Vector3 } from 'three'
import type { Entity, Game } from '../api'

const DOWN = new Vector3(0, -1, 0)
const UP = new Vector3(0, 1, 0)
const _at = new Vector3()
const _to = new Vector3()

/** How far under a terrain's surface (meters) a character in the air counts as fallen through it. */
const UNDER_GROUND = 0.6

/** How far below its last ground a fall always counts, even with something far below (a world with no bottom worth reaching). */
const NO_BOTTOM = 500

export class FallGuard {
  /** Height of the last ground it stood on (world meters); NaN before the first check. */
  private ground = Number.NaN
  /** Seconds until the next look below (the ray is cheap, but not needed every step). */
  private wait = 0
  /** Seconds until the next look for a terrain overhead (in the air only). */
  private look = 0
  /** Put back on top of a terrain it fell through, since this was last read (see `takeRescued`). */
  private rescuedFlag = false

  constructor(
    private readonly game: Game,
    private readonly entity: Entity,
  ) {}

  /**
   * Call after the character moved. True when it has fallen `depth` meters
   * below its last ground with nothing solid below it (0 or less: never;
   * falling through a terrain's ground is put right either way).
   */
  check(grounded: boolean, depth: number, dt = 1 / 60): boolean {
    if (this.entity.destroyed) return false
    const y = this.entity.getWorldPosition(_at).y
    if (grounded || Number.isNaN(this.ground)) {
      this.ground = y
      this.wait = 0
      this.look = 0
      return false
    }
    this.look -= dt
    if (this.look <= 0) {
      this.look = 0.1
      if (this.rescue()) return false
    }
    if (!(depth > 0)) return false
    if (y > this.ground - depth) return false
    if (y < this.ground - Math.max(NO_BOTTOM, depth)) return true
    this.wait -= dt
    if (this.wait > 0) return false
    this.wait = 0.1
    // Solid ground somewhere below (a pit's floor, the foot of a cliff): a long drop, not out of the world.
    return !this.game.physics.raycast(_at, DOWN, 100_000, { exclude: this.entity })
  }

  /** True once after it was put back on top of a terrain it fell through (then its fall speed should go). */
  takeRescued(): boolean {
    const was = this.rescuedFlag
    this.rescuedFlag = false
    return was
  }

  /** After a respawn: the new place is where it stands. */
  reset(): void {
    this.ground = Number.NaN
    this.wait = 0
    this.look = 0
    this.rescuedFlag = false
  }

  /** Under a terrain's surface (fallen through it): back on top, right there. */
  private rescue(): boolean {
    const at = this.entity.getWorldPosition(_at)
    const hit = this.game.physics.raycast(at, UP, 2000, { exclude: this.entity })
    const terrain = hit?.entity.terrain ?? null
    if (!terrain || !terrain.contains(at.x, at.z)) return false
    const surface = terrain.heightAt(at.x, at.z)
    if (!(surface - at.y > UNDER_GROUND)) return false
    _to.set(at.x, surface + 0.05, at.z)
    if (this.entity.body) this.entity.body.teleport(_to)
    else this.entity.position.copy(_to)
    this.ground = _to.y
    this.wait = 0
    this.rescuedFlag = true
    return true
  }
}
