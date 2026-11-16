/**
 * Secondary motion of a cloak (or cape, or long coat tail) on top of
 * whatever animation plays: a chain of bones named `cloak_01`, `cloak_02`...
 * (the built-in hero has three) hangs toward the ground when the body leans
 * or rolls, lifts behind when the character runs, swings when it stops or
 * turns, and lifts when it falls. Clips that animate the cloak themselves
 * keep their motion and only get the swing on top.
 *
 *   const cloak = CloakChain.attach(instance)   // null without cloak bones
 *   cloak?.update(dt)                           // after the animation each frame
 *   cloak?.settle()                             // a still pose (editor poses, paused)
 *
 * Bone frames follow the hero's: the cloak hangs along -Y, the character
 * faces +Z, +X pitch lifts the cloak backward.
 */
import { Euler, Quaternion, Vector3, type Object3D } from 'three'

const SHARE = [0.55, 0.28, 0.17]
const STIFFNESS = [70, 48, 34]
const DAMPING = [9, 7, 5.5]
const STEP = 1 / 90

interface Link {
  bone: Object3D
  rest: Quaternion
  base: Quaternion
  written: Quaternion
  pitch: number
  roll: number
  vPitch: number
  vRoll: number
}

const tmpQ = new Quaternion()
const tmpE = new Euler()
const tmpV = new Vector3()
const want = new Vector3()
const angles: [number, number] = [0, 0]
const angles0: [number, number] = [0, 0]

export class CloakChain {
  private readonly links: Link[]
  private readonly parent: Object3D
  private readonly last = new Vector3()
  private readonly velocity = new Vector3()
  private hasLast = false
  private clock = 0

  private constructor(bones: Object3D[]) {
    this.parent = bones[0]!.parent!
    this.links = bones.map((bone) => ({
      bone,
      rest: bone.quaternion.clone(),
      base: bone.quaternion.clone(),
      written: new Quaternion(NaN, NaN, NaN, NaN),
      pitch: 0,
      roll: 0,
      vPitch: 0,
      vRoll: 0,
    }))
  }

  /** The cloak chain of a model copy (`cloak_01`, `cloak_02`... each the child of the one before), or null. */
  static attach(instance: Object3D): CloakChain | null {
    const bones: Object3D[] = []
    let bone = instance.getObjectByName('cloak_01') ?? null
    while (bone && bones.length < 8) {
      bones.push(bone)
      const next = `cloak_${String(bones.length + 1).padStart(2, '0')}`
      bone = bone.children.find((c) => c.name === next) ?? null
    }
    if (!bones.length || !bones[0]!.parent) return null
    const chain = new CloakChain(bones)
    chain.settle()
    return chain
  }

  /** Takes up what the animation wrote this frame (bones it left alone keep their base). */
  private readBase(): boolean {
    let animated = false
    for (const l of this.links) {
      if (!l.bone.quaternion.equals(l.written)) l.base.copy(l.bone.quaternion)
      if (Math.abs(l.base.dot(l.rest)) < 0.9995) animated = true
    }
    return animated
  }

  /** Pitch and roll in the back's frame that point the cloak along `dir` (world). */
  private anglesFor(dir: Vector3, out: [number, number]): [number, number] {
    const d = tmpV.copy(dir).normalize().applyQuaternion(tmpQ)
    out[0] = Math.atan2(-d.z, -d.y)
    out[1] = Math.atan2(d.x, -d.y)
    return out
  }

  /**
   * Where the chain wants to be: [pitch, roll] of the whole cloak, radians.
   * It hangs toward the ground and trails behind the way the body moves
   * (`velocity`, world m/s), worked out in the world: the back it hangs
   * from leans and twists with the clip.
   */
  private target(animated: boolean, velocity: Vector3 | null): [number, number] {
    this.parent.updateWorldMatrix(true, false)
    this.parent.getWorldQuaternion(tmpQ).invert()
    want.set(0, -1, 0)
    if (velocity) {
      // Trails behind: ~45° at a run, more at a sprint; lifts when falling, hangs lower when rising.
      let hx = -velocity.x * 0.17
      let hz = -velocity.z * 0.17
      const h = Math.hypot(hx, hz)
      if (h > 1.6) (hx *= 1.6 / h), (hz *= 1.6 / h)
      want.x += hx
      want.z += hz
      want.y += Math.max(-0.3, Math.min(0.75, -velocity.y * 0.06))
    }
    const [pitch, roll] = this.anglesFor(want, angles)
    // Clips that move the cloak themselves decided where it hangs: only some of the trailing on top.
    if (animated) {
      const [p0, r0] = this.anglesFor(want.set(0, -1, 0), angles0)
      return [Math.max(-0.4, Math.min(1.2, 0.35 * (pitch - p0))), Math.max(-0.5, Math.min(0.5, 0.35 * (roll - r0)))]
    }
    // Not far forward: a cloak drapes over the back and hips when the body bends over.
    return [Math.max(-0.4, Math.min(1.5, pitch)), Math.max(-0.7, Math.min(0.7, roll))]
  }

  private write(): void {
    for (const l of this.links) {
      tmpE.set(l.pitch, 0, l.roll)
      l.bone.quaternion.copy(l.base).multiply(tmpQ.setFromEuler(tmpE))
      l.written.copy(l.bone.quaternion)
    }
  }

  /** A still pose: hanging toward the ground, no swing. */
  settle(): void {
    const animated = this.readBase()
    const [pitch, roll] = this.target(animated, null)
    this.links.forEach((l, i) => {
      l.pitch = pitch * SHARE[Math.min(i, SHARE.length - 1)]!
      l.roll = roll * SHARE[Math.min(i, SHARE.length - 1)]!
      l.vPitch = 0
      l.vRoll = 0
    })
    this.hasLast = false
    this.write()
  }

  /** Swings the cloak for `dt` seconds of movement (call after the animation of the frame). */
  update(dt: number): void {
    if (!(dt > 0)) return
    const animated = this.readBase()
    // How the top of the cloak moves (world).
    this.parent.updateWorldMatrix(true, false)
    this.links[0]!.bone.getWorldPosition(tmpV)
    if (this.hasLast) {
      const v = tmpV.clone().sub(this.last).divideScalar(dt)
      // A teleport (respawn, editor move) is not a gust of wind.
      if (v.lengthSq() > 30 * 30) v.set(0, 0, 0)
      this.velocity.lerp(v, Math.min(1, dt * 14))
    }
    this.last.copy(tmpV)
    this.hasLast = true
    const [pitch, roll] = this.target(animated, this.velocity)
    this.clock += dt
    const speed = Math.hypot(this.velocity.x, this.velocity.z)
    const steps = Math.min(8, Math.ceil(dt / STEP))
    const h = dt / steps
    this.links.forEach((l, i) => {
      const share = SHARE[Math.min(i, SHARE.length - 1)]!
      const k = STIFFNESS[Math.min(i, STIFFNESS.length - 1)]!
      const c = DAMPING[Math.min(i, DAMPING.length - 1)]!
      // Lower parts flutter a little at speed.
      const flutter = i === 0 ? 0 : 0.05 * Math.min(1, speed / 5) * Math.sin(this.clock * 11 + i * 1.7)
      const tp = pitch * share + flutter
      const tr = roll * share
      for (let s = 0; s < steps; s++) {
        l.vPitch += (k * (tp - l.pitch) - c * l.vPitch) * h
        l.vRoll += (k * (tr - l.roll) - c * l.vRoll) * h
        l.pitch += l.vPitch * h
        l.roll += l.vRoll * h
      }
      l.pitch = Math.max(-0.35, Math.min(1.6, l.pitch))
      l.roll = Math.max(-0.8, Math.min(0.8, l.roll))
    })
    this.write()
  }
}
