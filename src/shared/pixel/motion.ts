/**
 * Motion review: what moves between frames, how far, and where it jumps.
 * A strip of frames hides bad motion; these checks look at the steps.
 *
 * - A10 missing in-between: one step changes far more pixels than the usual
 *   step of the clip.
 * - A11 a part jumps: a part (a layer, or a ramp's pixels in one-layer art)
 *   moves much further in one step than the body around it.
 * - A12 twitch: a frame that mostly undoes itself in the next one.
 * - A13 no follow-through: the fastest frame of an action is at its very end.
 * - A14 nothing held: no frame of an action lasts long enough to read.
 *
 * Deliberate cases keep quiet by name, like the other animation checks:
 * effects, smears, squash and stretch, hit flashes, shakes, blinks.
 * `motionSteps` gives the step sizes for the onion picture and Claude.
 */
import { mergedFrame } from './analysis'
import type { CraftFinding } from './craft'
import { celOf, type PixelAnimation, type PixelDoc } from './format'
import type { Raster } from './raster'

/** Clips whose big changes are the point: effects (the generator's kinds too), smears, squash and stretch, hits, deaths. */
const EFFECT = /effect|fx|explo|spawn|die|death|smear|squash|stretch|flash|hit|hurt|impact|poof|dust|spark|teleport|blink|shake|glitch|flicker|slash|smoke|fire|flame|magic|splash|burst|swoosh|trail|spell|bolt/i
/** Clips where frames that come and go are the point. */
const FLASHY = /flash|hit|hurt|blink|shake|impact|glitch|flicker|spark|effect|fx|squash|stretch|smear/i
/** A frame counts as held from this long (ms). */
export const HOLD_MS = 140

export interface MotionStep {
  /** Frame ids (document frames). */
  from: number
  to: number
  /** Pixels that differ. */
  changed: number
  /** How long the first frame shows. */
  ms: number
  /** Movement of the whole drawing's center (pixels). */
  dx: number
  dy: number
}

export interface MotionClip {
  name: string
  frames: number[]
  loop: boolean
  steps: MotionStep[]
  /** The usual step size (median of the steps that change something). */
  usual: number
  findings: CraftFinding[]
}

type Pt = [number, number]

function centroid(data: Uint8Array, w: number, match: (v: number) => boolean): { at: Pt; n: number } | null {
  let x = 0
  let y = 0
  let n = 0
  for (let i = 0; i < data.length; i++) {
    if (!match(data[i]!)) continue
    x += i % w
    y += (i / w) | 0
    n++
  }
  return n ? { at: [x / n, y / n], n } : null
}

const median = (values: number[]): number => {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]!
}

const diff = (a: Raster, b: Raster): number => {
  let c = 0
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) c++
  return c
}

const quote = (name: string) => `“${name}”`

/** Step sizes of a clip in play order (the loop's way back included for loops). */
export function motionSteps(frames: readonly Raster[], ids: readonly number[], durations: readonly number[], loop: boolean): MotionStep[] {
  const n = frames.length
  const w = frames[0]?.width ?? 1
  const body = frames.map((f) => centroid(f.data, w, (v) => v > 0))
  const pairs: [number, number][] = []
  for (let i = 1; i < n; i++) pairs.push([i - 1, i])
  if (loop && n > 2) pairs.push([n - 1, 0])
  return pairs.map(([p, q]) => {
    const a = body[p]?.at
    const b = body[q]?.at
    return { from: ids[p]!, to: ids[q]!, changed: diff(frames[p]!, frames[q]!), ms: durations[p]!, dx: a && b ? +(b[0] - a[0]).toFixed(1) : 0, dy: a && b ? +(b[1] - a[1]).toFixed(1) : 0 }
  })
}

/** Parts to follow: visible drawn layers (not references or guides), or, in one-layer art, each ramp's pixels. */
function parts(doc: PixelDoc, ids: readonly number[], layers?: string[]): { name: string; kind: 'layer' | 'ramp'; layer?: string; values?: Set<number> }[] {
  const drawn = doc.layers.filter((l) => (layers ? layers.includes(l.id) : l.visible && !l.tags.some((t) => ['reference', 'noexport', 'guide'].includes(t))) && ids.some((f) => celOf(doc, l.id, f)))
  if (drawn.length > 1) return drawn.map((l) => ({ name: l.name, kind: 'layer' as const, layer: l.id }))
  return doc.ramps.filter((r) => r.colors.length).map((r) => ({ name: r.name, kind: 'ramp' as const, values: new Set(r.colors) }))
}


/** Pixels that differ between two frames once the second is moved back by up to one pixel: the change of pose, not of place. */
function poseChange(a: Raster, b: Raster): number {
  const { width: w, height: h } = a
  let best = Infinity
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    let c = 0
    for (let y = 0; y < h && c < best; y++) for (let x = 0; x < w; x++) {
      const sx = x + dx
      const sy = y + dy
      const vb = sx >= 0 && sy >= 0 && sx < w && sy < h ? b.data[sy * w + sx]! : 0
      if (a.data[y * w + x] !== vb) c++
    }
    if (c < best) best = c
  }
  return best
}

/**
 * True when frame `k` holds a smear: one flat color in a big piece that is there for this frame only
 * (the frames before and after don't have that color there).
 */
function smearAt(frames: readonly Raster[], k: number, area: number): boolean {
  const f = frames[k]
  if (!f) return false
  const w = f.width
  const prev = frames[k - 1]?.data
  const next = frames[k + 1]?.data
  const minSize = Math.max(12, area * 0.08)
  const seen = new Uint8Array(f.data.length)
  const stack: number[] = []
  for (let i = 0; i < f.data.length; i++) {
    const v = f.data[i]!
    if (!v || seen[i]) continue
    let size = 0
    let shared = 0
    stack.push(i)
    seen[i] = 1
    while (stack.length) {
      const p = stack.pop()!
      size++
      if (prev?.[p] === v || next?.[p] === v) shared++
      const x = p % w
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q < 0 || q >= f.data.length || seen[q] || f.data[q] !== v) continue
        seen[q] = 1
        stack.push(q)
      }
    }
    if (size >= minSize && shared <= size * 0.25) return true
  }
  return false
}

/**
 * True when a step is not a jump of pose: the outline grew or shrank by a pixel (a breath, a scale step:
 * nothing finer is possible), or the drawing squashed or stretched (taller and narrower, or the reverse,
 * keeping its size: the snap from squash to stretch is meant to be quick).
 */
function snapOrGrowth(a: Raster, b: Raster): boolean {
  const { width: w, height: h } = a
  const inA = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && a.data[y * w + x]! > 0
  const inB = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && b.data[y * w + x]! > 0
  const near = (has: (x: number, y: number) => boolean, x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (has(x + dx, y + dy)) return true
    return false
  }
  const edge = (has: (x: number, y: number) => boolean, x: number, y: number) => has(x, y) !== has(x + 1, y) || has(x, y) !== has(x - 1, y) || has(x, y) !== has(x, y + 1) || has(x, y) !== has(x, y - 1)
  let changed = 0
  let onEdge = 0
  let within = true
  const box = (has: (x: number, y: number) => boolean) => {
    let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (has(x, y)) {
      n++
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
    return { w: x1 - x0 + 1, h: y1 - y0 + 1, n }
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if ((inA(x, y) && !near(inB, x, y)) || (inB(x, y) && !near(inA, x, y))) within = false
    if (a.data[y * w + x] === b.data[y * w + x]) continue
    changed++
    if (edge(inA, x, y) || edge(inB, x, y)) onEdge++
  }
  if (within && changed && onEdge >= changed * 0.7) return true
  const ba = box(inA)
  const bb = box(inB)
  if (!ba.n || !bb.n) return false
  const aspect = (bb.h / bb.w) / (ba.h / ba.w)
  return (aspect > 1.25 || aspect < 0.8) && bb.n / ba.n > 0.75 && bb.n / ba.n < 1.33 && (bb.h - ba.h) * (bb.w - ba.w) < 0
}

/** Share of a pixel group in its largest 4-connected piece (1 = one compact part). */
function compactness(data: Uint8Array, w: number, match: (v: number) => boolean): number {
  const seen = new Uint8Array(data.length)
  let total = 0
  let largest = 0
  const stack: number[] = []
  for (let i = 0; i < data.length; i++) {
    if (seen[i] || !match(data[i]!)) continue
    let size = 0
    stack.push(i)
    seen[i] = 1
    while (stack.length) {
      const p = stack.pop()!
      size++
      const x = p % w
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q < 0 || q >= data.length || seen[q] || !match(data[q]!)) continue
        seen[q] = 1
        stack.push(q)
      }
    }
    total += size
    if (size > largest) largest = size
  }
  return total ? largest / total : 0
}

/**
 * The motion of one clip: its steps and the motion findings (A10-A14).
 * `ids` are the clip's document frames in play order.
 */
export function analyzeMotion(doc: PixelDoc, clip: Pick<PixelAnimation, 'name' | 'loop'> & { direction?: PixelAnimation['direction'] }, ids: readonly number[], options: { layers?: string[] } = {}): MotionClip {
  const name = clip.name
  const frames = ids.map((f) => mergedFrame(doc, f, options.layers))
  const durations = ids.map((f) => doc.frames[f]!.duration)
  const loop = clip.loop
  // A ping-pong loop turns around instead of jumping back to its first frame.
  const seam = loop && clip.direction !== 'pingpong'
  const n = frames.length
  const w = doc.width
  const steps = n > 1 ? motionSteps(frames, ids, durations, seam) : []
  const inner = seam && n > 2 ? steps.slice(0, -1) : steps
  const usual = median(inner.map((s) => s.changed).filter((c) => c > 0))
  const findings: CraftFinding[] = []
  const out = { name, frames: [...ids], loop: seam, steps, usual, findings }
  if (n < 3) return out
  const effect = EFFECT.test(name)
  const areas = frames.map((f) => f.data.reduce((s, v) => s + (v ? 1 : 0), 0))
  const area = median(areas)
  if (area < 12) return out
  const at = (id: number) => frames[ids.indexOf(id)]!

  // A10: a step whose change of pose is far bigger than the usual step (a pixel of bob is not a change of pose),
  // unless a smear covers it. Big steps that recur (a pose held, then a snap, as small pickups bob) are the
  // rhythm, not a gap. The loop's way back is the loop check's (A1).
  if (!effect && inner.filter((s) => s.changed > 0).length >= 3) {
    const pose = inner.map((s) => (s.changed ? poseChange(at(s.from), at(s.to)) : 0))
    const moving = pose.filter((c) => c > 0)
    const usualPose = median(moving)
    const outliers = moving.filter((p) => p > Math.max(12, area * 0.12) && p > usualPose * 3).length
    const rhythm = outliers >= 2 && outliers >= moving.length * 0.25
    const big = rhythm ? [] : inner
      .map((s, k) => ({ s, pose: pose[k]! }))
      .filter(({ s, pose: p }) => p > Math.max(12, area * 0.12) && p > usualPose * 3 && !smearAt(frames, ids.indexOf(s.from), area) && !smearAt(frames, ids.indexOf(s.to), area) && !snapOrGrowth(at(s.from), at(s.to)))
      .sort((a, b) => b.pose - a.pose)
    for (const { s, pose: p } of big.slice(0, 2)) {
      const a = at(s.from)
      const b = at(s.to)
      const where: Pt[] = []
      for (let i = 0; i < a.data.length && where.length < 4; i++) if (a.data[i] !== b.data[i]) where.push([i % w, (i / w) | 0])
      const ratio = p / usualPose
      findings.push({
        id: 'A10', severity: 'warn', fix: 'report', frame: s.to, pixels: where, metric: +ratio.toFixed(1), threshold: 3,
        message: `"${name}": frame ${s.from} to ${s.to} changes ${s.changed} pixels, about ${Math.round(ratio)}x the usual step. A pose between them is probably missing: add an in-between, or cover the move with one clear smear on the same arc.`,
      })
    }
  }

  // A11: a part moves much further in one step than the drawing around it, and than it usually moves.
  if (!effect) {
    const diag = Math.hypot(doc.width, doc.height)
    const limit = Math.max(3, diag * 0.13)
    const body = frames.map((f) => centroid(f.data, w, (v) => v > 0))
    for (const part of parts(doc, ids, options.layers)) {
      const match = (v: number) => part.values!.has(v)
      const path = ids.map((f, k) => {
        if (part.kind === 'layer') {
          const cel = celOf(doc, part.layer!, f)
          return cel ? centroid(cel, w, (v) => v > 0) : null
        }
        return centroid(frames[k]!.data, w, match)
      })
      if (part.kind === 'ramp') {
        // A ramp that is most of the drawing (the outline, the base color) moves with the body;
        // one spread over many places (shading) has no single place to jump from.
        if (median(path.map((p) => p?.n ?? 0)) > area * 0.5) continue
        if (median(frames.map((f) => compactness(f.data, w, match))) < 0.6) continue
      }
      const moves: { k: number; jump: number }[] = []
      for (let k = 1; k < n; k++) {
        const a = path[k - 1]
        const b = path[k]
        const ba = body[k - 1]
        const bb = body[k]
        // Parts that appear, vanish or are a few pixels: their centers jump without anything jumping.
        const few = Math.max(6, area * 0.02)
        if (!a || !b || !ba || !bb || a.n < few || b.n < few || Math.min(a.n, b.n) / Math.max(a.n, b.n) < 0.5) continue
        moves.push({ k, jump: Math.hypot(b.at[0] - a.at[0] - (bb.at[0] - ba.at[0]), b.at[1] - a.at[1] - (bb.at[1] - ba.at[1])) })
      }
      if (moves.length < 2) continue
      const typical = median(moves.map((m) => m.jump))
      const worst = moves.reduce((m, x) => (x.jump > m.jump ? x : m), moves[0]!)
      if (worst.jump <= limit || worst.jump <= typical * 2.5) continue
      // A part that left its place jumped; one that mostly stays where it was only shimmered at its edges.
      const of = (k: number) => (part.kind === 'layer' ? celOf(doc, part.layer!, ids[k]!) : frames[k]!.data)
      const was = of(worst.k - 1)
      const now = of(worst.k)
      const inPart = (data: Uint8Array | null, i: number) => !!data && (part.kind === 'layer' ? data[i]! > 0 : match(data[i]!))
      let stayed = 0
      if (was && now) for (let i = 0; i < was.length; i++) if (inPart(was, i) && inPart(now, i)) stayed++
      if (stayed > Math.min(path[worst.k - 1]!.n, path[worst.k]!.n) * 0.5) continue
      const b = path[worst.k]!
      findings.push({
        id: 'A11', severity: 'warn', fix: 'report', frame: ids[worst.k], pixels: [[Math.round(b.at[0]), Math.round(b.at[1])]], metric: +worst.jump.toFixed(1), threshold: +limit.toFixed(1),
        message: part.kind === 'layer'
          ? `"${name}": the part ${quote(part.name)} jumps ${Math.round(worst.jump)} px into frame ${ids[worst.k]}, much further than the rest of the drawing and than it usually moves. Add an in-between, or a smear along the path.`
          : `"${name}": the ${quote(part.name)} colors jump ${Math.round(worst.jump)} px into frame ${ids[worst.k]}, much further than the rest of the drawing and than they usually move. Add an in-between, or a smear along the path.`,
      })
    }
  }

  // A12: a brief frame that mostly undoes itself in the next one, with a big change, reads as a twitch.
  // Only a frame shorter than the rest counts: at even timing a pose that comes back is a cycle (the contacts of a walk)
  // or a strike and return, and even timing is the timing check's (A6).
  if (!FLASHY.test(name) && n >= 4) {
    const usualMs = median(durations)
    for (let k = 2; k < n; k++) {
      const brief = durations[k - 1]! < usualMs
      if (!brief) continue
      const a = frames[k - 2]!.data
      const b = frames[k - 1]!.data
      const c = frames[k]!.data
      let went = 0
      let back = 0
      for (let i = 0; i < a.length; i++) {
        if (b[i] === a[i]) continue
        went++
        if (c[i] === a[i]) back++
      }
      if (went > Math.max(8, area * 0.1) && back > went * 0.7) {
        findings.push({
          id: 'A12', severity: 'warn', fix: 'report', frame: ids[k - 1], metric: +(back / went).toFixed(2), threshold: 0.7,
          message: `"${name}": frame ${ids[k - 1]} changes ${went} pixels and mostly undoes them in frame ${ids[k]}, so it reads as a twitch. Ease into and out of that pose over more frames, or hold it longer, unless it is a deliberate flash.`,
        })
        break
      }
    }
  }

  // Actions (clips that play once) whose timing was worked on: A13 follow-through, A14 holds.
  // Even timing is the timing check's (A6).
  if (!loop && n > 3 && !effect && new Set(durations).size > 1) {
    const shortest = Math.min(...durations)
    const longest = Math.max(...durations)
    const fastest = durations.indexOf(shortest)
    if (fastest >= n - 2) {
      findings.push({
        id: 'A13', severity: 'warn', fix: 'report', frame: ids[fastest],
        message: `"${name}": the fastest frame (frame ${ids[fastest]}, ${shortest} ms) is at the very end, so the action stops dead with no follow-through. Put the fast frames mid-action and let it settle over a frame or two after them.`,
      })
    }
    if (longest < HOLD_MS) {
      findings.push({
        id: 'A14', severity: 'warn', fix: 'report', frame: ids[durations.indexOf(longest)],
        message: `"${name}": no frame is held for ${HOLD_MS} ms or more (the longest is ${longest} ms), so the anticipation and the key pose won't read. Hold the key pose longer.`,
      })
    }
  }
  return out
}

/** Motion of every clip of a document (its animations, or all frames as one loop). */
export function documentMotion(doc: PixelDoc, options: { frames?: number[]; layers?: string[] } = {}): MotionClip[] {
  const clips = doc.animations.length ? doc.animations : doc.frames.length > 1 ? [{ name: 'frames', from: 0, to: doc.frames.length - 1, loop: true, direction: 'forward' as const }] : []
  const allowed = options.frames ? new Set(options.frames) : null
  return clips.flatMap((a) => {
    const ids = Array.from({ length: a.to - a.from + 1 }, (_, i) => a.from + i).filter((f) => !allowed || allowed.has(f))
    return ids.length >= 2 ? [analyzeMotion(doc, a, ids, { layers: options.layers })] : []
  })
}

/** Motion in a few lines for Claude: step sizes (the biggest marked) and what to look at. */
export function motionText(clips: readonly MotionClip[]): string {
  const lines: string[] = []
  for (const c of clips.slice(0, 6)) {
    if (!c.steps.length) continue
    const biggest = c.steps.reduce((m, s) => (s.changed > m.changed ? s : m), c.steps[0]!)
    const steps = c.steps.map((s) => `${s.from}>${s.to} ${s.changed}${s === biggest && c.usual && s.changed > c.usual * 1.5 ? '!' : ''}`).join(', ')
    lines.push(`"${c.name}" steps (pixels changed${c.loop ? ', last one loops back' : ''}): ${steps}; usual ${c.usual}, biggest ${biggest.changed} (${biggest.from}>${biggest.to}).`)
    for (const f of c.findings) lines.push(`- [${f.id}] ${f.message}`)
  }
  if (!lines.length) return ''
  if (!clips.some((c) => c.findings.length)) lines.push('No motion problems found.')
  return lines.join('\n')
}
