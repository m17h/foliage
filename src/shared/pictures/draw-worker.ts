/**
 * Entry of the picture worker (`paint_pictures`): runs a project's draw script with the Canvas 2D API.
 * Bundled into `runtime.js` of its own sandbox page (main/pictures/draw-sandbox.ts); like the
 * other sandboxes' workers it first takes the network, storage and nested workers out of reach.
 */
import { placesOf } from './places'

interface Given { path: string; bytes: ArrayBuffer }
interface Job { draw: true; files: Given[]; base: string; seed: number; most: number; side: number }
interface Painted { path: string; width: number; height: number; bytes: Uint8Array }

declare const self: {
  __draw?: () => { default?: unknown } | undefined
  onmessage: ((event: { data: unknown }) => void) | null
  postMessage(message: unknown, transfer?: unknown[]): void
  fonts?: { add(font: FontFace): void }
} & Record<string, unknown>

const makeBitmap = globalThis.createImageBitmap.bind(globalThis)
const post = self.postMessage.bind(self)
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'indexedDB', 'caches', 'BroadcastChannel', 'Worker', 'SharedWorker', 'importScripts', 'navigator']) {
  try {
    Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false })
  } catch { /* the CSP and the session still block it */ }
}

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }

/** The same numbers every run, so a picture painted again is the same picture. */
function randomFrom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const said = (value: unknown): string => {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

async function run(job: Job): Promise<void> {
  const logs: string[] = []
  const log = (...values: unknown[]) => { if (logs.length < 200) logs.push(values.map(said).join(' ').slice(0, 1000)) }
  Object.assign(console, { log, info: log, warn: log, error: log })
  const files = new Map(job.files.map((f) => [f.path, f.bytes]))
  const kept = new Map<string, { path: string; canvas: OffscreenCanvas; quality?: number }>()
  const given = (path: string): ArrayBuffer => {
    for (const place of placesOf(String(path), job.base)) {
      const bytes = files.get(place)
      if (bytes) return bytes
    }
    throw Object.assign(new Error(`There is no "${path}" in the project. Paths count from the project's folder, e.g. paint.image("art/ref.png").`), { missing: String(path) })
  }
  let fonts = 0
  const paint = {
    canvas(width: number, height = width): OffscreenCanvas {
      const [w, h] = [Math.round(width), Math.round(height)]
      if (!(w >= 1 && h >= 1 && w <= job.side && h <= job.side)) throw new Error(`A canvas is 1 to ${job.side} pixels a side, not ${width} × ${height}.`)
      return new OffscreenCanvas(w, h)
    },
    save(path: string, canvas: OffscreenCanvas, options?: { quality?: number }): void {
      if (!(canvas instanceof OffscreenCanvas)) throw new Error('paint.save(path, canvas): the second one is a canvas from paint.canvas(w, h).')
      const name = String(path)
      if (!TYPES[name.split('.').at(-1)!.toLowerCase()]) throw new Error(`"${name}": a picture ends in .png, .webp or .jpg.`)
      if (!kept.has(name) && kept.size >= job.most) throw new Error(`One script saves at most ${job.most} pictures. Use a second script.`)
      // A copy: the canvas may be painted on further for the next picture.
      const copy = new OffscreenCanvas(canvas.width, canvas.height)
      copy.getContext('2d')!.drawImage(canvas, 0, 0)
      kept.set(name, { path: name, canvas: copy, ...(typeof options?.quality === 'number' ? { quality: options.quality } : {}) })
    },
    image: async (path: string): Promise<ImageBitmap> => makeBitmap(new Blob([given(path)])),
    async font(path: string): Promise<string> {
      const face = new FontFace(`font${++fonts}`, given(path))
      await face.load()
      self.fonts!.add(face)
      return face.family
    },
    random: randomFrom(job.seed),
    log,
  }
  const main = self.__draw?.()?.default
  if (typeof main !== 'function') throw new Error('The script has no default function. Write: export default async function (paint) { … }')
  await (main as (p: typeof paint) => unknown)(paint)
  if (!kept.size) throw new Error('The script saved no picture. End with paint.save("name.png", canvas).')
  const pictures: Painted[] = []
  for (const { path, canvas, quality } of kept.values()) {
    const blob = await canvas.convertToBlob({ type: TYPES[path.split('.').at(-1)!.toLowerCase()]!, ...(quality === undefined ? {} : { quality }) })
    pictures.push({ path, width: canvas.width, height: canvas.height, bytes: new Uint8Array(await blob.arrayBuffer()) })
  }
  const sheet = await sheetOf([...kept.values()].map((k) => k.canvas), [...kept.keys()])
  post({ ok: true, pictures, sheet, logs }, [...pictures.map((p) => p.bytes.buffer), sheet.buffer])
}

/** Every picture in one, on a checkered ground where it is see-through, for the agent and the chat. */
async function sheetOf(canvases: readonly OffscreenCanvas[], names: readonly string[]): Promise<Uint8Array<ArrayBuffer>> {
  const shown = canvases.slice(0, 16)
  const columns = Math.ceil(Math.sqrt(shown.length))
  const cell = Math.floor(1400 / columns)
  const label = shown.length > 1 ? 18 : 0
  const scale = (c: OffscreenCanvas) => {
    const fit = Math.min(cell / c.width, (shown.length > 1 ? cell : 1400) / c.height)
    // Small pictures grow by whole steps, so their pixels stay clear.
    return fit >= 2 ? Math.min(8, Math.floor(fit)) : Math.min(1, fit)
  }
  const rows: OffscreenCanvas[][] = []
  for (let i = 0; i < shown.length; i += columns) rows.push(shown.slice(i, i + columns))
  const heights = rows.map((row) => Math.max(...row.map((c) => Math.ceil(c.height * scale(c)))) + label)
  const width = Math.max(...rows.map((row) => (columns === 1 ? Math.ceil(row[0]!.width * scale(row[0]!)) : row.length * cell)))
  const out = new OffscreenCanvas(Math.max(1, width), heights.reduce((a, b) => a + b, 0))
  const g = out.getContext('2d')!
  g.fillStyle = '#2a2c30'
  g.fillRect(0, 0, out.width, out.height)
  let y = 0
  let index = 0
  for (const [r, row] of rows.entries()) {
    for (const [x, c] of row.entries()) {
      const s = scale(c)
      const [w, h, left] = [c.width * s, c.height * s, x * cell]
      for (let cy = 0; cy < h; cy += 12) for (let cx = 0; cx < w; cx += 12) {
        g.fillStyle = (cx / 12 + cy / 12) % 2 ? '#6d7178' : '#5c6067'
        g.fillRect(left + cx, y + cy, Math.min(12, w - cx), Math.min(12, h - cy))
      }
      g.imageSmoothingEnabled = s < 1
      g.imageSmoothingQuality = 'high'
      g.drawImage(c, left, y, w, h)
      if (label) {
        g.fillStyle = '#fff'
        g.font = '12px sans-serif'
        g.fillText(names[index]!.split('/').at(-1)!, left + 4, y + heights[r]! - 5, cell - 8)
      }
      index++
    }
    y += heights[r]!
  }
  return new Uint8Array(await (await out.convertToBlob({ type: 'image/png' })).arrayBuffer())
}

let started = false
self.onmessage = (event) => {
  const job = event.data as Job | null
  if (started || !job?.draw) return
  started = true
  run(job).catch((reason: unknown) => {
    const error = reason instanceof Error ? reason : new Error(String(reason))
    const at = [...String(error.stack ?? '').matchAll(/:(\d+):(\d+)\)?$/gm)].map((m) => ({ line: Number(m[1]), column: Number(m[2]) }))
    const { missing } = error as { missing?: string }
    post({ ok: false, error: error.message || String(reason), at, ...(missing ? { missing } : {}) })
  })
}
