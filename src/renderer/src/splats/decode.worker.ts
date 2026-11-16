/// <reference lib="webworker" />
/**
 * Decodes splat files off the editor's main thread (read the format, apply
 * the edits, build the level of detail, pack for the GPU): a big scan never
 * freezes the editor. Posts progress, a coarse first look for big files, then
 * the full result. A job can be cancelled (its id is dropped).
 */
import { decodeSplat, decodedTransfer, type DecodedSplat } from '@runtime/render/splats/decode'

interface Job {
  id: number
  name: string
  bytes: Uint8Array
  edits: unknown
}

const cancelled = new Set<number>()

self.onmessage = async (event: MessageEvent<Job | { cancel: number }>) => {
  const data = event.data
  if ('cancel' in data) {
    cancelled.add(data.cancel)
    return
  }
  const { id, name, bytes, edits } = data
  let last = 0
  try {
    const result = await decodeSplat(bytes, name, {
      edits,
      onProgress: (fraction, stage) => {
        const now = performance.now()
        if (now - last < 80) return
        last = now
        const f = stage === 'read' ? fraction * 0.55 : stage === 'detail' ? 0.55 + fraction * 0.4 : 0.95 + fraction * 0.05
        ;(self as unknown as Worker).postMessage({ id, progress: f })
      },
      onCoarse: (coarse: DecodedSplat) => {
        if (cancelled.has(id)) return
        ;(self as unknown as Worker).postMessage({ id, coarse }, decodedTransfer(coarse))
      },
    })
    if (cancelled.delete(id)) return
    ;(self as unknown as Worker).postMessage({ id, result }, decodedTransfer(result))
  } catch (error) {
    cancelled.delete(id)
    ;(self as unknown as Worker).postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
