/**
 * The active layer and frame of a document in the editor (kept in the pixel
 * store's view state), resolved against the document so they are always
 * valid. No UI imports: the agent context uses this too.
 */
import type { PixelDoc } from '@shared/pixel/format'
import { pixelView, setPixelView } from '@/store/pixel'

/** The layer to draw on: the active one if it still exists, else the first layer that isn't locked. */
export function activeLayerId(path: string, doc: PixelDoc): string {
  const id = pixelView(path).layer
  if (id && doc.layers.some((l) => l.id === id)) return id
  return (doc.layers.find((l) => !l.locked) ?? doc.layers[doc.layers.length - 1]!).id
}

export function activeFrame(path: string, doc: PixelDoc): number {
  return Math.max(0, Math.min(doc.frames.length - 1, pixelView(path).frame))
}

export function setFrame(path: string, frame: number): void {
  if (pixelView(path).frame !== frame) setPixelView(path, { frame })
}
