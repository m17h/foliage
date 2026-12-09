/**
 * Flattening documents into RGBA and building their export: the sprite sheet
 * image, its `*.sprite.json` (frames, animations, pivot, pixels per unit,
 * `pixel` filter) and the optional normal map. Deterministic, so an export
 * can be compared with what is on disk byte for byte.
 */
import { SPRITE_FORMAT, SPRITE_VERSION, type SpriteSheet } from '../sprite'
import { paletteLut, type BlendMode, type PixelDoc, type PixelLayer } from './format'
import { normalMap } from './normal'
import { sheetDirections } from './directions'
import { encodePng, type RgbaImage } from './png'
import { toHex } from './color'
import { MAX_CYCLES, type ColorCycle } from '../color-cycle'

export type Rgba8 = RgbaImage & { data: Uint8ClampedArray }

export function newImage(width: number, height: number): Rgba8 {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) }
}

/** Tags that keep a layer out of exports (it still shows in the editor and previews). */
export const NO_EXPORT_TAGS = ['reference', 'noexport', 'guide']

export function isExportedLayer(layer: PixelLayer): boolean {
  return layer.visible && !layer.tags.some((t) => NO_EXPORT_TAGS.includes(t))
}

function blendChannel(mode: BlendMode, b: number, s: number): number {
  switch (mode) {
    case 'multiply': return (b * s) / 255
    case 'screen': return 255 - ((255 - b) * (255 - s)) / 255
    case 'add': return Math.min(255, b + s)
    case 'overlay': return b < 128 ? (2 * b * s) / 255 : 255 - (2 * (255 - b) * (255 - s)) / 255
    default: return s
  }
}

/** Composites one cel over `out` (straight alpha), at an offset. */
export function compositeCel(out: Rgba8, cel: Uint8Array, celWidth: number, celHeight: number, lut: Uint32Array, opacity = 1, blend: BlendMode = 'normal', ox = 0, oy = 0, tint?: [number, number, number, number]): void {
  const d = out.data
  for (let y = 0; y < celHeight; y++) {
    const ty = y + oy
    if (ty < 0 || ty >= out.height) continue
    for (let x = 0; x < celWidth; x++) {
      const v = cel[y * celWidth + x]!
      if (!v) continue
      const tx = x + ox
      if (tx < 0 || tx >= out.width) continue
      const c = lut[v]!
      let sr = c >>> 24
      let sg = (c >>> 16) & 255
      let sb = (c >>> 8) & 255
      let sa = ((c & 255) / 255) * opacity
      if (tint) {
        sr += (tint[0] - sr) * tint[3]
        sg += (tint[1] - sg) * tint[3]
        sb += (tint[2] - sb) * tint[3]
      }
      if (sa <= 0) continue
      const o = (ty * out.width + tx) * 4
      const da = d[o + 3]! / 255
      if (blend !== 'normal' && da > 0) {
        sr = blendChannel(blend, d[o]!, sr)
        sg = blendChannel(blend, d[o + 1]!, sg)
        sb = blendChannel(blend, d[o + 2]!, sb)
      }
      if (sa >= 1 || da === 0) {
        if (sa >= 1) {
          d[o] = sr
          d[o + 1] = sg
          d[o + 2] = sb
          d[o + 3] = 255
          continue
        }
      }
      const a = sa + da * (1 - sa)
      d[o] = (sr * sa + d[o]! * da * (1 - sa)) / a
      d[o + 1] = (sg * sa + d[o + 1]! * da * (1 - sa)) / a
      d[o + 2] = (sb * sa + d[o + 2]! * da * (1 - sa)) / a
      d[o + 3] = a * 255
    }
  }
}

export interface FlattenOptions {
  /** Only these layer ids (default: every visible layer). */
  layers?: string[]
  /** Use the export rule (visible and not tagged reference/noexport/guide). */
  forExport?: boolean
  /** Include hidden layers too (when `layers` lists them). */
  includeHidden?: boolean
}

/** One frame of the document as RGBA. */
export function flattenFrame(doc: PixelDoc, frame: number, options: FlattenOptions = {}): Rgba8 {
  const out = newImage(doc.width, doc.height)
  const lut = paletteLut(doc.palette)
  const only = options.layers ? new Set(options.layers) : null
  for (const layer of doc.layers) {
    if (only && !only.has(layer.id)) continue
    if (options.forExport ? !isExportedLayer(layer) : !layer.visible && !(only && options.includeHidden)) continue
    const cel = doc.cels[layer.id]?.[frame]
    if (!cel) continue
    compositeCel(out, cel, doc.width, doc.height, lut, layer.opacity, layer.blend)
  }
  return out
}

/** Copies `src` into `dst` at (x, y). */
export function blit(dst: Rgba8, src: RgbaImage, x: number, y: number): void {
  for (let sy = 0; sy < src.height; sy++) {
    const ty = sy + y
    if (ty < 0 || ty >= dst.height) continue
    for (let sx = 0; sx < src.width; sx++) {
      const tx = sx + x
      if (tx < 0 || tx >= dst.width) continue
      const s = (sy * src.width + sx) * 4
      const o = (ty * dst.width + tx) * 4
      dst.data[o] = src.data[s]!
      dst.data[o + 1] = src.data[s + 1]!
      dst.data[o + 2] = src.data[s + 2]!
      dst.data[o + 3] = src.data[s + 3]!
    }
  }
}

/** Columns for a sheet of `count` frames: the stored setting, or about square, at most 4096 px wide. */
export function sheetColumns(doc: Pick<PixelDoc, 'width' | 'height' | 'export'>, count: number): number {
  if (doc.export.columns > 0) return Math.min(count, doc.export.columns)
  const maxCols = Math.max(1, Math.floor(4096 / doc.width))
  let cols = Math.ceil(Math.sqrt((count * doc.height) / doc.width))
  // Prefer one row for short strips (easy to read in editors).
  if (count * doc.width <= 1024) cols = count
  return Math.max(1, Math.min(count, maxCols, cols))
}

/** All frames laid out in a grid, left to right, top to bottom. */
export function flattenSheet(doc: PixelDoc, options: FlattenOptions = {}): { image: Rgba8; columns: number } {
  const count = doc.frames.length
  const columns = sheetColumns(doc, count)
  const rows = Math.ceil(count / columns)
  const image = newImage(doc.width * columns, doc.height * rows)
  for (let f = 0; f < count; f++) {
    blit(image, flattenFrame(doc, f, options), (f % columns) * doc.width, Math.floor(f / columns) * doc.height)
  }
  return { image, columns }
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b]
  return a
}

/**
 * Sprite animation clips for the document's animations. Sheets play at one
 * fps per clip, so frames with longer durations repeat (the frame time is
 * the greatest common divisor of the durations, at least 10 ms).
 */
export function exportAnimations(doc: PixelDoc): SpriteSheet['animations'] {
  const out: SpriteSheet['animations'] = {}
  const anims = doc.animations.length ? doc.animations : doc.frames.length > 1 ? [{ name: 'default', from: 0, to: doc.frames.length - 1, loop: true, direction: 'forward' as const }] : []
  for (const a of anims) {
    let order: number[] = []
    for (let f = a.from; f <= a.to; f++) order.push(f)
    if (a.direction === 'pingpong' && order.length > 2) order = [...order, ...order.slice(1, -1).reverse()]
    const durations = order.map((f) => Math.max(10, Math.round(doc.frames[f]?.duration ?? 100)))
    let step = durations.reduce((g, d) => gcd(g, d))
    // Keep clips compact: never repeat a frame more than 12 times.
    const longest = Math.max(...durations)
    if (longest / step > 12) step = Math.max(10, Math.round(longest / 12))
    const frames: number[] = []
    for (let i = 0; i < order.length; i++) {
      const n = Math.max(1, Math.round(durations[i]! / step))
      for (let k = 0; k < n; k++) frames.push(order[i]!)
    }
    out[a.name] = { frames, fps: Math.min(240, Math.max(0.1, Math.round((1000 / step) * 1000) / 1000)), loop: a.loop }
  }
  return out
}

export interface PixelExportFiles {
  /** Project-relative paths and bytes/text, in write order. */
  image: { path: string; bytes: Uint8Array }
  normal: { path: string; bytes: Uint8Array } | null
  /** Null for image-only exports (`export.imageOnly`): no sheet file is written. */
  sheet: { path: string; text: string } | null
  /** The sprite sheet data written to `sheet` (computed for image-only exports too). */
  sheetData: SpriteSheet
  columns: number
}

function folderOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i >= 0 ? path.slice(0, i + 1) : ''
}

/** Relative path from the sheet file's folder to a file in the document's folder. */
function relativeTo(fromFile: string, target: string): string {
  const from = folderOf(fromFile).split('/').filter(Boolean)
  const to = target.split('/').filter(Boolean)
  let i = 0
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++
  return [...from.slice(i).map(() => '..'), ...to.slice(i)].join('/')
}

/** Joins a path relative to the document's folder; null when it would leave the project. */
export function resolveDocRelative(docPath: string, relative: string): string | null {
  const parts = (folderOf(docPath) + relative.replaceAll('\\', '/')).split('/')
  const out: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!out.length) return null
      out.pop()
    } else out.push(part)
  }
  return out.join('/') || null
}

/** Stable JSON for sprite sheets (same layout as the sprite editor writes). */
function sheetText(sheet: SpriteSheet): string {
  const anims = Object.entries(sheet.animations)
  const fields = [
    `  "format": ${JSON.stringify(sheet.format)}`,
    `  "version": ${sheet.version}`,
    `  "image": ${JSON.stringify(sheet.image)}`,
    ...(sheet.normalMap ? [`  "normalMap": ${JSON.stringify(sheet.normalMap)}`] : []),
    `  "pixelsPerUnit": ${sheet.pixelsPerUnit}`,
    `  "filter": ${JSON.stringify(sheet.filter)}`,
    `  "pivot": ${JSON.stringify(sheet.pivot)}`,
    ...(sheet.frames ? [`  "frames": ${JSON.stringify(sheet.frames)}`] : []),
    anims.length
      ? `  "animations": {\n${anims.map(([name, a]) => `    ${JSON.stringify(name)}: ${JSON.stringify(a)}`).join(',\n')}\n  }`
      : '  "animations": {}',
    ...(sheet.directions ? [`  "directions": ${JSON.stringify(sheet.directions)}`] : []),
    ...(sheet.directions && sheet.mirror ? [`  "mirror": ${JSON.stringify(sheet.mirror)}`] : []),
    ...(sheet.cycles?.length ? [`  "cycles": [\n${sheet.cycles.map((c) => `    ${JSON.stringify(c)}`).join(',\n')}\n  ]`] : []),
  ]
  return ['{', fields.join(',\n'), '}'].join('\n') + '\n'
}

/**
 * The color cycles of a document's cycling ramps, as sprite sheets carry
 * them (shared/color-cycle.ts): colors in the order they move.
 */
export function exportCycles(doc: Pick<PixelDoc, 'palette' | 'ramps'>): ColorCycle[] {
  const out: ColorCycle[] = []
  for (const ramp of doc.ramps) {
    const cycle = ramp.cycle
    if (!cycle) continue
    const colors = ramp.colors.filter((v) => v >= 1 && v <= doc.palette.length).map((v) => toHex(doc.palette[v - 1]!.color).slice(0, 7))
    if (colors.length < 2) continue
    if (cycle.reverse) colors.reverse()
    out.push({ name: ramp.name, colors, speed: cycle.speed, mode: cycle.mode, unevenness: cycle.unevenness, smooth: cycle.smooth, on: cycle.on })
    if (out.length >= MAX_CYCLES) break
  }
  return out
}

/** Everything a save writes besides the document itself. `docPath` is project-relative. */
export function buildExport(doc: PixelDoc, docPath: string): PixelExportFiles {
  const settings = doc.export
  const imagePath = resolveDocRelative(docPath, settings.image)
  const sheetPath = resolveDocRelative(docPath, settings.sheet)
  const normalPath = settings.normalMap ? resolveDocRelative(docPath, settings.normalMap) : null
  if (!imagePath || !sheetPath || (settings.normalMap && !normalPath)) throw new Error('Export paths must stay inside the project.')
  if (!/\.png$/i.test(imagePath) || (normalPath && !/\.png$/i.test(normalPath))) throw new Error('Export images must be .png files.')
  if (!/\.sprite\.json$/i.test(sheetPath)) throw new Error('The exported sheet must be a .sprite.json file.')
  const { image, columns } = flattenSheet(doc, { forExport: true })
  const multi = doc.frames.length > 1
  const sheetData: SpriteSheet = {
    format: SPRITE_FORMAT,
    version: SPRITE_VERSION,
    image: relativeTo(sheetPath, imagePath),
    ...(normalPath ? { normalMap: relativeTo(sheetPath, normalPath) } : {}),
    pixelsPerUnit: settings.pixelsPerUnit,
    filter: 'pixel',
    pivot: [doc.pivot[0], doc.pivot[1]],
    ...(multi ? { frames: { type: 'grid' as const, frameWidth: doc.width, frameHeight: doc.height, margin: 0, spacing: 0, count: doc.frames.length } } : {}),
    animations: exportAnimations(doc),
    ...sheetDirections(doc),
  }
  const cycles = exportCycles(doc)
  if (cycles.length) sheetData.cycles = cycles
  const normal = normalPath
    ? { path: normalPath, bytes: encodePng(normalMap(image, { frameWidth: doc.width, frameHeight: doc.height, ...settings.normal })) }
    : null
  return {
    image: { path: imagePath, bytes: encodePng(image) },
    normal,
    sheet: settings.imageOnly ? null : { path: sheetPath, text: sheetText(sheetData) },
    sheetData,
    columns,
  }
}
