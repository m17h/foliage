/**
 * Builds a splat's collision off the main thread: reads the splat file and
 * its edits through their project URLs, applies the edits, runs the
 * collision pipeline (shared/splat/collision) and sends back the two files'
 * contents. Progress goes out as it runs; Cancel terminates the worker.
 */
import { readSplatAsync } from '@shared/splat/io'
import { browserImageDecoder } from '@runtime/render/splats/image-decoder'
import { applyEdits, editsKey, parseEdits } from '@shared/splat/edit-ops'
import { makeCollisionFiles } from '@shared/splat/collision/make'
import { serializeCollisionFile, type CollisionSettingsFile } from '@shared/splat/collision/format'
import { readGlbTriangles } from '@shared/splat/collision/glb'

export interface CollisionJob {
  id: number
  type: 'build'
  /** Project-relative path (named in errors). */
  file: string
  url: string
  editsUrl: string | null
  /** The splat's own collider (`<name>.collider.glb`), when it may have one. */
  colliderUrl?: string | null
  fix: number[]
  settings: CollisionSettingsFile
  binName: string
}

export type CollisionReply =
  | { id: number; type: 'progress'; stage: string; fraction: number }
  | { id: number; type: 'done'; json: string; bin: Uint8Array; stats: Record<string, unknown>; editsKey: string }
  | { id: number; type: 'error'; error: string }

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  try {
    const r = await fetch(url, { cache: 'no-store' })
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null
  } catch {
    return null
  }
}

/** The whole job (also run in place when workers are unavailable). */
export async function runCollisionJob(job: CollisionJob, post: (reply: CollisionReply) => void): Promise<void> {
  try {
    post({ id: job.id, type: 'progress', stage: 'Reading the splat', fraction: 0 })
    const bytes = await fetchBytes(job.url)
    if (!bytes) throw new Error(`${job.file} could not be read.`)
    let cloud = (await readSplatAsync(bytes, job.file, { decodeImage: browserImageDecoder })).cloud
    let key = 'none'
    if (job.editsUrl) {
      const text = await fetchBytes(job.editsUrl)
      if (text) {
        const parsed = parseEdits(new TextDecoder().decode(text))
        if ('error' in parsed) throw new Error(parsed.error)
        post({ id: job.id, type: 'progress', stage: 'Applying the edits', fraction: 0 })
        cloud = applyEdits(cloud, parsed.edits)
        key = editsKey(parsed.edits)
      }
    }
    let collider: { positions: Float32Array; indices: Uint32Array } | null = null
    if (job.colliderUrl && job.settings.useCollider !== false) {
      const glb = await fetchBytes(job.colliderUrl)
      if (glb) collider = readGlbTriangles(glb)
    }
    const made = makeCollisionFiles(cloud, {
      collider,
      fix: job.fix,
      settings: job.settings,
      editsKey: key,
      binName: job.binName,
      onProgress: (stage, fraction) => post({ id: job.id, type: 'progress', stage, fraction }),
    })
    post({ id: job.id, type: 'done', json: serializeCollisionFile(made.json), bin: made.bin, stats: made.json.stats ?? {}, editsKey: key })
  } catch (e) {
    post({ id: job.id, type: 'error', error: (e as Error).message })
  }
}

// In a worker: answer messages.
const scope = globalThis as unknown as { onmessage: ((e: MessageEvent<CollisionJob>) => void) | null; postMessage(m: unknown, transfer?: Transferable[]): void; document?: unknown }
if (typeof scope.document === 'undefined' && typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined') {
  scope.onmessage = (event) => {
    void runCollisionJob(event.data, (reply) => {
      if (reply.type === 'done') scope.postMessage(reply, [reply.bin.buffer as ArrayBuffer])
      else scope.postMessage(reply)
    })
  }
}
