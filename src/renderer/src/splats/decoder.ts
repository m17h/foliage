/**
 * The editor decodes splat files in a worker of its own (decode.worker.ts):
 * installed as the runtime's default decoder, so every splat system made in
 * the editor (viewport, thumbnails, previews) uses it. Where the worker cannot
 * start, the runtime decodes on the main thread as before.
 */
import { setSplatDecoder, type SplatDecodeHooks, type SplatDecoder } from '@runtime/render/splats/system'
import { decodeSplat, type DecodedSplat } from '@runtime/render/splats/decode'

interface Waiting {
  resolve(d: DecodedSplat): void
  reject(e: Error): void
  hooks: SplatDecodeHooks
}

let worker: Worker | null = null
let nextId = 1
const waiting = new Map<number, Waiting>()

function start(): Worker | null {
  if (worker) return worker
  if (typeof Worker === 'undefined') return null
  try {
    worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module', name: 'splat-decode' })
  } catch {
    return null
  }
  worker.onmessage = (event: MessageEvent<{ id: number; progress?: number; coarse?: DecodedSplat; result?: DecodedSplat; error?: string }>) => {
    const m = event.data
    const job = waiting.get(m.id)
    if (!job) return
    if (m.progress !== undefined) job.hooks.onProgress(m.progress)
    else if (m.coarse) job.hooks.onCoarse(m.coarse)
    else {
      waiting.delete(m.id)
      if (m.result) job.resolve(m.result)
      else job.reject(new Error(m.error ?? 'The splat could not be read.'))
    }
  }
  worker.onerror = () => {
    for (const job of waiting.values()) job.reject(new Error('The splat reader stopped. Reopen the project to try again.'))
    waiting.clear()
    worker?.terminate()
    worker = null
    setSplatDecoder(null)
  }
  return worker
}

const workerDecoder: SplatDecoder = {
  decode(name, bytes, edits, hooks) {
    const w = start()
    if (!w) return Promise.resolve().then(async () => decodeSplat(bytes, name, { edits, onProgress: (f) => hooks.onProgress(f), onCoarse: hooks.onCoarse }))
    const id = nextId++
    return new Promise<DecodedSplat>((resolve, reject) => {
      waiting.set(id, { resolve, reject, hooks })
      // The bytes are copied (the caller may keep them); edits are plain JSON.
      w.postMessage({ id, name, bytes, edits })
    })
  },
}

let installed = false

export function installSplatDecoder(): void {
  if (installed) return
  installed = true
  if (typeof Worker === 'undefined') return
  setSplatDecoder(workerDecoder)
}
