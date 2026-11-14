/**
 * Notices changes to the open document that the user didn't make in the
 * studio: the AI's pixel tools, paint scripts, the file changing on disk.
 * The canvas briefly highlights the changed pixels (a soft glow that fades
 * in about a second and a half) and the studio shows a quiet note,
 * "AI: outline · Undo", for a few seconds. Undo takes back exactly that
 * step: the store keeps the AI's change as its own history entry.
 */
import { create } from 'zustand'
import type { Rect } from '@shared/pixel/raster'
import { file as pixelFile, onPixelChange, type PixelChange } from '@/store/pixel'

export const HIGHLIGHT_MS = 1600
export const NOTE_MS = 7000

export interface Highlight {
  layer: string
  frame: number
  rect: Rect
  /** Exactly the pixels that changed (indices into the cel). */
  pixels: Uint32Array
  at: number
}

/** Indices of the pixels inside `rect` that differ between two cels. */
export function changedPixels(before: Uint8Array | null, after: Uint8Array | null, rect: Rect, width: number): Uint32Array {
  const out: number[] = []
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      const i = y * width + x
      if ((before ? before[i]! : 0) !== (after ? after[i]! : 0)) out.push(i)
    }
  }
  return Uint32Array.from(out)
}

export interface ActivityNote {
  label: string
  /** "ai" when the history says so, "file" for disk changes. */
  source: 'ai' | 'file'
  /** Layers, frames or the palette changed (not only pixels). */
  structure: boolean
  at: number
  /** History length right after the change: Undo is offered while it is still the last step. */
  depth: number
}

interface ActivityState {
  note: ActivityNote | null
  /** Changes noticed since the studio opened (for tests and the status line). */
  count: number
  dismiss(): void
}

export const useAiActivity = create<ActivityState>((set) => ({
  note: null,
  count: 0,
  dismiss: () => set({ note: null }),
}))

/** Recent highlight rectangles, newest last; read by the canvas on every frame it draws. */
export const highlights: Highlight[] = []

let redraw: (() => void) | null = null
/** The canvas registers its redraw so highlights appear at once. */
export function onHighlight(fn: (() => void) | null): void {
  redraw = fn
}

export function liveHighlights(now: number): Highlight[] {
  while (highlights.length && now - highlights[0]!.at > HIGHLIGHT_MS) highlights.shift()
  return highlights
}

/** Starts watching `path`; returns the stop function. */
export function watchExternalChanges(path: string): () => void {
  useAiActivity.setState({ note: null, count: 0 })
  highlights.length = 0
  let last = pixelFile(path)?.doc ?? null
  const off = onPixelChange(path, (change: PixelChange) => {
    const before = last
    last = change.doc
    if (change.reason !== 'edit' && change.reason !== 'reload') return
    if (change.source === 'user') return
    const now = performance.now()
    for (const c of change.cels) {
      const same = before && before.width === change.doc.width && before.height === change.doc.height
      const pixels = same ? changedPixels(before.cels[c.layer]?.[c.frame] ?? null, change.doc.cels[c.layer]?.[c.frame] ?? null, c.rect, change.doc.width) : new Uint32Array(0)
      highlights.push({ layer: c.layer, frame: c.frame, rect: c.rect, pixels, at: now })
    }
    if (highlights.length > 400) highlights.splice(0, highlights.length - 400)
    const past = pixelFile(path)?.past ?? []
    const label = change.label.replace(/^AI: /, '')
    useAiActivity.setState((s) => ({
      count: s.count + 1,
      note: {
        label,
        source: change.source === 'file' && !/by the AI/i.test(change.label) ? 'file' : 'ai',
        structure: change.structure,
        at: Date.now(),
        depth: past.length,
      },
    }))
    redraw?.()
  })
  return () => {
    off()
    highlights.length = 0
    useAiActivity.setState({ note: null })
  }
}
