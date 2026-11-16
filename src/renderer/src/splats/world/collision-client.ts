/**
 * The editor's side of collision.worker.ts: one worker per build (Cancel
 * terminates it). Where workers cannot start, the build runs in place.
 */
import type { CollisionJob, CollisionReply } from './collision.worker'

export type CollisionBuildResult = Extract<CollisionReply, { type: 'done' }>

let nextId = 1

export class BuildCancelledError extends Error {
  constructor() {
    super('Cancelled.')
  }
}

export function runCollisionBuild(
  job: Omit<CollisionJob, 'id' | 'type'>,
  onProgress: (stage: string, fraction: number) => void,
  signal?: AbortSignal,
): Promise<CollisionBuildResult> {
  const id = nextId++
  const full: CollisionJob = { ...job, id, type: 'build' }
  return new Promise((resolve, reject) => {
    const handle = (reply: CollisionReply) => {
      if (reply.id !== id) return
      if (reply.type === 'progress') onProgress(reply.stage, reply.fraction)
      else if (reply.type === 'done') {
        cleanup()
        resolve(reply)
      } else {
        cleanup()
        reject(new Error(reply.error))
      }
    }
    let worker: Worker | null = null
    const cleanup = () => {
      worker?.terminate()
      worker = null
      signal?.removeEventListener('abort', abort)
    }
    const abort = () => {
      cleanup()
      reject(new BuildCancelledError())
    }
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort)
    try {
      worker = new Worker(new URL('./collision.worker.ts', import.meta.url), { type: 'module', name: 'splat-collision' })
      worker.onmessage = (e: MessageEvent<CollisionReply>) => handle(e.data)
      worker.onerror = (e) => {
        e.preventDefault()
        // Could not start: run in place.
        cleanup()
        void import('./collision.worker').then((m) => m.runCollisionJob(full, handle))
      }
      worker.postMessage(full)
    } catch {
      void import('./collision.worker').then((m) => m.runCollisionJob(full, handle))
    }
  })
}
