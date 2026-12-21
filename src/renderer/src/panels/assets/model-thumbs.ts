/**
 * Rendered thumbnails of 3D models for the editor (Assets tiles, pickers,
 * the inspector preview). One off-screen renderer (the shared model renderer,
 * `ModelBaker`) draws them in the engine's own look, ONE AT A TIME between
 * frames, newest request first, so scrolling a folder of models stays
 * smooth. Results are kept per (file, version, size) in a bounded cache;
 * a model that reloads (its file or a texture changed) gets a new version.
 *
 * Pose: an animation whose name contains "idle" (else the first animation)
 * at its first frame, since the rest pose of many characters is a T-pose.
 * View: three-quarter front-right, slightly from above.
 */
import { fitCanvas, ModelBaker, resolveModelBuffers, type ModelTemplate } from '@runtime/render/models'
import { editorModelAssets } from '@/lib/model-assets'

const FACING = 35
const PITCH = 16
/** Supersampling: thumbnails are smooth (box filter), not pixel art. */
const SAMPLES = 2
const CACHE_MAX = 400

let baker: ModelBaker | null = null
let bakerFailed = false
const cache = new Map<string, ImageBitmap | null>()
const waiting = new Map<string, { resolve: (bitmap: ImageBitmap | null) => void; promise: Promise<ImageBitmap | null>; path: string; size: number }>()
const order: string[] = []
let running = false

const PART = '\n'

/** What to ask a thumbnail of: a model file, or one part of it (`model.part`). */
export const thumbPath = (file: string, part?: string): string => (part ? `${file}${PART}${part}` : file)
export const thumbFile = (path: string): string => path.split(PART)[0]!

const keyOf = (path: string, version: number, size: number) => `${path}|${version}|${size}`

/** A finished thumbnail (undefined while not rendered, null when it could not be). */
export function cachedModelThumb(path: string, version: number, size: number): ImageBitmap | null | undefined {
  return cache.get(keyOf(path, version, size))
}

/** Requests a thumbnail of `size` x `size` device pixels. Resolves once it is rendered (null for broken models). */
export function requestModelThumb(path: string, version: number, size: number): Promise<ImageBitmap | null> {
  const key = keyOf(path, version, size)
  if (cache.has(key)) return Promise.resolve(cache.get(key)!)
  let entry = waiting.get(key)
  if (!entry) {
    let resolve!: (bitmap: ImageBitmap | null) => void
    const promise = new Promise<ImageBitmap | null>((r) => (resolve = r))
    entry = { resolve, promise, path, size }
    waiting.set(key, entry)
  }
  // Newest first: what was just scrolled into view.
  const at = order.indexOf(key)
  if (at >= 0) order.splice(at, 1)
  order.push(key)
  void pump()
  return entry.promise
}

/** Drops a request that is no longer shown (a tile scrolled away). */
export function cancelModelThumb(path: string, version: number, size: number): void {
  const key = keyOf(path, version, size)
  const at = order.indexOf(key)
  if (at >= 0) order.splice(at, 1)
}

async function pump(): Promise<void> {
  if (running) return
  running = true
  try {
    while (order.length) {
      const key = order.pop()!
      const entry = waiting.get(key)
      if (!entry) continue
      const [file, part = ''] = entry.path.split(PART)
      const asset = editorModelAssets().get(file!)
      await editorModelAssets().whenSettled([file!])
      let bitmap: ImageBitmap | null = null
      const template = asset.data?.part(part)
      if (template) {
        try {
          bitmap = await renderThumb(template, entry.size)
        } catch (error) {
          console.warn(`Model thumbnail of "${entry.path}" failed:`, error)
        }
      }
      // Cached under the version the model has now (it may have reloaded meanwhile).
      store(keyOf(entry.path, asset.version, entry.size), bitmap)
      store(key, bitmap)
      waiting.delete(key)
      entry.resolve(bitmap)
      // Give the page a frame before the next one.
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  } finally {
    running = false
  }
}

function store(key: string, bitmap: ImageBitmap | null): void {
  cache.set(key, bitmap)
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) {
      cache.get(oldest)?.close()
      cache.delete(oldest)
    }
  }
}

function getBaker(): ModelBaker | null {
  if (baker || bakerFailed) return baker
  try {
    baker = new ModelBaker()
  } catch (error) {
    bakerFailed = true
    console.warn('Model thumbnails are unavailable (no WebGL):', error)
  }
  return baker
}

function thumbClip(template: ModelTemplate): string | null {
  const clips = template.clipInfo
  return (clips.find((c) => /idle/i.test(c.name)) ?? clips[0])?.name ?? null
}

async function renderThumb(template: ModelTemplate, size: number): Promise<ImageBitmap | null> {
  const b = getBaker()
  if (!b) return null
  const box = template.bounds
  if (box.isEmpty()) return null
  // Fit the model (centered on its bounds) at the thumbnail's view, with a margin.
  const center: [number, number, number] = [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2]
  const local = {
    min: [box.min.x - center[0], box.min.y - center[1], box.min.z - center[2]] as [number, number, number],
    max: [box.max.x - center[0], box.max.y - center[1], box.max.z - center[2]] as [number, number, number],
  }
  const unit = fitCanvas(local, [FACING], PITCH, 100, 0)
  const ppu = (size * 0.86 * 100) / Math.max(unit.width, unit.height, 1)
  const clip = thumbClip(template)
  const buffers = b.render(template, {
    clip,
    time: 0,
    width: size,
    height: size,
    samples: SAMPLES,
    passes: ['lit'],
    placement: { anchor: 'center' },
    view: { facing: FACING, pitch: PITCH, pixelsPerUnit: ppu, pivot: [size / 2, size / 2], target: [0, 0, 0] },
  })
  const frame = resolveModelBuffers(buffers, { mode: 'average' })
  const data = new ImageData(new Uint8ClampedArray(frame.lit!.buffer as ArrayBuffer), size, size)
  return createImageBitmap(data)
}
