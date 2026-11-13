/**
 * The sprite sheet editor's document and every edit it makes, as pure
 * functions over the `SpriteSheet` contract (`@shared/sprite`). The draft
 * may be temporarily incomplete (an animation still without frames);
 * `sheetProblems` says what must be fixed before it can be saved.
 */
import { DEFAULT_PIXELS_PER_UNIT, SPRITE_FILE_SUFFIX, SpriteSheetSchema, sheetFrames } from '@shared/sprite'
import type { SpriteAnimation, SpriteSheet } from '@shared/sprite'
import { stringifyPretty } from '@shared/scene'
import type { GridSuggestion, Rect } from './sheet-analysis'

export type GridFrames = Extract<NonNullable<SpriteSheet['frames']>, { type: 'grid' }>
export type ListFrames = Extract<NonNullable<SpriteSheet['frames']>, { type: 'list' }>
export type ListFrame = ListFrames['frames'][number]
export type FramesMode = 'whole' | 'grid' | 'list'

export interface SheetDraft {
  sheet: SpriteSheet
  /** Settings of the cutting modes not in use, so switching back restores them. */
  stash: { grid?: GridFrames; list?: ListFrames }
}

// --- paths -----------------------------------------------------------------------------

/** Forward slashes, no `.` segments, `..` resolved; never starts with `/`. */
export function normalizePath(path: string): string {
  const out: string[] = []
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return out.join('/')
}

export function dirname(path: string): string {
  const at = path.lastIndexOf('/')
  return at < 0 ? '' : path.slice(0, at)
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** Project path of a file referenced relative to another file's folder (a sheet's `image`). */
export function resolveFrom(fromFile: string, relative: string): string {
  const folder = dirname(normalizePath(fromFile))
  return normalizePath(folder ? `${folder}/${relative}` : relative)
}

/** Path of `target` relative to the folder of `fromFile` (both project paths). */
export function relativeFrom(fromFile: string, target: string): string {
  const from = dirname(normalizePath(fromFile)).split('/').filter(Boolean)
  const to = normalizePath(target).split('/')
  let common = 0
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++
  return [...Array(from.length - common).fill('..'), ...to.slice(common)].join('/')
}

/** `art/hero.png` -> `art/hero.sprite.json`; `taken` paths get " 2", " 3"... */
export function sheetPathForImage(imagePath: string, taken: ReadonlySet<string> = new Set()): string {
  const path = normalizePath(imagePath)
  const dot = path.lastIndexOf('.')
  const stem = dot > path.lastIndexOf('/') ? path.slice(0, dot) : path
  let candidate = `${stem}${SPRITE_FILE_SUFFIX}`
  for (let n = 2; taken.has(candidate); n++) candidate = `${stem} ${n}${SPRITE_FILE_SUFFIX}`
  return candidate
}

// --- creating ----------------------------------------------------------------------------

/** Small frames are almost always pixel art: crisp filtering, and one frame is about a meter tall. */
export function looksLikePixelArt(frameWidth: number, frameHeight: number): boolean {
  return Math.max(frameWidth, frameHeight) <= 64
}

/** A new sheet for an image, cut with the best grid suggestion when there is one. */
export function newSheet(imageRelative: string, imageWidth: number, imageHeight: number, suggestion?: GridSuggestion | null): SpriteSheet {
  const frames: GridFrames | undefined =
    suggestion && suggestion.columns * suggestion.rows > 1 ? gridFromSuggestion(suggestion) : undefined
  const frameW = frames ? frames.frameWidth : imageWidth
  const frameH = frames ? frames.frameHeight : imageHeight
  const pixel = looksLikePixelArt(frameW, frameH)
  return SpriteSheetSchema.parse({
    image: imageRelative,
    pixelsPerUnit: pixel ? Math.max(1, frameH) : DEFAULT_PIXELS_PER_UNIT,
    filter: pixel ? 'pixel' : 'smooth',
    pivot: frames ? [0.5, 0] : [0.5, 0.5],
    frames,
    animations: {},
  })
}

export function gridFromSuggestion(s: GridSuggestion): GridFrames {
  const grid: GridFrames = { type: 'grid', frameWidth: s.frameWidth, frameHeight: s.frameHeight, margin: s.margin, spacing: s.spacing }
  if (s.count !== undefined) grid.count = s.count
  return grid
}

export function draftOf(sheet: SpriteSheet): SheetDraft {
  return { sheet, stash: {} }
}

// --- frames --------------------------------------------------------------------------------

export function framesMode(sheet: Pick<SpriteSheet, 'frames'>): FramesMode {
  return sheet.frames ? sheet.frames.type : 'whole'
}

/** Columns and rows of a grid sheet for an image size (0 when it is not a grid). */
export function gridShape(sheet: Pick<SpriteSheet, 'frames'>, imageWidth: number, imageHeight: number): { columns: number; rows: number } {
  const f = sheet.frames
  if (f?.type !== 'grid') return { columns: 0, rows: 0 }
  return {
    columns: Math.max(0, Math.floor((imageWidth - 2 * f.margin + f.spacing) / (f.frameWidth + f.spacing))),
    rows: Math.max(0, Math.floor((imageHeight - 2 * f.margin + f.spacing) / (f.frameHeight + f.spacing))),
  }
}

export function setGrid(draft: SheetDraft, patch: Partial<Omit<GridFrames, 'type'>>): SheetDraft {
  const current = draft.sheet.frames
  if (current?.type !== 'grid') return draft
  const next: GridFrames = { ...current, ...patch }
  if (patch.count === undefined && 'count' in patch) delete next.count
  for (const key of ['frameWidth', 'frameHeight'] as const) next[key] = Math.max(1, Math.round(next[key]))
  for (const key of ['margin', 'spacing'] as const) next[key] = Math.max(0, Math.round(next[key]))
  if (next.count !== undefined) next.count = Math.max(1, Math.round(next.count))
  if (JSON.stringify(next) === JSON.stringify(current)) return draft
  return { ...draft, sheet: { ...draft.sheet, frames: next } }
}

/** Unique frame name: `frame 0`, `frame 1`... */
export function uniqueFrameName(frames: readonly { name: string }[], base = 'frame'): string {
  const taken = new Set(frames.map((f) => f.name))
  for (let n = frames.length; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`
}

/** Animation frame references resolved to indices; names of list frames become their positions. */
function refsToIndices(sheet: SpriteSheet): Record<string, SpriteAnimation> {
  const names = sheet.frames?.type === 'list' ? sheet.frames.frames.map((f) => f.name) : []
  const out: Record<string, SpriteAnimation> = {}
  for (const [name, clip] of Object.entries(sheet.animations)) {
    out[name] = { ...clip, frames: clip.frames.map((ref) => (typeof ref === 'number' ? ref : Math.max(0, names.indexOf(ref)))) }
  }
  return out
}

/**
 * Whether switching to `mode` discards hand-placed frames. They stay in the
 * draft's stash (switching back restores them), but saving in the other
 * mode drops them from the file.
 */
export function switchDiscards(draft: SheetDraft, mode: FramesMode): number {
  const frames = draft.sheet.frames
  return frames?.type === 'list' && mode !== 'list' ? frames.frames.length : 0
}

/**
 * Switches how the image is cut. Grid to free brings back earlier
 * hand-placed frames, or else turns every grid cell into one (nothing is
 * lost; animations keep their frames). Free to
 * grid / whole keeps the hand-placed frames in the stash. `defaultGrid` is
 * used when there is no earlier grid to restore.
 */
export function switchMode(draft: SheetDraft, mode: FramesMode, imageWidth: number, imageHeight: number, defaultGrid?: GridFrames): SheetDraft {
  const current = framesMode(draft.sheet)
  if (current === mode) return draft
  const stash = { ...draft.stash }
  const frames = draft.sheet.frames
  if (frames?.type === 'grid') stash.grid = frames
  if (frames?.type === 'list') stash.list = frames
  let next: SpriteSheet['frames']
  let animations = draft.sheet.animations
  if (mode === 'list') {
    // Hand-placed frames from earlier in this session come back first; otherwise the grid's cells become frames.
    if (draft.stash.list) next = draft.stash.list
    else if (frames?.type === 'grid') {
      const rects = sheetFrames(draft.sheet, imageWidth, imageHeight)
      next = { type: 'list', frames: rects.map((r, i) => ({ name: `frame ${i}`, x: r.x, y: r.y, width: r.width, height: r.height })) }
    } else next = stash.list ?? { type: 'list', frames: [] }
  } else {
    animations = refsToIndices(draft.sheet)
    next = mode === 'grid' ? (stash.grid ?? defaultGrid ?? { type: 'grid', frameWidth: imageWidth, frameHeight: imageHeight, margin: 0, spacing: 0 }) : undefined
  }
  const sheet: SpriteSheet = { ...draft.sheet, frames: next, animations }
  if (next === undefined) delete (sheet as Partial<SpriteSheet>).frames
  return { sheet, stash }
}

export function listFrames(draft: SheetDraft): ListFrame[] {
  return draft.sheet.frames?.type === 'list' ? draft.sheet.frames.frames : []
}

function withList(draft: SheetDraft, frames: ListFrame[]): SheetDraft {
  if (draft.sheet.frames?.type !== 'list') return draft
  return { ...draft, sheet: { ...draft.sheet, frames: { type: 'list', frames } } }
}

export function addListFrame(draft: SheetDraft, rect: Rect, name?: string): SheetDraft {
  const frames = listFrames(draft)
  return withList(draft, [...frames, { name: name ?? uniqueFrameName(frames), x: rect.x, y: rect.y, width: rect.width, height: rect.height }])
}

export function updateListFrame(draft: SheetDraft, index: number, patch: Partial<ListFrame>): SheetDraft {
  const frames = listFrames(draft)
  const current = frames[index]
  if (!current) return draft
  const next = { ...current, ...patch }
  if (JSON.stringify(next) === JSON.stringify(current)) return draft
  return withList(draft, frames.map((f, i) => (i === index ? next : f)))
}

/**
 * Renames a hand-placed frame and updates animations that refer to it by
 * name. Returns an error message for empty, too long or duplicate names.
 */
export function renameListFrame(draft: SheetDraft, index: number, name: string): SheetDraft | string {
  const frames = listFrames(draft)
  const current = frames[index]
  const trimmed = name.trim()
  if (!current) return draft
  if (!trimmed) return 'A frame needs a name.'
  if (trimmed.length > 80) return 'Use at most 80 characters.'
  if (trimmed === current.name) return draft
  if (frames.some((f, i) => i !== index && f.name === trimmed)) return `Another frame is already called “${trimmed}”.`
  const animations: Record<string, SpriteAnimation> = {}
  for (const [key, clip] of Object.entries(draft.sheet.animations)) {
    animations[key] = { ...clip, frames: clip.frames.map((ref) => (ref === current.name ? trimmed : ref)) }
  }
  const renamed = withList(draft, frames.map((f, i) => (i === index ? { ...f, name: trimmed } : f)))
  return { ...renamed, sheet: { ...renamed.sheet, animations } }
}

/**
 * Removes hand-placed frames. Animation references are kept pointing at the
 * same pictures: indices after a removed frame shift down, references to a
 * removed frame are dropped.
 */
export function removeListFrames(draft: SheetDraft, indices: readonly number[]): SheetDraft {
  const frames = listFrames(draft)
  const doomed = new Set(indices.filter((i) => i >= 0 && i < frames.length))
  if (!doomed.size) return draft
  const doomedNames = new Set([...doomed].map((i) => frames[i]!.name))
  const remap = (ref: number | string): number | string | null => {
    if (typeof ref === 'string') return doomedNames.has(ref) ? null : ref
    if (doomed.has(ref)) return null
    let shift = 0
    for (const d of doomed) if (d < ref) shift++
    return ref - shift
  }
  const animations: Record<string, SpriteAnimation> = {}
  for (const [key, clip] of Object.entries(draft.sheet.animations)) {
    animations[key] = { ...clip, frames: clip.frames.map(remap).filter((r): r is number | string => r !== null) }
  }
  const next = withList(draft, frames.filter((_, i) => !doomed.has(i)))
  return { ...next, sheet: { ...next.sheet, animations } }
}

/** Replaces hand-placed frames with detected ones (auto-detect); animations restart from the new order. */
export function replaceListFrames(draft: SheetDraft, rects: readonly Rect[]): SheetDraft {
  return withList(
    draft,
    rects.map((r, i) => ({ name: `frame ${i}`, x: r.x, y: r.y, width: r.width, height: r.height })),
  )
}

// --- animations -----------------------------------------------------------------------------

export const ANIMATION_NAME_MAX = 60

export function uniqueAnimationName(sheet: Pick<SpriteSheet, 'animations'>, base = 'animation'): string {
  const taken = new Set(Object.keys(sheet.animations))
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`
}

function withAnimations(draft: SheetDraft, animations: Record<string, SpriteAnimation>): SheetDraft {
  return { ...draft, sheet: { ...draft.sheet, animations } }
}

export function addAnimation(draft: SheetDraft, frames: (number | string)[] = [], base = 'animation', fps = 10): { draft: SheetDraft; name: string } {
  const name = uniqueAnimationName(draft.sheet, base)
  return { draft: withAnimations(draft, { ...draft.sheet.animations, [name]: { frames, fps, loop: true } }), name }
}

/** Renames keeping the animation's position; returns an error message when the name is not usable. */
export function renameAnimation(draft: SheetDraft, from: string, to: string): SheetDraft | string {
  const name = to.trim()
  if (!name) return 'An animation needs a name.'
  if (name.length > ANIMATION_NAME_MAX) return `Use at most ${ANIMATION_NAME_MAX} characters.`
  if (name === from) return draft
  if (Object.hasOwn(draft.sheet.animations, name)) return `There is already an animation called “${name}”.`
  if (!Object.hasOwn(draft.sheet.animations, from)) return draft
  const animations: Record<string, SpriteAnimation> = {}
  for (const [key, clip] of Object.entries(draft.sheet.animations)) animations[key === from ? name : key] = clip
  return withAnimations(draft, animations)
}

export function deleteAnimation(draft: SheetDraft, name: string): SheetDraft {
  if (!Object.hasOwn(draft.sheet.animations, name)) return draft
  const animations = { ...draft.sheet.animations }
  delete animations[name]
  return withAnimations(draft, animations)
}

export function patchAnimation(draft: SheetDraft, name: string, patch: Partial<SpriteAnimation>): SheetDraft {
  const clip = draft.sheet.animations[name]
  if (!clip) return draft
  const next = { ...clip, ...patch }
  if (next.fps !== undefined) next.fps = Math.min(240, Math.max(0.1, next.fps))
  if (JSON.stringify(next) === JSON.stringify(clip)) return draft
  return withAnimations(draft, { ...draft.sheet.animations, [name]: next })
}

export function appendFrames<T>(list: readonly T[], items: readonly T[]): T[] {
  return [...list, ...items]
}

/** Moves one item; `to` is the index it ends up at. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length) return [...list]
  const out = [...list]
  const [item] = out.splice(from, 1)
  out.splice(Math.max(0, Math.min(out.length, to)), 0, item as T)
  return out
}

export function removeAt<T>(list: readonly T[], indices: readonly number[]): T[] {
  const doomed = new Set(indices)
  return list.filter((_, i) => !doomed.has(i))
}

/** Frame indices of one grid row, skipping frames that are empty (when known). */
export function rowFrames(columns: number, frameCount: number, row: number, empty?: readonly boolean[]): number[] {
  const out: number[] = []
  for (let c = 0; c < columns; c++) {
    const index = row * columns + c
    if (index >= frameCount) break
    if (empty?.[index]) continue
    out.push(index)
  }
  return out
}

/** Makes an animation from a grid row ("row-2"), skipping empty cells. Null when the row is empty. */
export function animationFromRow(draft: SheetDraft, columns: number, frameCount: number, row: number, empty?: readonly boolean[]): { draft: SheetDraft; name: string } | null {
  const frames = rowFrames(columns, frameCount, row, empty)
  if (!frames.length) return null
  return addAnimation(draft, frames, `row-${row + 1}`)
}

/** Resolves animation frame references to frame indices; -1 for references that do not exist. */
export function resolveRefs(sheet: Pick<SpriteSheet, 'frames'>, refs: readonly (number | string)[], frameCount: number): number[] {
  const names = sheet.frames?.type === 'list' ? sheet.frames.frames.map((f) => f.name) : []
  return refs.map((ref) => (typeof ref === 'number' ? (ref < frameCount ? ref : -1) : names.indexOf(ref)))
}

// --- validation & saving ----------------------------------------------------------------------

export interface SheetProblem {
  level: 'error' | 'warning'
  message: string
}

/** Problems that block saving (errors) or are worth a look (warnings), in plain words. */
export function sheetProblems(sheet: SpriteSheet, imageWidth: number | null, imageHeight: number | null): SheetProblem[] {
  const out: SheetProblem[] = []
  const known = imageWidth !== null && imageHeight !== null
  const count = known ? sheetFrames(sheet, imageWidth, imageHeight).length : null
  if (sheet.frames?.type === 'list') {
    if (!sheet.frames.frames.length) out.push({ level: 'error', message: 'Draw at least one frame, or detect them automatically.' })
    const names = new Set<string>()
    for (const f of sheet.frames.frames) {
      if (names.has(f.name)) out.push({ level: 'error', message: `Two frames are called “${f.name}”. Frame names must be different.` })
      names.add(f.name)
      if (known && (f.x + f.width > imageWidth || f.y + f.height > imageHeight))
        out.push({ level: 'warning', message: `Frame “${f.name}” reaches past the edge of the image.` })
    }
  } else if (count === 0) out.push({ level: 'error', message: 'The frame size is bigger than the image, so there are no frames.' })
  for (const [name, clip] of Object.entries(sheet.animations)) {
    if (!clip.frames.length) out.push({ level: 'error', message: `Animation “${name}” has no frames yet.` })
    else if (count !== null && resolveRefs(sheet, clip.frames, count).some((i) => i < 0))
      out.push({ level: 'error', message: `Animation “${name}” uses frames that do not exist.` })
  }
  if (out.some((p) => p.level === 'error')) return out
  const parsed = SpriteSheetSchema.safeParse(sheet)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    out.push({ level: 'error', message: issue ? `${issue.path.join('.') || 'Sheet'}: ${issue.message}` : 'The sheet is not valid.' })
  }
  return out
}

/** File text for a sheet (validated through the contract). Throws when the sheet is invalid. */
export function sheetText(sheet: SpriteSheet): string {
  return stringifyPretty(SpriteSheetSchema.parse(sheet))
}

export function sameSheet(a: SpriteSheet, b: SpriteSheet): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

export function sameDraft(a: SheetDraft, b: SheetDraft): boolean {
  return a === b || sameSheet(a.sheet, b.sheet)
}
