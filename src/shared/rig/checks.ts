/**
 * Automatic checks of a character's motion, in plain words for the agent
 * (shown with describe_character and view_character): feet that slide
 * against the ground speed, key poses too alike to read, loops that jump
 * when they wrap, and attacks with even timing.
 */
import { RigComposer, partPivot, type PlacedPart, type RigImageLookup } from './compose'
import { apply } from './raster'
import { splitAnimationName, type RigAnimation, type RigDoc, type RigPart, type Vec2 } from './format'
import { bodyTemplate } from './motions'

const fmt = (v: number) => String(Math.round(v * 10) / 10)
const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180
const median = (values: number[]) => {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]!
}

const IDLE = /^(?:idle|breath|breathe|stand|rest|sleep)/i
const ATTACK = /attack|slash|swing|strike|punch|kick|stab|thrust|smash|bite|shoot|throw|cast/i
const MOVE = /^(?:walk|run|gallop|trot|sprint|jog|sneak|crawl)/i
const LEG_TIP = /^(?:foot|shin|leg|paw|hoof)/i

/** Lowest leg parts: feet when there are feet, else shins, else whole legs. */
function feet(rig: RigDoc): RigPart[] {
  const legs = rig.parts.filter((p) => LEG_TIP.test(p.name))
  return legs.filter((p) => !rig.parts.some((c) => c.parent === p.name && LEG_TIP.test(c.name)))
}

function tip(placed: PlacedPart, end: Vec2): Vec2 {
  const [x, y] = apply(placed.matrix, end[0], end[1])
  return [placed.pivot[0] + x, placed.pivot[1] + y]
}

/** What a motion check found, for editors: where to look and, when possible, a fix. */
export interface MotionCheck {
  animation: string
  kind: 'feet-slide' | 'feet-forward' | 'no-speed' | 'loop-jump' | 'alike' | 'even-timing'
  /** The agent-facing sentence (`motionWarnings`). */
  text: string
  /** Animation frames to look at (from 0). */
  frames: number[]
  /** A change that fixes it, when the check knows one. */
  fix?: { speed: number } | { holds: number[] }
}

/** Problems with how the character's animations move. */
export function motionWarnings(rig: RigDoc, animations: Record<string, RigAnimation>, lookup: RigImageLookup, composer = new RigComposer(lookup)): string[] {
  return motionChecks(rig, animations, lookup, composer).map((c) => c.text)
}

/** Suggested holds for an attack: the wind-up and the end of the strike held, the hit itself fast. */
export function attackHolds(anim: RigAnimation): number[] {
  const frames = Math.max(1, Math.round(anim.frames))
  const keys = new Set(anim.poses.map((p) => Math.round(p.f)))
  const hit = anim.events.find(([, n]) => /hit|strike|impact|cast/i.test(n))?.[0]
  const holds: number[] = Array.from({ length: frames }, (_, f) => (keys.has(f) ? 2 : 1))
  if (hit !== undefined && hit < frames) {
    holds[hit] = 1
    if (hit > 0) holds[hit - 1] = 3
    if (hit + 1 < frames) holds[hit + 1] = 2
  } else {
    holds[Math.min(1, frames - 1)] = 3
    holds[frames - 1] = 2
  }
  if (holds.every((h) => h === holds[0])) holds[0] = holds[0]! + 1
  return holds
}

/** The checks behind `motionWarnings`, with frames and fixes. */
export function motionChecks(rig: RigDoc, animations: Record<string, RigAnimation>, lookup: RigImageLookup, composer = new RigComposer(lookup)): MotionCheck[] {
  const out: MotionCheck[] = []
  let current = ''
  let currentAnim: RigAnimation | null = null
  let frameOfTick: number[] = []
  const push = (kind: MotionCheck['kind'], text: string, frames: number[], fix?: MotionCheck['fix']) => {
    out.push({ animation: current, kind, text, frames: [...new Set(frames)].filter((f) => f >= 0 && (!currentAnim || f < currentAnim.frames)), ...(fix ? { fix } : {}) })
  }
  const template = bodyTemplate(rig)
  const sideView = template === 'humanoid' || template === 'quadruped'
  const footParts = sideView ? feet(rig) : []
  for (const [name, anim] of Object.entries(animations)) {
    if (name.startsWith('_')) continue
    const { name: base, view } = splitAnimationName(name)
    let ticks: ReturnType<RigComposer['animationTicks']>
    try {
      ticks = composer.animationTicks(rig, anim, animations)
    } catch {
      continue
    }
    const placed = ticks.poses.map((pose) => composer.place(rig, pose))
    const fps = anim.fps
    current = name
    currentAnim = anim
    frameOfTick = ticks.frameOfTick

    // Feet against the ground speed (side views: feet move along x).
    if (footParts.length && (anim.speed || MOVE.test(base)) && anim.loop && (!view || view === 'right' || view === 'left')) {
      const ends = new Map(footParts.map((p) => {
        const image = p.image ? lookup(p.image) : null
        return [p.name, composer.partEnd(rig, p, image, partPivot(p, image))]
      }))
      const tips = footParts.map((p) => placed.map((pl) => (pl[p.name] ? tip(pl[p.name]!, ends.get(p.name)!) : null)))
      const ground = Math.max(...tips.flat().filter((t): t is Vec2 => !!t).map((t) => t[1]))
      const steps: number[] = []
      const stepFrames: number[] = []
      for (const track of tips) {
        for (let t = 0; t + 1 < track.length; t++) {
          const a = track[t], b = track[t + 1]
          if (a && b && a[1] >= ground - 0.75 && b[1] >= ground - 0.75) {
            steps.push(b[0] - a[0])
            stepFrames.push(frameOfTick[t] ?? 0)
          }
        }
      }
      if (steps.length >= 2) {
        const moved = steps.reduce((s, v) => s + v, 0) / steps.length
        const facing = view === 'left' ? 1 : -1 // planted feet slide back: -x when facing right
        if (facing * moved < -0.5) {
          push('feet-forward', `animation "${name}": planted feet slide forward (${fmt(moved)} px per frame); a foot on the ground moves back as the body passes over it, so check which frames touch the ground and the order of the poses`, stepFrames)
        } else if (anim.speed) {
          const expected = (facing * anim.speed) / fps
          const slip = steps.reduce((s, v) => s + Math.abs(v - expected), 0) / steps.length
          if (slip > Math.max(0.75, 0.35 * Math.abs(expected))) {
            const suggest = Math.round(Math.abs(moved) * fps)
            push('feet-slide', `animation "${name}": feet slide; a planted foot moves ${fmt(moved)} px per frame but speed ${fmt(anim.speed)} px/s needs ${fmt(expected)}${suggest > 0 ? ` (set speed to about ${suggest}, or change the stride)` : ''}`, stepFrames, suggest > 0 ? { speed: suggest } : undefined)
          }
        } else if (facing * moved > 0.5) {
          push('no-speed', `animation "${name}" has no ground speed: set "speed" to about ${Math.round(Math.abs(moved) * fps)} px/s so springs trail and the game can match its movement (feet would slide otherwise)`, stepFrames, { speed: Math.round(Math.abs(moved) * fps) })
        }
      }
    }

    // Loops that jump when they wrap: the last tick to the first is a much bigger step than the others.
    if (anim.loop && placed.length >= 3) {
      const step = (a: Record<string, PlacedPart>, b: Record<string, PlacedPart>) => {
        let angle = 0, move = 0
        for (const key of Object.keys(a)) {
          const p = a[key]!, q = b[key]
          if (!q || !p.visible || !q.visible) continue
          angle = Math.max(angle, Math.abs(wrap(q.angle - p.angle)))
          move = Math.max(move, Math.hypot(q.pivot[0] - p.pivot[0], q.pivot[1] - p.pivot[1]))
        }
        return { angle, move }
      }
      const inner: { angle: number; move: number }[] = []
      for (let t = 0; t + 1 < placed.length; t++) inner.push(step(placed[t]!, placed[t + 1]!))
      const wrapStep = step(placed[placed.length - 1]!, placed[0]!)
      const typicalAngle = median(inner.map((s) => s.angle).filter((v) => v > 0.01))
      const typicalMove = median(inner.map((s) => s.move).filter((v) => v > 0.01))
      const maxAngle = Math.max(0, ...inner.map((s) => s.angle))
      const maxMove = Math.max(0, ...inner.map((s) => s.move))
      if ((wrapStep.angle > Math.max(2.5 * typicalAngle, maxAngle * 1.25) + 8) || (wrapStep.move > Math.max(2.5 * typicalMove, maxMove * 1.25) + 2)) {
        push('loop-jump', `animation "${name}" jumps when it loops (last frame to first: ${fmt(wrapStep.angle)}° / ${fmt(wrapStep.move)} px, other frames at most ${fmt(maxAngle)}° / ${fmt(maxMove)} px): make the last pose lead into the first`, [anim.frames - 1, 0])
      }
    }

    // Key poses too alike to read at game size (actions, not idles).
    const keys = [...new Set(anim.poses.map((p) => Math.round(p.f)))].filter((f) => f < anim.frames).sort((a, b) => a - b)
    if (!IDLE.test(base) && keys.length >= 3) {
      const masks = keys.map((f) => {
        const t = ticks.frameOfTick.indexOf(f)
        const image = composer.compose(rig, ticks.poses[Math.max(0, t)]!, { normals: false }).color
        const mask = new Uint8Array(image.width * image.height)
        for (let i = 0; i < mask.length; i++) mask[i] = image.data[i * 4 + 3]! > 0 ? 1 : 0
        return mask
      })
      let most = 0
      let closest = Infinity
      let pair: number[] = []
      for (let k = 0; k < masks.length; k++) {
        const a = masks[k]!, b = masks[(k + 1) % masks.length]!
        let diff = 0, area = 0, areaB = 0
        for (let i = 0; i < a.length; i++) {
          diff += a[i]! ^ b[i]!
          area += a[i]!
          areaB += b[i]!
        }
        const change = diff / Math.max(1, area, areaB)
        most = Math.max(most, change)
        if (change < closest) [closest, pair] = [change, [keys[k]!, keys[(k + 1) % keys.length]!]]
      }
      if (most < 0.08) push('alike', `animation "${name}": its key poses change the silhouette by at most ${Math.round(most * 100)}%; push the extremes further so it reads at game size`, pair)
    }

    // Attacks need uneven timing: a held wind-up, a fast strike, a held follow-through.
    if (ATTACK.test(base) && anim.frames >= 4) {
      const holds = anim.holds?.slice(0, anim.frames) ?? []
      const even = !holds.length || holds.every((h) => h === holds[0])
      if (even) push('even-timing', `animation "${name}" has even timing; hold the wind-up and the end of the strike and snap through the hit, e.g. "holds": [1, 3, 1, 2, 2, ...]`, anim.poses.map((p) => Math.round(p.f)), { holds: attackHolds(anim) })
    }
  }
  return out
}
