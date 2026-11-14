/**
 * The editor's side of terrain.worker.ts. Generation gets a worker of its
 * own per job (Cancel terminates it); compressing tiles and base64 share one
 * long-lived worker, so saving never blocks typing or a brush stroke.
 * Where workers are unavailable (tests) or fail to start, the same work
 * runs in place.
 */
import { generateTerrain, type GenerateOptions, type GenerateProgress } from '@shared/terrain/generate'
import { TerrainData, type ScatterInstance, type TileKey } from '@shared/terrain/data'
import type { TerrainDoc } from '@shared/terrain/format'
import { wrapTile, type TilePayload } from '@shared/terrain/tiles'
import { bytesToBase64 } from '@shared/pixel/base64'
import type { TerrainWorkerRequest } from './terrain.worker'

type Reply = { id: number; type: 'progress'; fraction: number; stage: string } | { id: number; type: 'done'; result: unknown } | { id: number; type: 'error'; error: string }

type WorkerJob = TerrainWorkerRequest extends infer R ? (R extends unknown ? Omit<R, 'id'> : never) : never

let broken = typeof Worker === 'undefined'

function spawn(name: string): Worker | null {
  if (broken) return null
  try {
    return new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module', name })
  } catch {
    broken = true
    return null
  }
}

export class CancelledError extends Error {
  constructor() {
    super('Cancelled.')
  }
}

/** Runs one request on `worker`; rejects with 'worker-failed' when the worker cannot load. */
function run<T>(worker: Worker, request: WorkerJob, transfer: Transferable[] = [], onProgress?: GenerateProgress, signal?: AbortSignal): Promise<T> {
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => {
      worker.removeEventListener('message', onMessage)
      worker.removeEventListener('error', onError)
      signal?.removeEventListener('abort', onAbort)
    }
    const onMessage = (event: MessageEvent<Reply>) => {
      const reply = event.data
      if (reply.id !== id) return
      if (reply.type === 'progress') {
        onProgress?.(reply.fraction, reply.stage)
        return
      }
      cleanup()
      if (reply.type === 'done') resolve(reply.result as T)
      else reject(new Error(reply.error))
    }
    const onError = (event: ErrorEvent) => {
      event.preventDefault()
      cleanup()
      reject(new Error('worker-failed'))
    }
    const onAbort = () => {
      cleanup()
      reject(new CancelledError())
    }
    worker.addEventListener('message', onMessage)
    worker.addEventListener('error', onError)
    signal?.addEventListener('abort', onAbort)
    worker.postMessage({ ...request, id }, transfer)
  })
}
let nextId = 1

interface GeneratedParts {
  doc: TerrainDoc
  heights: Float32Array
  paint: Uint8Array
  cover: Uint8Array
  objects: [TileKey, ScatterInstance[]][]
}

/** Generates a starting point off the main thread. Abort `signal` to cancel (rejects with CancelledError). */
export async function generateTerrainAsync(options: GenerateOptions, onProgress?: GenerateProgress, signal?: AbortSignal): Promise<{ doc: TerrainDoc; data: TerrainData }> {
  if (signal?.aborted) throw new CancelledError()
  const worker = spawn('terrain-generate')
  if (worker) {
    try {
      const parts = await run<GeneratedParts>(worker, { type: 'generate', options }, [], onProgress, signal)
      const data = new TerrainData(parts.doc.size, parts.doc.resolution, parts)
      for (const [key, list] of parts.objects) data.objects.set(key, list)
      data.version++
      return { doc: parts.doc, data }
    } catch (error) {
      if (!(error instanceof Error && error.message === 'worker-failed')) throw error
      broken = true
    } finally {
      worker.terminate()
    }
  }
  // In place: the editor waits, but the result is the same.
  return generateTerrain(options, onProgress)
}

let io: Worker | null = null
function ioWorker(): Worker | null {
  if (!io) io = spawn('terrain-io')
  return io
}

async function onIo<T>(request: WorkerJob, transfer: Transferable[], inPlace: () => T): Promise<T> {
  const worker = ioWorker()
  if (worker) {
    try {
      return await run<T>(worker, request, transfer)
    } catch (error) {
      if (!(error instanceof Error && error.message === 'worker-failed')) throw error
      broken = true
      io = null
      worker.terminate()
    }
  }
  return inPlace()
}

/** Compresses tile payloads into tile files (payloads are copied, so a failed worker can still fall back). */
export function encodeTilesAsync(tiles: TilePayload[]): Promise<Uint8Array[]> {
  return onIo({ type: 'encode', tiles }, [], () => tiles.map((t) => wrapTile(t)))
}

/** Base64 of byte arrays, for the project file bridge (copied, not handed over: callers keep them). */
export function base64Async(bytes: Uint8Array[]): Promise<string[]> {
  return onIo({ type: 'base64', bytes }, [], () => bytes.map((b) => bytesToBase64(b)))
}
