/**
 * Small hooks and helpers shared by the Pixel Studio panels. Panels select
 * single fields of the document (`doc.layers`, `doc.palette`...), whose
 * identity only changes when that field changes, so drawing (which only
 * replaces cels) never re-renders them.
 */
import type { PixelDoc } from '@shared/pixel/format'
import { file as pixelFile, pixelView, usePixelStore, type PixelView } from '@/store/pixel'
import { selectionBounds } from './selection'
import { docUi, useStudio, type DocUi } from './studio-store'
import { animationAt } from './timeline-model'
import type { PixelTarget } from './requests'
import { activeFrame, activeLayerId } from './doc-view'

export function useDocField<T>(path: string, pick: (doc: PixelDoc) => T): T | undefined {
  return usePixelStore((s) => {
    const doc = s.files[path]?.doc
    return doc ? pick(doc) : undefined
  })
}

const NO_VIEW: PixelView = { layer: null, frame: 0, selection: null }

export function usePixelView(path: string): PixelView {
  return usePixelStore((s) => s.views[path] ?? NO_VIEW)
}

export function useDocUi(path: string): DocUi {
  return useStudio((s) => s.docs[path]) ?? docUi(path)
}

/** Frames the timeline has selected, or just the current frame. */
export function selectedFrames(path: string, doc: PixelDoc): number[] {
  const frame = activeFrame(path, doc)
  const frames = docUi(path).frames.filter((f) => f < doc.frames.length)
  return frames.length && frames.includes(frame) ? frames : [frame]
}

/** What the user is pointing at right now, for AI hand-offs and context. */
export function currentTarget(path: string, options: { layer?: boolean } = {}): (PixelTarget & { frame: number; animation: string | null }) | null {
  const doc = pixelFile(path)?.doc
  if (!doc) return null
  const view = pixelView(path)
  const frame = activeFrame(path, doc)
  const layerId = activeLayerId(path, doc)
  const layer = doc.layers.find((l) => l.id === layerId)
  const area = selectionBounds(view.selection, doc.width)
  return {
    path,
    width: doc.width,
    height: doc.height,
    frameCount: doc.frames.length,
    frames: selectedFrames(path, doc),
    layer: (options.layer ?? doc.layers.length > 1) && layer ? { id: layer.id, name: layer.name } : null,
    area,
    frame,
    animation: animationAt(doc.animations, frame)?.name ?? null,
  }
}
