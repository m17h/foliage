/** Finds the separate things in a one-mesh model away from the editor's main thread (world/split-pieces.ts). */
import { splitLooseGlb } from '@shared/model-split/split-glb'
import { loosePieces } from '@shared/model-split/pieces'
import type { PiecesJob, PiecesReply } from './split-pieces'

self.onmessage = (event: MessageEvent<{ id: number; job: PiecesJob }>) => {
  const { id, job } = event.data
  let reply: PiecesReply
  try {
    reply = job.kind === 'split'
      ? { ok: true, split: splitLooseGlb(job.bytes, job.part) }
      : { ok: true, pieces: loosePieces(job.vertices, job.indices, { samples: 60_000 }).map(({ min, max, ground, alike }) => ({ min, max, ground, alike })) }
  } catch (error) {
    reply = { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  ;(self as unknown as { postMessage(message: unknown): void }).postMessage({ id, reply })
}
