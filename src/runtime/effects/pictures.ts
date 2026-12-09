/**
 * The project's own particle pictures and palettes, loaded for effects
 * (`render.picture`, `pixel.palette`). A picture is a pixel document
 * (`*.pixel.json`, its frames), a sprite sheet (`*.sprite.json`, its frames)
 * or an image (a grid of `columns` x `rows` frames). Every picture becomes
 * one texture of its own, its frames packed in a regular grid (the shared
 * particle atlas never grows), sampled smoothly in 3D and pixel for pixel in
 * pixel art.
 *
 * Loading is in the background: effects ask for an entry at once, draw
 * nothing for that part until it is ready (or their engine shape when the
 * file is missing or broken, with one warning), and pick up a new version
 * when the file changes (`invalidate`): repaint a picture in Pixel Studio and
 * the effect follows. DOM-free where it can be (PNGs and pixel documents
 * decode in plain code), so tests and contact sheets get identical pictures.
 */
import { ClampToEdgeWrapping, DataTexture, LinearFilter, LinearMipmapLinearFilter, NearestFilter, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three'
import type { EffectDoc, Picture } from '@shared/effects/format'
import { builtinPicture, builtinPictureFrames } from '@shared/effects/builtin-pictures'
import { effectFiles, isPaletteFile, paletteColors, pictureKind, DEFAULT_PICTURE_FPS } from '@shared/effects/picture'
import { parsePixelDoc, type PixelDoc } from '@shared/pixel/format'
import { flattenFrame } from '@shared/pixel/compose'
import { decodePng, isPng, type RgbaImage } from '@shared/pixel/png'
import { rgbToOklab, toHex } from '@shared/pixel/color'
import { builtinPalette } from '@shared/pixel/palettes'
import { PixelStyleSchema } from '@shared/pixel/styles'
import { parseSpriteSheet, sheetFrames, frameIndex } from '@shared/sprite'

/** A picture's frames, packed: `columns` x `rows` cells of `frameWidth` x `frameHeight`, frame 0 top left. */
export interface PictureLayout {
  columns: number
  rows: number
  frames: number
  frameWidth: number
  frameHeight: number
  /** The picture's own speed (a pixel document's frame times, a sheet animation's fps); null when it has none. */
  fps: number | null
}

export interface PictureData extends PictureLayout {
  width: number
  height: number
  /** RGBA, rows top to bottom, straight alpha. */
  data: Uint8Array
}

/** Largest packed picture (pixels per side). */
export const MAX_PICTURE_SIZE = 4096

/** Packs equal-size frames into a near-square grid. */
export function packFrames(frames: readonly RgbaImage[], frameWidth: number, frameHeight: number, fps: number | null): PictureData {
  const n = Math.max(1, frames.length)
  const maxColumns = Math.max(1, Math.floor(MAX_PICTURE_SIZE / frameWidth))
  const columns = Math.max(1, Math.min(n, maxColumns, Math.ceil(Math.sqrt((n * frameHeight) / frameWidth))))
  const rows = Math.ceil(n / columns)
  const width = columns * frameWidth
  const height = rows * frameHeight
  if (width > MAX_PICTURE_SIZE || height > MAX_PICTURE_SIZE) throw new Error(`${n} frames of ${frameWidth}x${frameHeight} do not fit in one ${MAX_PICTURE_SIZE}-pixel picture; use fewer or smaller frames.`)
  const data = new Uint8Array(width * height * 4)
  frames.forEach((frame, f) => {
    const ox = (f % columns) * frameWidth + Math.floor((frameWidth - frame.width) / 2)
    const oy = Math.floor(f / columns) * frameHeight + (frameHeight - frame.height)
    for (let y = 0; y < frame.height; y++) {
      const ty = oy + y
      if (ty < 0 || ty >= height) continue
      for (let x = 0; x < frame.width; x++) {
        const tx = ox + x
        if (tx < 0 || tx >= width) continue
        const s = (y * frame.width + x) * 4
        const o = (ty * width + tx) * 4
        data[o] = frame.data[s]!
        data[o + 1] = frame.data[s + 1]!
        data[o + 2] = frame.data[s + 2]!
        data[o + 3] = frame.data[s + 3]!
      }
    }
  })
  return { width, height, data, columns, rows, frames: n, frameWidth, frameHeight, fps }
}

/** Part of an image (frame rectangle, origin top left). */
export function crop(image: RgbaImage, x: number, y: number, width: number, height: number): RgbaImage {
  const out = new Uint8ClampedArray(width * height * 4)
  for (let row = 0; row < height; row++) {
    const sy = y + row
    if (sy < 0 || sy >= image.height) continue
    for (let col = 0; col < width; col++) {
      const sx = x + col
      if (sx < 0 || sx >= image.width) continue
      const s = (sy * image.width + sx) * 4
      const o = (row * width + col) * 4
      out[o] = image.data[s]!
      out[o + 1] = image.data[s + 1]!
      out[o + 2] = image.data[s + 2]!
      out[o + 3] = image.data[s + 3]!
    }
  }
  return { width, height, data: out }
}

/** A pixel document's frames (an animation's, when named) and its speed. */
export function pixelDocFrames(doc: PixelDoc, animation?: string): { frames: RgbaImage[]; fps: number | null } {
  let indices = doc.frames.map((_, i) => i)
  if (animation) {
    const tag = doc.animations.find((a) => a.name === animation)
    if (!tag) throw new Error(`has no animation "${animation}" (animations: ${doc.animations.map((a) => a.name).join(', ') || 'none'})`)
    indices = []
    for (let i = tag.from; i <= tag.to; i++) indices.push(i)
    if (tag.direction === 'pingpong') for (let i = tag.to - 1; i > tag.from; i--) indices.push(i)
  }
  const frames = indices.map((i) => flattenFrame(doc, i, { forExport: true }))
  const ms = indices.reduce((sum, i) => sum + (doc.frames[i]?.duration ?? 100), 0) / Math.max(1, indices.length)
  return { frames, fps: indices.length > 1 && ms > 0 ? 1000 / ms : null }
}

/** Fills the color of see-through pixels from their neighbors, so smooth filtering shows no dark fringe. */
export function bleedColors(data: Uint8Array, width: number, height: number, passes = 4): Uint8Array {
  const out = data.slice()
  let known = new Uint8Array(width * height)
  for (let i = 0; i < width * height; i++) known[i] = out[i * 4 + 3]! > 0 ? 1 : 0
  for (let pass = 0; pass < passes; pass++) {
    const next = known.slice()
    let changed = false
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        if (known[i]) continue
        let r = 0, g = 0, b = 0, n = 0
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy
          if (yy < 0 || yy >= height) continue
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx
            if (xx < 0 || xx >= width || !known[yy * width + xx]) continue
            const j = (yy * width + xx) * 4
            r += out[j]!
            g += out[j + 1]!
            b += out[j + 2]!
            n++
          }
        }
        if (n) {
          out[i * 4] = r / n
          out[i * 4 + 1] = g / n
          out[i * 4 + 2] = b / n
          next[i] = 1
          changed = true
        }
      }
    }
    known = next
    if (!changed) break
  }
  return out
}

// --- reading files ------------------------------------------------------------------------------

export interface EffectPicturesOptions {
  url(path: string): string
  /** Reads a file's bytes (tests); default fetch(url). */
  readBytes?(path: string): Promise<Uint8Array | null>
  warn?(message: string): void
}

function folderOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i >= 0 ? path.slice(0, i + 1) : ''
}

function joinPath(from: string, relative: string): string {
  const out: string[] = []
  for (const part of (relative.startsWith('/') ? relative : folderOf(from) + relative).replaceAll('\\', '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return out.join('/')
}

const textDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null

async function browserDecode(bytes: Uint8Array): Promise<RgbaImage> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') throw new Error('only PNG pictures can be read here')
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0)
  const image = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
  bitmap.close()
  return { width: image.width, height: image.height, data: image.data }
}

// --- entries ------------------------------------------------------------------------------------

type State = 'loading' | 'ready' | 'error'

/** One picture as an effect uses it (file, grid and animation). */
export class PictureEntry {
  state: State = 'loading'
  error: string | null = null
  data: PictureData | null = null
  /** Grows with every (re)load that changed the picture. */
  version = 0
  /** Files it was read from (a sheet and its image). */
  readonly sources = new Set<string>()
  private smooth: DataTexture | null = null
  private sharp: DataTexture | null = null

  constructor(
    readonly key: string,
    readonly picture: Pick<Picture, 'file' | 'columns' | 'rows' | 'animation'>,
  ) {
    this.sources.add(picture.file)
  }

  /** Its texture: pixel for pixel (pixel art) or smooth (3D, mipmapped). Null until ready. */
  texture(pixel: boolean): DataTexture | null {
    const data = this.data
    if (!data) return null
    if (pixel) {
      if (!this.sharp) {
        const t = new DataTexture(data.data, data.width, data.height, RGBAFormat, UnsignedByteType)
        t.magFilter = NearestFilter
        t.minFilter = NearestFilter
        t.generateMipmaps = false
        this.sharp = finish(t)
      }
      return this.sharp
    }
    if (!this.smooth) {
      const t = new DataTexture(bleedColors(data.data, data.width, data.height), data.width, data.height, RGBAFormat, UnsignedByteType)
      t.magFilter = LinearFilter
      t.minFilter = LinearMipmapLinearFilter
      t.generateMipmaps = true
      this.smooth = finish(t)
    }
    return this.smooth
  }

  /** New pixels: textures are made again on next use (the old ones are freed). */
  setData(data: PictureData): void {
    this.data = data
    this.state = 'ready'
    this.error = null
    this.dropTextures()
    this.version++
  }

  fail(error: string): void {
    this.state = 'error'
    this.error = error
    this.data = null
    this.dropTextures()
    this.version++
  }

  dropTextures(): void {
    this.smooth?.dispose()
    this.sharp?.dispose()
    this.smooth = null
    this.sharp = null
  }
}

function finish(t: DataTexture): DataTexture {
  t.flipY = false
  t.wrapS = ClampToEdgeWrapping
  t.wrapT = ClampToEdgeWrapping
  t.colorSpace = SRGBColorSpace
  t.needsUpdate = true
  return t
}

/** A palette as an effect uses it. */
export class PaletteEntry {
  state: State = 'loading'
  colors: string[] | null = null
  version = 0
  readonly sources = new Set<string>()
  constructor(readonly key: string) {}

  set(colors: string[] | null, state: State): void {
    this.colors = colors
    this.state = state
    this.version++
  }
}

/** Largest palette an effect locks to (colors past it are ignored). */
export const MAX_LOCK_COLORS = 64

/** Palette colors for the particle shader: OKLab, 3 floats each, and how many. */
export function paletteUniform(colors: readonly string[] | null, out = new Float32Array(MAX_LOCK_COLORS * 3)): { values: Float32Array; count: number } {
  out.fill(0)
  const list = (colors ?? []).slice(0, MAX_LOCK_COLORS)
  list.forEach((hex, i) => {
    const h = hex.replace('#', '')
    const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h.slice(0, 6)
    const n = parseInt(full, 16)
    const lab = rgbToOklab((n >> 16) & 255, (n >> 8) & 255, n & 255)
    out[i * 3] = lab[0]
    out[i * 3 + 1] = lab[1]
    out[i * 3 + 2] = lab[2]
  })
  return { values: out, count: list.length }
}

type Listener = () => void

export class EffectPictures {
  private readonly pictures = new Map<string, PictureEntry>()
  private readonly palettes = new Map<string, PaletteEntry>()
  private readonly loads = new Map<PictureEntry | PaletteEntry, Promise<void>>()
  private readonly listeners = new Set<Listener>()

  constructor(private readonly options: EffectPicturesOptions) {}

  /** Hears when a picture or palette finished loading or changed (draw again). */
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private changed(): void {
    for (const fn of this.listeners) fn()
  }

  /** The entry for a picture, loading in the background on first ask. */
  picture(picture: Pick<Picture, 'file' | 'columns' | 'rows' | 'animation'>): PictureEntry {
    const kind = pictureKind(picture.file)
    const key = JSON.stringify([picture.file, kind === 'image' ? picture.columns : 1, kind === 'image' ? picture.rows : 1, kind === 'image' ? null : (picture.animation ?? null)])
    let entry = this.pictures.get(key)
    if (!entry) {
      entry = new PictureEntry(key, picture)
      this.pictures.set(key, entry)
      this.startPicture(entry)
    }
    return entry
  }

  /** The entry for `pixel.palette` (built-ins and color lists are ready at once). */
  palette(spec: string | readonly string[]): PaletteEntry {
    const key = typeof spec === 'string' ? spec : JSON.stringify(spec)
    let entry = this.palettes.get(key)
    if (!entry) {
      entry = new PaletteEntry(key)
      this.palettes.set(key, entry)
      if (typeof spec === 'string' && isPaletteFile(spec)) {
        entry.sources.add(spec)
        this.startPalette(entry, spec)
      } else entry.set(paletteColors(spec), 'ready')
    }
    return entry
  }

  /** A palette's colors once read (null when it cannot be). */
  async paletteColors(spec: string | readonly string[]): Promise<string[] | null> {
    const entry = this.palette(spec)
    const pending = this.loads.get(entry)
    if (pending) await pending
    return entry.colors
  }

  /** Everything `doc` needs, loaded (or failed): before a contact sheet or thumbnail is drawn. */
  async load(doc: EffectDoc): Promise<void> {
    const waits: Promise<void>[] = []
    for (const e of doc.emitters) {
      if (!e.render.picture) continue
      const entry = this.picture(e.render.picture)
      const pending = this.loads.get(entry)
      if (pending) waits.push(pending)
    }
    if (doc.pixel.palette) {
      const entry = this.palette(doc.pixel.palette)
      const pending = this.loads.get(entry)
      if (pending) waits.push(pending)
    }
    await Promise.all(waits)
  }

  /** What keeps `doc`'s pictures or palette from showing (after `load`), in words. */
  problems(doc: EffectDoc): string[] {
    const out: string[] = []
    for (const e of doc.emitters) {
      if (!e.render.picture) continue
      const entry = this.picture(e.render.picture)
      if (entry.state === 'error') out.push(`Part "${e.name}": its picture "${e.render.picture.file}" could not be used (${entry.error}); it shows its engine shape "${e.render.shape}" instead.`)
    }
    if (doc.pixel.palette) {
      const entry = this.palette(doc.pixel.palette)
      if (entry.state === 'error' || (entry.state === 'ready' && !entry.colors?.length)) out.push(`The palette ${JSON.stringify(doc.pixel.palette)} could not be read, so pixel art keeps its own colors.`)
    }
    return out
  }

  /** Files `doc` reads besides itself. */
  files(doc: EffectDoc): string[] {
    return effectFiles(doc)
  }

  /** A project file changed: pictures and palettes read from it load again. */
  invalidate(path: string): void {
    const p = path.replaceAll('\\', '/')
    for (const entry of this.pictures.values()) if (entry.sources.has(p)) this.startPicture(entry)
    for (const entry of this.palettes.values()) if (entry.sources.has(p)) this.startPalette(entry, entry.key)
  }

  /** Frees every texture (the scene or project ended). */
  dispose(): void {
    for (const entry of this.pictures.values()) entry.dropTextures()
    this.pictures.clear()
    this.palettes.clear()
  }

  private async bytes(path: string): Promise<Uint8Array | null> {
    if (this.options.readBytes) return this.options.readBytes(path)
    try {
      const response = await fetch(this.options.url(path), { cache: 'no-store' })
      return response.ok ? new Uint8Array(await response.arrayBuffer()) : null
    } catch {
      return null
    }
  }

  private async text(path: string): Promise<string | null> {
    const bytes = await this.bytes(path)
    if (!bytes) return null
    return textDecoder ? textDecoder.decode(bytes) : String.fromCharCode(...bytes)
  }

  private async image(path: string): Promise<RgbaImage> {
    const bytes = await this.bytes(path)
    if (!bytes) throw new Error(`"${path}" was not found`)
    return isPng(bytes) ? decodePng(bytes) : browserDecode(bytes)
  }

  private startPicture(entry: PictureEntry): void {
    const job = this.readPicture(entry).then(
      (data) => entry.setData(data),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        entry.fail(message)
        this.options.warn?.(`Particle picture "${entry.picture.file}" could not be used: ${message}. The part shows its engine shape instead.`)
      },
    ).finally(() => {
      if (this.loads.get(entry) === job) this.loads.delete(entry)
      this.changed()
    })
    this.loads.set(entry, job)
  }

  private async readPicture(entry: PictureEntry): Promise<PictureData> {
    const { file, columns, rows, animation } = entry.picture
    const kind = pictureKind(file)
    if (kind === 'builtin') {
      // The engine's own pictures are part of the code: nothing to read.
      const picture = builtinPicture(file)
      if (!picture) throw new Error('there is no such built-in picture')
      const { frames, width, height, fps } = builtinPictureFrames(picture)
      return packFrames(frames, width, height, fps)
    }
    if (kind === 'pixel') {
      const text = await this.text(file)
      if (text === null) throw new Error('the file was not found')
      const parsed = parsePixelDoc(text)
      if (!parsed.ok) throw new Error(`the pixel document is not valid (${parsed.error.split('\n')[0]})`)
      const { frames, fps } = pixelDocFrames(parsed.doc, animation)
      return packFrames(frames, parsed.doc.width, parsed.doc.height, fps)
    }
    if (kind === 'sheet') {
      const text = await this.text(file)
      if (text === null) throw new Error('the file was not found')
      const parsed = parseSpriteSheet(text)
      if (!parsed.ok) throw new Error(`the sprite sheet is not valid (${parsed.error.split('\n')[0]})`)
      const sheet = parsed.sheet
      const imagePath = joinPath(file, sheet.image)
      entry.sources.add(imagePath)
      const image = await this.image(imagePath)
      const rects = sheetFrames(sheet, image.width, image.height)
      let order = rects.map((_, i) => i)
      let fps: number | null = null
      const clip = animation ? sheet.animations[animation] : null
      if (animation && !clip) throw new Error(`the sheet has no animation "${animation}" (animations: ${Object.keys(sheet.animations).join(', ') || 'none'})`)
      if (clip) {
        order = clip.frames.map((f) => frameIndex(sheet, f, rects.length)).filter((i) => i >= 0)
        fps = clip.fps
      } else {
        const first = Object.values(sheet.animations)[0]
        fps = first ? first.fps : null
      }
      if (order.length === 0) throw new Error('the sheet has no frames')
      const width = Math.max(...order.map((i) => rects[i]!.width))
      const height = Math.max(...order.map((i) => rects[i]!.height))
      return packFrames(order.map((i) => crop(image, rects[i]!.x, rects[i]!.y, rects[i]!.width, rects[i]!.height)), width, height, fps)
    }
    if (kind === 'image') {
      const image = await this.image(file)
      const fw = Math.floor(image.width / columns)
      const fh = Math.floor(image.height / rows)
      if (fw < 1 || fh < 1) throw new Error(`a ${image.width}x${image.height} image cannot hold ${columns}x${rows} frames`)
      if (columns === 1 && rows === 1) return { width: image.width, height: image.height, data: new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength).slice(), columns: 1, rows: 1, frames: 1, frameWidth: image.width, frameHeight: image.height, fps: null }
      const frames: RgbaImage[] = []
      for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) frames.push(crop(image, c * fw, r * fh, fw, fh))
      return packFrames(frames, fw, fh, null)
    }
    throw new Error('it is not a pixel document, sprite sheet or image')
  }

  private startPalette(entry: PaletteEntry, path: string): void {
    const job = this.readPalette(path, entry).then(
      (colors) => entry.set(colors, 'ready'),
      (error: unknown) => {
        entry.set(null, 'error')
        this.options.warn?.(`Palette "${path}" could not be used: ${error instanceof Error ? error.message : String(error)}. The effect keeps its own colors.`)
      },
    ).finally(() => {
      if (this.loads.get(entry) === job) this.loads.delete(entry)
      this.changed()
    })
    this.loads.set(entry, job)
  }

  private async readPalette(path: string, entry: PaletteEntry, depth = 0): Promise<string[]> {
    const text = await this.text(path)
    if (text === null) throw new Error('the file was not found')
    if (path.toLowerCase().endsWith('.pixel.json')) {
      const parsed = parsePixelDoc(text)
      if (!parsed.ok) throw new Error('the pixel document is not valid')
      return parsed.doc.palette.filter((c) => c.color[3] > 0).map((c) => toHex([c.color[0], c.color[1], c.color[2], 255]))
    }
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      throw new Error('the style is not valid JSON')
    }
    const style = PixelStyleSchema.safeParse(raw)
    if (!style.success) throw new Error('the pixel style is not valid')
    const palette = style.data.palette
    if (Array.isArray(palette)) return palette.map((c) => c.color.slice(0, 7).toLowerCase())
    const builtin = builtinPalette(palette)
    if (builtin) return builtin.colors.map((c) => c.color.slice(0, 7).toLowerCase())
    if (depth > 0 || !isPaletteFile(palette)) throw new Error(`its palette "${palette}" is not a built-in palette or a pixel document`)
    // A style names its document by project path.
    entry.sources.add(palette)
    return this.readPalette(palette, entry, depth + 1)
  }
}

/** Frames per second a picture plays at with `play: fps`. */
export function pictureFps(picture: Picture, layout: PictureLayout | null): number {
  return picture.fps ?? layout?.fps ?? DEFAULT_PICTURE_FPS
}
