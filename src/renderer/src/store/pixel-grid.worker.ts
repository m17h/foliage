/// <reference lib="webworker" />
/**
 * Finds the grid of pixel art drawn big (and recovers its pixels) off the
 * editor's main thread: on a 1254 px AI picture that takes most of a
 * second. Images are sent once and kept (the last few) so pixel-size
 * previews only send their options.
 */
import { fitPixelGrid, type DetectOptions } from '@shared/pixel/grid-recovery'
import type { RgbaImage } from '@shared/pixel/png'
import { recoverPixelArt, type RecoverPixelArtOptions } from '@shared/pixel/reference'

declare const self: DedicatedWorkerGlobalScope

export type PixelGridRequest = { id: number; imageId: number; image?: RgbaImage } & ({ op: 'fit'; options: DetectOptions } | { op: 'recover'; options: RecoverPixelArtOptions })

const images = new Map<number, RgbaImage>()

self.onmessage = (event: MessageEvent<PixelGridRequest>) => {
  const request = event.data
  try {
    if (request.image) {
      images.delete(request.imageId)
      images.set(request.imageId, request.image)
      while (images.size > 3) images.delete(images.keys().next().value!)
    }
    const image = images.get(request.imageId)
    if (!image) {
      self.postMessage({ id: request.id, ok: false, error: 'missing-image' })
      return
    }
    if (request.op === 'fit') {
      self.postMessage({ id: request.id, ok: true, fit: fitPixelGrid(image, request.options) })
      return
    }
    const recovery = recoverPixelArt(image, request.options)
    self.postMessage({ id: request.id, ok: true, recovery }, recovery ? [recovery.image.data.buffer as ArrayBuffer, recovery.confidence.buffer as ArrayBuffer] : [])
  } catch (err) {
    self.postMessage({ id: request.id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
