/**
 * Pixel exports off the main thread: `buildExportAsync` runs `buildExport`
 * in a dedicated worker (PNG encoding of a large sheet and its normal map
 * takes hundreds of milliseconds). Where workers are unavailable (tests) or
 * the worker fails to start, it falls back to building in place.
 */
import { buildExport, type PixelExportFiles } from '@shared/pixel/compose'
import type { PixelDoc } from '@shared/pixel/format'

let worker: Worker | null = null
let broken = false
let nextId = 1
const pending = new Map<number, { resolve: (f: PixelExportFiles) => void; reject: (e: Error) => void }>()

function getWorker(): Worker | null {
  if (broken || typeof Worker === 'undefined') return null
  if (worker) return worker
  try {
    worker = new Worker(new URL('./pixel-export.worker.ts', import.meta.url), { type: 'module', name: 'pixel-export' })
    worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; files?: PixelExportFiles; error?: string }>) => {
      const job = pending.get(event.data.id)
      if (!job) return
      pending.delete(event.data.id)
      if (event.data.ok) job.resolve(event.data.files!)
      else job.reject(new Error(event.data.error ?? 'Export failed.'))
    }
    worker.onerror = () => {
      // A worker that cannot load: build in place from now on, and retry what was waiting.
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

/** Last measured export times (ms), for diagnostics. */
export const pixelExportTimings: { path: string; ms: number; where: 'worker' | 'main' }[] = []

export async function buildExportAsync(doc: PixelDoc, path: string): Promise<PixelExportFiles> {
  const start = performance.now()
  const w = getWorker()
  const note = (where: 'worker' | 'main') => {
    pixelExportTimings.push({ path, ms: Math.round(performance.now() - start), where })
    if (pixelExportTimings.length > 50) pixelExportTimings.shift()
  }
  if (!w) {
    const files = buildExport(doc, path)
    note('main')
    return files
  }
  const id = nextId++
  try {
    const files = await new Promise<PixelExportFiles>((resolve, reject) => {
      pending.set(id, { resolve, reject })
      w.postMessage({ id, doc, path })
    })
    note('worker')
    return files
  } catch (err) {
    if (err instanceof Error && err.message === 'retry-in-place') {
      const files = buildExport(doc, path)
      note('main')
      return files
    }
    throw err
  }
}
