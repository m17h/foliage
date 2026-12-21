/** Runs the piece finder (shared/model-split) in a worker: a big level takes a second or two. */
import type { LoosePiece } from '@shared/model-split/pieces'
import type { SplitGlb } from '@shared/model-split/split-glb'

export type PiecesJob = { kind: 'split'; bytes: Uint8Array; part: string } | { kind: 'count'; vertices: Float32Array; indices: Uint32Array }
export type FoundPiece = Omit<LoosePiece, 'triangles'>
export type PiecesReply = { ok: true; split?: SplitGlb | null; pieces?: FoundPiece[] } | { ok: false; error: string }

let worker: Worker | null = null
let next = 1
const waiting = new Map<number, (reply: PiecesReply) => void>()

function run(job: PiecesJob): Promise<PiecesReply> {
  return new Promise((resolve) => {
    if (!worker) {
      worker = new Worker(new URL('./split.worker.ts', import.meta.url), { type: 'module', name: 'model-pieces' })
      worker.onmessage = (event: MessageEvent<{ id: number; reply: PiecesReply }>) => {
        waiting.get(event.data.id)?.(event.data.reply)
        waiting.delete(event.data.id)
      }
      worker.onerror = () => {
        worker?.terminate()
        worker = null
        for (const done of waiting.values()) done({ ok: false, error: 'the piece finder did not start' })
        waiting.clear()
      }
    }
    const id = next++
    waiting.set(id, resolve)
    worker.postMessage({ id, job })
  })
}

/** A one-mesh .glb written again as separate parts (null: everything in it touches). Throws a plain reason. */
export async function splitLooseModel(bytes: Uint8Array, part: string): Promise<SplitGlb | null> {
  const reply = await run({ kind: 'split', bytes, part })
  if (!reply.ok) throw new Error(reply.error)
  return reply.split ?? null
}

/** The separate things in a shape, quickly (fewer points looked at). */
export async function countPieces(vertices: Float32Array, indices: Uint32Array): Promise<FoundPiece[]> {
  const reply = await run({ kind: 'count', vertices, indices })
  return reply.ok ? (reply.pieces ?? []) : []
}
