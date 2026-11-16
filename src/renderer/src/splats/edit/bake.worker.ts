/**
 * Saving splats as new files, off the main thread: "Save as new file" bakes
 * a splat's edits into a file of its own (the original stays as it was);
 * "Merge" puts several splats into one file, each moved by its matrix into
 * the first one's frame (their edits applied first). Writes SPZ (small).
 */
import { readSplatAsync, writeSplat } from '@shared/splat/io'
import { browserImageDecoder } from '@runtime/render/splats/image-decoder'
import { applyEdits, parseEdits } from '@shared/splat/edit-ops'
import { concatClouds, transformCloud, type SplatCloud } from '@shared/splat/data'

export interface BakeSource {
  file: string
  url: string
  editsUrl: string | null
  /** This splat's file frame -> the result's file frame (column-major); omitted = the same frame. */
  matrix?: number[]
}

export interface BakeJob {
  id: number
  sources: BakeSource[]
}

export type BakeReply = { id: number; type: 'progress'; stage: string } | { id: number; type: 'done'; bytes: Uint8Array; count: number } | { id: number; type: 'error'; error: string }

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  try {
    const r = await fetch(url, { cache: 'no-store' })
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null
  } catch {
    return null
  }
}

export async function runBake(job: BakeJob, post: (r: BakeReply) => void): Promise<void> {
  try {
    const clouds: SplatCloud[] = []
    for (const s of job.sources) {
      post({ id: job.id, type: 'progress', stage: `Reading ${s.file}` })
      const bytes = await fetchBytes(s.url)
      if (!bytes) throw new Error(`${s.file} could not be read.`)
      let cloud = (await readSplatAsync(bytes, s.file, { decodeImage: browserImageDecoder })).cloud
      if (s.editsUrl) {
        const text = await fetchBytes(s.editsUrl)
        if (text) {
          const parsed = parseEdits(new TextDecoder().decode(text))
          if ('error' in parsed) throw new Error(parsed.error)
          cloud = applyEdits(cloud, parsed.edits)
        }
      }
      if (s.matrix) cloud = transformCloud(cloud, s.matrix)
      clouds.push(cloud)
    }
    post({ id: job.id, type: 'progress', stage: 'Writing the file' })
    const cloud = clouds.length === 1 ? clouds[0]! : concatClouds(clouds)
    post({ id: job.id, type: 'done', bytes: writeSplat(cloud, 'spz'), count: cloud.count })
  } catch (e) {
    post({ id: job.id, type: 'error', error: (e as Error).message })
  }
}

const scope = globalThis as unknown as { onmessage: ((e: MessageEvent<BakeJob>) => void) | null; postMessage(m: unknown, transfer?: Transferable[]): void }
if (typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined') {
  scope.onmessage = (event) => {
    void runBake(event.data, (r) => (r.type === 'done' ? scope.postMessage(r, [r.bytes.buffer as ArrayBuffer]) : scope.postMessage(r)))
  }
}
