/**
 * Long splat jobs (training from photos on this computer, a world from a
 * prompt with an outside service): one at a time per kind, run in the main
 * process (src/main/splat), followed by the editor (progress, preview
 * pictures, cancel) and by the AI (`make_splat` with `job`).
 */
import { z } from 'zod'

export const SPLAT_JOB_KINDS = ['photos', 'prompt'] as const
export type SplatJobKind = (typeof SPLAT_JOB_KINDS)[number]
export type SplatJobQuality = 'quick' | 'good' | 'best'

export type SplatJobState = 'preparing' | 'finding-cameras' | 'training' | 'generating' | 'downloading' | 'placing' | 'done' | 'failed' | 'cancelled' | 'waiting-for-ok'

export interface SplatJobStatus {
  id: string
  /** refine: "Turn into a splat" at Good / Best, trained from the editor's own views. */
  kind: SplatJobKind | 'refine'
  state: SplatJobState
  /** What is happening, in a few plain words ("Training: step 4,000 of 12,000"). */
  step: string
  /** 0..1 when known. */
  progress: number | null
  startedAt: number
  /** Seconds left, estimated; null when unknown. */
  secondsLeft: number | null
  /** The name the result gets. */
  name: string
  /** The latest preview picture (a PNG data URL) while training, if any. */
  preview: string | null
  /** When done: the splat file, its collider (if any) and the placed object. */
  result: {
    file: string
    collider: string | null
    entity: string | null
    count: number | null
    /** Photos: how the capture came out (poor: many needles, or much seen by fewer than 3 photos). */
    quality?: { poor: boolean; needleShare: number; fewViewShare: number; removed: number } | null
  } | null
  /** Plain sentence when failed. */
  error: string | null
  /** The program or service doing it ("Brush 0.3.0", "World Labs Marble"). */
  by: string
  /** Lines of the tool's output kept for when something goes wrong (never the user's key). */
  log: string[]
}

export const splatJobSchemas = {
  'splat.job.start': z.strictObject({
    kind: z.enum(SPLAT_JOB_KINDS),
    /** photos: a folder of photos, a video file, or a folder with camera data (COLMAP / transforms.json); absolute or project-relative. */
    source: z.string().min(1).max(2000).optional(),
    /** prompt: what the world shows. */
    prompt: z.string().min(1).max(2000).optional(),
    /** prompt: images (project-relative or absolute), with an optional direction each (degrees, 0 front, 90 right). */
    images: z.array(z.strictObject({ path: z.string().min(1).max(2000), azimuth: z.number().min(0).max(360).optional() })).max(8).optional(),
    /** prompt: the one image is a 360° panorama. */
    panorama: z.boolean().optional(),
    quality: z.enum(['quick', 'good', 'best']).optional(),
    name: z.string().min(1).max(80).optional(),
    /** Confirmed by the user (cost shown); the AI's calls ask through the consent card instead. */
    confirmed: z.boolean().optional(),
  }),
  'splat.job.status': z.strictObject({ job: z.string().min(1).max(100).optional() }),
  'splat.job.cancel': z.strictObject({ job: z.string().min(1).max(100) }),
}

export interface SplatJobRpcMethods {
  'splat.job.start': { params: z.infer<(typeof splatJobSchemas)['splat.job.start']>; result: SplatJobStatus }
  'splat.job.status': { params: z.infer<(typeof splatJobSchemas)['splat.job.status']>; result: { jobs: SplatJobStatus[] } }
  'splat.job.cancel': { params: z.infer<(typeof splatJobSchemas)['splat.job.cancel']>; result: SplatJobStatus }
}

/** Engine methods the main process answers. */
export const SPLAT_JOB_METHODS = ['splat.job.start', 'splat.job.status', 'splat.job.cancel'] as const

/** Steps per quality for a trainer, and what a person is told about time. */
export const TRAIN_QUALITY: Record<SplatJobQuality, { steps: number; maxSplats: number; maxResolution: number; shDegree: number; label: string; minutes: [number, number] }> = {
  quick: { steps: 7000, maxSplats: 1_000_000, maxResolution: 1280, shDegree: 1, label: 'Quick', minutes: [4, 12] },
  good: { steps: 20000, maxSplats: 3_000_000, maxResolution: 1600, shDegree: 3, label: 'Good', minutes: [12, 35] },
  best: { steps: 40000, maxSplats: 6_000_000, maxResolution: 1920, shDegree: 3, label: 'Best', minutes: [30, 90] },
}

/** Plain time range, e.g. "about 12 to 35 minutes". */
export function minutesText([a, b]: [number, number]): string {
  return `about ${a} to ${b} minutes`
}

export type SplatJobStartParams = z.infer<(typeof splatJobSchemas)['splat.job.start']>

/** What a "Splat from photos" source holds. */
export interface SplatSourceInfo {
  path: string
  kind: 'photos' | 'video' | 'camera-data'
  /** Photos found (folders), 0 for a video. */
  photos: number
  /** COLMAP (sparse/0) or Nerfstudio (transforms.json) camera data next to the photos. */
  cameraData: 'colmap' | 'nerfstudio' | null
  /** Seconds of video, when known. */
  videoSeconds: number | null
  /** Plain advice ("Fewer than 20 photos: take more, going around the subject"). */
  advice: string[]
}

/** "Turn into a splat" at Good / Best, sent by the editor to the trainer. */
export interface SplatRefineParams {
  name: string
  quality: 'good' | 'best'
  /** Pixels per side of every view. */
  size: number
  /** Vertical field of view of every view, degrees. */
  fov: number
  /** PNG pictures (transparent where nothing is) and their cameras (three.js matrixWorld). */
  frames: { png: Uint8Array; cameraMatrix: number[]; fov?: number }[]
  /** The direct result as a PLY: the trainer's starting splats. */
  init: Uint8Array
  /** Its spacing (m): the trained result is pruned to within two of these of its surfaces. */
  spacing?: number
}

/** A tool Foliage manages, for the editor (Settings, "Splat from photos…"). */
export interface ManagedToolInfo {
  id: 'brush' | 'colmap'
  name: string
  version: string
  licence: string
  licenceUrl: string
  source: string
  /** Download size for this computer, bytes; null when there is no release for it. */
  downloadBytes: number | null
  installed: boolean
  /** Disk use when installed. */
  bytes: number | null
  /** An installation of the user's own is used (managed copy not needed). */
  ownInstall: string | null
  note: string | null
  /** It can run now (Foliage's copy or the user's own, and not paused in Settings). */
  ready: boolean
}
