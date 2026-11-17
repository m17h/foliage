/**
 * Characters and creatures, animated for the engine's 2D behaviors: idle,
 * walk, run, attack, hurt and defeated (`die`), in four facings top-down
 * (left mirrors right; heroes also draw the diagonals) and side view for
 * platformers, where people also jump, fall, land and climb ladders.
 *
 * People are built by the rig in humanoid.ts. Creatures are written here,
 * each with a face and its own way of moving: the slime squashes, stretches
 * and hops, the wolf crouches and lunges, the bat flaps and dives, the
 * spider scuttles.
 */
import { item, turnShapes, type KitAnim, type KitItemDef, type ModelContext } from '../item'
import { speckle } from '../patterns'
import { ball, box, cone, hull, pole, type Shape, type Vec3 } from '../shapes'
import { CHARACTER_SCALE, humanoid, humanoidPose, scaleShapes, tilt, type HumanoidLook } from './humanoid'

export { CHARACTER_SCALE, HUMANOID, humanoid, humanoidPose, type HumanoidLook } from './humanoid'

const TAU = Math.PI * 2
const rad = (d: number) => (d * Math.PI) / 180

const ANIMS: Record<string, KitAnim> = {
  idle: { frames: 6, fps: 6 },
  walk: { frames: 8, fps: 10, speed: 1.6 },
  run: { frames: 8, fps: 14, speed: 4 },
  attack: { frames: 6, fps: 14, loop: false },
  hurt: { frames: 3, fps: 10, loop: false },
  die: { frames: 6, fps: 8, loop: false },
  // Platformer poses, side view only (after the others, so earlier frames keep their places).
  jump: { frames: 2, fps: 10, loop: false, views: ['side'] },
  fall: { frames: 2, fps: 6, views: ['side'] },
  land: { frames: 3, fps: 16, loop: false, views: ['side'] },
  climb: { frames: 4, fps: 8, speed: 2.4, views: ['side'] },
}

interface CharacterOptions {
  /** Draw the diagonals too (top view): smoother eight-way movement, about 1.7x the frames. */
  eight?: boolean
}

function character(id: string, name: string, tags: string[], look: HumanoidLook, description?: string, options: CharacterOptions = {}): KitItemDef {
  return item({
    id,
    name,
    category: 'characters',
    tags: ['character', ...tags],
    description,
    facings: options.eight ? 'eight' : 'four',
    anims: ANIMS,
    still: 'idle',
    collide: { top: { shape: 'capsule', size: [0.5, 0.36], offset: [0, 0.18] }, side: { shape: 'capsule', size: [0.5, 1.5], offset: [0, 0.75] } },
    model: (c: ModelContext) => {
      const shapes = scaleShapes(humanoid(look, humanoidPose(c.anim || 'idle', c.t)), (look.scale ?? 1) * CHARACTER_SCALE)
      // On a ladder the side view shows the back (a quarter turn more than facing right).
      return c.anim === 'climb' ? turnShapes(shapes, 90) : shapes
    },
  })
}

// --- creatures -----------------------------------------------------------------------------

const CREATURE_ANIMS: Record<string, KitAnim> = {
  idle: { frames: 6, fps: 7 },
  walk: { frames: 8, fps: 10, speed: 1.4 },
  attack: { frames: 6, fps: 12, loop: false },
  hurt: { frames: 3, fps: 10, loop: false },
  die: { frames: 6, fps: 8, loop: false },
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k
/** Piecewise-linear keys over t (0..1): [[t, value], ...]. */
function keys(t: number, k: [number, number][]): number {
  if (t <= k[0]![0]) return k[0]![1]
  for (let i = 1; i < k.length; i++) {
    const [t1, v1] = k[i]!
    const [t0, v0] = k[i - 1]!
    if (t <= t1) return lerp(v0, v1, (t - t0) / (t1 - t0 || 1))
  }
  return k[k.length - 1]![1]
}

/** Eyes with a white, a pupil and a shine; `look` shifts the pupils (x, y), `shut` closes them to lines. */
function eyes(out: Shape[], at: Vec3, spread: number, size: number, o: { shut?: boolean; pupil?: string; white?: string; lookY?: number; angry?: boolean; brow?: string }): void {
  for (const s of [-1, 1]) {
    const p: Vec3 = [at[0] + s * spread, at[1], at[2]]
    if (o.shut) {
      out.push(box([p[0], p[1] - size * 0.1, p[2]], [size * 1.5, size * 0.3, size * 0.5], { mat: 'pupil', part: `eye${s}`, thin: true, noShadow: true, rot: [0, 0, s * 12] }))
      continue
    }
    out.push(ball(p, [size, size * 1.15, size * 0.6], { mat: o.white ?? 'eye', part: `eye${s}`, thin: true, noShadow: true }))
    out.push(ball([p[0] - s * size * 0.12, p[1] + (o.lookY ?? 0) * size, p[2] + size * 0.3], [size * 0.6, size * 0.75, size * 0.45], { mat: o.pupil ?? 'pupil', part: `pupil${s}`, thin: true, noShadow: true }))
    out.push(ball([p[0] - size * 0.35, p[1] + size * 0.4, p[2] + size * 0.55], size * 0.28, { mat: 'white', part: `shine${s}`, thin: true, noShadow: true }))
    if (o.angry) out.push(box([p[0], p[1] + size * 1.05, p[2] + size * 0.2], [size * 1.6, size * 0.32, size * 0.4], { mat: o.brow ?? 'pupil', part: `brow${s}`, thin: true, noShadow: true, rot: [0, 0, -s * 22] }))
  }
}

/**
 * The slime: a jelly drop with big eyes and a mouth. It breathes in idle,
 * hops with squash and stretch (crouch, stretch up, round in the air,
 * squash on landing), winds up and lunges to attack, flattens when hit,
 * and melts into a puddle when defeated.
 */
function slime(mat: string): (c: ModelContext) => Shape[] {
  return (c) => {
    const t = c.t
    const a = t * TAU
    let sy = 1
    let lift = 0
    let lean = 0
    let mouth: 'smile' | 'open' | 'o' | 'flat' = 'smile'
    let shut = false
    let flash = false
    let melt = 0
    switch (c.anim) {
      case 'idle':
        sy = 1 + Math.sin(a) * 0.06
        shut = Math.round(t * 6) === 3
        break
      case 'walk':
        // Crouch, stretch and leave the ground, round at the top, squash on landing, settle.
        sy = keys(t, [[0, 0.78], [0.12, 0.72], [0.25, 1.28], [0.42, 1.06], [0.6, 1.02], [0.74, 1.12], [0.84, 0.7], [1, 0.78]])
        lift = keys(t, [[0, 0], [0.18, 0], [0.3, 0.16], [0.48, 0.3], [0.64, 0.2], [0.78, 0], [1, 0]])
        lean = keys(t, [[0, 0], [0.25, 8], [0.5, 0], [0.8, -6], [1, 0]])
        mouth = lift > 0.05 ? 'o' : 'smile'
        break
      case 'attack':
        // Anticipation (a deep squash), the lunge (stretched forward, mouth open), then back.
        sy = keys(t, [[0, 1], [0.2, 0.62], [0.4, 1.35], [0.6, 1.15], [0.8, 0.85], [1, 1]])
        lift = keys(t, [[0, 0], [0.3, 0], [0.45, 0.18], [0.65, 0.1], [0.8, 0], [1, 0]])
        lean = keys(t, [[0, 0], [0.2, -12], [0.45, 24], [0.7, 10], [1, 0]])
        mouth = t > 0.3 && t < 0.8 ? 'open' : 'flat'
        break
      case 'hurt':
        flash = t < 0.34
        sy = keys(t, [[0, 0.6], [0.5, 1.15], [1, 1]])
        lean = keys(t, [[0, -18], [0.5, -6], [1, 0]])
        shut = t < 0.7
        mouth = 'o'
        break
      case 'die':
        melt = Math.min(1, t * 1.25)
        sy = 1 - melt * 0.78
        shut = true
        mouth = 'flat'
        break
    }
    const sx = Math.min(1.35, 1 / Math.sqrt(sy)) + melt * 0.25
    const m = flash ? 'white' : mat
    const h = 0.62 * sy
    const r = 0.42 * sx
    const out: Shape[] = []
    // A drop: wide round bottom, a rounded top a little to the back.
    out.push(
      ball([0, lift + h * 0.5, -0.05], [r, h * 0.55, r * 0.92], {
        mat: m,
        part: 'body',
        rot: [lean, 0, 0],
        cut: [{ n: [0, -1, 0], d: h * 0.5 - 0.02 }],
        // Jelly: a bright rim on top, a soft glint, darker toward the ground.
        pattern: (_p, n) => (n[1] > 0.55 && n[0] < -0.1 && n[2] > 0 ? 0.28 : n[1] < -0.2 ? -0.14 : 0),
      }),
    )
    if (melt < 0.95) out.push(ball([0, lift + h * 0.92, -0.12], [r * 0.45, h * 0.22, r * 0.4], { mat: m, part: 'top', rot: [lean, 0, 0] }))
    // A gloss spot.
    out.push(ball([-r * 0.45, lift + h * 0.82, r * 0.25], [0.06, 0.04, 0.04], { mat: 'white', part: 'gloss', thin: true, noShadow: true }))
    if (melt < 0.85) {
      const faceZ = r * 0.86 + Math.sin(rad(lean)) * h * 0.3
      const faceY = lift + h * 0.55
      eyes(out, [0, faceY, faceZ], 0.14 * Math.min(1.3, sx), 0.085, { shut, angry: c.anim === 'attack' })
      const my = faceY - 0.15 * sy
      if (mouth === 'smile') out.push(box([0, my, faceZ - 0.02], [0.13, 0.025, 0.04], { mat: 'pupil', part: 'mouth', thin: true, noShadow: true, cut: [{ n: [0, 1, 0], d: 0.02 }] }), ball([0, my + 0.005, faceZ - 0.02], [0.065, 0.03, 0.03], { mat: 'pupil', part: 'mouth', thin: true, noShadow: true, cut: [{ n: [0, 1, 0], d: 0 }] }))
      else if (mouth === 'open') out.push(ball([0, my, faceZ - 0.03], [0.09, 0.07, 0.04], { mat: 'meat', part: 'mouth', thin: true, noShadow: true }), box([0, my + 0.03, faceZ], [0.12, 0.025, 0.03], { mat: 'white', part: 'teeth', thin: true, noShadow: true }))
      else if (mouth === 'o') out.push(ball([0, my, faceZ - 0.02], [0.04, 0.045, 0.03], { mat: 'pupil', part: 'mouth', thin: true, noShadow: true }))
      else out.push(box([0, my, faceZ - 0.02], [0.1, 0.02, 0.03], { mat: 'pupil', part: 'mouth', thin: true, noShadow: true }))
    }
    return out
  }
}

/** A bat: furry body, big ears, a face with eyes and fangs, wings with finger bones that flap; dives to attack. */
function bat(c: ModelContext): Shape[] {
  const t = c.t
  const a = t * TAU
  const flap = c.anim === 'die' ? -50 : c.anim === 'hurt' ? 40 : Math.sin(a * (c.anim === 'attack' ? 1.5 : 1)) * 55
  const hover = c.anim === 'die' ? Math.max(0.12, 0.9 - t * 1.1) : 0.9 + Math.sin(a) * 0.08
  const m = c.anim === 'hurt' && t < 0.4 ? 'white' : 'bat'
  const dive = c.anim === 'attack' ? keys(t, [[0, -0.08], [0.25, -0.12], [0.5, 0.35], [0.75, 0.2], [1, 0]]) : 0
  const y = hover - dive
  const z = Math.max(0, dive) * 0.5
  const out: Shape[] = [
    ball([0, y, z], [0.15, 0.18, 0.13], { mat: m, part: 'body', pattern: speckle(0.07, 24) }),
    ball([0, y + 0.18, z + 0.03], [0.13, 0.12, 0.11], { mat: m, part: 'head' }),
    ball([0, y + 0.15, z + 0.12], [0.06, 0.05, 0.04], { mat: 'skin-pink', part: 'snout' }),
  ]
  eyes(out, [0, y + 0.21, z + 0.11], 0.05, 0.034, { pupil: 'gem-red', angry: true, brow: 'bat', shut: c.anim === 'die' })
  for (const s of [-1, 1]) {
    out.push(cone([s * 0.07, y + 0.25, z], 0.055, 0.13, { mat: m, part: `ear${s}`, rot: [0, 0, -s * 18], pattern: (p, n) => (n[2] > 0.4 && Math.abs(p[0]) < 0.025 ? { mat: 'skin-pink' } : null) }))
    out.push(cone([s * 0.022, y + 0.13, z + 0.135], 0.012, 0.035, { mat: 'white', part: `fang${s}`, rot: [180, 0, 0], thin: true, noShadow: true }))
    // The wing: a thin membrane with three finger bones.
    const wr: Vec3 = [0, 0, -s * flap * 0.9 + s * 8]
    out.push(hull([s * 0.3, y + 0.05, z], [
      { n: [0, 1, 0], d: 0.018 },
      { n: [0, -1, 0], d: 0.018 },
      { n: [s, 0, 0], d: 0.26 },
      { n: [-s, 0, 0], d: 0.2 },
      { n: [0, 0, 1], d: 0.17 },
      { n: [0, 0, -1], d: 0.12 },
      { n: [s * 0.6, 0, 1], d: 0.21 },
    ], 0.42, { mat: m, part: `wing${s}`, rot: wr, pattern: (p) => (Math.abs(Math.sin(Math.atan2(p[2], p[0] * s) * 4)) < 0.12 ? -0.25 : 0.05) }))
  }
  return out
}

/**
 * A wolf, readable from every side: a big head with cheek fur, a pale chest
 * ruff and muzzle facing the viewer, upright ears, legs in a trot, a bushy
 * tail. It crouches before it lunges and bites.
 */
function wolf(c: ModelContext): Shape[] {
  const t = c.t
  const a = t * TAU
  const m = c.anim === 'hurt' && t < 0.4 ? 'white' : 'fur-grey'
  const pale = c.anim === 'hurt' && t < 0.4 ? 'white' : 'cloth-white'
  let gait = 0
  let lunge = 0
  let crouch = 0
  let fall = 0
  let recoil = 0
  if (c.anim === 'walk') gait = 32
  if (c.anim === 'attack') {
    crouch = keys(t, [[0, 0], [0.25, 1], [0.4, 0.2], [0.7, 0], [1, 0]])
    lunge = keys(t, [[0, 0], [0.25, -0.2], [0.45, 1], [0.7, 0.7], [1, 0]])
  }
  if (c.anim === 'hurt') recoil = keys(t, [[0, 1], [1, 0]])
  if (c.anim === 'die') fall = Math.min(1, t * 1.4)
  const bob = c.anim === 'walk' ? Math.abs(Math.sin(a)) * 0.035 : c.anim === 'idle' ? Math.sin(a) * 0.012 : 0
  const bodyY = 0.56 + bob - fall * 0.34 - crouch * 0.12
  const fwd = lunge * 0.25 - recoil * 0.12
  const fur = speckle(0.05, 16)
  // The wolf faces +z: its length runs along z.
  const out: Shape[] = [
    ball([0, bodyY, -0.12 + fwd], [0.3, 0.27, 0.5], { mat: m, part: 'body', rot: [crouch * 8 - recoil * 6, 0, fall * 70], pattern: (p, n) => (n[1] < -0.3 ? { mat: pale } : fur(p, n, p)) }),
    // A ruff of pale fur on the chest, the part seen from the front.
    ball([0, bodyY - 0.02, 0.36 + fwd], [0.25, 0.27, 0.17], { mat: pale, part: 'ruff', rot: [0, 0, fall * 70], pattern: fur }),
  ]
  const headP: Vec3 = [fall * -0.3, bodyY + 0.24 - lunge * 0.1 - crouch * 0.06 + fall * -0.1, 0.44 + fwd + lunge * 0.12]
  const hr: Vec3 = [lunge * 12 + crouch * 10 - recoil * 18, 0, fall * 70]
  out.push(ball(headP, [0.24, 0.2, 0.2], { mat: m, part: 'head', rot: hr, pattern: fur }))
  for (const s of [-1, 1]) out.push(ball([headP[0] + s * 0.19, headP[1] - 0.07, headP[2] + 0.01], [0.09, 0.11, 0.09], { mat: pale, part: 'cheek', pattern: fur }))
  const sn: Vec3 = [headP[0], headP[1] - 0.06, headP[2] + 0.17]
  out.push(ball(sn, [0.1, 0.085, 0.13], { mat: m, part: 'snout', rot: hr, pattern: (_p, n) => (n[1] < 0 ? { mat: pale } : null) }))
  out.push(ball([sn[0], sn[1] + 0.03, sn[2] + 0.12], [0.045, 0.035, 0.03], { mat: 'black', part: 'nose', noShadow: true }))
  const open = c.anim === 'attack' && t > 0.3 && t < 0.8
  out.push(box([sn[0], sn[1] - 0.05 - (open ? 0.03 : 0), sn[2] + 0.04], [0.12, open ? 0.05 : 0.015, 0.1], { mat: open ? 'meat' : 'black', part: 'mouth', thin: true, noShadow: true }))
  if (open) for (const s of [-1, 1]) out.push(cone([sn[0] + s * 0.04, sn[1] - 0.025, sn[2] + 0.1], 0.012, 0.035, { mat: 'white', part: `fang${s}`, rot: [180, 0, 0], thin: true, noShadow: true }))
  eyes(out, [headP[0], headP[1] + 0.05, headP[2] + 0.16], 0.085, 0.04, { pupil: c.anim === 'attack' ? 'gem-red' : 'black', white: 'gold', angry: c.anim === 'attack' || c.anim === 'walk', brow: 'fur-grey', shut: c.anim === 'die' || (c.anim === 'hurt' && t < 0.7) })
  for (const s of [-1, 1]) {
    const ear: Vec3 = [headP[0] + s * 0.13, headP[1] + 0.13, headP[2] - 0.04]
    out.push(cone(ear, 0.08, 0.19, { mat: m, part: `ear${s}`, rot: [-recoil * 30, 0, -s * 14], pattern: (p, n) => (n[2] > 0.5 && Math.abs(p[0]) < 0.03 ? { mat: 'skin-pink' } : null) }))
  }
  // A bushy tail, up and wagging in idle, straight back in a trot, tucked when hurt.
  const tailUp = c.anim === 'idle' ? 0.02 : c.anim === 'hurt' ? -0.3 : -0.08
  const tailTip: Vec3 = [Math.sin(a * 2) * (c.anim === 'idle' ? 0.1 : 0.04), bodyY + tailUp, -0.88 + fwd]
  out.push(pole([0, bodyY + 0.08, -0.55 + fwd], tailTip, 0.08, { mat: m, part: 'tail', r1: 0.11, pattern: fur }))
  out.push(ball(tailTip, [0.1, 0.1, 0.12], { mat: pale, part: 'tail-tip' }))
  for (const [x, z, phase] of [[-0.17, 0.26, 0], [0.17, 0.26, Math.PI], [-0.18, -0.4, Math.PI], [0.18, -0.4, 0]] as const) {
    const sw = rad(Math.sin(a + phase) * gait)
    const front = z > 0
    const top: Vec3 = [x, bodyY - 0.08, z + fwd]
    const knee: Vec3 = [x * 1.05, top[1] - 0.24 + crouch * 0.08, top[2] + Math.sin(sw) * 0.12 + (front ? 0.02 : -0.04)]
    const foot: Vec3 = [x * 1.1, Math.max(0.04, 0.04 + fall * 0.3 + Math.max(0, Math.sin(a + phase)) * (gait ? 0.06 : 0)), top[2] + Math.sin(sw) * 0.22 + (front ? lunge * 0.1 : 0)]
    out.push(pole(top, knee, 0.07, { mat: m, part: `leg${x}${z}`, r1: 0.055 }))
    out.push(pole(knee, foot, 0.05, { mat: m, part: `leg${x}${z}` }))
    out.push(ball([foot[0], foot[1], foot[2] + 0.03], [0.065, 0.045, 0.085], { mat: front ? pale : m, part: `paw${x}${z}` }))
  }
  return out
}

/** A spider: a patterned abdomen, a head with eight shining eyes and fangs, hairy jointed legs that scuttle. */
function spider(c: ModelContext): Shape[] {
  const t = c.t
  const a = t * TAU
  const m = c.anim === 'hurt' && t < 0.4 ? 'white' : 'chitin'
  const fall = c.anim === 'die' ? Math.min(1, t * 1.4) : 0
  const rear = c.anim === 'attack' ? keys(t, [[0, 0], [0.3, 1], [0.5, 0.2], [1, 0]]) : 0
  const lunge = c.anim === 'attack' ? keys(t, [[0, 0], [0.3, -0.3], [0.5, 1], [0.75, 0.6], [1, 0]]) : c.anim === 'hurt' ? -keys(t, [[0, 1], [1, 0]]) : 0
  const bodyY = 0.3 - fall * 0.18 + (c.anim === 'idle' ? Math.sin(a) * 0.012 : 0) + rear * 0.08
  const out: Shape[] = [
    ball([0, bodyY + 0.1, -0.28], [0.27, 0.23, 0.31], { mat: m, part: 'abdomen', rot: [-rear * 15, 0, 0], pattern: (p, n) => (n[1] > 0.3 && Math.abs(p[0]) < 0.045 + Math.abs(Math.sin(p[2] * 18)) * 0.03 ? { mat: 'gem-red' } : n[1] > 0.7 && p[0] < -0.05 ? 0.18 : speckle(0.04, 30)(p, n, p)) }),
    ball([0, bodyY + 0.02, 0.06 + lunge * 0.12], [0.16, 0.13, 0.16], { mat: m, part: 'head', rot: [-rear * 20, 0, 0] }),
  ]
  const fz = 0.2 + lunge * 0.12
  for (const s of [-1, 1]) {
    for (const [k, ex, ey, er] of [[0, 0.035, 0.07, 0.03], [1, 0.08, 0.06, 0.022], [2, 0.055, 0.11, 0.018], [3, 0.1, 0.1, 0.014]] as const) {
      out.push(ball([s * ex, bodyY + ey + rear * 0.03, fz - k * 0.01], er, { mat: 'gem-red', part: `eye${s}${k}`, thin: true, noShadow: true }))
      if (k < 2) out.push(ball([s * ex - 0.008, bodyY + ey + er * 0.5 + rear * 0.03, fz + er * 0.7], er * 0.35, { mat: 'white', part: `shine${s}${k}`, thin: true, noShadow: true }))
    }
    out.push(cone([s * 0.04, bodyY - 0.04, fz - 0.01], 0.022, 0.08, { mat: 'black', part: `fang${s}`, rot: [160 - lunge * 30, 0, s * 12] }))
  }
  for (let i = 0; i < 4; i++) {
    for (const s of [-1, 1]) {
      const z = 0.12 - i * 0.14
      const phase = (i % 2 ? 0 : Math.PI) + (s > 0 ? Math.PI : 0)
      const step = c.anim === 'walk' ? Math.sin(a * 2 + phase) : 0
      const front = i === 0 && rear > 0
      const knee: Vec3 = [s * 0.33, bodyY + 0.24 - fall * 0.2 + (front ? rear * 0.2 : 0), z + step * 0.07 + (front ? rear * 0.15 : 0)]
      const foot: Vec3 = front ? [s * 0.4, bodyY + 0.2 + rear * 0.15, z + 0.35] : [s * (0.52 - fall * 0.18), Math.max(0.02, 0.02 + Math.max(0, step) * 0.08 + fall * 0.12), z * 1.45 + step * 0.12]
      const hairy = (p: Vec3) => (Math.sin(p[1] * 90) > 0.7 ? -0.2 : 0)
      out.push(pole([s * 0.1, bodyY, z * 0.5], knee, 0.032, { mat: m, part: `leg${i}${s}`, thin: true, pattern: hairy }))
      out.push(pole(knee, foot, 0.026, { mat: m, part: `leg${i}${s}`, thin: true, r1: 0.014, pattern: hairy }))
      out.push(ball(knee, 0.04, { mat: m, part: `leg${i}${s}` }))
    }
  }
  return fall ? tilt(out, 0) : out
}

function creature(id: string, name: string, tags: string[], model: (c: ModelContext) => Shape[], collider: [number, number], description?: string): KitItemDef {
  return item({
    id,
    name,
    category: 'characters',
    tags: ['creature', 'enemy', ...tags],
    description,
    facings: 'four',
    anims: CREATURE_ANIMS,
    still: 'idle',
    collide: { top: { shape: 'capsule', size: [collider[0], 0.35], offset: [0, 0.17] }, side: { shape: 'capsule', size: collider, offset: [0, collider[1] / 2] } },
    model,
  })
}

const PEOPLE: KitItemDef[] = [
  character('knight', 'Knight', ['hero', 'player', 'knight', 'armor', 'sword', 'red'], { skin: 'skin', hair: 'hair-brown', hairStyle: 'short', shirt: 'cloth-red', trim: 'gold', armor: 'metal', pants: 'iron', shoes: 'leather', belt: 'leather', cape: 'cloth-red', weapon: 'sword', shield: 'cloth-red' }, 'A knight with no helmet, a red cloak, sword and shield.'),
  character('knight-blue', 'Blue knight', ['hero', 'player', 'knight', 'armor', 'blue'], { skin: 'skin-tan', hair: 'hair-blond', hairStyle: 'short', shirt: 'cloth-blue', trim: 'gold', armor: 'metal', pants: 'iron', shoes: 'leather', belt: 'leather', cape: 'cloth-blue', weapon: 'sword', shield: 'cloth-blue' }),
  character('adventurer', 'Adventurer', ['hero', 'player', 'adventurer', 'sword', 'green'], { skin: 'skin', hair: 'hair-red', hairStyle: 'spiky', shirt: 'cloth-green', trim: 'cloth-yellow', pants: 'cloth-brown', shoes: 'leather', belt: 'leather', weapon: 'sword' }),
  character('adventurer-purple', 'Purple adventurer', ['hero', 'player', 'adventurer', 'purple'], { skin: 'skin-dark', hair: 'hair-black', hairStyle: 'bun', shirt: 'cloth-purple', trim: 'gold', pants: 'cloth-brown', shoes: 'leather', belt: 'gold', weapon: 'dagger' }),
  character('ranger', 'Ranger', ['hero', 'player', 'archer', 'bow', 'hood'], { skin: 'skin', hair: 'hair-brown', hairStyle: 'hood', hatMat: 'cloth-green', shirt: 'leather', trim: 'cloth-green', pants: 'cloth-brown', shoes: 'leather', belt: 'leather', cape: 'cloth-green', weapon: 'bow' }),
  character('mage', 'Mage', ['hero', 'wizard', 'magic', 'staff'], { skin: 'skin', hair: 'hair-grey', hairStyle: 'short', beard: 'hair-grey', shirt: 'cloth-purple', trim: 'gold', pants: 'cloth-purple', shoes: 'leather', belt: 'gold', hat: 'wizard', hatMat: 'cloth-purple', weapon: 'staff', skirt: true }),
  character('villager', 'Villager', ['townsfolk', 'villager', 'npc', 'man'], { skin: 'skin', hair: 'hair-brown', hairStyle: 'short', shirt: 'cloth-blue', pants: 'cloth-brown', shoes: 'leather', belt: 'leather' }),
  character('villager-woman', 'Villager woman', ['townsfolk', 'villager', 'npc', 'woman'], { skin: 'skin-tan', hair: 'hair-blond', hairStyle: 'long', shirt: 'cloth-red', trim: 'cloth-white', pants: 'cloth-brown', shoes: 'leather', apron: 'cloth-white', skirt: true }),
  character('farmer', 'Farmer', ['townsfolk', 'farmer', 'npc', 'farm'], { skin: 'skin', hair: 'hair-brown', hairStyle: 'short', shirt: 'cloth-white', pants: 'cloth-blue', shoes: 'leather', belt: 'rope', hat: 'straw', beard: 'hair-brown' }),
  character('merchant', 'Merchant', ['townsfolk', 'merchant', 'shop', 'npc', 'trader'], { skin: 'skin-dark', hair: 'hair-black', hairStyle: 'short', shirt: 'cloth-yellow', pants: 'cloth-brown', shoes: 'leather', belt: 'gold', apron: 'leather', hat: 'cap', hatMat: 'cloth-green' }),
  character('elder', 'Elder', ['townsfolk', 'elder', 'old', 'npc', 'sage'], { skin: 'skin', hair: 'hair-grey', hairStyle: 'bald', beard: 'hair-grey', shirt: 'cloth-brown', pants: 'cloth-brown', shoes: 'leather', belt: 'rope', weapon: 'staff', skirt: true }),
  character('child', 'Child', ['townsfolk', 'child', 'kid', 'npc'], { skin: 'skin', hair: 'hair-red', hairStyle: 'short', shirt: 'cloth-green', pants: 'cloth-blue', shoes: 'leather', scale: 0.72 }),
  character('guard', 'Guard', ['townsfolk', 'guard', 'soldier', 'npc', 'helmet'], { skin: 'skin', hair: 'hair-brown', hairStyle: 'short', shirt: 'cloth-blue', trim: 'cloth-yellow', armor: 'metal', pants: 'iron', shoes: 'leather', hat: 'helmet', weapon: 'sword', shield: 'cloth-blue' }),
  character('skeleton', 'Skeleton', ['enemy', 'creature', 'skeleton', 'undead', 'bones', 'dungeon'], { skin: 'bone', hair: 'bone', hairStyle: 'bald', shirt: 'bone', pants: 'bone', shoes: 'bone', bony: true, weapon: 'sword', eyes: 'black' }),
  character('goblin', 'Goblin', ['enemy', 'creature', 'goblin', 'monster', 'club'], { skin: 'goblin', hair: 'goblin', hairStyle: 'bald', shirt: 'leather', pants: 'cloth-brown', shoes: 'goblin', belt: 'rope', weapon: 'club', ears: 'pointy', scale: 0.78, eyes: 'gem-red', nose: 1.7 }),
]

const CREATURES: KitItemDef[] = [
  creature('slime', 'Slime', ['slime', 'blob', 'green'], slime('slime'), [0.7, 0.6], 'A hopping green slime.'),
  creature('slime-blue', 'Blue slime', ['slime', 'blob', 'blue'], slime('slime-blue'), [0.7, 0.6]),
  // Bats look the same from every side: they always face the viewer (wings spread), so they need no facings.
  { ...creature('bat', 'Bat', ['bat', 'flying', 'cave', 'night'], bat, [0.5, 0.4], 'A bat that flutters about a meter off the ground.'), facings: undefined },
  creature('wolf', 'Wolf', ['wolf', 'animal', 'beast', 'forest'], wolf, [0.6, 0.8]),
  creature('spider', 'Spider', ['spider', 'bug', 'cave', 'dungeon', 'forest'], spider, [0.9, 0.5]),
]

export const CHARACTERS: KitItemDef[] = [...PEOPLE, ...CREATURES]
