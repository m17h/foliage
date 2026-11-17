/**
 * The kit's humanoid: a rig written as code. A pose (pelvis sway and roll,
 * hip and knee, shoulder and elbow angles, lean and twist, breath, a cloak
 * that follows the body, a weapon swing with a smear) becomes layered pieces:
 * boots with cuffs, trousers, a tunic with a belt, buckle and hem, armour
 * plates with lit edges and pauldrons, gauntlets, a cloak in three hanging
 * panels, a head with hair that has shape (fringe, locks, tufts), brows,
 * eyes with whites, a nose and a mouth, hats and hoods, and a weapon held
 * in the hand.
 *
 * Model space: meters, facing +z (toward the viewer), feet at the origin.
 * Drawn 1.15x life size (characters.ts) so faces and weapons read at 16 px
 * per meter. Proportions are shared with the Blender character builders.
 */
import { bands } from '../patterns'
import { ball, box, cone, cyl, hull, pole, type Pattern, type Shape, type Vec3 } from '../shapes'

const TAU = Math.PI * 2
const rad = (d: number) => (d * Math.PI) / 180

/** Proportions (meters, before the character scale). */
export const HUMANOID = { height: 1.6, hip: 0.58, thigh: 0.28, shin: 0.26, shoulder: 1.02, upperArm: 0.24, forearm: 0.22, headY: 1.36, headR: 0.27 }
/** Characters are drawn a little larger than life (about 1.85 m) so heads, cloaks and weapons read at 16 px per meter. */
export const CHARACTER_SCALE = 1.15

export interface Pose {
  bob: number
  /** Pelvis: sideways shift (m) and roll (deg) of the weight shift in a walk. */
  sway: number
  roll: number
  lean: number
  twist: number
  hipL: number
  hipR: number
  kneeL: number
  kneeR: number
  armL: number
  armR: number
  raiseL: number
  raiseR: number
  elbowL: number
  elbowR: number
  /** Chest breathing (scale - 1). */
  breath: number
  /** Head nod (+ down) in degrees. */
  nod: number
  /** Cloak swing back (deg; it follows the body with a lag). */
  cloak: number
  /** Whole body: tilt backward (+) around the feet (falling down). */
  fall: number
  flash: boolean
  shut: boolean
  /** The weapon follows the forearm (striking) instead of hanging down. */
  strike: boolean
  /** Smear: earlier arm angles of a fast swing, drawn as light streaks. */
  smear: number[]
  /** Weapon and shield put away (hands free on a ladder). */
  stow?: boolean
}

export const REST: Pose = { bob: 0, sway: 0, roll: 0, lean: 0, twist: 0, hipL: 0, hipR: 0, kneeL: 0, kneeR: 0, armL: 0, armR: 0, raiseL: 9, raiseR: 9, elbowL: 12, elbowR: 12, breath: 0, nod: 0, cloak: 6, fall: 0, flash: false, shut: false, strike: false, smear: [] }

export interface HumanoidLook {
  skin: string
  hair: string
  hairStyle: 'short' | 'long' | 'bald' | 'hood' | 'bun' | 'spiky'
  shirt: string
  pants: string
  shoes: string
  /** Trim on the collar and hem (default: a darker step of the shirt). */
  trim?: string
  belt?: string
  cape?: string
  armor?: string
  hat?: 'none' | 'wizard' | 'cap' | 'helmet' | 'straw'
  hatMat?: string
  weapon?: 'sword' | 'staff' | 'bow' | 'club' | 'none' | 'dagger'
  shield?: string
  beard?: string
  apron?: string
  skirt?: boolean
  /** Scale (children, goblins are smaller). */
  scale?: number
  /** Bones only (skeletons): thin limbs, ribs, a skull. */
  bony?: boolean
  ears?: 'pointy'
  eyes?: string
  /** Big nose (goblins). */
  nose?: number
}

// --- poses -------------------------------------------------------------------------------------

/** The pose of a humanoid in an animation at phase t (0..1). */
export function humanoidPose(anim: string, t: number): Pose {
  const a = t * TAU
  const p: Pose = { ...REST, smear: [] }
  switch (anim) {
    case 'idle': {
      p.breath = (1 - Math.cos(a)) * 0.025
      p.bob = -(1 - Math.cos(a)) * 0.008
      p.armL = p.armR = Math.sin(a) * 2
      p.elbowL = p.elbowR = 14 + (1 - Math.cos(a)) * 3
      p.nod = Math.sin(a) * 2
      p.cloak = 6 + Math.sin(a + 1) * 3
      p.shut = Math.round(t * 6) === 4
      break
    }
    case 'walk': {
      const s = Math.sin(a)
      p.hipL = s * 30
      p.hipR = -s * 30
      // The leg swinging forward bends through the passing position.
      p.kneeL = Math.max(0, -Math.cos(a)) * 34 + 5
      p.kneeR = Math.max(0, Math.cos(a)) * 34 + 5
      p.armL = -s * 28
      p.armR = s * 28
      p.elbowL = 16 - s * 6
      p.elbowR = 16 + s * 6
      // Down on each contact, up on each passing: two bumps per cycle.
      p.bob = -Math.abs(Math.sin(a)) * 0.035 + 0.012
      p.sway = Math.cos(a) * 0.022
      p.roll = Math.cos(a) * 3
      p.twist = s * 6
      p.lean = 4
      p.cloak = 12 + Math.abs(Math.sin(a - 0.9)) * 8
      break
    }
    case 'run': {
      const s = Math.sin(a)
      p.hipL = s * 48
      p.hipR = -s * 48
      p.kneeL = Math.max(0, -Math.cos(a)) * 80 + 12
      p.kneeR = Math.max(0, Math.cos(a)) * 80 + 12
      p.armL = -s * 55
      p.armR = s * 55
      p.elbowL = p.elbowR = 85
      p.bob = Math.abs(Math.sin(a)) * 0.06 - 0.025
      p.sway = Math.cos(a) * 0.015
      p.twist = s * 10
      p.lean = 14
      p.cloak = 34 + Math.sin(a * 2 - 1) * 8
      break
    }
    case 'attack': {
      // Ready, wind up (anticipation), hold, strike (fast, smeared), follow through, recover.
      const f = Math.min(5, Math.round(t * 6))
      p.strike = true
      p.raiseR = 14
      const arm = [10, 150, 168, 45, 5, 18][f]!
      p.armR = arm
      p.elbowR = [20, 40, 30, 5, 10, 18][f]!
      p.lean = [0, -8, -10, 16, 12, 4][f]!
      p.twist = [0, -24, -28, 30, 22, 6][f]!
      p.armL = [0, -20, -24, -10, -12, -4][f]!
      p.hipL = [0, -6, -8, 22, 20, 8][f]!
      p.hipR = [0, 6, 8, -12, -10, -4][f]!
      p.kneeL = [0, 8, 10, 18, 16, 6][f]!
      p.kneeR = [0, 4, 6, 10, 8, 4][f]!
      p.bob = [0, 0.01, 0.012, -0.04, -0.035, -0.01][f]!
      p.cloak = [6, 4, 2, 28, 22, 12][f]!
      if (f === 3) p.smear = [165, 60]
      break
    }
    case 'hurt': {
      // Snap back, then come back to stance.
      const f = Math.min(2, Math.round(t * 3))
      p.lean = [-22, -12, -4][f]!
      p.twist = [-8, -4, 0][f]!
      p.armL = p.armR = [-30, -18, -6][f]!
      p.raiseL = p.raiseR = [35, 22, 12][f]!
      p.elbowL = p.elbowR = [40, 30, 18][f]!
      p.hipL = [-12, -6, 0][f]!
      p.kneeR = [20, 10, 4][f]!
      p.nod = [-14, -6, 0][f]!
      p.cloak = [30, 20, 10][f]!
      p.flash = f === 0
      p.shut = f < 2
      break
    }
    case 'jump': {
      // Side view. Take-off (lead knee driving up, push leg trailing, free arm swinging up), then the rising tuck.
      const f = Math.min(1, Math.round(t * 2))
      p.lean = [10, 7][f]!
      p.hipL = [34, 70][f]!
      p.kneeL = [55, 100][f]!
      p.hipR = [-26, -12][f]!
      p.kneeR = [14, 55][f]!
      p.armL = [100, 118][f]!
      p.elbowL = [25, 35][f]!
      p.armR = [-35, -45][f]!
      p.elbowR = [30, 40][f]!
      p.raiseL = p.raiseR = 16
      p.nod = [-6, -8][f]!
      p.bob = [-0.012, -0.03][f]!
      p.cloak = [8, 12][f]!
      break
    }
    case 'fall': {
      // Side view. Legs reaching down for the ground, arms up for balance, the cloak lifting; a small flutter.
      const f = Math.min(1, Math.round(t * 2)) % 2
      p.lean = -3
      p.hipL = [22, 18][f]!
      p.kneeL = [28, 22][f]!
      p.hipR = [-14, -10][f]!
      p.kneeR = [42, 36][f]!
      p.armL = [112, 120][f]!
      p.elbowL = [28, 22][f]!
      p.armR = [72, 78][f]!
      p.elbowR = [30, 26][f]!
      p.raiseL = p.raiseR = [30, 36][f]!
      p.nod = 8
      p.cloak = [58, 68][f]!
      break
    }
    case 'land': {
      // Side view. Absorb the landing in a crouch (feet planted), then stand back up.
      const f = Math.min(2, Math.round(t * 3))
      const hip = [40, 22, 6][f]!
      const knee = hip * 2
      p.hipL = p.hipR = hip
      p.kneeL = p.kneeR = knee
      // The pelvis drops by what the bent legs lose, so the feet stay on the ground.
      p.bob = -(HUMANOID.thigh + HUMANOID.shin) * (1 - Math.cos(rad(hip)))
      p.lean = [18, 9, 3][f]!
      p.armL = [40, 22, 8][f]!
      p.armR = [30, 16, 6][f]!
      p.elbowL = p.elbowR = [40, 28, 16][f]!
      p.raiseL = p.raiseR = [26, 16, 10][f]!
      p.nod = [8, 4, 0][f]!
      p.cloak = [34, 20, 10][f]!
      break
    }
    case 'climb': {
      // Seen from behind (characters.ts turns it) on a ladder: opposite hand and foot reach up together, weapon put away.
      const s = Math.sin(a)
      p.stow = true
      p.armL = 150 + s * 22
      p.armR = 150 - s * 22
      p.elbowL = 30 - s * 18
      p.elbowR = 30 + s * 18
      p.raiseL = p.raiseR = 14
      p.hipL = 22 - s * 24
      p.hipR = 22 + s * 24
      p.kneeL = 40 - s * 30
      p.kneeR = 40 + s * 30
      p.bob = -0.02
      p.sway = s * 0.02
      p.roll = s * 3
      p.nod = -10
      p.cloak = 4
      break
    }
    case 'die': {
      // Hit, knees buckle, kneel, fall back, lie flat.
      const f = Math.min(5, Math.round(t * 6))
      p.lean = [-16, 6, 14, 0, 0, 0][f]!
      p.kneeL = p.kneeR = [0, 50, 95, 60, 20, 0][f]!
      p.hipL = p.hipR = [0, 20, 45, 30, 10, 0][f]!
      p.bob = [0, -0.1, -0.24, -0.14, -0.04, 0][f]!
      p.fall = [0, 0, 0, 40, 78, 90][f]!
      p.armL = p.armR = [-30, -10, 10, -20, -40, -50][f]!
      p.raiseL = p.raiseR = [30, 20, 15, 40, 60, 70][f]!
      p.nod = [-10, 12, 18, 0, -10, -12][f]!
      p.cloak = [20, 10, 4, 30, 40, 40][f]!
      p.flash = f === 0
      p.shut = f > 0
      break
    }
  }
  return p
}

// --- patterns ----------------------------------------------------------------------------------

/** Metal plates: lit rims along the edges facing the light, a dark seam down the middle. */
function plate(halfWidth: number): Pattern {
  return (p, n) => {
    if (Math.abs(p[0]) < 0.012 && n[2] > 0.3) return -0.3
    if (Math.abs(p[0]) > halfWidth * 0.82) return n[0] < 0 ? 0.25 : -0.15
    return n[1] > 0.5 ? 0.12 : 0
  }
}

/** Hair: strands (light streaks) and a darker underside. */
const strands: Pattern = (p, n) => {
  const ang = Math.atan2(p[2], p[0])
  const s = Math.sin(ang * 9 + p[1] * 12)
  return (s > 0.7 ? 0.14 : s < -0.85 ? -0.16 : 0) + (n[1] < -0.2 ? -0.12 : 0)
}

/** Cloth folds: soft vertical creases. */
const folds: Pattern = (p) => (Math.sin(p[0] * 38) > 0.75 ? -0.14 : 0)

// --- body --------------------------------------------------------------------------------------

/** Builds a humanoid in a pose, facing +z, feet at the origin. */
export function humanoid(look: HumanoidLook, pose: Pose): Shape[] {
  const out: Shape[] = []
  const F = (m: string) => (pose.flash ? 'white' : m)
  const bony = !!look.bony
  const limb = bony ? 0.045 : 0.09
  const H = HUMANOID
  const hip: Vec3 = [pose.sway, H.hip + pose.bob, 0]
  const lean = rad(pose.lean)
  const twist = rad(pose.twist)
  const roll = rad(pose.roll)
  /** A point of the upper body relative to the pelvis: roll (weight shift), twist, then lean. */
  const up = (v: Vec3): Vec3 => {
    const x0 = v[0] * Math.cos(roll) - v[1] * Math.sin(roll)
    const y0 = v[0] * Math.sin(roll) + v[1] * Math.cos(roll)
    const x = x0 * Math.cos(twist) + v[2] * Math.sin(twist)
    const z0 = -x0 * Math.sin(twist) + v[2] * Math.cos(twist)
    const y = y0 * Math.cos(lean) - z0 * Math.sin(lean)
    const z = y0 * Math.sin(lean) + z0 * Math.cos(lean)
    return [hip[0] + x, hip[1] + y, hip[2] + z]
  }
  const rot = (extra: Vec3 = [0, 0, 0]): Vec3 => [pose.lean + extra[0], pose.twist + extra[1], pose.roll + extra[2]]
  const trim = look.trim ?? look.belt ?? look.pants

  // Legs: trousers, boots with a cuff, a foot with a toe.
  const leg = (side: -1 | 1, swing: number, knee: number) => {
    const hx = hip[0] + side * 0.12
    const top: Vec3 = [hx, hip[1] - 0.03, 0]
    const a = rad(swing)
    const kneeP: Vec3 = [hx, top[1] - Math.cos(a) * H.thigh, Math.sin(a) * H.thigh]
    const b = a - rad(knee)
    const ankle: Vec3 = [hx, kneeP[1] - Math.cos(b) * H.shin, kneeP[2] + Math.sin(b) * H.shin]
    const part = side < 0 ? 'leg-l' : 'leg-r'
    out.push(pole(top, kneeP, limb * 1.06, { mat: F(look.pants), part, pattern: bony ? undefined : folds }))
    if (bony) {
      out.push(pole(kneeP, ankle, limb, { mat: F(look.pants), part }))
      out.push(ball(kneeP, 0.06, { mat: F(look.pants), part }))
    } else {
      // The boot shaft covers the lower shin, with a turned-down cuff.
      const mid: Vec3 = [(kneeP[0] + ankle[0]) / 2, (kneeP[1] + ankle[1]) / 2, (kneeP[2] + ankle[2]) / 2]
      out.push(pole(kneeP, mid, limb * 0.98, { mat: F(look.pants), part }))
      out.push(pole(mid, ankle, limb * 1.05, { mat: F(look.armor ? look.armor : look.shoes), part: `${part}-boot` }))
      out.push(ball(mid, [limb * 1.25, 0.035, limb * 1.25], { mat: F(look.armor ? 'iron' : look.shoes), part: `${part}-cuff` }))
    }
    const footY = Math.max(0.055, ankle[1] - 0.03)
    out.push(ball([ankle[0], footY, ankle[2] + 0.05], [0.09, 0.07, 0.14], { mat: F(look.shoes), part: `${part}-foot`, cut: [{ n: [0, -1, 0], d: 0.05 }] }))
  }
  leg(-1, pose.hipL, pose.kneeL)
  leg(1, pose.hipR, pose.kneeR)
  // Pelvis.
  out.push(ball(up([0, 0.02, 0]), [0.2, 0.12, 0.15], { mat: F(look.pants), part: 'pelvis', rot: rot() }))

  // Torso: ribs for skeletons; otherwise a tunic with a hem, belt and buckle, and armour over it.
  const chest = up([0, 0.28, 0])
  const breathe = 1 + pose.breath
  if (bony) {
    out.push(ball(chest, [0.2 * breathe, 0.24, 0.14 * breathe], { mat: F(look.shirt), part: 'ribs', rot: rot(), pattern: (p, n) => (n[2] > -0.3 && Math.abs((p[1] * 16 + 8) % 2) < 0.7 && Math.abs(p[0]) > 0.035 && p[1] > -0.17 ? { mat: F('pupil') } : 0) }))
    out.push(pole(up([0, 0.02, -0.05]), up([0, 0.5, -0.05]), 0.04, { mat: F(look.shirt), part: 'spine' }))
  } else {
    out.push(ball(chest, [0.25 * breathe, 0.3, 0.17 * breathe], { mat: F(look.shirt), part: 'torso', rot: rot(), pattern: folds }))
    // The hem flares below the belt.
    out.push(cyl(up([0, -0.2, 0]), look.skirt ? 0.3 : 0.25, look.skirt ? 0.45 : 0.24, { r1: 0.2, mat: F(look.shirt), part: 'hem', rot: rot(), pattern: (p) => (p[1] < 0.035 ? { mat: F(trim) } : folds(p, [0, 0, 1], p)) }))
    out.push(cyl(up([0, 0.03, 0]), 0.215, 0.065, { mat: F(look.belt ?? 'leather'), part: 'belt', rot: rot() }))
    out.push(box(up([0, 0.03, 0.2]), [0.08, 0.065, 0.03], { mat: F('gold'), part: 'buckle', rot: rot() }))
    if (look.apron) out.push(box(up([0, -0.22, 0.17]), [0.3, 0.45, 0.03], { mat: F(look.apron), part: 'apron', rot: rot() }))
  }
  if (look.armor) {
    out.push(ball(up([0, 0.33, 0.01]), [0.265 * breathe, 0.25, 0.19 * breathe], { mat: F(look.armor), part: 'breastplate', rot: rot(), cut: [{ n: [0, -1, 0], d: 0.1 }], pattern: plate(0.265) }))
    for (const s of [-1, 1]) {
      out.push(ball(up([s * 0.29, H.shoulder - H.hip + 0.03, 0]), [0.14, 0.1, 0.14], { mat: F(look.armor), part: s < 0 ? 'pauldron-l' : 'pauldron-r', rot: rot([0, 0, -s * 20]), pattern: plate(0.14) }))
      out.push(ball(up([s * 0.31, H.shoulder - H.hip - 0.05, 0]), [0.12, 0.07, 0.12], { mat: F(look.armor), part: s < 0 ? 'pauldron-l2' : 'pauldron-r2', rot: rot([0, 0, -s * 28]) }))
    }
  }

  // Cloak: three panels hanging from the shoulders, swinging back behind the body; a scarf ties it at the neck.
  if (look.cape) {
    const swing = pose.cloak + Math.max(0, pose.lean) * 0.5
    const tw = twist
    for (const [i, x] of [[0, -0.15], [1, 0], [2, 0.15]] as const) {
      // Outer panels flare a little and lag a little more (cloth follows the body).
      const hang = rad(swing + (i === 1 ? 0 : 4))
      const top = up([x, H.shoulder - H.hip - 0.03, -0.16])
      const len = 0.74
      const ox = (i - 1) * 0.06
      const oy = -Math.cos(hang) * len
      const oz = -Math.sin(hang) * len
      const bottom: Vec3 = [top[0] + ox * Math.cos(tw) + oz * Math.sin(tw), top[1] + oy, top[2] - ox * Math.sin(tw) + oz * Math.cos(tw)]
      out.push(slab(bottom, top, 0.19, 0.035, { mat: F(look.cape), part: 'cloak', pattern: (p) => (p[1] < 0.045 ? { mat: F(trim) } : Math.sin(p[0] * 40) > 0.8 ? -0.12 : 0) }))
    }
    out.push(ball(up([0, H.shoulder - H.hip - 0.04, 0.03]), [0.2, 0.08, 0.16], { mat: F(look.cape), part: 'scarf', rot: rot() }))
  }

  // Neck and head.
  const headUp = H.headY - H.hip
  out.push(cyl(up([0, headUp - 0.32, 0]), bony ? 0.045 : 0.075, 0.12, { mat: F(look.skin), part: 'neck' }))
  const nod = rad(pose.nod)
  /** A point of the head relative to its center, nodding. */
  const hd = (v: Vec3): Vec3 => up([v[0], headUp + v[1] * Math.cos(nod) - v[2] * Math.sin(nod), v[1] * Math.sin(nod) + v[2] * Math.cos(nod)])
  const hrot = (extra: Vec3 = [0, 0, 0]): Vec3 => rot([pose.nod + extra[0], extra[1], extra[2]])
  const R = H.headR
  out.push(ball(hd([0, 0, 0]), [R, R * 0.97, R * 0.94], { mat: F(look.skin), part: 'head', rot: hrot(), pattern: bony ? (p, n) => (n[2] > 0.5 && p[1] < -0.12 && Math.abs(p[0]) < 0.12 ? { mat: F('black') } : null) : undefined }))
  // Face.
  const eyeMat = look.eyes ?? 'pupil'
  for (const s of [-1, 1]) {
    if (bony) {
      out.push(ball(hd([s * 0.1, 0.0, R * 0.88]), [0.06, 0.065, 0.04], { mat: 'black', part: `socket${s}`, thin: true, noShadow: true }))
      continue
    }
    if (pose.shut) {
      out.push(box(hd([s * 0.1, -0.015, R * 0.93]), [0.07, 0.016, 0.02], { mat: 'pupil', part: `eye${s}`, thin: true, noShadow: true, rot: hrot() }))
    } else {
      out.push(ball(hd([s * 0.1, 0.0, R * 0.9]), [0.048, 0.058, 0.03], { mat: 'eye', part: `eye${s}`, thin: true, noShadow: true, rot: hrot() }))
      out.push(ball(hd([s * 0.09, -0.005, R * 0.95]), [0.028, 0.044, 0.02], { mat: eyeMat, part: `pupil${s}`, thin: true, noShadow: true, rot: hrot() }))
    }
    // Brows in the hair color.
    out.push(box(hd([s * 0.1, 0.075, R * 0.88]), [0.085, 0.022, 0.03], { mat: F(look.beard ?? look.hair), part: `brow${s}`, thin: true, noShadow: true, rot: hrot([0, 0, -s * 8]) }))
    // Ears.
    if (look.ears === 'pointy') out.push(cone(hd([s * (R - 0.02), 0.01, -0.02]), 0.07, 0.24, { mat: F(look.skin), part: `ear${s}`, rot: hrot([0, 0, -s * 72]) }))
    else out.push(ball(hd([s * (R - 0.01), -0.02, -0.02]), [0.05, 0.07, 0.05], { mat: F(look.skin), part: `ear${s}` }))
  }
  if (!bony) {
    const nose = look.nose ?? 1
    out.push(ball(hd([0, -0.06, R * 0.95]), [0.035 * nose, 0.04 * nose, 0.035 * nose], { mat: F(look.skin), part: 'nose' }))
    out.push(box(hd([0, -0.13, R * 0.86]), [0.065, 0.013, 0.03], { mat: F('skin-dark'), part: 'mouth', thin: true, noShadow: true, rot: hrot() }))
  } else {
    out.push(box(hd([0, -0.15, R * 0.8]), [0.12, 0.04, 0.05], { mat: F('bone'), part: 'jaw', rot: hrot(), pattern: (p) => (Math.abs((p[0] * 60) % 2) < 0.6 ? -0.4 : 0) }))
  }
  if (look.beard) out.push(ball(hd([0, -0.17, R * 0.5]), [0.17, 0.16, 0.13], { mat: F(look.beard), part: 'beard', rot: hrot(), pattern: strands, cut: [{ n: [0, 1, 0.3], d: 0.02 }] }))

  // Hair with shape: a cap with a hairline, a fringe of locks, and the style's own pieces.
  const style = look.hairStyle
  const hairMat = F(look.hair)
  if (style !== 'bald' && style !== 'hood' && !bony) {
    out.push(ball(hd([0, 0.045, -0.02]), [R * 1.08, R * 1.0, R * 1.08], { mat: hairMat, part: 'hair', rot: hrot(), pattern: strands, cut: [{ n: [0, -0.5, 1], d: R * 0.5 }] }))
    for (let i = 0; i < 4; i++) {
      const x = -0.15 + i * 0.1
      out.push(ball(hd([x, 0.17 - Math.abs(x) * 0.2, R * 0.74]), [0.07, 0.05, 0.065], { mat: hairMat, part: 'fringe', rot: hrot([-20, 0, (i - 1.5) * 12]) }))
    }
    if (style === 'short') for (const s of [-1, 1]) out.push(ball(hd([s * R * 0.9, -0.04, 0.02]), [0.05, 0.1, 0.07], { mat: hairMat, part: 'sideburn' }))
    if (style === 'spiky') for (let i = 0; i < 6; i++) out.push(cone(hd([(i - 2.5) * 0.08, 0.2, -0.05 - (i % 2) * 0.05]), 0.07, 0.17, { mat: hairMat, part: 'spikes', rot: hrot([-25, 0, (i - 2.5) * 16]) }))
    if (style === 'bun') out.push(ball(hd([0, 0.22, -0.16]), 0.1, { mat: hairMat, part: 'bun', pattern: strands }))
    if (style === 'long') {
      out.push(ball(hd([0, -0.18, -0.12]), [0.24, 0.32, 0.12], { mat: hairMat, part: 'hair-back', rot: hrot(), pattern: strands }))
      for (const s of [-1, 1]) out.push(ball(hd([s * R * 0.92, -0.14, 0.04]), [0.07, 0.2, 0.08], { mat: hairMat, part: 'lock', rot: hrot(), pattern: strands }))
    }
  }
  if (style === 'hood') {
    const hoodMat = F(look.hatMat ?? look.cape ?? look.shirt)
    out.push(ball(hd([0, 0.04, -0.03]), [R * 1.2, R * 1.12, R * 1.2], { mat: hoodMat, part: 'hood', rot: hrot(), pattern: folds, cut: [{ n: [0, -0.15, 1], d: R * 0.5 }] }))
    out.push(cone(hd([0, 0.1, -0.3]), 0.12, 0.25, { mat: hoodMat, part: 'hood-tip', rot: hrot([-120, 0, 0]) }))
  }
  const hat = look.hat ?? 'none'
  if (hat === 'wizard') {
    const hm = F(look.hatMat ?? 'cloth-purple')
    out.push(cyl(hd([0, 0.13, 0]), 0.36, 0.04, { mat: hm, part: 'brim', rot: hrot() }))
    out.push(cyl(hd([0, 0.16, -0.02]), 0.22, 0.32, { r1: 0.08, mat: hm, part: 'crown', rot: hrot([-8, 0, 0]), pattern: bands('gold', [0.03], 0.035) }))
    out.push(cone(hd([0.02, 0.46, -0.08]), 0.09, 0.2, { mat: hm, part: 'tip', rot: hrot([-35, 0, 20]) }))
  } else if (hat === 'cap') out.push(ball(hd([0, 0.08, -0.01]), [R * 1.12, R * 0.72, R * 1.12], { mat: F(look.hatMat ?? 'cloth-red'), part: 'hat', cut: [{ n: [0, -1, 0], d: 0 }], rot: hrot() }), box(hd([0, 0.07, R * 0.95]), [0.26, 0.03, 0.14], { mat: F(look.hatMat ?? 'cloth-red'), part: 'visor', rot: hrot([10, 0, 0]) }))
  else if (hat === 'straw') {
    out.push(cyl(hd([0, 0.11, 0]), 0.4, 0.035, { mat: F('wheat'), part: 'brim', rot: hrot(), pattern: (p) => (Math.sin(Math.hypot(p[0], p[2]) * 60) > 0.6 ? -0.15 : 0) }))
    out.push(ball(hd([0, 0.13, 0]), [0.22, 0.15, 0.22], { mat: F('wheat'), part: 'crown', cut: [{ n: [0, -1, 0], d: 0 }], pattern: bands('cloth-red', [0.03], 0.03) }))
  } else if (hat === 'helmet') {
    const hm = F(look.hatMat ?? 'metal')
    out.push(ball(hd([0, 0.04, -0.01]), [R * 1.14, R * 1.06, R * 1.14], { mat: hm, part: 'helmet', rot: hrot(), pattern: plate(R * 1.14), cut: [{ n: [0, -0.55, 1], d: R * 0.3 }] }))
    out.push(box(hd([0, 0.16, R * 0.6]), [0.05, 0.12, 0.2], { mat: hm, part: 'crest', rot: hrot() }))
  }

  // Arms: sleeve or bone, forearm (skin, gauntlet), a hand with a thumb.
  const arm = (side: -1 | 1, swing: number, raise: number, elbow: number) => {
    const sh = up([side * 0.28, H.shoulder - H.hip, 0])
    const a = rad(swing)
    const r = rad(raise) * side
    const dir: Vec3 = [Math.sin(r), -Math.cos(a) * Math.cos(r), Math.sin(a) * Math.cos(r)]
    const el: Vec3 = [sh[0] + dir[0] * H.upperArm, sh[1] + dir[1] * H.upperArm, sh[2] + dir[2] * H.upperArm]
    const b = a + rad(elbow)
    const d2: Vec3 = [Math.sin(r) * 0.5, -Math.cos(b), Math.sin(b)]
    const l2 = Math.hypot(d2[0], d2[1], d2[2])
    const dir2: Vec3 = [d2[0] / l2, d2[1] / l2, d2[2] / l2]
    const hand: Vec3 = [el[0] + dir2[0] * H.forearm, el[1] + dir2[1] * H.forearm, el[2] + dir2[2] * H.forearm]
    const part = side < 0 ? 'arm-l' : 'arm-r'
    out.push(pole(sh, el, limb * 0.95, { mat: F(look.armor ?? look.shirt), part, pattern: bony ? undefined : folds }))
    out.push(pole(el, hand, limb * 0.85, { mat: F(bony ? look.skin : look.armor ? 'iron' : look.skin), part: `${part}-fore` }))
    if (!bony && !look.armor) out.push(ball([el[0] + dir2[0] * 0.04, el[1] + dir2[1] * 0.04, el[2] + dir2[2] * 0.04], [limb * 1.15, 0.035, limb * 1.15], { mat: F(trim), part: `${part}-cuff` }))
    out.push(ball(hand, 0.07, { mat: F(look.armor ? 'iron' : look.skin), part: side < 0 ? 'hand-l' : 'hand-r' }))
    out.push(ball([hand[0] - side * 0.03, hand[1] + 0.02, hand[2] + 0.04], 0.035, { mat: F(look.armor ? 'iron' : look.skin), part: side < 0 ? 'hand-l' : 'hand-r' }))
    return { hand, dir: dir2, sh }
  }
  const left = arm(-1, pose.armL, pose.raiseL, pose.elbowL)
  const right = arm(1, pose.armR, pose.raiseR, pose.elbowR)

  // Weapons: held in the right hand; hanging down and a little forward unless striking.
  let wdir = right.dir
  if (!pose.strike) {
    const d = right.dir
    const l = Math.hypot(d[0] * 0.4 + 0.25, d[1] * 0.4 - 1, d[2] * 0.4 + 0.35) || 1
    wdir = [(d[0] * 0.4 + 0.25) / l, (d[1] * 0.4 - 1) / l, (d[2] * 0.4 + 0.35) / l]
  }
  const along = (from: Vec3, d: Vec3, len: number): Vec3 => [from[0] + d[0] * len, from[1] + d[1] * len, from[2] + d[2] * len]
  const w = pose.stow ? 'none' : (look.weapon ?? 'none')
  if (w === 'sword' || w === 'dagger') {
    const len = w === 'sword' ? 0.62 : 0.32
    out.push(pole(along(right.hand, wdir, -0.08), along(right.hand, wdir, 0.06), 0.03, { mat: 'leather', part: 'grip' }))
    out.push(ball(along(right.hand, wdir, -0.1), 0.04, { mat: 'gold', part: 'pommel' }))
    out.push(ball(along(right.hand, wdir, 0.08), [0.11, 0.03, 0.11], { mat: 'gold', part: 'guard' }))
    out.push(pole(along(right.hand, wdir, 0.1), along(right.hand, wdir, 0.1 + len), 0.05, { mat: 'metal', part: 'blade', thin: true, r1: 0.02, pattern: (p) => (p[0] < 0 ? 0.2 : 0) }))
    // Smear: light streaks along the blade's earlier positions in a fast swing.
    // A crescent swept by the blade's outer half, from where the swing began to just behind the blade.
    if (pose.smear.length === 2) {
      const [from, to] = pose.smear as [number, number]
      const r = rad(pose.raiseR)
      const steps = Math.max(2, Math.round(Math.abs(from - to) / 7))
      for (let k = 0; k <= steps; k++) {
        const angle = from + ((to - from) * k) / steps
        const a2 = rad(angle)
        const d: Vec3 = [Math.sin(r) * 0.3, -Math.cos(a2), Math.sin(a2)]
        const l = Math.hypot(d[0], d[1], d[2])
        const dd: Vec3 = [d[0] / l, d[1] / l, d[2] / l]
        const base = along(right.sh, dd, H.upperArm + H.forearm + 0.1)
        const reach = 0.35 + 0.55 * (k / steps)
        out.push(pole(along(base, dd, len * (1 - reach)), along(base, dd, len), 0.02 + 0.03 * (k / steps), { mat: 'glow', part: 'smear', thin: true, noShadow: true }))
      }
    }
  } else if (w === 'staff') {
    out.push(pole(along(right.hand, wdir, -0.55), along(right.hand, wdir, 0.8), 0.032, { mat: 'wood', part: 'staff', thin: true }))
    out.push(ball(along(right.hand, wdir, 0.88), 0.09, { mat: 'magic', part: 'orb', noShadow: true }))
  } else if (w === 'club') {
    out.push(pole(right.hand, along(right.hand, wdir, 0.5), 0.05, { mat: 'wood', part: 'club', r1: 0.1 }))
    out.push(ball(along(right.hand, wdir, 0.5), 0.1, { mat: 'wood', part: 'club' }))
  } else if (w === 'bow') {
    for (let i = 0; i < 6; i++) {
      const a0 = -0.95 + (i / 6) * 1.9
      const a1 = -0.95 + ((i + 1) / 6) * 1.9
      const p0: Vec3 = [left.hand[0] - 0.02, left.hand[1] + Math.sin(a0) * 0.4, left.hand[2] + Math.cos(a0) * 0.13]
      const p1: Vec3 = [left.hand[0] - 0.02, left.hand[1] + Math.sin(a1) * 0.4, left.hand[2] + Math.cos(a1) * 0.13]
      out.push(pole(p0, p1, 0.025, { mat: 'wood', part: 'bow', thin: true }))
    }
    // A quiver on the back.
    out.push(cyl(up([0.12, 0.08, -0.2]), 0.07, 0.42, { mat: 'leather', part: 'quiver', rot: rot([15, 0, -15]) }))
  }
  if (look.shield && !pose.stow) {
    out.push(cyl(along(left.hand, [0, 0, 1], 0.03), 0.22, 0.05, { mat: F(look.shield), part: 'shield', rot: [90 + pose.lean, pose.twist, 0], pattern: (p, n) => (Math.abs(n[1]) > 0.9 ? (Math.hypot(p[0], p[2]) < 0.06 ? { mat: 'gold' } : Math.hypot(p[0], p[2]) > 0.18 ? { mat: 'iron', light: 0.1 } : Math.abs(p[0]) < 0.035 ? { mat: 'gold' } : null) : { mat: 'iron' }) }))
  }
  return pose.fall ? tilt(out, -pose.fall) : out
}

/** A flat panel (box) standing on `a` and reaching up to `b`, `width` across x. */
function slab(a: Vec3, b: Vec3, width: number, thick: number, o: Parameters<typeof box>[2]): Shape {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const len = Math.hypot(d[0], d[1], d[2]) || 1e-6
  const yaw = (Math.atan2(d[0], d[2]) * 180) / Math.PI
  const pitch = (Math.acos(Math.max(-1, Math.min(1, d[1] / len))) * 180) / Math.PI
  return box(a, [width, len, thick], { ...o, rot: [pitch, Math.abs(pitch) < 1 ? 0 : yaw, 0] })
}

/** Tilts shapes around the x axis through the feet (degrees; negative falls backward, away from the viewer). */
export function tilt(shapes: Shape[], deg: number): Shape[] {
  const a = rad(deg)
  const c = Math.cos(a)
  const s = Math.sin(a)
  const tr = (v: Vec3): Vec3 => [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2]]
  return shapes.map((sh) => {
    const R = sh.R
    const out = new Float64Array(9)
    for (let col = 0; col < 3; col++) {
      const y = R[3 + col]!, z = R[6 + col]!
      out[col] = R[col]!
      out[3 + col] = c * y - s * z
      out[6 + col] = s * y + c * z
    }
    // Lift a little so the body lies on the ground instead of under it.
    const lift = Math.sin(Math.abs(a)) * 0.1
    const p = tr(sh.p)
    const bc = tr(sh.bc)
    return { ...sh, R: out, p: [p[0], p[1] + lift, p[2]] as Vec3, bc: [bc[0], bc[1] + lift, bc[2]] as Vec3 }
  })
}

export function scaleShapes(shapes: Shape[], k: number): Shape[] {
  if (k === 1) return shapes
  return shapes.map((s) => ({
    ...s,
    p: [s.p[0] * k, s.p[1] * k, s.p[2] * k] as Vec3,
    bc: [s.bc[0] * k, s.bc[1] * k, s.bc[2] * k] as Vec3,
    br: s.br * k,
    r: [s.r[0] * k, s.r[1] * k, s.r[2] * k] as Vec3,
    h: s.h * k,
    r0: s.r0 * k,
    r1: s.r1 * k,
    planes: scalePlanes(s.planes, k),
  }))
}

function scalePlanes(p: Float64Array, k: number): Float64Array {
  const out = p.slice()
  for (let i = 3; i < out.length; i += 4) out[i] = out[i]! * k
  return out
}

// Unused helper kept for item files that build hulls around a humanoid (shields, banners).
export const _hull = hull
