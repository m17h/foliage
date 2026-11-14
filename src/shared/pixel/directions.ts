/**
 * Directions for frame-drawn characters seen from above or in isometric
 * view, following the sprite sheet contract in `src/shared/sprite.ts`:
 * clips named "<animation>@<direction>" ("walk@down-left"), the sheet's
 * `directions` list, and `mirror` for directions shown by flipping another
 * one ({ "left": "right" }).
 *
 * - `directionPlan(set, symmetric)`: which directions to draw and which to mirror.
 * - `addDirectionalClips(doc, ...)`: frames and clips per drawn direction,
 *   copied from a source clip as a starting point to redraw.
 * - `sheetDirections(doc)`: the `directions` / `mirror` fields for export
 *   (derived from clip names; mirroring off when `export.mirror` is false,
 *   for handed characters).
 */
import { SPRITE_DIRECTIONS, SPRITE_DIRECTIONS_4, SPRITE_DIRECTIONS_ISO_4, directionalAnimation } from '../sprite'
import { applyPixelOps, type OpTarget, type PixelOp } from './ops'
import type { PixelDoc } from './format'

export type DirectionSet = '4' | '8' | 'iso4'

/** Left-right mirror of a conventional direction ("left" <-> "right"), or null for down/up. */
export function mirrorOf(direction: string): string | null {
  if (direction.includes('left')) return direction.replace('left', 'right')
  if (direction.includes('right')) return direction.replace('right', 'left')
  return null
}

/** Directions to draw and to mirror. Symmetric characters draw the right-facing side and mirror the left. */
export function directionPlan(set: DirectionSet, symmetric = true): { draw: string[]; mirror: Record<string, string> } {
  const all: readonly string[] = set === '4' ? SPRITE_DIRECTIONS_4 : set === 'iso4' ? SPRITE_DIRECTIONS_ISO_4 : SPRITE_DIRECTIONS
  if (!symmetric) return { draw: [...all], mirror: {} }
  const draw = all.filter((d) => !d.includes('left'))
  const mirror: Record<string, string> = {}
  for (const d of all) if (d.includes('left')) mirror[d] = mirrorOf(d)!
  return { draw, mirror }
}

/** `directions` and `mirror` for the exported sheet, from clip names "<name>@<direction>". */
export function sheetDirections(doc: PixelDoc): { directions?: string[]; mirror?: Record<string, string> } {
  const drawn = new Set<string>()
  for (const a of doc.animations) {
    const at = a.name.lastIndexOf('@')
    if (at > 0) drawn.add(a.name.slice(at + 1))
  }
  if (!drawn.size) return {}
  const mirror: Record<string, string> = {}
  const allow = (doc.export as { mirror?: boolean }).mirror !== false
  if (allow) for (const d of drawn) {
    const m = mirrorOf(d)
    if (m && !drawn.has(m)) mirror[m] = d
  }
  const order = (d: string) => {
    const k = (SPRITE_DIRECTIONS as readonly string[]).indexOf(d)
    return k < 0 ? 99 : k
  }
  const directions = [...drawn, ...Object.keys(mirror)].sort((a, b) => order(a) - order(b) || a.localeCompare(b))
  return Object.keys(mirror).length ? { directions, mirror } : { directions }
}

/**
 * Adds one clip per drawn direction for `animation`, each a copy of the
 * source frames (`from`..`to`) appended at the end, ready to be redrawn
 * for its facing. Returns the new document and the frame range per clip.
 */
export function addDirectionalClips(doc: PixelDoc, options: { animation: string; from: number; to: number; set?: DirectionSet; symmetric?: boolean; directions?: string[] }): { doc: PixelDoc; clips: Record<string, [number, number]>; mirror: Record<string, string> } {
  const plan = directionPlan(options.set ?? '4', options.symmetric ?? true)
  const draw = options.directions ?? plan.draw
  // "walk@down" names a clip of one direction: the base animation is "walk".
  const animation = options.animation.split('@')[0]!
  const count = options.to - options.from + 1
  if (count < 1 || options.from < 0 || options.to >= doc.frames.length) throw new Error(`Frames ${options.from}-${options.to} do not exist.`)
  let work = doc
  const clips: Record<string, [number, number]> = {}
  for (const dir of draw) {
    const at = work.frames.length
    const ops: (PixelOp & OpTarget)[] = []
    for (let k = 0; k < count; k++) ops.push({ op: 'addFrames', count: 1, at: at + k, copyOf: options.from + k })
    ops.push({ op: 'setAnimation', name: directionalAnimation(animation, dir), from: at, to: at + count - 1, loop: true })
    work = applyPixelOps(work, ops).doc
    clips[dir] = [at, at + count - 1]
  }
  return { doc: work, clips, mirror: options.symmetric === false ? {} : Object.fromEntries(Object.entries(plan.mirror).filter(([, d]) => draw.includes(d))) }
}
