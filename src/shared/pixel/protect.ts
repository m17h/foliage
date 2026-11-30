/**
 * What Claude may change in a pixel document, checked on every write it
 * makes (store/pixel.ts runs `checkAiPixelWrite` on the document before and
 * after, whatever made the change: operations, paint scripts, polish,
 * animate, a redraw from a reference, palette changes, frames added,
 * removed or moved, timing, a file written on disk). Comparing the result
 * instead of the operations leaves no gaps: every way to change pixels ends
 * in a new document.
 *
 * Three protections, each worded so Claude can act on the refusal:
 * - a request's limits (`PixelScope`): when the user asks about a selection,
 *   that reply may change only that document, those frames, that layer and
 *   that area (new frames may be added). The pixels are compared as colors,
 *   so a palette change that recolors protected pixels is refused too.
 * - approvals: frames and whole animations the user approved
 *   (`frame.approved`, `animation.approved`). Only the user changes them.
 * - layers the user locked (`locked` without `lockedBy: "ai"`; documents
 *   from before lock origins count as the user's). Claude may lift only its
 *   own locks.
 *
 * Frames are matched before and after by content (a longest common run), so
 * frames inserted or removed elsewhere don't make protected frames look
 * changed, while reordering protected frames does.
 */
import { celHash, type PixelDoc, type PixelLayer } from './format'
import type { Rect } from './raster'

export interface PixelScope {
  /** Project-relative path of the document the request is about. */
  path: string
  /** Frames that may change (from 0), or null for every frame. */
  frames: number[] | null
  /** The only layer that may change, or null for every layer. */
  layer: { id: string; name: string } | null
  /** The only area that may change (inclusive of x..x+w-1), or null for the whole canvas. */
  area: Rect | null
}

/** True when the user locked the layer (only the user can unlock it). */
export const isUserLocked = (layer: Pick<PixelLayer, 'locked' | 'lockedBy'>): boolean => layer.locked && layer.lockedBy !== 'ai'

/** Approved frames: approved one by one or as part of an approved animation (the animation's name, else null). */
export function approvedFrames(doc: Pick<PixelDoc, 'frames' | 'animations'>): Map<number, string | null> {
  const out = new Map<number, string | null>()
  doc.frames.forEach((f, i) => {
    if (f.approved) out.set(i, null)
  })
  for (const a of doc.animations) {
    if (!a.approved) continue
    for (let f = a.from; f <= a.to && f < doc.frames.length; f++) out.set(f, a.name)
  }
  return out
}

/** True when the document has anything approved. */
export const hasApprovals = (doc: PixelDoc): boolean => doc.frames.some((f) => f.approved) || doc.animations.some((a) => a.approved)

// --- wording ----------------------------------------------------------------------------------

/** "frame 4", "frames 4–11", "frames 1, 3 and 6–8". */
export function framesText(frames: readonly number[]): string {
  const sorted = [...new Set(frames)].sort((a, b) => a - b)
  if (!sorted.length) return 'no frames'
  const parts: string[] = []
  for (let i = 0; i < sorted.length;) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++
    parts.push(j > i ? `${sorted[i]}–${sorted[j]}` : String(sorted[i]))
    i = j + 1
  }
  return `${sorted.length === 1 ? 'frame' : 'frames'} ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]}`
}

/** "x 10–22, y 3–14". */
export function areaText(area: Rect): string {
  const xs = area.w > 1 ? `${area.x}–${area.x + area.w - 1}` : `${area.x}`
  const ys = area.h > 1 ? `${area.y}–${area.y + area.h - 1}` : `${area.y}`
  return `x ${xs}, y ${ys}`
}

const quote = (name: string) => `“${name}”`

/** The limits in words: "frames 4–11, area x 10–22, y 3–14, layer “Body”" (empty when there are none). */
export function scopeParts(scope: PixelScope): string[] {
  const parts: string[] = []
  if (scope.frames) parts.push(framesText(scope.frames))
  if (scope.area) parts.push(`area ${areaText(scope.area)}`)
  if (scope.layer) parts.push(`layer ${quote(scope.layer.name)}`)
  return parts
}

/** What Claude is told about a request's limits (in its message and with every refusal). */
export function scopeSummary(scope: PixelScope): string {
  const parts = scopeParts(scope)
  return `${parts.length ? `${parts.join(', ')} of ` : ''}${scope.path} (new frames may be added; everything else stays as it is)`
}

/** True when the scope limits anything inside its document. */
export const scopeLimits = (scope: PixelScope): boolean => !!(scope.frames || scope.layer || scope.area)

// --- the check ----------------------------------------------------------------------------------

type Reason =
  | { kind: 'approved'; frame: number; animation: string | null }
  | { kind: 'userLock'; layer: string }
  | { kind: 'aiLock'; layer: string }
  | { kind: 'frame'; frame: number }
  | { kind: 'layer'; layer: string }
  | { kind: 'area'; frame: number }

interface Ctx {
  before: PixelDoc
  after: PixelDoc
  scope: PixelScope | null
  open: Set<number> | null
  approved: Map<number, string | null>
}

/**
 * Lock origins for a write by Claude: a layer it locked records `lockedBy:
 * "ai"` (so it may unlock it later); every other lock stays as it was.
 * Returns `after` itself when nothing needed stamping.
 */
export function stampAiLocks(before: PixelDoc, after: PixelDoc): PixelDoc {
  let changed = false
  const layers = after.layers.map((l) => {
    if (!l.locked || l.lockedBy) return l
    const was = before.layers.find((b) => b.id === l.id)
    // Still the user's lock: keep it (the guard refuses changing it anyway).
    if (was?.locked && !was.lockedBy) return l
    changed = true
    return { ...l, lockedBy: 'ai' as const }
  })
  return changed ? { ...after, layers } : after
}

/** 32-bit colors of palette values (0 and fully transparent colors: 0). */
function packedPalette(doc: PixelDoc): Uint32Array {
  const out = new Uint32Array(256)
  doc.palette.forEach((p, i) => {
    const [r, g, b, a] = p.color
    out[i + 1] = a ? (((r & 255) << 24) | ((g & 255) << 16) | ((b & 255) << 8) | (a & 255)) >>> 0 : 0
  })
  return out
}

/** Frame keys for matching frames before and after: timing, approval and the pixels of the layers both have. */
function frameKeys(doc: PixelDoc, layers: readonly string[]): string[] {
  return doc.frames.map((f, i) => `${f.duration}|${f.approved ? 1 : 0}|${layers.map((id) => {
    const cel = doc.cels[id]?.[i]
    return cel ? celHash(cel) : 0
  }).join(',')}`)
}

/**
 * Which frame each frame before became (-1: removed) and which frames after
 * are new. Same frame count: frame by frame (moving frames shows as changed
 * frames). Otherwise frames are matched by content in order; unmatched
 * frames between matches pair up in order, the rest were added or removed.
 */
export function matchFrames(before: PixelDoc, after: PixelDoc): { map: number[]; added: boolean[] } {
  const n = before.frames.length
  const m = after.frames.length
  if (n === m) return { map: before.frames.map((_, i) => i), added: after.frames.map(() => false) }
  const common = before.layers.map((l) => l.id).filter((id) => after.cels[id])
  const kb = frameKeys(before, common)
  const ka = frameKeys(after, common)
  const dp = new Int32Array((n + 1) * (m + 1))
  const at = (i: number, j: number) => i * (m + 1) + j
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    dp[at(i, j)] = kb[i] === ka[j] ? dp[at(i + 1, j + 1)]! + 1 : Math.max(dp[at(i + 1, j)]!, dp[at(i, j + 1)]!)
  }
  const matches: [number, number][] = []
  for (let i = 0, j = 0; i < n && j < m;) {
    if (kb[i] === ka[j] && dp[at(i, j)] === dp[at(i + 1, j + 1)]! + 1) {
      matches.push([i, j])
      i++
      j++
    } else if (dp[at(i + 1, j)]! >= dp[at(i, j + 1)]!) i++
    else j++
  }
  const map = new Array<number>(n).fill(-1)
  const added = new Array<boolean>(m).fill(false)
  let pi = 0
  let pj = 0
  for (const [i, j] of [...matches, [n, m] as [number, number]]) {
    const gapB = i - pi
    const gapA = j - pj
    const paired = Math.min(gapB, gapA)
    for (let k = 0; k < paired; k++) map[pi + k] = pj + k
    for (let k = paired; k < gapA; k++) added[pj + k] = true
    if (i < n) map[i] = j
    pi = i + 1
    pj = j + 1
  }
  return { map, added }
}

/** Why pixel (layer, frame before, x, y) may not change, or null when it may. */
function closed(ctx: Ctx, layer: string, frame: number, x: number, y: number): Reason | null {
  const { before, after, scope } = ctx
  if (ctx.approved.has(frame)) return { kind: 'approved', frame, animation: ctx.approved.get(frame) ?? null }
  const was = before.layers.find((l) => l.id === layer)
  if (was?.locked) {
    if (isUserLocked(was)) return { kind: 'userLock', layer }
    if (after.layers.find((l) => l.id === layer)?.locked) return { kind: 'aiLock', layer }
  }
  if (!scope) return null
  if (ctx.open && !ctx.open.has(frame)) return { kind: 'frame', frame }
  if (scope.layer && layer !== scope.layer.id) return { kind: 'layer', layer }
  const a = scope.area
  if (a && (x < a.x || y < a.y || x >= a.x + a.w || y >= a.y + a.h)) return { kind: 'area', frame }
  return null
}

/** True when a whole cel may change (no pixel of it is protected). */
function celOpen(ctx: Ctx, layer: string, frame: number): boolean {
  // With an area limit, only some of its pixels may change: they are checked one by one.
  if (ctx.scope?.area) return false
  return !closed(ctx, layer, frame, 0, 0)
}

function layerName(ctx: Ctx, id: string): string {
  return (ctx.before.layers.find((l) => l.id === id) ?? ctx.after.layers.find((l) => l.id === id))?.name ?? id
}

/** The sentence for a protected pixel that changed. */
function pixelSentence(ctx: Ctx, r: Reason, frame: number, layer: string, x: number, y: number, recolored: string | null): string {
  const scope = ctx.scope
  const at = `${x},${y}`
  const how = recolored ? ` (changing the palette color ${quote(recolored)} recolors it)` : ''
  switch (r.kind) {
    case 'approved':
      return `frame ${frame} is approved by the user${r.animation ? ` (in the approved animation ${quote(r.animation)})` : ''}, so it can't change; first difference at ${at} on layer ${quote(layerName(ctx, layer))}${how}`
    case 'userLock':
      return `layer ${quote(layerName(ctx, layer))} is locked by the user, so it can't change; first difference in frame ${frame} at ${at}${how}`
    case 'aiLock':
      return `layer ${quote(layerName(ctx, layer))} is locked; unlock it first (updateLayer locked: false); first difference in frame ${frame} at ${at}`
    case 'frame':
      return `frame ${frame} is outside the request (only ${framesText(scope!.frames!)} may change); first difference at ${at} on layer ${quote(layerName(ctx, layer))}${how}`
    case 'layer':
      return `layer ${quote(layerName(ctx, layer))} is outside the request (only layer ${quote(scope!.layer!.name)} may change); first difference in frame ${frame} at ${at}${how}`
    case 'area':
      return `the pixel at ${at} in frame ${frame} is outside the requested area (only ${areaText(scope!.area!)} may change)${how}`
  }
}

/** What to do after a refusal, by its kind. */
function hint(ctx: Ctx, r: Reason | 'doc' | 'canvas' | 'tag'): string {
  const scoped = ctx.scope ? `This reply may change only ${scopeSummary(ctx.scope)}. Stay inside it, and tell the user what you left alone.` : ''
  if (r !== 'doc' && r !== 'canvas' && r !== 'tag') {
    if (r.kind === 'approved') return 'The user approved it: leave it as it is. If it really needs a change, say so and let the user remove the approval (the check mark on the timeline).'
    if (r.kind === 'userLock') return 'Draw on another layer, or ask the user to unlock it.'
    if (r.kind === 'aiLock') return ''
  }
  return scoped
}

/** How every refusal starts (the chat shows such calls as "left alone", not as errors). */
export const GUARD_PREFIX = 'Left alone:'

function refusal(sentence: string, extra: string): string {
  return `${GUARD_PREFIX} ${sentence}. Nothing was changed.${extra ? ` ${extra}` : ''}`
}

/**
 * Checks a write by Claude to document `path` (from `before` to `after`)
 * against the request's limits (`scope`, or null), the user's approvals
 * and the user's locks. Returns null when it may land, else the refusal
 * for Claude: what is protected, where the first difference is, and what
 * to do instead.
 */
export function checkAiPixelWrite(path: string, before: PixelDoc, after: PixelDoc, scope: PixelScope | null): string | null {
  if (before === after) return null
  const approved = approvedFrames(before)
  const ctx: Ctx = { before, after, scope, open: scope?.frames ? new Set(scope.frames) : null, approved }
  if (scope && scope.path !== path) {
    return refusal(`${path} is outside the request (only ${scope.path} may change in this reply)`, hint(ctx, 'doc'))
  }

  // Layers the user locked: their settings stay (name, visibility, opacity, blend, tags, the lock itself) and they stay.
  for (const was of before.layers) {
    if (!isUserLocked(was)) continue
    const now = after.layers.find((l) => l.id === was.id)
    const same = now && now.name === was.name && now.visible === was.visible && now.opacity === was.opacity && now.blend === was.blend &&
      now.locked && !now.lockedBy && now.tags.join('\u0000') === was.tags.join('\u0000')
    if (!same) {
      const what = !now ? "can't be removed" : !now.locked || now.lockedBy ? "can't be unlocked by the AI" : "can't change"
      return refusal(`layer ${quote(was.name)} is locked by the user, so it ${what}`, hint(ctx, { kind: 'userLock', layer: was.id }))
    }
  }

  // The canvas size changes every frame.
  if (before.width !== after.width || before.height !== after.height) {
    const lockedArt = before.layers.some((l) => isUserLocked(l) && (before.cels[l.id] ?? []).some(Boolean))
    if (scope && scopeLimits(scope)) return refusal('changing the canvas size changes every frame, and this request is limited', hint(ctx, 'canvas'))
    if (approved.size) return refusal(`changing the canvas size would change the approved ${framesText([...approved.keys()])}`, hint(ctx, { kind: 'approved', frame: [...approved.keys()][0]!, animation: null }))
    if (lockedArt) return refusal('changing the canvas size would change layers the user locked', hint(ctx, { kind: 'userLock', layer: '' }))
    return null
  }
  if (scope && scopeLimits(scope) && (before.pivot[0] !== after.pivot[0] || before.pivot[1] !== after.pivot[1])) {
    return refusal('the pivot moves every frame in the game, and this request is limited', hint(ctx, 'canvas'))
  }

  const { map, added } = matchFrames(before, after)

  // Frames: removed, timing, approval marks.
  for (let f = 0; f < before.frames.length; f++) {
    const g = map[f]!
    const r = approved.has(f) ? { kind: 'approved' as const, frame: f, animation: approved.get(f) ?? null } : null
    if (g < 0) {
      if (r) return refusal(`frame ${f} is approved by the user${r.animation ? ` (in the approved animation ${quote(r.animation)})` : ''}, so it can't be removed`, hint(ctx, r))
      if (ctx.open && !ctx.open.has(f)) return refusal(`frame ${f} is outside the request (only ${framesText(scope!.frames!)} may change), so it can't be removed`, hint(ctx, { kind: 'frame', frame: f }))
      continue
    }
    const was = before.frames[f]!
    const now = after.frames[g]!
    if (!!was.approved !== !!now.approved) return refusal(`only the user can ${was.approved ? 'remove the approval of' : 'approve'} frame ${f}`, hint(ctx, 'tag'))
    if (was.duration !== now.duration) {
      if (r) return refusal(`the timing of frame ${f} can't change: it is approved by the user${r.animation ? ` (in the approved animation ${quote(r.animation)})` : ''}`, hint(ctx, r))
      if (ctx.open && !ctx.open.has(f)) return refusal(`the timing of frame ${f} is outside the request (only ${framesText(scope!.frames!)} may change)`, hint(ctx, { kind: 'frame', frame: f }))
    }
  }
  for (let g = 0; g < after.frames.length; g++) {
    if (added[g] && after.frames[g]!.approved) return refusal(`only the user can approve frames (new frame ${g} is marked approved)`, hint(ctx, 'tag'))
  }

  // Pixels, compared as colors so palette changes count where they recolor protected pixels.
  const palB = packedPalette(before)
  const palA = packedPalette(after)
  let samePalette = before.palette === after.palette
  if (!samePalette) {
    samePalette = before.palette.length === after.palette.length && palB.every((v, i) => v === palA[i])
  }
  const layerIds = [...new Set([...before.layers.map((l) => l.id), ...after.layers.map((l) => l.id)])]
  const w = before.width
  const size = before.width * before.height
  for (let f = 0; f < before.frames.length; f++) {
    const g = map[f]!
    for (const id of layerIds) {
      const cb = before.cels[id]?.[f] ?? null
      const ca = g >= 0 ? after.cels[id]?.[g] ?? null : null
      if (cb === ca && samePalette) continue
      if (!cb && !ca) continue
      if (celOpen(ctx, id, f)) continue
      for (let p = 0; p < size; p++) {
        const vb = cb ? cb[p]! : 0
        const va = ca ? ca[p]! : 0
        if (palB[vb] === palA[va]) continue
        const x = p % w
        const y = (p - x) / w
        const r = closed(ctx, id, f, x, y)
        if (!r) continue
        const recolored = vb && vb === va && before.layers.some((l) => l.id === id) && after.layers.some((l) => l.id === id) ? before.palette[vb - 1]?.name ?? null : null
        return refusal(pixelSentence(ctx, r, f, id, x, y, recolored), hint(ctx, r))
      }
    }
  }

  // How layers show (visibility, opacity, blend, order) changes every frame they have pixels in.
  const order = (doc: PixelDoc) => doc.layers.map((l) => l.id).filter((id) => before.cels[id] && after.cels[id])
  const orderB = order(before)
  const orderA = order(after)
  for (const was of before.layers) {
    const now = after.layers.find((l) => l.id === was.id)
    if (!now) continue
    const moved = orderB.indexOf(was.id) !== orderA.indexOf(was.id)
    const looks = now.visible !== was.visible || now.opacity !== was.opacity || now.blend !== was.blend
    if (!moved && !looks) continue
    for (let f = 0; f < before.frames.length; f++) {
      if (!before.cels[was.id]?.[f]) continue
      if (celOpen(ctx, was.id, f)) continue
      const r = closed(ctx, was.id, f, -1, -1) ?? { kind: 'area' as const, frame: f }
      // Claude's own lock protects pixels, not how the layer shows.
      if (r.kind === 'aiLock') continue
      const what = moved ? `moving layer ${quote(was.name)}` : `changing how layer ${quote(was.name)} shows (visibility, opacity or blend)`
      const why = r.kind === 'approved' ? `the approved frame ${f}` : r.kind === 'area' ? `frame ${f} outside the requested area (only ${areaText(scope!.area!)} may change)` : r.kind === 'layer' ? `frame ${f}, and only layer ${quote(scope!.layer!.name)} may change` : r.kind === 'frame' ? `frame ${f}, which is outside the request (only ${framesText(scope!.frames!)} may change)` : `frame ${f}`
      return refusal(`${what} would change ${why}`, hint(ctx, r))
    }
  }

  // Animations (tags): approved ones stay exactly; with frame limits, changed tags stay inside the request.
  const mapped = (f: number) => map[f] ?? -1
  const frameOpenForTags = (f: number) => !approved.has(f) && (!ctx.open || ctx.open.has(f))
  for (const a of before.animations) {
    const now = after.animations.find((x) => x.name === a.name)
    const same = !!now && now.from === mapped(a.from) && now.to === mapped(a.to) && now.to - now.from === a.to - a.from && now.loop === a.loop && now.direction === a.direction
    if (a.approved) {
      if (!same || !now?.approved) return refusal(`the animation ${quote(a.name)} is approved by the user, so it can't change`, hint(ctx, { kind: 'approved', frame: a.from, animation: a.name }))
      continue
    }
    if (now?.approved) return refusal(`only the user can approve the animation ${quote(a.name)}`, hint(ctx, 'tag'))
    if (same || !ctx.open) continue
    const covered = Array.from({ length: a.to - a.from + 1 }, (_, i) => a.from + i)
    const outside = covered.find((f) => !frameOpenForTags(f))
    if (outside !== undefined) return refusal(`the animation ${quote(a.name)} covers frame ${outside}, which is outside the request (only ${framesText(scope!.frames!)} may change)`, hint(ctx, { kind: 'frame', frame: outside }))
  }
  if (ctx.open || after.animations.some((a) => a.approved)) {
    const inverse = new Map<number, number>()
    map.forEach((g, f) => g >= 0 && inverse.set(g, f))
    for (const a of after.animations) {
      if (before.animations.some((x) => x.name === a.name)) continue
      if (a.approved) return refusal(`only the user can approve the animation ${quote(a.name)}`, hint(ctx, 'tag'))
      for (let g = a.from; g <= a.to; g++) {
        const f = inverse.get(g)
        if (f !== undefined && !frameOpenForTags(f)) return refusal(`a new animation ${quote(a.name)} would cover frame ${f}, which is outside the request (only ${framesText(scope!.frames!)} may change)`, hint(ctx, { kind: 'frame', frame: f }))
      }
    }
  }
  return null
}

// --- approving (the user's own actions) ----------------------------------------------------------

/** The document with frames approved or not (the user's action; Claude never calls it). */
export function setFramesApproved(doc: PixelDoc, frames: readonly number[], approved: boolean): PixelDoc {
  const set = new Set(frames)
  let changed = false
  const next = doc.frames.map((f, i) => {
    if (!set.has(i) || !!f.approved === approved) return f
    changed = true
    if (approved) return { ...f, approved: true }
    const { approved: _gone, ...rest } = f
    return rest
  })
  // Un-approving a frame inside an approved animation lifts that animation's approval too (or the frame would stay protected).
  let animations = doc.animations
  if (!approved) {
    animations = doc.animations.map((a) => {
      if (!a.approved || ![...set].some((f) => f >= a.from && f <= a.to)) return a
      changed = true
      const { approved: _gone, ...rest } = a
      return rest
    })
  }
  return changed ? { ...doc, frames: next, animations } : doc
}

/** The document with an animation approved or not. */
export function setAnimationApproved(doc: PixelDoc, name: string, approved: boolean): PixelDoc {
  const a = doc.animations.find((x) => x.name === name)
  if (!a || !!a.approved === approved) return doc
  const animations = doc.animations.map((x) => {
    if (x.name !== name) return x
    if (approved) return { ...x, approved: true }
    const { approved: _gone, ...rest } = x
    return rest
  })
  // Lifting an animation's approval lifts the approval of its frames too: one click undoes it.
  let frames = doc.frames
  if (!approved) frames = doc.frames.map((f, i) => {
    if (i < a.from || i > a.to || !f.approved) return f
    const { approved: _gone, ...rest } = f
    return rest
  })
  return { ...doc, animations, frames }
}

/** Approvals in a line for Claude: "approved by the user (Claude can't change them): animation “walk” (frames 0–5), frame 9". */
export function approvalsText(doc: PixelDoc): string | null {
  const anims = doc.animations.filter((a) => a.approved)
  const inAnim = new Set<number>()
  for (const a of anims) for (let f = a.from; f <= a.to; f++) inAnim.add(f)
  const single = doc.frames.map((f, i) => (f.approved && !inAnim.has(i) ? i : -1)).filter((i) => i >= 0)
  if (!anims.length && !single.length) return null
  const parts = [...anims.map((a) => `animation ${quote(a.name)} (${framesText(Array.from({ length: a.to - a.from + 1 }, (_, i) => a.from + i))})`), ...(single.length ? [framesText(single)] : [])]
  return `Approved by the user (you can't change them; work around them): ${parts.join(', ')}.`
}
