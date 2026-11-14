/**
 * What a clip does on a model's own skeleton, measured from the feet and
 * hands (once per clip, cached by the stack):
 *
 *   - ground speed: how fast the body must move for a planted foot not to
 *     slide, from the planted foot's velocity in an in-place cycle (model
 *     units per second) and the direction it travels;
 *   - footsteps: when each foot plants (events, and the phase used to keep
 *     the feet of blended walk / run cycles in step);
 *   - takeoff and touchdown of jumps (so a jump starts at the push-off and a
 *     landing at the contact, not at the clip's wind-up);
 *   - the hit moment of an attack (the fastest hand).
 *
 * Model space: the model file's coordinates, +Z forward, +Y up.
 */
import { Matrix4, Quaternion, Vector3, type AnimationClip, type Object3D } from 'three'
import { ClipSampler, Pose } from './sampler'
import type { AnimRig } from './rig'

export interface Footstep {
  /** Seconds into the clip. */
  at: number
  foot: 'left' | 'right'
}

export interface ClipAnalysis {
  /** Model units per second the body travels with planted feet not sliding (0 in place). */
  speed: number
  /** Direction of travel in model space (unit x, z; +Z forward). */
  dirX: number
  dirZ: number
  footsteps: Footstep[]
  /** 0..1: where the first left-foot plant is in the cycle (what synchronized blends align). */
  phase: number
  /** Seconds: both feet leave the ground (jumps), or null. */
  takeoff: number | null
  /** Seconds: a foot reaches the ground after being in the air (landings), or null. */
  touchdown: number | null
  /** Seconds: the fastest moment of a hand (the hit of an attack), or null without hands. */
  strike: number | null
  /** Height of the hips over the ground at rest, model units (0 when unknown). */
  hipHeight: number
  /** Seconds. */
  duration: number
}

const _m = new Matrix4()
const _q = new Quaternion()
const _p = new Vector3()
const _s = new Vector3()

/** Model-space positions of chosen nodes for a pose (forward kinematics over the rig). */
class Kinematics {
  private readonly world: Matrix4[]
  private readonly base: Matrix4[]

  constructor(
    private readonly rig: AnimRig,
    root: Object3D,
  ) {
    this.world = rig.nodes.map(() => new Matrix4())
    // Transform of whatever sits between the model root and each top bone (an armature's scale or turn).
    root.updateMatrixWorld(true)
    const rootInv = new Matrix4().copy(root.matrixWorld).invert()
    this.base = rig.nodes.map((node, i) => (rig.parent[i]! >= 0 || !node.parent ? new Matrix4() : new Matrix4().multiplyMatrices(rootInv, node.parent.matrixWorld)))
  }

  solve(pose: Pose): void {
    const { rig, world } = this
    for (let i = 0; i < rig.count; i++) {
      _p.fromArray(pose.t, i * 3)
      _q.fromArray(pose.r, i * 4)
      _s.fromArray(pose.s, i * 3)
      _m.compose(_p, _q, _s)
      const p = rig.parent[i]!
      world[i]!.multiplyMatrices(p >= 0 ? world[p]! : this.base[i]!, _m)
    }
  }

  position(i: number, target: Vector3): Vector3 {
    return target.setFromMatrixPosition(this.world[i]!)
  }
}

const EMPTY: ClipAnalysis = { speed: 0, dirX: 0, dirZ: 1, footsteps: [], phase: 0, takeoff: null, touchdown: null, strike: null, hipHeight: 0, duration: 0 }

/**
 * Measures `clip` (best: its in-place copy) on `rig`. `root` is the model
 * root the rig was made from (its armature transforms count).
 */
export function analyzeClip(clip: AnimationClip, rig: AnimRig, root: Object3D): ClipAnalysis {
  const footL = rig.slot.get('foot_l')
  const footR = rig.slot.get('foot_r')
  const hips = rig.slot.get('pelvis')
  if (!rig.humanoid || footL === undefined || footR === undefined || hips === undefined || !(clip.duration > 0)) return { ...EMPTY, footsteps: [], duration: clip.duration }
  const sampler = new ClipSampler(clip, rig)
  const kin = new Kinematics(rig, root)
  const pose = new Pose(rig.count)
  const ballL = rig.slot.get('ball_l')
  const ballR = rig.slot.get('ball_r')
  const handL = rig.slot.get('hand_l')
  const handR = rig.slot.get('hand_r')

  // Rest: ground and hip height.
  pose.setRest(rig)
  kin.solve(pose)
  const v = new Vector3()
  const w = new Vector3()
  /** The lowest point of a foot: the ankle, or the ball when the foot stands on its toes. */
  const low = (foot: number, ball: number | undefined, target: Vector3): Vector3 => {
    kin.position(foot, target)
    if (ball !== undefined && kin.position(ball, w).y < target.y) target.copy(w)
    return target
  }
  const restGround = Math.min(low(footL, ballL, v).y, low(footR, ballR, v).y)
  const hipHeight = Math.max(1e-3, kin.position(hips, v).y - restGround)

  const n = Math.max(24, Math.min(600, Math.round(clip.duration * 60)))
  const dt = clip.duration / n
  const L: Vector3[] = []
  const R: Vector3[] = []
  const HL: Vector3[] = []
  const HR: Vector3[] = []
  for (let i = 0; i <= n; i++) {
    sampler.sample(i * dt, pose)
    kin.solve(pose)
    L.push(low(footL, ballL, new Vector3()))
    R.push(low(footR, ballR, new Vector3()))
    if (handL !== undefined) HL.push(kin.position(handL, new Vector3()))
    if (handR !== undefined) HR.push(kin.position(handR, new Vector3()))
  }
  let clipGround = Infinity
  for (let i = 0; i <= n; i++) clipGround = Math.min(clipGround, L[i]!.y, R[i]!.y)
  const ground = Math.min(restGround, clipGround)
  const near = 0.06 * hipHeight
  const contactL = L.map((p) => p.y < ground + near)
  const contactR = R.map((p) => p.y < ground + near)

  // Ground speed: velocity of the planted (lower, touching) foot, reversed.
  const vx: number[] = []
  const vz: number[] = []
  for (let i = 0; i < n; i++) {
    const left = L[i]!.y <= R[i]!.y
    const a = left ? L : R
    const c = left ? contactL : contactR
    if (!c[i] || !c[i + 1] || (L[i + 1]!.y <= R[i + 1]!.y) !== left) continue
    vx.push(-(a[i + 1]!.x - a[i]!.x) / dt)
    vz.push(-(a[i + 1]!.z - a[i]!.z) / dt)
  }
  let speed = 0
  let dirX = 0
  let dirZ = 1
  if (vx.length >= Math.max(3, n * 0.05)) {
    const mx = vx.reduce((s, x) => s + x, 0) / vx.length
    const mz = vz.reduce((s, z) => s + z, 0) / vz.length
    const len = Math.hypot(mx, mz)
    if (len > 0.02 * hipHeight) {
      dirX = mx / len
      dirZ = mz / len
      const along = vx.map((x, i) => x * dirX + vz[i]! * dirZ).sort((a, b) => a - b)
      speed = Math.max(0, along[Math.floor(along.length / 2)]!)
    }
  }

  // Footsteps: a foot comes down onto the ground (cyclic for loops).
  const footsteps: Footstep[] = []
  const edges = (contact: boolean[], foot: 'left' | 'right') => {
    for (let i = 1; i <= n; i++) if (contact[i] && !contact[i - 1]) footsteps.push({ at: i * dt, foot })
  }
  edges(contactL, 'left')
  edges(contactR, 'right')
  // Walks keep both feet near the ground: the lower foot changing is the step.
  if (speed > 0 && footsteps.length < 2) {
    footsteps.length = 0
    let lower: 'left' | 'right' = L[0]!.y <= R[0]!.y ? 'left' : 'right'
    for (let i = 1; i <= n; i++) {
      const d = L[i]!.y - R[i]!.y
      const now: 'left' | 'right' = d < -0.01 * hipHeight ? 'left' : d > 0.01 * hipHeight ? 'right' : lower
      if (now !== lower) footsteps.push({ at: i * dt, foot: now })
      lower = now
    }
  }
  footsteps.sort((a, b) => a.at - b.at)
  const firstLeft = footsteps.find((f) => f.foot === 'left')
  const firstRight = footsteps.find((f) => f.foot === 'right')
  const phase = firstLeft ? firstLeft.at / clip.duration : firstRight ? (firstRight.at / clip.duration + 0.5) % 1 : 0

  // Jumps: both feet off the ground (clearly), then a foot back down.
  const lift = 0.12 * hipHeight
  let takeoff: number | null = null
  let touchdown: number | null = null
  let air = false
  for (let i = 0; i <= n; i++) {
    const off = L[i]!.y > ground + lift && R[i]!.y > ground + lift
    if (off && !air) {
      air = true
      if (takeoff === null && i > 0) takeoff = i * dt
    } else if (!off && air && (contactL[i] || contactR[i])) {
      air = false
      if (touchdown === null) touchdown = i * dt
    }
  }

  // Strike: the fastest hand, away from the ends.
  let strike: number | null = null
  if (HL.length || HR.length) {
    let best = 0
    for (let i = Math.floor(n * 0.1); i < Math.ceil(n * 0.9); i++) {
      for (const H of [HL, HR]) {
        if (!H.length) continue
        const d = H[i + 1]!.distanceTo(H[i]!) / dt
        if (d > best) {
          best = d
          strike = (i + 0.5) * dt
        }
      }
    }
  }
  return { speed, dirX, dirZ, footsteps, phase, takeoff, touchdown, strike, hipHeight, duration: clip.duration }
}
