/**
 * Searchable facts about a clip, derived automatically from its name and its
 * motion on its own skeleton: what kind of motion it is, which way it goes,
 * whether it loops, how long it is, how far and how fast the body travels,
 * the stride, whether the hands are free or hold something together, and
 * whether it leaves the ground. Used by the motion browser and the agent's
 * `search_motion` tool so nobody has to read 250 names.
 */
import { Vector3 } from 'three'
import type { MotionClip, Rig } from './glb'
import { posedPositions, posedRotations } from './retarget'
import type { HumanoidMapping } from './skeleton'

export const MOTION_CATEGORIES = ['idle', 'locomotion', 'jump', 'combat', 'reaction', 'interaction', 'emote', 'pose', 'other'] as const
export type MotionCategory = (typeof MOTION_CATEGORIES)[number]

export const MOTION_DIRECTIONS = ['none', 'forward', 'backward', 'left', 'right', 'forward-left', 'forward-right', 'backward-left', 'backward-right', 'turn-left', 'turn-right'] as const
export type MotionDirection = (typeof MOTION_DIRECTIONS)[number]

export interface ClipFacts {
  name: string
  /** Seconds. */
  duration: number
  category: MotionCategory
  /** Lowercase words from the name and the motion ("sword", "two-handed", "crouch"). */
  tags: string[]
  direction: MotionDirection
  /** Ends where it starts (made to repeat). */
  loops: boolean
  /** The file moves the body (root motion); otherwise travel is estimated from the feet. */
  rootMotion: boolean
  /** Meters the body travels per play (on the library's own skeleton). */
  travel: number
  /** Meters per second (0 for clips that stay put). */
  speed: number
  /** Meters per step (0 when it does not walk). */
  stride: number
  /** Which hands are free: holding nothing and not busy (both, left, right, none). */
  handsFree: 'both' | 'left' | 'right' | 'none'
  /** Leaves the ground (jumps, leaps). */
  airborne: boolean
  /** Lowest the hips go, as a share of standing hip height (1 standing, ~0.6 crouched, ~0.2 lying). */
  lowest: number
  /** One plain line for people and the agent. */
  summary: string
}

const CATEGORY_WORDS: [MotionCategory, RegExp][] = [
  ['jump', /jump|leap|hop|vault|climb|land(?!ing)|fall/],
  ['reaction', /hit|hurt|death|die|dead|knock|stagger|flinch|damage|stun|lay|getup|get_up|layto/],
  ['combat', /attack|sword|punch|kick|jab|cross|hook|slash|swing|stab|strike|combo|block|parry|shield|shoot|pistol|rifle|gun|aim|reload|spell|cast|throw|melee|dodge|roll|dash|fight|bow|axe|spear|scratch/],
  ['locomotion', /walk|run|jog|sprint|strafe|crouch_fwd|crawl|swim|slide|step|move|fwd|bwd|backward|forward|locomotion|turn/],
  ['interaction', /pick|interact|push|pull|open|chest|use|fix|farm|harvest|plant|water|chop|mine|carry|drive|driving|sit|consume|eat|drink|lever|button|fish|pet|craft|rail|phone|talk|torch|lantern/],
  ['emote', /dance|wave|cheer|clap|yes|no\b|_no|bow_|salute|laugh|cry|emote|point|shrug|celebrat|victory|taunt|fold/],
  ['idle', /idle|stand|breath|wait|rest/],
  ['pose', /pose|tpose|t_pose|a_pose/],
]

const HELD_WORDS = /sword|pistol|rifle|gun|shield|torch|lantern|bow|axe|spear|staff|carry|push|hold|tool|harvest|water|chop|fish|drive|driving|rail|phone|wand|spell|two_?hand/

function words(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

function directionFromName(w: string[]): MotionDirection {
  const has = (...x: string[]) => x.some((v) => w.includes(v))
  const back = has('bwd', 'back', 'backward', 'backwards')
  const fwd = has('fwd', 'forward', 'forwards')
  const left = has('left', 'l')
  const right = has('right', 'r')
  if (has('turn')) return left ? 'turn-left' : right ? 'turn-right' : 'none'
  if (back && left) return 'backward-left'
  if (back && right) return 'backward-right'
  if (fwd && left) return 'forward-left'
  if (fwd && right) return 'forward-right'
  if (back) return 'backward'
  if (left) return 'left'
  if (right) return 'right'
  if (fwd) return 'forward'
  return 'none'
}

function directionFromVector(x: number, z: number): MotionDirection {
  // Model space: forward +Z, the character's left +X.
  const angle = (Math.atan2(x, z) * 180) / Math.PI // 0 forward, 90 left
  const dirs: [number, MotionDirection][] = [
    [0, 'forward'],
    [45, 'forward-left'],
    [90, 'left'],
    [135, 'backward-left'],
    [180, 'backward'],
    [-180, 'backward'],
    [-135, 'backward-right'],
    [-90, 'right'],
    [-45, 'forward-right'],
  ]
  let best: MotionDirection = 'forward'
  let bestD = Infinity
  for (const [a, d] of dirs) {
    const diff = Math.abs(angle - a)
    if (diff < bestD) {
      bestD = diff
      best = d
    }
  }
  return best
}

/**
 * Facts of a clip on its own rig. `map` is the rig's humanoid mapping (from
 * skeleton.mapHumanoid); without a humanoid only name-based facts are filled.
 */
export function clipFacts(clip: MotionClip, rig: Rig, map: HumanoidMapping | null): ClipFacts {
  const w = words(clip.name)
  const lowerName = clip.name.toLowerCase()
  const tags = new Set(w.filter((x) => x.length > 1 && !/^\d+$/.test(x) && x !== 'loop'))
  let category: MotionCategory = 'other'
  for (const [c, re] of CATEGORY_WORDS) {
    if (re.test(lowerName)) {
      category = c
      break
    }
  }
  let direction = directionFromName(w)
  let loops = /loop|cycle|idle|walk|run|jog|sprint|swim|crawl/.test(lowerName) && !/start|enter|exit|end|land|stop/.test(lowerName)
  let rootMotion = false
  let travel = 0
  let speed = 0
  let stride = 0
  let handsFree: ClipFacts['handsFree'] = HELD_WORDS.test(lowerName) ? 'none' : 'both'
  let airborne = /jump|leap|hop|vault/.test(lowerName) && !/land/.test(lowerName)
  let lowest = 1
  const idx = (slot: string) => (map?.slots[slot] ? rig.nodes.findIndex((n) => n.name === map.slots[slot]) : -1)
  const hips = idx('pelvis')
  const root = idx('root')
  if (map?.humanoid && hips >= 0 && clip.duration > 0) {
    const samples = Math.max(8, Math.min(60, Math.round(clip.duration * 20)))
    const rest = posedPositions(rig, null, 0)
    const ground = Math.min(...['foot_l', 'foot_r', 'ball_l', 'ball_r'].map(idx).filter((i) => i >= 0).map((i) => rest[i]!.y), rest[hips]!.y)
    const hipH = Math.max(1e-3, rest[hips]!.y - ground)
    const fl = idx('foot_l')
    const fr = idx('foot_r')
    const hl = idx('hand_l')
    const hr = idx('hand_r')
    const poses: Vector3[][] = []
    for (let i = 0; i <= samples; i++) poses.push(posedPositions(rig, clip, (clip.duration * i) / samples))
    const first = poses[0]!
    const last = poses[samples]!
    // Root travel (root motion): hips (or root) displacement over the clip.
    const mover = root >= 0 ? root : hips
    const d = new Vector3(last[hips]!.x - first[hips]!.x, 0, last[hips]!.z - first[hips]!.z)
    if (mover === root) d.add(new Vector3(last[root]!.x - first[root]!.x, 0, last[root]!.z - first[root]!.z)).multiplyScalar(0.5)
    if (d.length() > 0.15) {
      rootMotion = true
      travel = d.length()
      if (direction === 'none' || direction.startsWith('turn')) direction = directionFromVector(d.x, d.z)
    }
    // Feet relative to the hips: in-place walking sweeps the stance foot backward.
    let sweep = 0
    let steps = 0
    if (fl >= 0 && fr >= 0) {
      const rel = (p: Vector3[], f: number) => new Vector3(p[f]!.x - p[hips]!.x, 0, p[f]!.z - p[hips]!.z)
      let maxRange = 0
      let axis = new Vector3(0, 0, 1)
      for (const f of [fl, fr]) {
        const pts = poses.map((p) => rel(p, f))
        for (const ax of [new Vector3(0, 0, 1), new Vector3(1, 0, 0), new Vector3(Math.SQRT1_2, 0, Math.SQRT1_2), new Vector3(-Math.SQRT1_2, 0, Math.SQRT1_2)]) {
          const v = pts.map((p) => p.dot(ax))
          const range = Math.max(...v) - Math.min(...v)
          if (range > maxRange) {
            maxRange = range
            axis = ax
          }
        }
      }
      sweep = maxRange
      // Steps: sign changes of the feet's front/back difference.
      const diff = poses.map((p) => rel(p, fl).dot(axis) - rel(p, fr).dot(axis))
      for (let i = 1; i < diff.length; i++) if (Math.sign(diff[i]!) !== Math.sign(diff[i - 1]!) && Math.abs(diff[i]! - diff[i - 1]!) > 0.02) steps++
      // A step cycle that moves the feet a lot is locomotion even when the name says nothing.
      const footLift = Math.max(...poses.map((p) => Math.max(p[fl]!.y, p[fr]!.y) - ground))
      if (!rootMotion && sweep > 0.35 * hipH && steps >= 2 && footLift > 0.04 && (category === 'other' || category === 'locomotion')) {
        category = 'locomotion'
        travel = sweep * steps
        if (direction === 'none') direction = Math.abs(axis.x) > 0.9 ? 'left' : 'forward'
      }
      if (steps >= 2) stride = (rootMotion ? travel : travel || sweep * steps) / steps
      if (category !== 'locomotion' && !rootMotion) stride = 0
    }
    if (category === 'locomotion' && !rootMotion && travel === 0 && sweep > 0) travel = sweep * Math.max(2, steps)
    speed = travel / clip.duration
    // Height: airborne and crouching.
    let minH = Infinity
    let maxFeet = -Infinity
    for (const p of poses) {
      minH = Math.min(minH, p[hips]!.y - ground)
      if (fl >= 0 && fr >= 0) maxFeet = Math.max(maxFeet, Math.min(p[fl]!.y, p[fr]!.y) - ground)
    }
    lowest = Math.round((minH / hipH) * 100) / 100
    if (maxFeet > 0.2 * hipH) airborne = true
    if (lowest < 0.75) tags.add('low')
    if (lowest < 0.75 && category === 'locomotion') tags.add('crouch')
    // Loops: first and last pose agree.
    const rotsA = posedRotations(rig, clip, 0)
    const rotsB = posedRotations(rig, clip, clip.duration)
    let worst = 0
    for (const slot of ['pelvis', 'spine_03', 'upperarm_l', 'upperarm_r', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r']) {
      const i = idx(slot)
      if (i >= 0) worst = Math.max(worst, rotsA[i]!.angleTo(rotsB[i]!))
    }
    const poseLoops = worst < (8 * Math.PI) / 180
    // Actions (jumps, attacks, reactions, emotes) are one-shots unless named as loops, even when they end where they start.
    loops = /loop|cycle/.test(lowerName)
      ? true
      : /start|enter|exit|land|end|death|die/.test(lowerName)
        ? false
        : (category === 'idle' || category === 'locomotion' || category === 'other') && poseLoops && clip.duration > 0.3
    // Hands: together (two-handed) and away from the body's sides.
    if (hl >= 0 && hr >= 0) {
      let together = 0
      for (const p of poses) if (p[hl]!.distanceTo(p[hr]!) < 0.3 * hipH) together++
      if (together > poses.length * 0.5) {
        tags.add('two-handed')
        handsFree = 'none'
      }
    }
  }
  if (category === 'idle' && (direction === 'left' || direction === 'right')) direction = 'none'
  if (/two_?hand|2h|heavy/.test(lowerName)) tags.add(/heavy/.test(lowerName) ? 'heavy' : 'two-handed')
  if (category === 'combat' && handsFree !== 'none' && /punch|jab|cross|hook|kick|melee|unarmed/.test(lowerName)) tags.add('unarmed')
  const facts: ClipFacts = {
    name: clip.name,
    duration: Math.round(clip.duration * 1000) / 1000,
    category,
    tags: [...tags].sort(),
    direction,
    loops,
    rootMotion,
    travel: Math.round(travel * 100) / 100,
    speed: Math.round(speed * 100) / 100,
    stride: Math.round(stride * 100) / 100,
    handsFree,
    airborne,
    lowest,
    summary: '',
  }
  facts.summary = summarize(facts)
  return facts
}

/** "locomotion, forward, loops, 1.33 s, 1.4 m/s, stride 0.7 m, hands free". */
export function summarize(f: ClipFacts): string {
  const parts: string[] = [f.category]
  if (f.direction !== 'none') parts.push(f.direction)
  parts.push(f.loops ? 'loops' : 'plays once')
  parts.push(`${f.duration.toFixed(2)} s`)
  if (f.speed > 0.05) parts.push(`${f.speed.toFixed(1)} m/s${f.rootMotion ? ' (root motion)' : ''}`)
  if (f.stride > 0.05) parts.push(`stride ${f.stride.toFixed(2)} m`)
  if (f.airborne) parts.push('leaves the ground')
  if (f.lowest < 0.75) parts.push('low')
  parts.push(f.handsFree === 'both' ? 'hands free' : f.handsFree === 'none' ? 'hands busy' : `${f.handsFree} hand free`)
  const extra = f.tags.filter((t) => t === 'two-handed' || t === 'heavy')
  if (extra.length) parts.push(extra.join(', '))
  return parts.join(', ')
}
