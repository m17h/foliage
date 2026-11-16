/// <reference lib="webworker" />
/**
 * Fuses captured views into a splat file off the editor's thread
 * (@shared/splat/from-mesh), then writes it (@shared/splat/io).
 */
import { fuseViews, spacingForBudget, type CaptureView } from '@shared/splat/from-mesh'
import { writeSplat } from '@shared/splat/io'
import { cloudBounds } from '@shared/splat/data'

export interface FuseJob {
  id: number
  views: CaptureView[]
  budget: number
  viewDependent: boolean
  bounds: { min: [number, number, number]; max: [number, number, number] }
  origin: [number, number, number]
  format: 'spz' | 'ply'
}

export interface FuseReply {
  id: number
  progress?: number
  done?: { bytes: Uint8Array; count: number; spacing: number; points: number; bounds: { min: number[]; max: number[] }; ms: number }
  error?: string
}

self.onmessage = (event: MessageEvent<FuseJob>) => {
  const job = event.data
  const started = performance.now()
  try {
    const spacing = spacingForBudget(job.views, job.budget, job.bounds)
    const { cloud, stats } = fuseViews(job.views, {
      spacing,
      bounds: job.bounds,
      origin: job.origin,
      viewDependent: job.viewDependent,
      maxSplats: Math.round(job.budget * 1.25),
      onProgress: (f) => (self as unknown as Worker).postMessage({ id: job.id, progress: f } satisfies FuseReply),
    })
    if (!cloud.count) throw new Error('Nothing to make a splat from: the cameras saw no surfaces.')
    const bytes = writeSplat(cloud, job.format)
    const b = cloudBounds(cloud)
    ;(self as unknown as Worker).postMessage({ id: job.id, done: { bytes, count: cloud.count, spacing, points: stats.points, bounds: b, ms: performance.now() - started } } satisfies FuseReply, [bytes.buffer])
  } catch (error) {
    ;(self as unknown as Worker).postMessage({ id: job.id, error: error instanceof Error ? error.message : String(error) } satisfies FuseReply)
  }
}
