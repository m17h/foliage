/**
 * Small animated previews of clips on a model (the motion browser's cards),
 * rendered off-screen by the shared model renderer (`ModelBaker`) one frame
 * per task so the editor stays responsive:
 *
 * - the first frame of every card asked for comes first (newest request
 *   first), so a page of cards shows a picture quickly; the other frames
 *   follow and the card starts moving when its clip is complete;
 * - finished previews are cached per model, model version, clip and size
 *   (a character's clips are drawn once), least recently used first out,
 *   within a memory budget, so scrolling back or opening the browser again
 *   draws at once.
 *
 * Each clip is framed by its own animated bounds (a jump is not cut off) and
 * seen three-quarter from the front.
 */
import { Box3 } from 'three'
import { fitCanvas, ModelBaker, resolveModelBuffers, type ModelTemplate } from '@runtime/render/models'

export const PREVIEW_FRAMES = 8
const FACING = 30
const PITCH = 12
/** Decoded preview frames kept (bytes): ~200 clips of 8 frames at 132 px, ~60 at 264 px. */
const CACHE_BYTES = 160 * 1024 * 1024

type Listener = (frames: readonly ImageBitmap[], done: boolean) => void

interface Job {
  template: ModelTemplate
  clip: string
  size: number
  frames: ImageBitmap[]
  /** Framing, worked out once per clip. */
  view: { duration: number; ppu: number; center: [number, number, number] } | null
  listeners: Set<Listener>
}

let baker: ModelBaker | null = null
let failed = false
/** Finished previews (null: the clip can't be shown), in least recently used order. */
const cache = new Map<string, ImageBitmap[] | null>()
let cachedBytes = 0
const jobs = new Map<string, Job>()
/** Keys still wanted, oldest first (the newest is served first). */
const wanted: string[] = []
let running = false

export function previewKey(model: string, version: number, clip: string, size: number): string {
  return `${model}|${version}|${clip}|${size}`
}

const bytesOf = (frames: readonly ImageBitmap[] | null) => (frames ?? []).reduce((n, f) => n + f.width * f.height * 4, 0)

/** A finished preview (touching it as recently used), null when the clip can't be shown, undefined when not made yet. */
export function cachedPreview(key: string): ImageBitmap[] | null | undefined {
  if (!cache.has(key)) return undefined
  const frames = cache.get(key)!
  cache.delete(key)
  cache.set(key, frames)
  return frames
}

function store(key: string, frames: ImageBitmap[] | null): void {
  cache.set(key, frames)
  cachedBytes += bytesOf(frames)
  for (const [oldest, old] of cache) {
    if (cachedBytes <= CACHE_BYTES || oldest === key) break
    cachedBytes -= bytesOf(old)
    for (const f of old ?? []) f.close()
    cache.delete(oldest)
  }
}

/**
 * Starts (or keeps) making the preview of `clip` (a name or `library#clip`
 * reference) on `template`. `listener` hears every new frame and the end;
 * the returned function stops listening and, when nobody else waits, lets
 * the work go (frames made so far are kept for the next request).
 */
export function watchPreview(key: string, template: ModelTemplate, clip: string, size: number, listener: Listener): () => void {
  const cached = cachedPreview(key)
  if (cached !== undefined) {
    listener(cached ?? [], true)
    return () => {}
  }
  let job = jobs.get(key)
  if (!job) {
    job = { template, clip, size, frames: [], view: null, listeners: new Set() }
    jobs.set(key, job)
  }
  job.listeners.add(listener)
  if (job.frames.length) listener(job.frames, false)
  const at = wanted.indexOf(key)
  if (at >= 0) wanted.splice(at, 1)
  wanted.push(key)
  void pump()
  return () => {
    job!.listeners.delete(listener)
    if (job!.listeners.size) return
    const i = wanted.indexOf(key)
    if (i >= 0) wanted.splice(i, 1)
    dropIdleJobs()
  }
}

/** Unfinished previews nobody waits for keep their frames for a while (scrolling back), the oldest go beyond this many. */
const IDLE_JOBS = 48

function dropIdleJobs(): void {
  const idle = [...jobs].filter(([key, j]) => !j.listeners.size && !wanted.includes(key))
  for (const [key, job] of idle.slice(0, Math.max(0, idle.length - IDLE_JOBS))) {
    for (const f of job.frames) f.close()
    jobs.delete(key)
  }
}

/** The next frame to make: a first frame for the newest card without one, else the next frame of the newest unfinished card. */
function nextKey(): string | null {
  for (let i = wanted.length - 1; i >= 0; i--) if (!jobs.get(wanted[i]!)?.frames.length) return wanted[i]!
  return wanted.length ? wanted[wanted.length - 1]! : null
}

async function pump(): Promise<void> {
  if (running) return
  running = true
  try {
    for (let key = nextKey(); key; key = nextKey()) {
      const job = jobs.get(key)
      if (!job) {
        wanted.splice(wanted.indexOf(key), 1)
        continue
      }
      let frame: ImageBitmap | null = null
      try {
        frame = await renderFrame(job, job.frames.length)
      } catch (error) {
        console.warn(`Preview of "${job.clip}" failed:`, error)
      }
      const done = !frame || job.frames.length + 1 >= PREVIEW_FRAMES
      if (frame) job.frames.push(frame)
      if (done) {
        const result = frame ? job.frames : null
        store(key, result)
        jobs.delete(key)
        const i = wanted.indexOf(key)
        if (i >= 0) wanted.splice(i, 1)
        for (const l of job.listeners) l(result ?? [], true)
      } else for (const l of job.listeners) l(job.frames, false)
      // Let input and painting in between frames.
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  } finally {
    running = false
  }
}

function getBaker(): ModelBaker | null {
  if (baker || failed) return baker
  try {
    baker = new ModelBaker()
  } catch {
    failed = true
  }
  return baker
}

async function renderFrame(job: Job, index: number): Promise<ImageBitmap | null> {
  const b = getBaker()
  if (!b) return null
  const { template, clip: clipName, size } = job
  if (!job.view) {
    const clip = template.clip(clipName, true)
    if (!clip) return null
    const box = template.animatedBounds([clipName], { samples: 6, inPlace: true }, new Box3())
    if (box.isEmpty()) return null
    const center: [number, number, number] = [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2]
    const local = {
      min: [box.min.x - center[0], box.min.y - center[1], box.min.z - center[2]] as [number, number, number],
      max: [box.max.x - center[0], box.max.y - center[1], box.max.z - center[2]] as [number, number, number],
    }
    const unit = fitCanvas(local, [FACING], PITCH, 100, 0)
    job.view = { duration: clip.duration, ppu: (size * 0.9 * 100) / Math.max(unit.width, unit.height, 1), center }
  }
  const { duration, ppu, center } = job.view
  const buffers = b.render(template, {
    clip: clipName,
    time: (duration * index) / PREVIEW_FRAMES,
    width: size,
    height: size,
    // Cards at 2x device pixels are sharp enough without supersampling.
    samples: size > 160 ? 1 : 2,
    passes: ['lit'],
    inPlace: true,
    placement: { anchor: 'file' },
    view: { facing: FACING, pitch: PITCH, pixelsPerUnit: ppu, pivot: [size / 2, size / 2], target: center },
  })
  const frame = resolveModelBuffers(buffers, { mode: 'average' })
  return createImageBitmap(new ImageData(new Uint8ClampedArray(frame.lit!.buffer as ArrayBuffer), size, size))
}
