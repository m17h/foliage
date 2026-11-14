/**
 * Timeline logic of the Pixel Studio: playback timing (frame durations,
 * loops, ping-pong), cel states for the layers x frames grid, frame
 * selection ranges and the document operations behind timeline actions.
 */
import type { PixelAnimation, PixelDoc } from '@shared/pixel/format'
import type { PixelOp } from '@shared/pixel/ops'

export type CelState = 'empty' | 'drawn' | 'linked'

/**
 * State of each frame's cel of a layer: empty, drawn, or linked (the same
 * pixels as the frame before, shared rather than copied; drawing on one
 * changes only that frame and unlinks it).
 */
export function celStates(doc: PixelDoc, layerId: string): CelState[] {
  const list = doc.cels[layerId] ?? []
  return doc.frames.map((_, f) => {
    const cel = list[f] ?? null
    if (!cel) return 'empty'
    return f > 0 && list[f - 1] === cel ? 'linked' : 'drawn'
  })
}

/** The playback order of frames `from..to`: forward, or there and back for ping-pong (ends not repeated). */
export function playOrder(from: number, to: number, direction: 'forward' | 'pingpong'): number[] {
  const forward = Array.from({ length: to - from + 1 }, (_, i) => from + i)
  if (direction !== 'pingpong' || forward.length < 3) return forward
  return [...forward, ...forward.slice(1, -1).reverse()]
}

/**
 * Frame showing `elapsed` ms after playback started, and whether a
 * non-looping animation has finished (it then rests on its last frame).
 */
export function frameAtTime(durations: readonly number[], order: readonly number[], elapsed: number, loop: boolean): { frame: number; done: boolean } {
  if (!order.length) return { frame: 0, done: true }
  const total = order.reduce((sum, f) => sum + Math.max(10, durations[f] ?? 100), 0)
  if (!loop && elapsed >= total) return { frame: order[order.length - 1]!, done: true }
  let t = ((elapsed % total) + total) % total
  for (const f of order) {
    const d = Math.max(10, durations[f] ?? 100)
    if (t < d) return { frame: f, done: false }
    t -= d
  }
  return { frame: order[order.length - 1]!, done: false }
}

/** The animation a frame belongs to (the shortest one when ranges overlap). */
export function animationAt(animations: readonly PixelAnimation[], frame: number): PixelAnimation | null {
  let best: PixelAnimation | null = null
  for (const a of animations) {
    if (frame < a.from || frame > a.to) continue
    if (!best || a.to - a.from < best.to - best.from) best = a
  }
  return best
}

/** Sorted, unique frames of a selection from an anchor to a frame (Shift+click), or a toggle (Mod+click). */
export function selectFrames(current: readonly number[], frame: number, how: 'replace' | 'range' | 'toggle', anchor: number | null): number[] {
  if (how === 'replace') return [frame]
  if (how === 'toggle') {
    const next = current.includes(frame) ? current.filter((f) => f !== frame) : [...current, frame]
    return [...new Set(next)].sort((a, b) => a - b)
  }
  const a = anchor ?? current[0] ?? frame
  const [lo, hi] = a < frame ? [a, frame] : [frame, a]
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
}

/** "frame 4", "frames 4–11", "frames 1, 3 and 6–8". Frame numbers as the timeline and the AI count them (from 0, like the sprite sheet editor). */
export function framesPhrase(frames: readonly number[], base = 0): string {
  const sorted = [...new Set(frames)].sort((a, b) => a - b)
  if (!sorted.length) return ''
  const parts: string[] = []
  for (let i = 0; i < sorted.length;) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++
    parts.push(j > i ? `${sorted[i]! + base}–${sorted[j]! + base}` : String(sorted[i]! + base))
    i = j + 1
  }
  const single = sorted.length === 1
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]!
  return `${single ? 'frame' : 'frames'} ${list}`
}

/** Operation: copies of `frames` inserted right after the last of them (Duplicate). */
export function duplicateFramesOps(frames: readonly number[]): PixelOp[] {
  const sorted = [...new Set(frames)].sort((a, b) => a - b)
  const at = (sorted[sorted.length - 1] ?? 0) + 1
  return sorted.map((f, i) => ({ op: 'addFrames' as const, at: at + i, copyOf: f, count: 1 }))
}

/** Operations moving a block of consecutive frames one step left (-1) or right (+1). Null when it can't move. */
export function shiftFramesOps(frames: readonly number[], direction: -1 | 1, frameCount: number): PixelOp[] | null {
  const sorted = [...new Set(frames)].sort((a, b) => a - b)
  if (!sorted.length) return null
  const lo = sorted[0]!
  const hi = sorted[sorted.length - 1]!
  if (hi - lo + 1 !== sorted.length) return null
  if (direction < 0 ? lo === 0 : hi === frameCount - 1) return null
  // Move the neighbour across the block.
  return direction < 0 ? [{ op: 'moveFrame', from: lo - 1, to: hi }] : [{ op: 'moveFrame', from: hi + 1, to: lo }]
}

/** A name for a new animation that isn't taken yet ("walk", "walk 2"...). */
export function freeAnimationName(animations: readonly PixelAnimation[], wanted = 'animation'): string {
  const taken = new Set(animations.map((a) => a.name.toLowerCase()))
  if (!taken.has(wanted.toLowerCase())) return wanted
  for (let n = 2; ; n++) if (!taken.has(`${wanted} ${n}`.toLowerCase())) return `${wanted} ${n}`
}

/** Total time of frames in ms, for "0.8 s" labels. */
export function totalDuration(doc: PixelDoc, frames: readonly number[]): number {
  return frames.reduce((sum, f) => sum + (doc.frames[f]?.duration ?? 0), 0)
}

/** Colors of animation tags in the timeline (by position), from the design tokens. */
export const ANIMATION_TONES = ['var(--color-accent)', 'var(--color-success)', 'var(--color-warning)', 'var(--color-info)', 'var(--color-danger)'] as const
