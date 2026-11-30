/**
 * Pixel art drawn big, read off the main thread (pixel-grid.worker.ts), so
 * the editor stays responsive while a big picture is looked at.
 *
 * - `fitPixelGridAsync`: finds the grid in the worker and keeps it for the
 *   image here too (`rememberFit`), so synchronous code that follows (the
 *   AI's pixel tools, `autoPixelize`) reuses it instead of fitting again.
 * - `recoverPixelArtAsync`: the whole recovery in the worker.
 * - `latestRecovery`: for live previews (a pixel-size slider): only the
 *   newest request is computed once the one running finishes, so dragging
 *   never piles up work, and older answers are dropped.
 *
 * Where workers are unavailable (tests) or the worker fails to start, the
 * work runs in place.
 */
import { fitPixelGrid, hasFit, rememberFit, type DetectOptions, type GridFit } from '@shared/pixel/grid-recovery'
import type { RgbaImage } from '@shared/pixel/png'
import { recoverPixelArt, type PixelArtRecovery, type RecoverPixelArtOptions } from '@shared/pixel/reference'
import type { PixelGridRequest } from './pixel-grid.worker'

type Reply = { id: number; ok: boolean; fit?: GridFit | null; recovery?: PixelArtRecovery | null; error?: string }

let worker: Worker | null = null
let broken = false
let nextId = 1
let nextImage = 1
const imageIds = new WeakMap<RgbaImage, number>()
const pending = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>()

function getWorker(): Worker | null {
  if (broken || typeof Worker === 'undefined') return null
  if (worker) return worker
  try {
    worker = new Worker(new URL('./pixel-grid.worker.ts', import.meta.url), { type: 'module', name: 'pixel-grid' })
    worker.onmessage = (event: MessageEvent<Reply>) => {
      const job = pending.get(event.data.id)
      if (!job) return
      pending.delete(event.data.id)
      if (event.data.ok || event.data.error === 'missing-image') job.resolve(event.data)
      else job.reject(new Error(event.data.error ?? 'The picture could not be read.'))
    }
    worker.onerror = () => {
      broken = true
      worker?.terminate()
      worker = null
      for (const [, job] of pending) job.reject(new Error('retry-in-place'))
      pending.clear()
    }
    return worker
  } catch {
    broken = true
    return null
  }
}

/** Sends a request; the image goes along the first time (and again if the worker let it go). */
async function ask(image: RgbaImage, request: Omit<PixelGridRequest, 'id' | 'imageId' | 'image'>): Promise<Reply | null> {
  const w = getWorker()
  if (!w) return null
  let imageId = imageIds.get(image)
  const send = (withImage: boolean) => new Promise<Reply>((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    // A copy goes over: the editor keeps using its image.
    const copy = withImage ? { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) } : undefined
    w.postMessage({ id, imageId, image: copy, ...request } as PixelGridRequest, copy ? [copy.data.buffer] : [])
  })
  try {
    let fresh = imageId === undefined
    if (fresh) {
      imageId = nextImage++
      imageIds.set(image, imageId)
    }
    let reply = await send(fresh)
    if (reply.error === 'missing-image') {
      fresh = true
      reply = await send(true)
    }
    return reply
  } catch (err) {
    if (err instanceof Error && err.message === 'retry-in-place') return null
    throw err
  }
}

/** The grid of `image` (null: not pixel art drawn big), found off the main thread and kept for the image. */
export async function fitPixelGridAsync(image: RgbaImage, options: DetectOptions = {}): Promise<GridFit | null> {
  if (hasFit(image, options)) return fitPixelGrid(image, options)
  const reply = await ask(image, { op: 'fit', options })
  if (!reply) return fitPixelGrid(image, options)
  const fit = reply.fit ?? null
  rememberFit(image, options, fit)
  return fit
}

/** `recoverPixelArt` off the main thread (its fit is kept for the image too). */
export async function recoverPixelArtAsync(image: RgbaImage, options: RecoverPixelArtOptions = {}): Promise<PixelArtRecovery | null> {
  const reply = await ask(image, { op: 'recover', options })
  if (!reply) return recoverPixelArt(image, options)
  const recovery = reply.recovery ?? null
  rememberFit(image, options, recovery?.grid.fit ?? null)
  return recovery
}

/**
 * Live recoveries where only the newest request matters: at most one runs
 * at a time and one waits (replaced by any newer one); `onResult` gets each
 * finished answer that is still the newest.
 */
export function latestRecovery(image: RgbaImage, onResult: (recovery: PixelArtRecovery | null) => void, onError?: (err: unknown) => void): { request(options: RecoverPixelArtOptions): void; cancel(): void; dispose(): void } {
  let generation = 0
  let running = false
  let waiting: { options: RecoverPixelArtOptions; generation: number } | null = null
  let disposed = false
  const run = (options: RecoverPixelArtOptions, gen: number) => {
    running = true
    recoverPixelArtAsync(image, options)
      .then((r) => {
        if (!disposed && gen === generation) onResult(r)
      })
      .catch((err) => {
        if (!disposed && gen === generation) onError?.(err)
      })
      .finally(() => {
        running = false
        const next = waiting
        waiting = null
        if (next && !disposed) run(next.options, next.generation)
      })
  }
  return {
    request(options) {
      generation++
      if (running) waiting = { options, generation }
      else run(options, generation)
    },
    /** Answers still on their way are dropped. */
    cancel() {
      generation++
      waiting = null
    },
    dispose() {
      disposed = true
      waiting = null
    },
  }
}
