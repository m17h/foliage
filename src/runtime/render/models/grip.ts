/**
 * A blade held in a hand while clips made for empty hands play: the built-in
 * hero carries its sword through idle, walk, run and jump clips of the
 * animation packs, whose relaxed hand would point the blade backward. While
 * such a clip plays, the hand turns (the least it can) so the blade points
 * down and ahead along the leg; sword clips (attacks, the block) keep their
 * own grip. The change blends in and out over a short time.
 *
 *   const grip = HeldBlade.attach(instance, 'hand_r')   // the blade along the hand's +Z
 *   grip?.update(dt, HeldBlade.holds(clipName))          // after the animation each frame
 *   grip?.settle(HeldBlade.holds(clipName))              // a still pose
 */
import { Quaternion, Vector3, type Object3D } from 'three'

/** Clips that hold the blade themselves. */
const BLADE_CLIP = /sword|attack|slash|block|combo|stab|swing|parry|heavy/i
/** Where the blade points, in the body's frame (faces +Z, left +X): down along the right leg, a little ahead and out. */
const RESTING = new Vector3(-0.14, -0.82, 0.55).normalize()
const BLEND = 0.15

const qBody = new Quaternion()
const qHand = new Quaternion()
const qParent = new Quaternion()
const qTurn = new Quaternion()
const IDENTITY = new Quaternion()
const blade = new Vector3()
const goal = new Vector3()

export class HeldBlade {
  private weight = 0

  private constructor(
    private readonly hand: Object3D,
    private readonly body: Object3D,
  ) {}

  /** For a model copy whose `handBone` holds a blade along its +Z; null without that bone or a pelvis. */
  static attach(instance: Object3D, handBone: string): HeldBlade | null {
    const hand = instance.getObjectByName(handBone)
    const body = instance.getObjectByName('pelvis')
    return hand?.parent && body ? new HeldBlade(hand, body) : null
  }

  /** Does `clip` leave the blade to this (a clip for empty hands)? */
  static holds(clip: string): boolean {
    return !BLADE_CLIP.test(clip)
  }

  private apply(): void {
    if (this.weight <= 0.001) return
    this.hand.parent!.updateWorldMatrix(true, false)
    this.body.getWorldQuaternion(qBody)
    this.hand.getWorldQuaternion(qHand)
    blade.set(0, 0, 1).applyQuaternion(qHand)
    goal.copy(RESTING).applyQuaternion(qBody)
    qTurn.setFromUnitVectors(blade, goal)
    if (this.weight < 1) qTurn.copy(IDENTITY.clone().slerp(qTurn, this.weight))
    qHand.premultiply(qTurn)
    this.hand.parent!.getWorldQuaternion(qParent).invert()
    this.hand.quaternion.copy(qParent.multiply(qHand))
  }

  /** Blends toward holding (or not) for `dt` seconds, then turns the hand. */
  update(dt: number, holds: boolean): void {
    const target = holds ? 1 : 0
    const step = dt > 0 ? dt / BLEND : 1
    this.weight = target > this.weight ? Math.min(target, this.weight + step) : Math.max(target, this.weight - step)
    this.apply()
  }

  /** A still pose. */
  settle(holds: boolean): void {
    this.weight = holds ? 1 : 0
    this.apply()
  }
}
