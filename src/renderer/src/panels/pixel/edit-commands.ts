/**
 * Editing commands of the Pixel Studio used by the keyboard, menus and
 * toolbar: selection (all, none, invert, clear, flip, rotate), clipboard,
 * frames and layers, and the smart helpers. They act on the active layer
 * and the frames selected in the timeline, inside the selection when there
 * is one, through the same document operations the AI uses.
 */
import { toast } from '@/components/ui'
import { byUser } from '@/engine-rpc/origin'
import { addDirectionalClips, type DirectionSet } from '@shared/pixel/directions'
import type { OpTarget, PixelOp } from '@shared/pixel/ops'
import { maskBounds, type Rect } from '@shared/pixel/raster'
import { file as pixelFile, pixelView, setPixelView } from '@/store/pixel'
import { activeFrame, activeLayerId, friendlyError, setFrame, userApply, userReplace, userSetCels } from './actions'
import { selectedFrames } from './hooks'
import { clearSelected, extractSelected, pastePiece, rectSelection } from './selection'
import { docUi, useStudio } from './studio-store'
import { duplicateFramesOps, framesPhrase, shiftFramesOps } from './timeline-model'

const docOf = (path: string) => pixelFile(path)?.doc ?? null

/** Where helpers and transforms act: the active layer, the selected frames, the selection's box. */
export function scopeOf(path: string): { target: OpTarget; rect: Rect | null; describe: string } | null {
  const doc = docOf(path)
  if (!doc) return null
  const layer = activeLayerId(path, doc)
  const frames = selectedFrames(path, doc)
  const rect = maskBounds(pixelView(path).selection ?? new Uint8Array(0), doc.width)
  const name = doc.layers.find((l) => l.id === layer)?.name ?? layer
  const where = doc.frames.length > 1 ? `, ${framesPhrase(frames)}` : ''
  return { target: { layer, frames }, rect: pixelView(path).selection ? rect : null, describe: `“${name}”${where}${pixelView(path).selection ? ', inside the selection' : ''}` }
}

export function selectAll(path: string): void {
  const doc = docOf(path)
  if (doc) setPixelView(path, { selection: rectSelection(doc.width, doc.height, [0, 0], [doc.width - 1, doc.height - 1]) })
}

export function invertSelection(path: string): void {
  const doc = docOf(path)
  const sel = pixelView(path).selection
  if (!doc) return
  const next = sel ? sel.map((v) => (v ? 0 : 1)) : null
  setPixelView(path, { selection: next && next.some((v) => v) ? next : null })
}

export function clearSelection(path: string): void {
  const doc = docOf(path)
  const sel = pixelView(path).selection
  if (!doc || !sel) return
  const layer = activeLayerId(path, doc)
  const updates = selectedFrames(path, doc).flatMap((frame) => {
    const cel = doc.cels[layer]?.[frame]
    if (!cel) return []
    const data = clearSelected(cel, sel)
    return data === cel ? [] : [{ layer, frame, data }]
  })
  if (updates.length) userSetCels(path, updates, 'Clear selection')
}

export function flipSelection(path: string, axis: 'x' | 'y'): void {
  const scope = scopeOf(path)
  if (!scope) return
  userApply(path, [{ op: 'flip', axis, ...(scope.rect ? { rect: scope.rect } : {}) }], axis === 'x' ? 'Flip left to right' : 'Flip upside down', scope.target)
}

export function rotateSelection(path: string, angle: number): void {
  const scope = scopeOf(path)
  const doc = docOf(path)
  if (!scope || !doc || !angle) return
  const quarter = Math.abs(angle % 90) < 1e-9
  const op: PixelOp = quarter ? { op: 'rotate', turns: Math.round(angle / 90), ...(scope.rect ? { rect: scope.rect } : {}) } : { op: 'rotate', angle, method: 'rotsprite', ...(scope.rect ? { rect: scope.rect } : {}) }
  const result = userApply(path, [op], `Rotate ${angle}°`, scope.target)
  if (!result || !scope.rect) return
  // The selection follows the turned piece (centered on the old one).
  const r = scope.rect
  if (quarter && Math.round(angle / 90) % 2 !== 0) {
    const x = Math.round(r.x + (r.w - r.h) / 2)
    const y = Math.round(r.y + (r.h - r.w) / 2)
    setPixelView(path, { selection: rectSelection(doc.width, doc.height, [x, y], [x + r.h - 1, y + r.w - 1]) })
  } else if (!quarter) {
    const changed = result.cels.find((c) => c.frame === activeFrame(path, result.doc))
    if (changed) setPixelView(path, { selection: rectSelection(doc.width, doc.height, [changed.rect.x, changed.rect.y], [changed.rect.x + changed.rect.w - 1, changed.rect.y + changed.rect.h - 1]) })
  }
}

// --- clipboard (inside the studio; palette values travel with their colors) ---------------------

interface Clip {
  w: number
  h: number
  x: number
  y: number
  data: Uint8Array
  colors: string[]
}
let clip: Clip | null = null

export function copySelection(path: string, cut = false): boolean {
  const doc = docOf(path)
  if (!doc) return false
  const layer = activeLayerId(path, doc)
  const frame = activeFrame(path, doc)
  const cel = doc.cels[layer]?.[frame] ?? null
  const sel = pixelView(path).selection ?? (cel ? cel.map((v) => (v ? 1 : 0)) : null)
  if (!sel) return false
  const piece = extractSelected(cel, sel, doc.width)
  if (!piece) return false
  clip = { w: piece.rect.w, h: piece.rect.h, x: piece.rect.x, y: piece.rect.y, data: piece.data, colors: doc.palette.map((p) => p.color.join(',')) }
  if (cut && cel) userSetCels(path, [{ layer, frame, data: clearSelected(cel, sel) }], 'Cut')
  toast(cut ? 'Cut the selected pixels' : 'Copied the selected pixels', { duration: 1500 })
  return true
}

export function pasteClip(path: string): boolean {
  const doc = docOf(path)
  if (!doc || !clip) return false
  const layer = activeLayerId(path, doc)
  const frame = activeFrame(path, doc)
  // Colors copied from another document: the same color here, or the nearest by index when missing.
  const here = doc.palette.map((p) => p.color.join(','))
  const lut = clip.colors.map((c, i) => {
    const hit = here.indexOf(c)
    return hit >= 0 ? hit + 1 : Math.min(i + 1, doc.palette.length)
  })
  const data = clip.data.map((v) => (v ? lut[v - 1] ?? 0 : 0))
  const x = clip.x + clip.w <= doc.width ? clip.x : Math.max(0, Math.floor((doc.width - clip.w) / 2))
  const y = clip.y + clip.h <= doc.height ? clip.y : Math.max(0, Math.floor((doc.height - clip.h) / 2))
  const pasted = pastePiece(doc.cels[layer]?.[frame] ?? null, doc.width, doc.height, { w: clip.w, h: clip.h, data }, x, y)
  const result = userSetCels(path, [{ layer, frame, data: pasted.data }], 'Paste')
  if (result) {
    setPixelView(path, { selection: pasted.mask })
    useStudio.getState().setTool('move')
  }
  return !!result
}

// --- frames and layers ------------------------------------------------------------------------

export function addFrame(path: string, copy: boolean): void {
  const doc = docOf(path)
  if (!doc) return
  const frame = activeFrame(path, doc)
  const result = userApply(path, copy ? duplicateFramesOps(selectedFrames(path, doc)) : [{ op: 'addFrames', at: frame + 1, count: 1 }], copy ? 'Duplicate frame' : 'New frame')
  if (result) {
    const frames = copy ? selectedFrames(path, doc) : [frame]
    const next = Math.max(...frames) + 1
    useStudio.getState().patchDoc(path, { frames: copy ? frames.map((_, i) => next + i) : [next] })
    setFrame(path, next)
  }
}

export function deleteFrames(path: string): void {
  const doc = docOf(path)
  if (!doc) return
  const frames = selectedFrames(path, doc)
  if (frames.length >= doc.frames.length) {
    toast.info('A picture needs at least one frame')
    return
  }
  if (userApply(path, [{ op: 'removeFrames', frames }], frames.length > 1 ? 'Delete frames' : 'Delete frame')) {
    const next = Math.max(0, Math.min(Math.min(...frames), doc.frames.length - frames.length - 1))
    useStudio.getState().patchDoc(path, { frames: [next] })
    setFrame(path, next)
  }
}

export function moveFrames(path: string, direction: -1 | 1): void {
  const doc = docOf(path)
  if (!doc) return
  const frames = selectedFrames(path, doc)
  const ops = shiftFramesOps(frames, direction, doc.frames.length)
  if (!ops || !userApply(path, ops, 'Move frame')) return
  const moved = frames.map((f) => f + direction)
  useStudio.getState().patchDoc(path, { frames: moved })
  setFrame(path, activeFrame(path, doc) + direction)
}

export function stepFrame(path: string, direction: -1 | 1): void {
  const doc = docOf(path)
  if (!doc) return
  const n = doc.frames.length
  const next = (activeFrame(path, doc) + direction + n) % n
  useStudio.getState().patchDoc(path, { frames: [next], playing: false })
  setFrame(path, next)
}

export function addLayer(path: string, copyOf?: string): void {
  const doc = docOf(path)
  if (!doc) return
  const active = activeLayerId(path, doc)
  const source = copyOf ? doc.layers.find((l) => l.id === copyOf) : null
  const name = source ? `${source.name} copy` : `Layer ${doc.layers.length + 1}`
  const result = userApply(path, [{ op: 'addLayer', name, above: copyOf ?? active, ...(copyOf ? { copyOf } : {}) }], copyOf ? 'Duplicate layer' : 'New layer')
  if (!result) return
  const added = result.doc.layers.find((l) => !doc.layers.some((o) => o.id === l.id))
  if (added) setPixelView(path, { layer: added.id })
}

/** Runs a helper (outline, shade, clean-up...) on the active layer and selected frames, inside the selection. */
export function runHelper(path: string, op: PixelOp, label: string, options: { allLayers?: boolean } = {}): boolean {
  const scope = scopeOf(path)
  const doc = docOf(path)
  if (!scope || !doc) return false
  const within = scope.rect ? { within: { rect: scope.rect } } : {}
  const withRect = 'within' in op || op.op === 'outline' || op.op === 'shade' ? { ...op, ...within } : op
  if (options.allLayers) {
    const ops = doc.layers.filter((l) => l.visible && !l.locked).map((l) => ({ ...withRect, layer: l.id, frames: scope.target.frames }) as PixelOp & OpTarget)
    return !!userApply(path, ops, label)
  }
  const result = userApply(path, [withRect as PixelOp & OpTarget], label, scope.target)
  if (result && !result.pixels && !result.structure) toast.info(`${label}: nothing needed changing on ${scope.describe}`)
  return !!result
}

/** The primary color, guarded against palettes that shrank. */
export function primaryOf(path: string): number {
  const doc = docOf(path)
  const value = docUi(path).primary
  return doc && value <= doc.palette.length ? value : 0
}

/**
 * Facing directions for an animation: copies of its frames as "walk@down",
 * "walk@up"... clips to redraw per direction (left-facing ones are shown by
 * mirroring the right-facing ones, so they need no frames). The exported
 * sheet lists the directions; a sprite facing a way plays "<clip>@<direction>".
 */
export function addDirections(path: string, animation: string, set: DirectionSet): void {
  const doc = docOf(path)
  const anim = doc?.animations.find((a) => a.name === animation)
  if (!doc || !anim) return
  try {
    const res = addDirectionalClips(doc, { animation, from: anim.from, to: anim.to, set, symmetric: true })
    if (userReplace(path, { ...res.doc, export: { ...res.doc.export, mirror: true } }, `Directions for “${animation}”`)) {
      const mirrored = Object.keys(res.mirror)
      toast.success(`Added ${Object.keys(res.clips).length} directions for “${animation}”`, { description: `Redraw each copy to face its way${mirrored.length ? `; ${mirrored.join(', ')} are shown mirrored` : ''}.` })
    }
  } catch (err) {
    toast.error('Couldn’t add the directions', { description: friendlyError(err) })
  }
}

/**
 * "Make a layered character from these layers": the document's part layers
 * (`part:<name>` tags) become part images and a `*.rig.json` through the same
 * tools the AI uses (pixel_export with parts, then create_character with starter
 * motions), and the character editor opens it.
 */
export async function makeCharacterFromParts(path: string, untagged: 'skip' | 'body' = 'skip'): Promise<boolean> {
  const doc = docOf(path)
  if (!doc) return false
  try {
    const { pixelCraftHandlers } = await import('@/engine-rpc/pixel-craft-handlers')
    const { rigHandlers } = await import('@/engine-rpc/rig-handlers')
    const { openCharacterEditor } = await import('@/panels/character/character-store')
    const parts = await pixelCraftHandlers['pixel.parts'](byUser({ doc: path, frame: activeFrame(path, doc), untagged }))
    const call = parts.data?.createCharacter as Parameters<(typeof rigHandlers)['rig.create']>[0] | undefined
    if (!call) throw new Error('No part layers were found.')
    await rigHandlers['rig.create'](byUser(call))
    openCharacterEditor(call.path)
    toast.success('Made a layered character', { description: `${call.path}, with a starter set of motions. Its parts are images you can keep drawing here.` })
    return true
  } catch (err) {
    toast.error('Couldn’t make the layered character', { description: friendlyError(err) })
    return false
  }
}
