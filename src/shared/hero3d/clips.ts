/**
 * The built-in hero's animations, made in code: idle, walk, run, sprint,
 * jump, fall, land, attack, dodge roll, hurt and defeated, named the way the
 * character animator recognizes them (`Idle_Loop`, `Sword_Attack`, `Roll`,
 * `Death`...). All in place (the game moves the character). Rotations are in
 * the character's own axes (every bone's rest rotation is identity, T-pose):
 *
 *   arms hang down with Z (left -, right +), swing forward with -X, elbows
 *   bend forward with Y (left -, right +); legs swing forward with -X, knees
 *   bend with +X, toes point down with +X; the spine and head bend forward
 *   with +X and turn with Y; the cloak lifts backward with +X; the sword hand
 *   tips the blade down along the arm with -Y.
 */
export type Euler = [number, number, number]
export interface BonePose { r?: Euler; t?: [number, number, number] }
export type Pose = Record<string, BonePose>

export interface HeroClip {
  name: string
  /** Seconds. */
  duration: number
  loop: boolean
  /** The pose at a point of the clip (0..1). */
  pose(p: number): Pose
}

const TAU = Math.PI * 2
const sin = (p: number) => Math.sin(TAU * p)
const cos = (p: number) => Math.cos(TAU * p)
const smooth = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x) }
/** Value at p from keys [p, value] (smoothly between keys). */
function keys(p: number, k: [number, number][]): number {
  if (p <= k[0]![0]) return k[0]![1]
  for (let i = 0; i + 1 < k.length; i++) {
    const [a, va] = k[i]!
    const [b, vb] = k[i + 1]!
    if (p <= b) return va + (vb - va) * smooth((p - a) / (b - a))
  }
  return k[k.length - 1]![1]
}

/** Both arms: down (degrees from the T-pose), forward swing, elbow bend, outward spread. */
function arm(side: 'l' | 'r', down: number, swing: number, elbow: number, spread = 0, twist = 0): Pose {
  const s = side === 'l' ? 1 : -1
  return {
    [`upperarm_${side}`]: { r: [-swing, twist * s, -(down - spread) * s] },
    [`lowerarm_${side}`]: { r: [0, -elbow * s, 0] },
  }
}
function leg(side: 'l' | 'r', swing: number, knee: number, toe = 0, spread = 0): Pose {
  const s = side === 'l' ? 1 : -1
  return {
    [`thigh_${side}`]: { r: [-swing, 0, spread * s] },
    [`calf_${side}`]: { r: [knee, 0, 0] },
    [`foot_${side}`]: { r: [toe, 0, 0] },
  }
}
const merge = (...poses: Pose[]): Pose => Object.assign({}, ...poses)
/** The sword hand: pitch tips the blade from pointing ahead (0) down along the leg (+) or up (-); roll turns the wrist. */
const swordHand = (pitch: number, roll = 0): Pose => ({ hand_r: { r: [roll, -pitch, 0] } })
const cloak = (lift: number, wave: number): Pose => ({
  cloak_01: { r: [lift * 0.55 + wave, 0, 0] },
  cloak_02: { r: [lift * 0.3 + wave * 0.6, 0, 0] },
  cloak_03: { r: [lift * 0.2 + wave * 0.4, 0, 0] },
})

/** A walk, run or sprint cycle. */
function gait(p: number, o: { swing: number; knee: number; kneeBase: number; arm: number; elbow: number; lean: number; bob: number; cloak: number; twist: number }): Pose {
  const s = sin(p)
  const c = cos(p)
  const passL = Math.max(0, c)
  const passR = Math.max(0, -c)
  return merge(
    leg('l', o.swing * s, o.kneeBase + o.knee * passL, -0.35 * o.swing * s + 12 * passL),
    leg('r', -o.swing * s, o.kneeBase + o.knee * passR, 0.35 * o.swing * s + 12 * passR),
    arm('l', 76 - o.elbow * 0.1, -o.arm * s, o.elbow, 4),
    arm('r', 76 - o.elbow * 0.1, o.arm * s, o.elbow, 4),
    swordHand(55 - o.elbow * 0.3),
    {
      pelvis: { t: [0, -o.bob * Math.abs(s) + o.bob * 0.4, 0], r: [0, o.twist * s, 0] },
      spine_01: { r: [o.lean * 0.4, -o.twist * 0.5 * s, 0] },
      spine_03: { r: [o.lean * 0.6, -o.twist * s, 0] },
      neck_01: { r: [-o.lean * 0.6, 0, 0] },
      Head: { r: [-o.lean * 0.3, o.twist * 0.3 * s, 0] },
    },
    cloak(o.cloak, 5 * Math.sin(2 * TAU * p)),
  )
}

const stand = (breath: number): Pose => merge(
  leg('l', 0, 4, -2, 3), leg('r', 0, 4, -2, 3),
  arm('l', 78, -4 + breath * 2, 14 + breath * 3, 0), arm('r', 78, -6 + breath * 2, 20 + breath * 3, 0),
  swordHand(60),
  { pelvis: { t: [0, -0.008 - breath * 0.006, 0] }, spine_03: { r: [-breath * 1.5, 0, 0] }, Head: { r: [breath, 0, 0] } },
  cloak(2, breath * 2),
)

export const HERO_CLIPS: readonly HeroClip[] = [
  { name: 'Idle_Loop', duration: 2.6, loop: true, pose: (p) => merge(stand(sin(p)), { Head: { r: [sin(p), 6 * Math.sin(TAU * p + 1), 0] } }) },
  { name: 'Walk_Loop', duration: 1.05, loop: true, pose: (p) => gait(p, { swing: 26, knee: 38, kneeBase: 6, arm: 20, elbow: 16, lean: 3, bob: 0.025, cloak: 10, twist: 5 }) },
  { name: 'Run_Loop', duration: 0.66, loop: true, pose: (p) => gait(p, { swing: 42, knee: 88, kneeBase: 12, arm: 42, elbow: 82, lean: 10, bob: 0.045, cloak: 38, twist: 9 }) },
  { name: 'Sprint_Loop', duration: 0.52, loop: true, pose: (p) => gait(p, { swing: 56, knee: 105, kneeBase: 15, arm: 58, elbow: 92, lean: 19, bob: 0.055, cloak: 58, twist: 12 }) },
  {
    name: 'Jump_Start', duration: 0.32, loop: false, pose: (p) => {
      const crouch = keys(p, [[0, 0], [0.45, 1], [1, -0.2]])
      const up = keys(p, [[0.4, 0], [1, 1]])
      return merge(
        leg('l', 38 * crouch, 72 * crouch, -30 * crouch), leg('r', 30 * crouch, 66 * crouch, -28 * crouch),
        arm('l', 70 - 40 * up, 30 * crouch - 50 * up, 30, 6), arm('r', 70 - 40 * up, 30 * crouch - 50 * up, 40, 6),
        swordHand(50), { pelvis: { t: [0, -0.14 * Math.max(0, crouch), 0] }, spine_03: { r: [16 * crouch, 0, 0] } }, cloak(10 + 20 * up, 0),
      )
    },
  },
  {
    name: 'Jump_Loop', duration: 0.8, loop: true, pose: (p) => merge(
      leg('l', 48, 82, 18, 4), leg('r', 26, 58, 22, 4),
      arm('l', 40 + 4 * sin(p), -18, 34, 0), arm('r', 40 + 4 * sin(p), -12, 46, 0),
      swordHand(30), { spine_03: { r: [-4, 0, 0] }, Head: { r: [-6, 0, 0] } }, cloak(70, 10 * Math.sin(2 * TAU * p)),
    ),
  },
  {
    name: 'Jump_Land', duration: 0.42, loop: false, pose: (p) => {
      const k = keys(p, [[0, 0.3], [0.25, 1], [1, 0]])
      return merge(
        leg('l', 34 * k, 70 * k, -30 * k, 4), leg('r', 30 * k, 64 * k, -28 * k, 4),
        arm('l', 70 - 15 * k, 12 * k, 30, 10 * k), arm('r', 70 - 15 * k, 12 * k, 36, 10 * k),
        swordHand(55), { pelvis: { t: [0, -0.15 * k, 0] }, spine_03: { r: [14 * k, 0, 0] } }, cloak(20 * (1 - p), -12 * k),
      )
    },
  },
  {
    name: 'Sword_Attack', duration: 0.7, loop: false, pose: (p) => {
      const wind = keys(p, [[0, 0], [0.32, 1], [0.48, 0.2], [1, 0]])
      const strike = keys(p, [[0.3, 0], [0.48, 1], [0.7, 0.85], [1, 0]])
      return merge(
        leg('l', 22 * strike, 18 * strike + 6, -8 * strike, 4), leg('r', -14 * strike, 14, 6, 4),
        { upperarm_r: { r: [-30 * wind - 75 * strike, 0, 78 - 150 * wind + 105 * strike - 30 * strike] }, lowerarm_r: { r: [0, 70 * wind + 15 * (1 - strike), 0] } },
        arm('l', 70, -20 * strike + 10 * wind, 40, 10),
        swordHand(-25 * wind + 60 * strike + 20 * (1 - wind - strike)),
        { pelvis: { t: [0, -0.04 * strike, 0.04 * strike], r: [0, -20 * wind + 25 * strike, 0] }, spine_03: { r: [6 * strike, -25 * wind + 30 * strike, 0] }, Head: { r: [0, 18 * wind - 22 * strike, 0] } },
        cloak(10 + 20 * strike, 0),
      )
    },
  },
  {
    name: 'Roll', duration: 0.78, loop: false, pose: (p) => {
      const turn = keys(p, [[0.08, 0], [0.78, 360]])
      const tuck = keys(p, [[0, 0], [0.18, 1], [0.72, 1], [1, 0]])
      return merge(
        leg('l', 85 * tuck, 115 * tuck, 0), leg('r', 80 * tuck, 110 * tuck, 0),
        arm('l', 70 - 20 * tuck, 60 * tuck, 90 * tuck, 0), arm('r', 70 - 20 * tuck, 60 * tuck, 90 * tuck, 0),
        swordHand(60), {
          pelvis: { t: [0, -0.5 * Math.sin(Math.PI * Math.min(1, p * 1.15)), 0], r: [turn % 360, 0, 0] },
          spine_01: { r: [30 * tuck, 0, 0] }, spine_03: { r: [30 * tuck, 0, 0] }, Head: { r: [35 * tuck, 0, 0] },
        },
        cloak(30 * tuck, 0),
      )
    },
  },
  {
    name: 'Hit_Chest', duration: 0.45, loop: false, pose: (p) => {
      const k = Math.sin(Math.PI * Math.min(1, p * 1.3))
      return merge(stand(0), leg('l', -8 * k, 14 * k), arm('l', 70 - 25 * k, -20 * k, 30, 20 * k), arm('r', 70 - 25 * k, -20 * k, 36, 20 * k), swordHand(60), {
        pelvis: { t: [0, -0.03 * k, -0.06 * k] }, spine_01: { r: [-10 * k, 0, 0] }, spine_03: { r: [-14 * k, 8 * k, 0] }, Head: { r: [-22 * k, 0, 8 * k] },
      }, cloak(-10 * k, 0))
    },
  },
  {
    name: 'Death', duration: 1.5, loop: false, pose: (p) => {
      const fall = keys(p, [[0, 0], [0.15, 0.08], [0.7, 1], [1, 1]])
      const knees = keys(p, [[0, 0], [0.25, 1], [0.7, 0.4], [1, 0.35]])
      return merge(
        leg('l', -8 * fall + 30 * knees, 50 * knees, 10 * fall), leg('r', 10 * knees, 30 * knees, 10 * fall),
        arm('l', 78 - 50 * fall, -20 * fall, 30 * (1 - fall) + 15, 10 * fall), arm('r', 78 - 45 * fall, -10 * fall, 20, 15 * fall),
        swordHand(60 - 40 * fall),
        { pelvis: { t: [0, -0.4 * knees * (1 - fall) - 0.79 * fall, -0.35 * fall], r: [-88 * fall, 0, 0] }, spine_03: { r: [-6 * fall, 0, 0] }, Head: { r: [-10 * fall, 22 * fall, 0] } },
        cloak(-30 * fall, 0),
      )
    },
  },
]

export const HERO_CLIP_NAMES: readonly string[] = HERO_CLIPS.map((c) => c.name)
