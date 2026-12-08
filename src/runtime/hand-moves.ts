/**
 * Things that snap back after a hand move (BUILD-PLAN 4g, "Rough edges, round 2").
 *
 * A behavior that keeps where its object started without hearing `edited` and without reading its
 * place while it starts (`BehaviorInstance.readStart`) is not restarted by a hand move: one that takes
 * its start lazily in `update` (`home ??= entity.position.clone()`), or reads `object3D.position` in
 * setup. After Continue it pulls its object back to the old place. This watch catches that: for a
 * moment of game time after a hand move ends (`WATCH_SECONDS`), the world measures what each of the
 * object's behavior hooks does to its local transform. A behavior whose own writes take the object
 * back by the hand move's reverse (all of it, give or take 30 %: a home + offset motion jumps back,
 * a lerp home slides back) and then keep it there (`STAY_SECONDS`, moving less than a fifth of the
 * move) is the one that ignored the move; it is restarted where the person put the object
 * (`SceneWorld.restartInstance`), once, and reported.
 *
 * What it never takes for a snap back: physics (falling, settling, being pushed: those happen in the
 * physics step, outside behavior hooks), a behavior's ordinary motion (something walking back the way
 * it was moved passes the old place and goes on; it does not stay there), moves too small to matter,
 * and turns or sizes that merely pass the old value (a turn or size has to jump back in one hook call).
 */
import { Quaternion, Vector3 } from 'three'

/** Game seconds after a hand move during which a pull back must reach the old place. */
const REACH_SECONDS = 0.5
/** Game seconds a pull back must then stay there (so ordinary motion that passes the old place is not one). */
const STAY_SECONDS = 0.2
/** Game seconds an object is watched after a hand move. */
export const WATCH_SECONDS = REACH_SECONDS + STAY_SECONDS
/** How far a pull back may move on while it stays (fraction of the move). */
const STAY_DRIFT = 0.2
/** A position move shorter than this (m) is not watched. */
const MIN_MOVE = 0.04
/** A turn smaller than this (radians) is not watched. */
const MIN_TURN = (10 * Math.PI) / 180
/** A size change smaller than this (log of the ratio) is not watched. */
const MIN_SIZE = Math.log(1.1)
/** How near the reverse of the move a pull must come (fraction of the move). */
const TOLERANCE = 0.3

export interface LocalPose {
  position: Vector3
  quaternion: Quaternion
  scale: Vector3
}

export type Channel = 'position' | 'rotation' | 'scale'

/** One object moved by hand: where it was before the move, where it was put, what its behaviors did since. */
export class HandMove {
  /** Game seconds watched so far (only after the move ended). */
  time = 0
  /** The move ended (a final `set-transform`): the watch runs from the next frame the game plays. */
  armed = false
  /** A pull back was found (and handled): not watched again for this move. */
  done = false
  /** Each behavior's own position changes since the move (local), summed; since when (game s) and from where it is back. */
  readonly pulls = new Map<object, { sum: Vector3; backSince: number; backAt: Vector3 }>()
  readonly to: LocalPose

  constructor(readonly from: LocalPose, to: LocalPose) {
    this.to = clonePose(to)
  }

  /** Moved again before the game went on: the same move, ending somewhere else. */
  moveTo(to: LocalPose, final: boolean): void {
    this.to.position.copy(to.position)
    this.to.quaternion.copy(to.quaternion)
    this.to.scale.copy(to.scale)
    this.pulls.clear()
    this.time = 0
    this.done = false
    this.armed = final
  }

  /** The channels this move changed enough to watch. */
  channels(): Channel[] {
    const out: Channel[] = []
    if (this.from.position.distanceTo(this.to.position) >= MIN_MOVE) out.push('position')
    if (this.from.quaternion.angleTo(this.to.quaternion) >= MIN_TURN) out.push('rotation')
    if (sizeDistance(this.from.scale, this.to.scale) >= MIN_SIZE) out.push('scale')
    return out
  }

  /**
   * One hook of `owner` ran: `before` is the object's local pose before it, `after` now. Returns the
   * channels it pulled back toward where the object was before the hand move (empty: none).
   */
  observe(owner: object, before: LocalPose, after: LocalPose): Channel[] {
    if (!this.armed || this.done) return []
    const out: Channel[] = []
    const distance = this.from.position.distanceTo(this.to.position)
    if (distance >= MIN_MOVE && !before.position.equals(after.position)) {
      let pull = this.pulls.get(owner)
      if (!pull) this.pulls.set(owner, (pull = { sum: new Vector3(), backSince: -1, backAt: new Vector3() }))
      pull.sum.add(_d.subVectors(after.position, before.position))
      // The move's reverse is from − to; the behavior's own writes add up to (nearly) it, and stay so.
      _r.subVectors(this.from.position, this.to.position)
      if (pull.sum.distanceTo(_r) > TOLERANCE * distance) pull.backSince = -1
      else if (pull.backSince < 0 || pull.sum.distanceTo(pull.backAt) > STAY_DRIFT * distance) {
        // Back at the old place (or still moving on through it): the stay starts now, if there is time left.
        pull.backSince = this.time <= REACH_SECONDS ? this.time : -1
        pull.backAt.copy(pull.sum)
      }
      if (pull.backSince >= 0 && this.time - pull.backSince >= STAY_SECONDS) out.push('position')
    }
    const turn = this.from.quaternion.angleTo(this.to.quaternion)
    if (turn >= MIN_TURN && before.quaternion.angleTo(this.from.quaternion) >= (1 - TOLERANCE) * turn && after.quaternion.angleTo(this.from.quaternion) <= Math.min(TOLERANCE * turn, 0.08)) out.push('rotation')
    const size = sizeDistance(this.from.scale, this.to.scale)
    if (size >= MIN_SIZE && sizeDistance(before.scale, this.from.scale) >= (1 - TOLERANCE) * size && sizeDistance(after.scale, this.from.scale) <= TOLERANCE * size) out.push('scale')
    return out
  }
}

const _d = new Vector3()
const _r = new Vector3()

/** The biggest log ratio between two scales' axes (0: the same size). */
function sizeDistance(a: Vector3, b: Vector3): number {
  const axis = (x: number, y: number) => (x > 0 && y > 0 ? Math.abs(Math.log(x / y)) : x === y ? 0 : Infinity)
  return Math.max(axis(a.x, b.x), axis(a.y, b.y), axis(a.z, b.z))
}

export function clonePose(pose: LocalPose): LocalPose {
  return { position: pose.position.clone(), quaternion: pose.quaternion.clone(), scale: pose.scale.clone() }
}

/** Copies an object's local pose into `out` (no allocation). */
export function readPose(object: { position: Vector3; quaternion: Quaternion; scale: Vector3 }, out: LocalPose): LocalPose {
  out.position.copy(object.position)
  out.quaternion.copy(object.quaternion)
  out.scale.copy(object.scale)
  return out
}

export const emptyPose = (): LocalPose => ({ position: new Vector3(), quaternion: new Quaternion(), scale: new Vector3(1, 1, 1) })
