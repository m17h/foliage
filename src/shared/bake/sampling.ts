/**
 * Which moments of an animation become drawings, and for how long each is
 * shown. Not even sampling: pixel animators draw the key poses (extremes,
 * contacts) and hold them, with few in-betweens where the motion is fast.
 *
 * Input is the motion itself: a pose feature vector (bone positions) at
 * fine, even time steps. The speed of the pose gives the keys (its local
 * minima: extremes and contacts); the remaining drawings go where the pose
 * changes most (equal steps of pose distance), so every drawing differs
 * from the next by a similar visual amount, and slow parts are held longer.
 * Loops close exactly: the last drawing flows into the first like any other
 * step, and the end of the clip (= its start) is never drawn twice.
 *
 * The sprite sheet format has one rate per animation, so holds are written
 * by repeating frames at a base rate chosen to keep the timing.
 */
import type { BakeMotion } from './recipe'

export interface MotionSamples {
  /** Seconds between samples. */
  step: number
  /** Clip length in seconds. */
  duration: number
  /** Pose features per sample (same length each), samples at 0, step, 2 step, ..., duration. */
  features: readonly ArrayLike<number>[]
}

export interface FramePlan {
  /** Clip times of the drawings, ascending. */
  times: number[]
  /** How long each drawing shows (seconds). */
  durations: number[]
  /** Indices (into times) of key poses. */
  keys: number[]
  /** Base frames per second of the animation and how many base frames each drawing lasts. */
  fps: number
  repeats: number[]
  loop: boolean
}

type ActionKind = 'idle' | 'walk' | 'run' | 'jump' | 'attack' | 'hurt' | 'other'

export function actionKind(name: string): ActionKind {
  const n = name.toLowerCase()
  if (/idle|breath|stand|rest|wait/.test(n)) return 'idle'
  if (/run|sprint|dash|jog|gallop/.test(n)) return 'run'
  if (/walk|strafe|sneak|crawl|march|swim/.test(n)) return 'walk'
  if (/jump|leap|hop|fall|land/.test(n)) return 'jump'
  if (/attack|slash|swing|punch|kick|shoot|cast|strike|stab|throw|bite|hit$/.test(n)) return 'attack'
  if (/hurt|damage|hit|die|death|stagger|knock/.test(n)) return 'hurt'
  return 'other'
}

/** Whether a clip should loop: by its name when it says, else when its last pose matches its first. */
export function shouldLoop(name: string, motion: MotionSamples | null): boolean {
  const kind = actionKind(name)
  if (kind === 'idle' || kind === 'walk' || kind === 'run') return true
  if (kind === 'jump' || kind === 'attack' || kind === 'hurt') return false
  if (/once|die|death|open|close|start|end|wave/.test(name.toLowerCase())) return /wave/.test(name.toLowerCase())
  if (!motion || motion.features.length < 2) return true
  const first = motion.features[0]!
  const last = motion.features[motion.features.length - 1]!
  const range = poseRange(motion)
  return range <= 1e-6 || distance(first, last) < range * 0.08
}

const FRAME_RANGE: Record<ActionKind, [number, number]> = {
  idle: [2, 6],
  walk: [4, 10],
  run: [6, 10],
  jump: [4, 10],
  attack: [4, 10],
  hurt: [2, 4],
  other: [3, 12],
}
const TARGET_FPS: Record<BakeMotion, number> = { snappy: 8, normal: 11, smooth: 15 }

/** Default number of drawings for a clip: about 8-15 per second by `motion`, within the usual range for its kind. */
export function defaultFrameCount(name: string, motion: MotionSamples, style: BakeMotion = 'normal', size = 1): number {
  const kind = actionKind(name)
  const [lo, hi] = FRAME_RANGE[kind]
  // A barely moving clip (breathing: under 3% of the model's size) needs only a few drawings.
  const still = poseRange(motion) < size * 0.03
  let n = Math.round(motion.duration * TARGET_FPS[style])
  if (kind === 'idle') n = still ? (style === 'snappy' ? 2 : 4) : Math.min(n, style === 'smooth' ? 6 : 4)
  if (kind === 'walk' || kind === 'run') n = Math.max(n, style === 'snappy' ? 6 : 8) // a full cycle needs both contacts and passing poses
  return Math.max(lo, Math.min(hi, n))
}

/** Plans the drawings of a clip (see the file comment). */
export function planFrames(motion: MotionSamples, count: number, loop: boolean): FramePlan {
  const f = motion.features
  const m = f.length
  const duration = Math.max(1e-6, motion.duration)
  const N = Math.max(1, Math.round(count))
  if (m < 2) return finish([0], [], duration, loop)
  // Pose distance per step and cumulative distance.
  const speed = new Float64Array(m - 1)
  const cumulative = new Float64Array(m)
  for (let k = 0; k < m - 1; k++) {
    speed[k] = distance(f[k]!, f[k + 1]!)
    cumulative[k + 1] = cumulative[k]! + speed[k]!
  }
  const total = cumulative[m - 1]!
  const timeOf = (k: number) => Math.min(duration, k * motion.step)
  // Usable sample indices: loops never draw the end (it is the start again).
  const last = loop ? m - 2 : m - 1
  if (total < 1e-9 || N === 1) {
    const times = N === 1 ? [0] : Array.from({ length: N }, (_, i) => (loop ? (duration * i) / N : (duration * i) / Math.max(1, N - 1)))
    return finish(times, N === 1 ? [0] : [], duration, loop)
  }
  // Keys: local minima of (lightly smoothed) speed, well below the average.
  const smooth = new Float64Array(m - 1)
  for (let k = 0; k < m - 1; k++) {
    const a = speed[loop ? (k - 1 + m - 1) % (m - 1) : Math.max(0, k - 1)]!
    const c = speed[loop ? (k + 1) % (m - 1) : Math.min(m - 2, k + 1)]!
    smooth[k] = (a + 2 * speed[k]! + c) / 4
  }
  const mean = total / (m - 1)
  const candidates: { k: number; s: number }[] = []
  for (let k = 0; k <= last; k++) {
    const s = smooth[Math.min(k, m - 2)]!
    const before = k > 0 ? smooth[k - 1]! : loop ? smooth[m - 2]! : Infinity
    const after = k < m - 2 ? smooth[k + 1]! : loop ? smooth[0]! : Infinity
    if (s <= before && s <= after && s < mean * 0.6) candidates.push({ k, s })
  }
  // One-shots always show their first and last pose.
  const chosen = new Set<number>()
  if (!loop) {
    chosen.add(0)
    chosen.add(last)
  }
  // Keys, slowest first, never closer than a fraction of the travel to an already chosen one.
  const minGap = total / (N * 2.2)
  const gap = (a: number, b: number) => {
    const d = Math.abs(cumulative[a]! - cumulative[b]!)
    return loop ? Math.min(d, total - d) : d
  }
  for (const c of candidates.sort((a, b) => a.s - b.s)) {
    if (chosen.size >= N) break
    if ([...chosen].every((k) => gap(k, c.k) >= minGap)) chosen.add(c.k)
  }
  const keySet = new Set(chosen)
  if (!loop) {
    keySet.delete(0)
    keySet.delete(last)
  }
  // Fill: split the longest stretch of pose distance at its middle until N drawings.
  while (chosen.size < N) {
    const sorted = [...chosen].sort((a, b) => a - b)
    if (!sorted.length) {
      chosen.add(0)
      continue
    }
    let bestA = sorted[0]!
    let bestLen = -1
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i]!
      const b = i + 1 < sorted.length ? sorted[i + 1]! : loop ? sorted[0]! + (m - 1) : a
      const len = (b >= m - 1 ? cumulative[m - 1]! + cumulative[b - (m - 1)]! : cumulative[b]!) - cumulative[a]!
      if (len > bestLen && b - a >= 2) {
        bestLen = len
        bestA = a
      }
    }
    if (bestLen < 0) break
    const target = cumulative[bestA]! + bestLen / 2
    let k = bestA + 1
    const at = (j: number) => (j >= m - 1 ? total + cumulative[j - (m - 1)]! : cumulative[j]!)
    while (at(k) < target) k++
    const pick = loop ? k % (m - 1) : k
    if (chosen.has(pick) || (!loop && pick > last)) break
    chosen.add(pick)
  }
  const sorted = [...chosen].sort((a, b) => a - b)
  const times = sorted.map(timeOf)
  const keys = sorted.map((k, i) => (keySet.has(k) ? i : -1)).filter((i) => i >= 0)
  return finish(times, keys, duration, loop)
}

/** Display durations (midpoint rule, wrapping for loops), then a base rate and repeats. */
function finish(times: number[], keys: number[], duration: number, loop: boolean): FramePlan {
  const n = times.length
  const durations: number[] = []
  for (let i = 0; i < n; i++) {
    const t = times[i]!
    const prev = i > 0 ? times[i - 1]! : loop ? times[n - 1]! - duration : null
    const next = i < n - 1 ? times[i + 1]! : loop ? times[0]! + duration : null
    const start = prev === null ? 0 : (prev + t) / 2
    const end = next === null ? duration : (t + next) / 2
    durations.push(Math.max(1e-3, end - start))
  }
  if (n === 1) durations[0] = Math.max(durations[0]!, 0.2)
  const { fps, repeats } = chooseRate(durations)
  return { times, durations, keys, fps, repeats, loop }
}

const RATES = [6, 8, 10, 12, 15, 20, 24, 30]

/**
 * The lowest base rate that keeps every drawing's duration within ~25% of a
 * whole number of base frames (and the total within 8%); repeats per drawing.
 */
export function chooseRate(durations: readonly number[]): { fps: number; repeats: number[] } {
  const total = durations.reduce((a, b) => a + b, 0)
  for (const fps of RATES) {
    const repeats = durations.map((d) => Math.max(1, Math.round(d * fps)))
    const err = durations.map((d, i) => Math.abs(repeats[i]! / fps - d) / d)
    const totalErr = Math.abs(repeats.reduce((a, b) => a + b, 0) / fps - total) / Math.max(1e-6, total)
    if (err.every((e) => e <= 0.26) && totalErr <= 0.08) return { fps, repeats }
  }
  const fps = 30
  return { fps, repeats: durations.map((d) => Math.max(1, Math.round(d * fps))) }
}

function distance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2
  return Math.sqrt(s)
}

/** Largest distance of any pose from the first (how much the clip moves at all). */
function poseRange(motion: MotionSamples): number {
  const f = motion.features
  let r = 0
  for (const p of f) r = Math.max(r, distance(f[0]!, p))
  return r
}

