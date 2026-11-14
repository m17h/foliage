/**
 * Starter motions, built for the character they are applied to: strides,
 * lifts and crouches come from its own leg length, feet are placed with IK
 * so they stay planted without sliding (each walk and run reports the
 * ground `speed` that matches its stride), and secondary chains (tails,
 * capes, scarf tails, hair) either follow their `spring` or, without one,
 * trail with a lagged wave.
 *
 * Timing follows pixel-animation practice (see the research notes): key
 * poses held longer than in-betweens (`holds`), attacks as 2-3 held
 * anticipation frames, 1 short smeared active frame and a held recovery, a
 * run with an airborne phase and a down-down-up bob, weight in landings
 * (squash held), a 1 px breathing idle with a blink.
 *
 * Templates and their conventional part names (any subset works):
 *   humanoid (side view, facing right): torso (root), head, hat, armBack,
 *     forearmBack, armFront, forearmFront, item, thighBack, shinBack,
 *     footBack, thighFront, shinFront, footFront, chains scarfTail1.., cape1..
 *   topdown (16-bit RPG, directions down/up/right...): body, head, armFront,
 *     armBack, legFront, legBack (legs at the root so the body can bob)
 *   quadruped (side view): body, head, tail1.., legBackFar/Near, legFrontFar/Near
 *   blob: body, eyes
 * Limbs hang straight down at rest. Positive rotation turns clockwise, so
 * for a character facing right a negative arm rotation swings it forward.
 */
import type { RigAnimation, RigDoc, RigPart, RigPartPose, RigPose, Vec2 } from './format'
import type { RigImageLookup } from './compose'

export const STARTER_MOTIONS = ['idle', 'walk', 'run', 'jump', 'fall', 'land', 'attack', 'cast', 'hurt', 'die'] as const
export type StarterMotion = (typeof STARTER_MOTIONS)[number]

export const MOTION_INFO: Record<StarterMotion, string> = {
  idle: '4 frames at 8 fps with holds (1 s), loops: 1 px breathing, a blink if the head has a "blink" variant',
  walk: '8 frames at 10 fps, loops: contact-down-pass-up, planted feet, 1 px bob, arm swing; footstep events; ground speed',
  run: '6 frames at 12 fps, loops: airborne frames, down-down-up bob, forward lean, pumping arms; footstep events; ground speed',
  jump: '5 frames at 12 fps, once: held crouch (anticipation), stretched launch, tucked rise',
  fall: '2 frames at 8 fps, loops: legs reaching down, arms up',
  land: '4 frames at 12 fps, once: squashed impact (held), recover',
  attack: '7 frames at 16 fps, once: held wind-up leaning back, one smeared overhead swing with a lunge, held impact, recovery; "hit" event',
  cast: '5 frames at 10 fps, once: gather, raise (held, item glows), thrust (flash), hold, recover; "cast" event',
  hurt: '4 frames at 12 fps, once: white flash recoil (held), recover',
  die: '5 frames at 10 fps, once: recoil, knees buckle, fall back, lie still (held)',
}

export interface BodyMeasure {
  /** Hip joint to ankle, pixels (0 without legs). */
  leg: number
  /** Shoulder to hand, pixels. */
  arm: number
  /** Parts that exist, by conventional name. */
  has: Set<string>
  /** Secondary chains: chain root names -> links in order. */
  chains: string[][]
  /** Variant names per part. */
  variants: Map<string, Set<string>>
  /** Parts with a spring (their motion is simulated, not keyed). */
  springs: Set<string>
  /** Room above the root part at rest and its height, pixels (when the frame and image are known). */
  headroom?: number
  rootHeight?: number
  /** Room beside the root at rest (the nearer side) and its width, pixels. */
  sideroom?: number
  rootWidth?: number
}

const SECONDARY = /^(?:[a-z]*?)(tail|cape|hair|ribbon|ponytail|cloth|ear|streamer)\d+$/i
const len = (v: Vec2) => Math.hypot(v[0], v[1])

/** Measures the conventional parts of a rig (image sizes come from `images`). */
export function measureBody(rig: Pick<RigDoc, 'parts'>, images?: RigImageLookup): BodyMeasure {
  const byName = new Map(rig.parts.map((p) => [p.name, p]))
  const has = new Set(rig.parts.map((p) => p.name))
  const imageLength = (part: RigPart | undefined) => {
    if (!part) return 0
    const kids = rig.parts.filter((p) => p.parent === part.name && !SECONDARY.test(p.name) && p.name !== 'item')
    if (kids.length === 1) return len(kids[0]!.at)
    const img = part.image && images ? images(part.image) : null
    if (!img) return 0
    const pivot = part.pivot ?? [img.width / 2, img.height / 2]
    return Math.max(0, img.height - pivot[1])
  }
  const legSide = (side: string) => {
    const shin = byName.get(`shin${side}`)
    if (shin) return len(shin.at) + imageLength(shin)
    return imageLength(byName.get(`leg${side}`))
  }
  const armSide = (side: string) => {
    const arm = byName.get(`arm${side}`)
    const fore = byName.get(`forearm${side}`)
    return fore ? len(fore.at) + imageLength(fore) : imageLength(arm)
  }
  const chains: string[][] = []
  for (const part of rig.parts) {
    if (!SECONDARY.test(part.name)) continue
    const parent = part.parent ? byName.get(part.parent) : undefined
    if (parent && SECONDARY.test(parent.name)) continue
    const chain = [part.name]
    let cur = part.name
    for (;;) {
      const next = rig.parts.find((p) => p.parent === cur && SECONDARY.test(p.name))
      if (!next) break
      chain.push(next.name)
      cur = next.name
    }
    chains.push(chain)
  }
  const variants = new Map(rig.parts.map((p) => [p.name, new Set(Object.keys(p.variants))]))
  const springs = new Set(rig.parts.filter((p) => p.spring).map((p) => p.name))
  // Room above the root (the body of a blob) so hops stay inside the frame.
  const frame = rig as Partial<RigDoc>
  const root = rig.parts.find((p) => p.parent === null)
  const rootImage = root?.image && images ? images(root.image) : null
  let headroom: number | undefined
  let sideroom: number | undefined
  if (root && rootImage && frame.size) {
    const pivot = root.pivot ?? [rootImage.width / 2, rootImage.height / 2]
    const originX = frame.origin?.[0] ?? frame.size[0] / 2
    const originY = frame.origin?.[1] ?? frame.size[1]
    headroom = Math.floor(originY + root.at[1] - pivot[1])
    const left = originX + root.at[0] - pivot[0]
    sideroom = Math.floor(Math.min(left, frame.size[0] - (left + rootImage.width)))
  }
  return { leg: Math.max(legSide('Front'), legSide('Back')), arm: Math.max(armSide('Front'), armSide('Back'), 1), has, chains, variants, springs, headroom, rootHeight: rootImage?.height, sideroom, rootWidth: rootImage?.width }
}

type Parts = Record<string, RigPartPose>

/** Builds one pose keeping only parts the rig has. */
function poseOf(m: BodyMeasure, f: number, parts: Parts, ease?: RigPose['ease']): RigPose {
  const out: Parts = {}
  for (const [name, values] of Object.entries(parts)) if (m.has.has(name)) out[name] = values
  return ease ? { f, ease, parts: out } : { f, parts: out }
}

const r = (v: number) => Math.round(v)
const r1 = (v: number) => Math.round(v * 10) / 10

/** Secondary chains without springs: a lagged wave down the chain plus a drag backwards (positive trails back / up). */
function secondary(m: BodyMeasure, t: number, amplitude: number, drag: number): Parts {
  const out: Parts = {}
  for (const chain of m.chains) {
    if (chain.some((n) => m.springs.has(n))) continue
    chain.forEach((name, k) => {
      const wave = Math.sin(t * Math.PI * 2 - k * 1.1) * amplitude * (k === 0 ? 0.6 : 1)
      out[name] = { rot: r1((k === 0 ? drag : drag * 0.35) + wave) }
    })
  }
  return out
}

interface Foot {
  x: number
  y: number
  rot: number
}

/**
 * A foot through a cycle of `frames`: planted for `planted` frames from
 * `contact` (moving back at a constant rate: no sliding), then swinging
 * forward with a lift. Returns the reach offset and the foot's angle.
 */
function footAt(frame: number, frames: number, contact: number, planted: number, stride: number, lift: number): Foot {
  const p = (((frame - contact) % frames) + frames) % frames
  const perFrame = stride / planted
  if (p < planted) return { x: r(stride / 2 - perFrame * p), y: 0, rot: 0 }
  const u = (p - planted + 1) / (frames - planted + 1)
  const x = -stride / 2 + perFrame + (stride - perFrame) * u
  const rot = u < 0.34 ? 25 : u > 0.8 ? -12 : 8
  return { x: r(Math.min(stride / 2, x)), y: -Math.max(1, r(Math.sin(Math.PI * u) * lift)), rot }
}

function legs(front: Foot, back: Foot): Parts {
  return {
    shinFront: { reach: [front.x, front.y] },
    shinBack: { reach: [back.x, back.y] },
    footFront: { worldRot: front.rot },
    footBack: { worldRot: back.rot },
  }
}

function planted(dxFront = 0, dxBack = 0): Parts {
  return { shinFront: { reach: [dxFront, 0] }, shinBack: { reach: [dxBack, 0] }, footFront: { worldRot: 0 }, footBack: { worldRot: 0 } }
}

/** Air pose: feet follow the body (offset by its y) plus a tuck. */
function air(bodyY: number, front: Vec2, back: Vec2, toes = 20): Parts {
  return {
    shinFront: { reach: [front[0], bodyY + front[1]] },
    shinBack: { reach: [back[0], bodyY + back[1]] },
    footFront: { worldRot: toes },
    footBack: { worldRot: toes + 10 },
  }
}

const anim = (fps: number, frames: number, loop: boolean, poses: RigPose[], extra: Partial<RigAnimation> = {}): RigAnimation => ({
  fps, frames, loop, ease: 'step', poses, tracks: {}, events: [], ...extra,
})

/** One humanoid starter motion fitted to a measured body. */
export function starterMotion(name: StarterMotion, m: BodyMeasure): RigAnimation {
  const L = Math.max(2, m.leg)
  const blink = m.variants.get('head')?.has('blink')
  switch (name) {
    case 'idle': {
      const poses = [0, 1, 2, 3].map((f) => poseOf(m, f, {
        ...planted(),
        torso: { y: f === 1 || f === 2 ? 1 : 0 },
        head: { ...(blink ? { variant: f === 2 ? 'blink' : '' } : {}), y: 0 },
        armFront: { rot: f === 1 || f === 2 ? -3 : 0 },
        armBack: { rot: f === 1 || f === 2 ? 7 : 4 },
        ...secondary(m, f / 4, 6, 4),
      }))
      return anim(8, 4, true, poses, { holds: [3, 1, 3, 1] })
    }
    case 'walk': {
      // 8 frames: contact, down, passing, up for each foot. The planted foot moves back stride/4 per frame.
      const stride = Math.max(4, Math.round((L * 1.0) / 4) * 4)
      const lift = Math.max(1, r(L * 0.3))
      const bob = [0, 1, 0, 0, 0, 1, 0, 0]
      const poses = bob.map((y, f) => {
        const front = footAt(f, 8, 0, 4, stride, lift)
        const back = footAt(f, 8, 4, 4, stride, lift)
        const swing = Math.cos((2 * Math.PI * f) / 8) * 30
        return poseOf(m, f, {
          torso: { y },
          head: { y: f === 1 || f === 5 ? 0 : 0, rot: f === 3 || f === 7 ? -2 : 0 },
          ...legs(front, back),
          armFront: { rot: r1(swing) },
          armBack: { rot: r1(-swing) },
          forearmFront: { rot: -12 },
          forearmBack: { rot: -12 },
          ...secondary(m, f / 8, 8, 12),
        })
      })
      return anim(10, 8, true, poses, { events: [[0, 'footstep'], [4, 'footstep']], speed: r1((stride / 4) * 10) })
    }
    case 'run': {
      // 6 frames, two strides: airborne (0, 3), contact (1, 4), push (2, 5). Bob: down 1, down 1, up 2.
      const stride = Math.max(4, Math.round((L * 2) / 2) * 2)
      const lift = Math.max(2, r(L * 0.7))
      const bob = [0, 1, 2, 0, 1, 2]
      const poses = bob.map((y, f) => {
        const front = footAt(f, 6, 1, 2, stride, lift)
        const back = footAt(f, 6, 4, 2, stride, lift)
        const pump = Math.cos((2 * Math.PI * (f - 1)) / 6) * 70
        return poseOf(m, f, {
          torso: { x: 1, y, rot: 7 },
          head: { rot: -5 },
          ...legs(front, back),
          armFront: { rot: r1(pump) },
          armBack: { rot: r1(-pump) },
          forearmFront: { rot: -45 },
          forearmBack: { rot: -45 },
          ...secondary(m, f / 6, 10, 30),
        })
      })
      return anim(12, 6, true, poses, { events: [[1, 'footstep'], [4, 'footstep']], speed: r1((stride / 2) * 12) })
    }
    case 'jump': {
      const crouch = Math.max(2, r(L * 0.4))
      return anim(12, 5, false, [
        poseOf(m, 0, { ...planted(), torso: { y: crouch - 1, squash: 0.08, rot: 4 }, head: { rot: 4 }, armFront: { rot: 40 }, armBack: { rot: 45 }, ...secondary(m, 0, 4, 0) }),
        poseOf(m, 1, { ...planted(), torso: { y: crouch, squash: 0.15, rot: 8 }, head: { rot: 6 }, armFront: { rot: 60 }, armBack: { rot: 65 }, ...secondary(m, 0.2, 4, -5) }),
        poseOf(m, 2, { ...air(-3, [1, 1], [-1, 1], 35), torso: { y: -3, squash: -0.15, rot: -3 }, head: { rot: -6 }, armFront: { rot: -165 }, armBack: { rot: -140 }, ...secondary(m, 0.4, 4, -25) }),
        poseOf(m, 3, { ...air(-3, [r(L * 0.4), -r(L * 0.5)], [-1, -r(L * 0.25)], 15), torso: { y: -3 }, armFront: { rot: -150 }, armBack: { rot: -110 }, ...secondary(m, 0.6, 6, -30) }),
        poseOf(m, 4, { ...air(-3, [r(L * 0.45), -r(L * 0.6)], [0, -r(L * 0.35)], 10), torso: { y: -3 }, armFront: { rot: -140 }, armBack: { rot: -100 }, ...secondary(m, 0.8, 6, -30) }),
      ], { holds: [2, 2, 1, 1, 2] })
    }
    case 'fall':
      return anim(8, 2, true, [0, 1].map((f) => poseOf(m, f, {
        ...air(0, [r(L * 0.35), -1], [-r(L * 0.3), -r(L * 0.3)], 0),
        torso: { y: 0, rot: -3 },
        head: { rot: -6 },
        armFront: { rot: f ? -120 : -135 },
        armBack: { rot: f ? 130 : 145 },
        ...secondary(m, f / 2, 10, 35),
      })))
    case 'land': {
      const crouch = Math.max(2, r(L * 0.45))
      return anim(12, 4, false, [
        poseOf(m, 0, { ...planted(1, -1), torso: { y: crouch, squash: 0.2, rot: 10 }, head: { rot: 8 }, armFront: { rot: -35 }, armBack: { rot: 40 }, ...secondary(m, 0, 4, -20) }),
        poseOf(m, 1, { ...planted(1, -1), torso: { y: crouch - 1, squash: 0.12, rot: 7 }, head: { rot: 4 }, armFront: { rot: -25 }, armBack: { rot: 25 }, ...secondary(m, 0.25, 4, 5) }),
        poseOf(m, 2, { ...planted(), torso: { y: 1, rot: 2 }, armFront: { rot: -8 }, armBack: { rot: 10 }, ...secondary(m, 0.5, 4, 10) }),
        poseOf(m, 3, { ...planted(), torso: { y: 0 }, armFront: { rot: 0 }, armBack: { rot: 4 }, ...secondary(m, 0.75, 3, 0) }),
      ], { holds: [2, 2, 1, 1], events: [[0, 'land']] })
    }
    case 'attack': {
      // The head counter-turns so the eyes stay on the target through the wind-up and the lunge.
      // Overhead swing: the front arm from up-behind (165) over the top to forward-down (330 = -30).
      const swing = (rot: number, smear = 0): RigPartPose => ({ rot, smear })
      return anim(16, 7, false, [
        poseOf(m, 0, { ...planted(-1, -1), torso: { x: -1, rot: -6 }, head: { rot: -6 }, armFront: swing(120), armBack: { rot: -30 }, ...secondary(m, 0, 4, -5) }),
        poseOf(m, 1, { ...planted(-1, -2), torso: { x: -2, y: 0, rot: -12, squash: -0.05 }, head: { rot: -10 }, armFront: swing(170), armBack: { rot: -45 }, ...secondary(m, 0.1, 4, -10) }),
        poseOf(m, 2, { ...planted(4, 0), torso: { x: 2, y: 1, rot: 8 }, head: { rot: -3 }, armFront: swing(280, 130), armBack: { rot: 55 }, ...secondary(m, 0.3, 6, 30) }),
        poseOf(m, 3, { ...planted(4, 0), torso: { x: 3, y: 2, rot: 10, squash: 0.08 }, head: { rot: -4 }, armFront: swing(325), armBack: { rot: 60 }, ...secondary(m, 0.45, 6, 25) }),
        poseOf(m, 4, { ...planted(4, 0), torso: { x: 3, y: 2, rot: 8 }, head: { rot: -3 }, armFront: swing(340), armBack: { rot: 45 }, ...secondary(m, 0.6, 5, 15) }),
        poseOf(m, 5, { ...planted(2, 0), torso: { x: 1, y: 1, rot: 3 }, head: { rot: -1 }, armFront: swing(350), armBack: { rot: 20 }, ...secondary(m, 0.75, 4, 5) }),
        poseOf(m, 6, { ...planted(), torso: { x: 0, y: 0, rot: 0 }, head: { rot: 0 }, armFront: swing(360), armBack: { rot: 6 }, ...secondary(m, 0.9, 3, 0) }),
      ], { holds: [1, 3, 1, 2, 2, 1, 2], events: [[2, 'hit']] })
    }
    case 'cast':
      return anim(10, 5, false, [
        poseOf(m, 0, { ...planted(), torso: { x: -1, y: 1, rot: -4 }, head: { rot: 4 }, armFront: { rot: -40 }, armBack: { rot: -30 }, ...secondary(m, 0, 4, 0) }),
        poseOf(m, 1, { ...planted(0, -1), torso: { x: -1, y: -1, rot: -8, squash: -0.08 }, head: { rot: -8 }, armFront: { rot: -170 }, armBack: { rot: -160 }, item: { flash: 0.5 }, ...secondary(m, 0.2, 5, -15) }),
        poseOf(m, 2, { ...planted(3, 0), torso: { x: 2, y: 1, rot: 10 }, head: { rot: 6 }, armFront: { rot: -95 }, armBack: { rot: -85 }, item: { flash: 1 }, ...secondary(m, 0.45, 6, 30) }),
        poseOf(m, 3, { ...planted(3, 0), torso: { x: 2, y: 1, rot: 8 }, head: { rot: 4 }, armFront: { rot: -90 }, armBack: { rot: -80 }, item: { flash: 0.4 }, ...secondary(m, 0.6, 5, 15) }),
        poseOf(m, 4, { ...planted(), torso: { x: 0, y: 0, rot: 0 }, head: { rot: 0 }, armFront: { rot: -10 }, armBack: { rot: 4 }, item: { flash: 0 }, ...secondary(m, 0.85, 3, 0) }),
      ], { holds: [2, 3, 1, 3, 2], events: [[2, 'cast']] })
    case 'hurt':
      return anim(12, 4, false, [
        poseOf(m, 0, { ...planted(-2, -1), torso: { x: -3, y: 1, rot: -15, flash: 1 }, head: { rot: -15 }, armFront: { rot: -60 }, armBack: { rot: 60 }, ...secondary(m, 0, 6, 30) }),
        poseOf(m, 1, { ...planted(-2, -1), torso: { x: -2, y: 1, rot: -11, flash: 0 }, head: { rot: -10 }, armFront: { rot: -40 }, armBack: { rot: 45 }, ...secondary(m, 0.25, 6, 20) }),
        poseOf(m, 2, { ...planted(-1, 0), torso: { x: -1, y: 0, rot: -4, flash: 0 }, head: { rot: -3 }, armFront: { rot: -12 }, armBack: { rot: 15 }, ...secondary(m, 0.5, 4, 8) }),
        poseOf(m, 3, { ...planted(), torso: { x: 0, y: 0, rot: 0, flash: 0 }, head: { rot: 0 }, armFront: { rot: 0 }, armBack: { rot: 4 }, ...secondary(m, 0.8, 3, 0) }),
      ], { holds: [2, 2, 1, 1] })
    case 'die': {
      // Falls back onto its back: the feet go where the turned legs put them (offsets from rest).
      const lie = Math.max(3, r(L * 0.9))
      const feet = (x: number, y: number, turn: number): Parts => {
        const a = (turn * Math.PI) / 180
        const fx = r(x + Math.sin(-a) * L)
        const fy = r(y + Math.cos(a) * L - L)
        return { shinFront: { reach: [fx + 1, fy] }, shinBack: { reach: [fx - 1, fy] }, footFront: { worldRot: turn }, footBack: { worldRot: turn } }
      }
      return anim(10, 5, false, [
        poseOf(m, 0, { ...planted(-2, -1), torso: { x: -2, y: 1, rot: -14, flash: 1 }, head: { rot: -14 }, armFront: { rot: -60 }, armBack: { rot: 60 } }),
        poseOf(m, 1, { ...planted(-1, 0), torso: { x: -2, y: r(L * 0.4), rot: -10, flash: 0 }, head: { rot: 10 }, armFront: { rot: -20 }, armBack: { rot: 25 } }),
        poseOf(m, 2, { ...feet(-4, r(lie * 0.7), -45), torso: { x: -4, y: r(lie * 0.7), rot: -45 }, head: { rot: -10 }, armFront: { rot: -90 }, armBack: { rot: 40 } }),
        poseOf(m, 3, { ...feet(-5, lie, -88), torso: { x: -5, y: lie, rot: -88, squash: 0.08 }, head: { rot: 5 }, armFront: { rot: -150 }, armBack: { rot: -20 } }),
        poseOf(m, 4, { ...feet(-5, lie, -90), torso: { x: -5, y: lie, rot: -90 }, head: { rot: 0 }, armFront: { rot: -160 }, armBack: { rot: -10 } }),
      ], { holds: [2, 1, 1, 2, 4], events: [[3, 'thud']] })
    }
  }
}

/** Humanoid starter motions fitted to a rig (all of them by default). */
export function starterMotions(rig: Pick<RigDoc, 'parts'>, images?: RigImageLookup, names: readonly StarterMotion[] = STARTER_MOTIONS): Record<string, RigAnimation> {
  const m = measureBody(rig, images)
  return Object.fromEntries(names.map((n) => [n, starterMotion(n, m)]))
}

// --- other body templates ---------------------------------------------------------------------

/** Motions for four-legged side-view creatures. */
export const QUADRUPED_MOTIONS = ['idle', 'walk', 'run'] as const
/** Motions for blobs and slimes. */
export const BLOB_MOTIONS = ['idle', 'hop', 'jump'] as const
/** Motions for top-down RPG characters (per direction: "walk" for down/up, "walk@right" and diagonals). */
export const TOPDOWN_MOTIONS = ['idle', 'walk', 'attack'] as const

export type BodyTemplate = 'humanoid' | 'topdown' | 'quadruped' | 'blob'

/** Which template a rig's part names follow. */
export function bodyTemplate(rig: Pick<RigDoc, 'parts'>): BodyTemplate {
  const names = new Set(rig.parts.map((p) => p.name))
  if (names.has('body') && names.has('legFront') && names.has('legBack')) return 'topdown'
  if ([...names].some((n) => /^(thigh|shin|foot|arm|forearm|hand)(Front|Back)$/.test(n)) || names.has('torso')) return 'humanoid'
  if ([...names].some((n) => /^leg(Front|Back)(Near|Far)$/.test(n))) return 'quadruped'
  return 'blob'
}

export function quadrupedMotion(name: (typeof QUADRUPED_MOTIONS)[number], m: BodyMeasure): RigAnimation {
  const walkLegs: [string, number][] = [['legBackNear', 0], ['legFrontNear', 0.25], ['legBackFar', 0.5], ['legFrontFar', 0.75]]
  switch (name) {
    case 'idle':
      return anim(6, 4, true, [0, 1, 2, 3].map((f) => poseOf(m, f, {
        body: { y: f === 1 || f === 2 ? 1 : 0 },
        head: { y: f === 2 ? 1 : 0, rot: f === 3 ? 6 : 0 },
        ...secondary(m, f / 4, 14, 0),
      })), { holds: [3, 1, 3, 2] })
    case 'walk':
      return anim(10, 8, true, Array.from({ length: 8 }, (_, f) => {
        const parts: Parts = {
          body: { y: f % 4 === 2 ? 1 : 0, rot: r1(Math.sin((f / 8) * Math.PI * 4) * 2) },
          head: { y: f % 4 === 3 ? 1 : 0, rot: r1(Math.sin((f / 8) * Math.PI * 2) * 4) },
          ...secondary(m, f / 8, 12, 10),
        }
        for (const [leg, phase] of walkLegs) parts[leg] = { rot: r1(-Math.sin((f / 8 + phase) * Math.PI * 2) * 26) }
        return poseOf(m, f, parts)
      }), { events: [[0, 'footstep'], [4, 'footstep']] })
    case 'run': {
      // Gallop: gather (legs under, back arched) and stretch (legs reaching out), airborne between.
      const pose = (f: number, gather: number, y: number): RigPose => poseOf(m, f, {
        body: { y, squash: r1(gather * 0.12), rot: r1(-gather * 6) },
        head: { y: gather > 0 ? 1 : 0, rot: r1(gather * 8) },
        legFrontNear: { rot: r1(gather > 0 ? 40 : -50) },
        legFrontFar: { rot: r1(gather > 0 ? 30 : -40) },
        legBackNear: { rot: r1(gather > 0 ? -45 : 45) },
        legBackFar: { rot: r1(gather > 0 ? -35 : 35) },
        ...secondary(m, f / 6, 14, 30),
      })
      return anim(12, 6, true, [pose(0, 1, 0), pose(1, 0.5, -1), pose(2, -1, -2), pose(3, -1, -1), pose(4, -0.3, 0), pose(5, 1, 1)], { events: [[0, 'footstep']] })
    }
  }
}

export function blobMotion(name: (typeof BLOB_MOTIONS)[number], m: BodyMeasure): RigAnimation {
  // Hop height: 6 px, less when the frame has no room above the stretched body (outline included).
  const stretch = Math.ceil((m.rootHeight ?? 8) * 0.25)
  const H = m.headroom === undefined ? 6 : Math.max(2, Math.min(6, m.headroom - stretch - 1))
  const h = (y: number) => r((y / 6) * H)
  // Squash widens the body (width / (1 - squash)): at most what fits beside it.
  const most = m.sideroom === undefined || !m.rootWidth ? 0.35 : Math.max(0.1, Math.min(0.35, 1 - m.rootWidth / (m.rootWidth + 2 * Math.max(0, m.sideroom - 1))))
  const sq = (v: number) => (v > 0 ? r1((v / 0.35) * most) : v)
  const pose = (f: number, body: RigPartPose, eyes: RigPartPose = {}): RigPose => ({ f, parts: { body, eyes } })
  switch (name) {
    case 'idle':
      return anim(8, 4, true, [pose(0, { squash: 0 }), pose(1, { squash: sq(0.08) }), pose(2, { squash: sq(0.12) }, { y: 1 }), pose(3, { squash: sq(0.05) })], { holds: [3, 2, 3, 2] })
    case 'hop':
      return anim(12, 7, true, [
        pose(0, { squash: sq(0.3) }),
        pose(1, { squash: -0.25, y: h(-3) }),
        pose(2, { squash: -0.08, y: h(-6) }, { y: -1 }),
        pose(3, { squash: 0, y: h(-6) }),
        pose(4, { squash: -0.15, y: h(-3) }),
        pose(5, { squash: sq(0.35) }, { y: 1 }),
        pose(6, { squash: -0.08 }),
      ], { holds: [2, 1, 1, 2, 1, 2, 1], events: [[5, 'land']] })
    case 'jump':
      return anim(12, 3, false, [pose(0, { squash: sq(0.35) }), pose(1, { squash: sq(0.4) }), pose(2, { squash: -0.3, y: h(-3) })], { holds: [2, 2, 1] })
  }
}

/**
 * Top-down RPG motions. The plain names play facing down and up (limbs move
 * up and down on screen); "@right" and the diagonals swing limbs around
 * their joints. Legs sit at the root so the body bobs without lifting them.
 */
export function topdownMotions(m: BodyMeasure, names: readonly string[] = TOPDOWN_MOTIONS): Record<string, RigAnimation> {
  const out: Record<string, RigAnimation> = {}
  const L = Math.max(3, m.leg)
  const views = ['right', 'down-right', 'up-right'] as const
  if (names.includes('idle')) {
    out.idle = anim(8, 4, true, [0, 1, 2, 3].map((f) => poseOf(m, f, {
      body: { y: f === 1 || f === 2 ? 1 : 0 },
      armFront: { y: f === 1 || f === 2 ? 1 : 0 },
      armBack: { y: f === 1 || f === 2 ? 1 : 0 },
      ...secondary(m, f / 4, 6, 0),
    })), { holds: [3, 1, 3, 1] })
  }
  if (names.includes('walk')) {
    // Facing down or up: step frames lift a foot and bob the body; arms swing towards and away from the camera.
    const facing = (towards: number) => anim(8, 4, true, [0, 1, 2, 3].map((f) => {
      const step = f === 1 ? 1 : f === 3 ? -1 : 0
      return poseOf(m, f, {
        body: { y: step ? -1 : 0 },
        legFront: { y: step === 1 ? -2 : 0 },
        legBack: { y: step === -1 ? -2 : 0 },
        armFront: { y: step * towards },
        armBack: { y: -step * towards },
        ...secondary(m, f / 4, 6, 8),
      })
    }), { events: [[1, 'footstep'], [3, 'footstep']], speed: r1(L * 0.75 * 8 / 2) })
    out.walk = facing(1)
    out['walk@up'] = facing(-1)
    // Seen from the side (and three-quarter): legs and arms swing around their joints.
    for (const view of views) {
      const amount = view === 'right' ? 1 : 0.7
      out[`walk@${view}`] = anim(8, 4, true, [0, 1, 2, 3].map((f) => {
        const step = f === 1 ? 1 : f === 3 ? -1 : 0
        return poseOf(m, f, {
          body: { y: step ? -1 : 0 },
          legFront: { rot: r1(-30 * step * amount), y: step === 1 ? -1 : 0 },
          legBack: { rot: r1(30 * step * amount), y: step === -1 ? -1 : 0 },
          armFront: { rot: r1(28 * step * amount) },
          armBack: { rot: r1(-28 * step * amount) },
          ...secondary(m, f / 4, 8, 15),
        })
      }), { events: [[1, 'footstep'], [3, 'footstep']], speed: r1(L * 0.75 * 8 / 2) })
    }
  }
  if (names.includes('attack')) {
    // A thrust with the front arm: wind back (held), strike (smear), hold, recover.
    const thrust = (sideways: boolean) => anim(16, 4, false, [
      poseOf(m, 0, { body: { y: 1 }, armFront: sideways ? { rot: 70 } : { y: -2 } }),
      poseOf(m, 1, { body: { y: -1 }, armFront: sideways ? { rot: -100, smear: 120 } : { y: 3, sy: 1.3 } }),
      poseOf(m, 2, { body: { y: 0 }, armFront: sideways ? { rot: -90, smear: 0 } : { y: 3, sy: 1.3 } }),
      poseOf(m, 3, { body: { y: 0 }, armFront: sideways ? { rot: -20, smear: 0 } : { y: 0, sy: 1 } }),
    ], { holds: [3, 1, 3, 2], events: [[1, 'hit']] })
    out.attack = thrust(false)
    out['attack@up'] = anim(16, 4, false, [
      poseOf(m, 0, { body: { y: 1 }, armFront: { y: 2 } }),
      poseOf(m, 1, { body: { y: -1 }, armFront: { y: -3, sy: 1.3 } }),
      poseOf(m, 2, { body: { y: 0 }, armFront: { y: -3, sy: 1.3 } }),
      poseOf(m, 3, { body: { y: 0 }, armFront: { y: 0, sy: 1 } }),
    ], { holds: [3, 1, 3, 2], events: [[1, 'hit']] })
    for (const view of views) out[`attack@${view}`] = thrust(true)
  }
  return out
}

/** The starter motions of whatever template a rig follows. */
export function motionsForRig(rig: Pick<RigDoc, 'parts'>, images?: RigImageLookup, names?: readonly string[]): Record<string, RigAnimation> {
  const m = measureBody(rig, images)
  const template = bodyTemplate(rig)
  const all: readonly string[] = TEMPLATE_MOTIONS[template]
  const pick = names ? all.filter((n) => names.includes(n)) : all
  if (template === 'topdown') return topdownMotions(m, pick)
  const out: Record<string, RigAnimation> = {}
  for (const n of pick) {
    out[n] = template === 'humanoid' ? starterMotion(n as StarterMotion, m) : template === 'quadruped' ? quadrupedMotion(n as (typeof QUADRUPED_MOTIONS)[number], m) : blobMotion(n as (typeof BLOB_MOTIONS)[number], m)
  }
  return out
}

/** Motion names offered per template. */
export const TEMPLATE_MOTIONS: Record<BodyTemplate, readonly string[]> = { humanoid: STARTER_MOTIONS, topdown: TOPDOWN_MOTIONS, quadruped: QUADRUPED_MOTIONS, blob: BLOB_MOTIONS }

/** Chains that should get a spring when a character is made from a sprite (tails, capes, scarf tails, hair). */
export function springChains(rig: Pick<RigDoc, 'parts'>): string[] {
  return measureBody(rig).chains.flat()
}
