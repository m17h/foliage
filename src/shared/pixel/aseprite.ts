/**
 * Aseprite files (`.aseprite` / `.ase`), from the published format spec:
 * reading (RGBA, grayscale and indexed sprites; layers, cels incl. linked
 * and compressed ones, frame durations, tags, palette) into a pixel
 * document, and writing a document back as an indexed Aseprite file, so
 * art moves both ways between the engine and the tool most pixel artists use.
 *
 * Not carried over: layer groups (their layers are kept, flattened in
 * order), cel opacity and z-index, tilemaps, slices, user data.
 */
import { createPixelDoc, type BlendMode, type PixelDoc } from './format'
import { extractPalette, snapToPalette } from './quantize'
import { deflate, inflate } from './zlib'
import type { Rgba } from './color'

const BLENDS: Record<number, BlendMode> = { 0: 'normal', 1: 'multiply', 2: 'screen', 3: 'overlay', 16: 'add' }

class Reader {
  pos = 0
  readonly view: DataView
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  need(n: number) {
    if (this.pos + n > this.bytes.length) throw new Error('The Aseprite file is truncated.')
  }
  u8() { this.need(1); return this.view.getUint8(this.pos++) }
  u16() { this.need(2); const v = this.view.getUint16(this.pos, true); this.pos += 2; return v }
  i16() { this.need(2); const v = this.view.getInt16(this.pos, true); this.pos += 2; return v }
  u32() { this.need(4); const v = this.view.getUint32(this.pos, true); this.pos += 4; return v }
  skip(n: number) { this.need(n); this.pos += n }
  str() {
    const n = this.u16()
    this.need(n)
    const s = new TextDecoder().decode(this.bytes.subarray(this.pos, this.pos + n))
    this.pos += n
    return s
  }
}

interface AseCel { layer: number; x: number; y: number; w: number; h: number; pixels: Uint8Array | null; link: number | null }

export interface AsepriteImport {
  doc: PixelDoc
  warnings: string[]
}

export function isAseprite(bytes: Uint8Array): boolean {
  return bytes.length > 128 && bytes[4] === 0xe0 && bytes[5] === 0xa5
}

/** Reads an Aseprite file into a pixel document. Throws a readable error for anything invalid. */
export function readAseprite(bytes: Uint8Array, base = 'art'): AsepriteImport {
  const r = new Reader(bytes)
  r.u32()
  if (r.u16() !== 0xa5e0) throw new Error('Not an Aseprite file.')
  const frameCount = r.u16()
  const width = r.u16()
  const height = r.u16()
  const depth = r.u16()
  r.skip(4 + 2 + 8)
  const transparentIndex = r.u8()
  r.skip(3)
  r.u16()
  r.skip(128 - 34)
  if (![8, 16, 32].includes(depth)) throw new Error(`Unsupported color depth ${depth}.`)
  if (width > 1024 || height > 1024 || frameCount > 256) throw new Error(`The sprite is too large for a pixel document (${width}x${height}, ${frameCount} frames; at most 1024x1024 and 256 frames).`)
  const warnings: string[] = []
  const layers: { name: string; visible: boolean; opacity: number; blend: BlendMode; type: number }[] = []
  const palette: Rgba[] = []
  const durations: number[] = []
  const tags: { name: string; from: number; to: number; dir: number }[] = []
  const frames: AseCel[][] = []
  const bpp = depth / 8
  for (let f = 0; f < frameCount; f++) {
    const start = r.pos
    const size = r.u32()
    if (r.u16() !== 0xf1fa) throw new Error(`Frame ${f} is damaged.`)
    const oldChunks = r.u16()
    durations.push(r.u16() || 100)
    r.skip(2)
    const newChunks = r.u32()
    const chunks = newChunks || oldChunks
    const cels: AseCel[] = []
    for (let c = 0; c < chunks; c++) {
      const cStart = r.pos
      const cSize = r.u32()
      const type = r.u16()
      const end = cStart + cSize
      if (type === 0x2004) {
        const flags = r.u16()
        const ltype = r.u16()
        r.u16()
        r.skip(4)
        const blend = r.u16()
        const opacity = r.u8()
        r.skip(3)
        const name = r.str()
        layers.push({ name: name || `Layer ${layers.length + 1}`, visible: (flags & 1) === 1, opacity: opacity / 255, blend: BLENDS[blend] ?? 'normal', type: ltype })
        if (ltype === 1 && !warnings.includes('Layer groups were flattened.')) warnings.push('Layer groups were flattened.')
        if (ltype === 2) warnings.push(`Tilemap layer "${name}" was skipped.`)
      } else if (type === 0x2005) {
        const layer = r.u16()
        const x = r.i16()
        const y = r.i16()
        r.u8()
        const ctype = r.u16()
        r.i16()
        r.skip(5)
        if (ctype === 1) cels.push({ layer, x, y, w: 0, h: 0, pixels: null, link: r.u16() })
        else if (ctype === 0 || ctype === 2) {
          const w = r.u16()
          const h = r.u16()
          const raw = bytes.subarray(r.pos, end)
          const pixels = ctype === 0 ? raw.slice(0, w * h * bpp) : inflate(raw, w * h * bpp, w * h * bpp)
          cels.push({ layer, x, y, w, h, pixels, link: null })
        }
      } else if (type === 0x2018) {
        const n = r.u16()
        r.skip(8)
        for (let t = 0; t < n; t++) {
          const from = r.u16()
          const to = r.u16()
          const dir = r.u8()
          r.u16()
          r.skip(6 + 3 + 1)
          tags.push({ name: r.str(), from, to, dir })
        }
      } else if (type === 0x2019) {
        r.u32()
        const first = r.u32()
        const last = r.u32()
        r.skip(8)
        for (let i = first; i <= last; i++) {
          const flags = r.u16()
          palette[i] = [r.u8(), r.u8(), r.u8(), r.u8()]
          if (flags & 1) r.str()
        }
      }
      r.pos = end
    }
    frames.push(cels)
    r.pos = start + size
  }
  // Colors: indexed sprites keep their palette; others get one (exact when they have at most 255 colors).
  const usable = layers.map((l, i) => ({ ...l, index: i })).filter((l) => l.type === 0)
  const rgbaOf = (cel: AseCel, i: number): Rgba => {
    const p = cel.pixels!
    if (depth === 32) return [p[i * 4]!, p[i * 4 + 1]!, p[i * 4 + 2]!, p[i * 4 + 3]!]
    if (depth === 16) return [p[i * 2]!, p[i * 2]!, p[i * 2]!, p[i * 2 + 1]!]
    const v = p[i]!
    return v === transparentIndex ? [0, 0, 0, 0] : palette[v] ?? [0, 0, 0, 0]
  }
  let docPalette: Rgba[]
  let lookup: ((c: Rgba) => number) | null = null
  if (depth === 8) {
    docPalette = palette.filter((_, i) => i !== transparentIndex).slice(0, 255)
  } else {
    const seen = new Map<number, Rgba>()
    for (const cels of frames) for (const cel of cels) if (cel.pixels) for (let i = 0; i < cel.w * cel.h; i++) {
      const c = rgbaOf(cel, i)
      if (c[3] < 128) continue
      seen.set((c[0] << 16) | (c[1] << 8) | c[2], [c[0], c[1], c[2], 255])
    }
    if (seen.size <= 255) docPalette = [...seen.values()]
    else {
      const all = new Uint8ClampedArray(seen.size * 4)
      ;[...seen.values()].forEach((c, i) => all.set(c, i * 4))
      docPalette = extractPalette({ width: seen.size, height: 1, data: all }, 255)
      warnings.push(`The sprite has ${seen.size} colors; it was reduced to ${docPalette.length}.`)
      lookup = (c) => snapToPalette({ width: 1, height: 1, data: new Uint8ClampedArray(c) }, docPalette).data[0]!
    }
  }
  const index = new Map<number, number>()
  docPalette.forEach((c, i) => index.set((c[0] << 24) | (c[1] << 16) | (c[2] << 8) | 255, i + 1))
  const valueOf = (c: Rgba): number => {
    if (c[3] < 128) return 0
    if (lookup) return lookup(c)
    return index.get((c[0] << 24) | (c[1] << 16) | (c[2] << 8) | 255) ?? (lookup ? 0 : snapToPalette({ width: 1, height: 1, data: new Uint8ClampedArray([c[0], c[1], c[2], 255]) }, docPalette).data[0]!)
  }
  const doc = createPixelDoc({
    width, height,
    palette: docPalette.map((c, i) => ({ name: `c${i + 1}`, color: [c[0], c[1], c[2], 255] as Rgba })),
    layers: usable.map((l) => l.name),
    frames: frameCount,
    base,
  })
  doc.layers = doc.layers.map((l, i) => ({ ...l, visible: usable[i]!.visible, opacity: usable[i]!.opacity, blend: usable[i]!.blend }))
  doc.frames = durations.map((d) => ({ duration: Math.max(10, d) }))
  const idOf = new Map(usable.map((l, i) => [l.index, doc.layers[i]!.id]))
  for (let f = 0; f < frameCount; f++) {
    for (const cel of frames[f]!) {
      const id = idOf.get(cel.layer)
      if (!id) continue
      let src = cel
      if (cel.link !== null) src = frames[cel.link]?.find((c) => c.layer === cel.layer && c.pixels) ?? cel
      if (!src.pixels) continue
      const data = new Uint8Array(width * height)
      for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
        const tx = src.x + x
        const ty = src.y + y
        if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue
        data[ty * width + tx] = valueOf(rgbaOf(src, y * src.w + x))
      }
      doc.cels[id]![f] = data.some((v) => v) ? data : null
    }
  }
  for (const t of tags) {
    if (t.from >= frameCount || t.to >= frameCount || doc.animations.some((a) => a.name === t.name)) continue
    if (t.dir === 1 || t.dir === 3) warnings.push(`Tag "${t.name}" plays in reverse in Aseprite; it plays forward here.`)
    doc.animations.push({ name: t.name || `tag${doc.animations.length + 1}`, from: Math.min(t.from, t.to), to: Math.max(t.from, t.to), loop: true, direction: t.dir >= 2 ? 'pingpong' : 'forward' })
  }
  return { doc, warnings }
}

class Writer {
  parts: number[] = []
  u8(v: number) { this.parts.push(v & 255) }
  u16(v: number) { this.u8(v); this.u8(v >> 8) }
  u32(v: number) { this.u16(v & 0xffff); this.u16(v >>> 16) }
  bytes(b: ArrayLike<number>) { for (let i = 0; i < b.length; i++) this.parts.push(b[i]!) }
  zeros(n: number) { for (let i = 0; i < n; i++) this.parts.push(0) }
  str(s: string) { const b = new TextEncoder().encode(s); this.u16(b.length); this.bytes(b) }
}

/** Writes a document as an indexed Aseprite file (index 0 transparent). */
export function writeAseprite(doc: PixelDoc): Uint8Array {
  const chunk = (type: number, body: Writer) => {
    const w = new Writer()
    w.u32(body.parts.length + 6)
    w.u16(type)
    w.bytes(body.parts)
    return w.parts
  }
  const frames: number[][] = []
  doc.frames.forEach((frame, f) => {
    const chunks: number[][] = []
    if (f === 0) {
      const pal = new Writer()
      pal.u32(doc.palette.length + 1)
      pal.u32(0)
      pal.u32(doc.palette.length)
      pal.zeros(8)
      pal.u16(0)
      pal.bytes([0, 0, 0, 0])
      for (const p of doc.palette) {
        pal.u16(1)
        pal.bytes(p.color)
        pal.str(p.name)
      }
      chunks.push(chunk(0x2019, pal))
      for (const layer of doc.layers) {
        const l = new Writer()
        l.u16((layer.visible ? 1 : 0) | 2)
        l.u16(0)
        l.u16(0)
        l.u16(0)
        l.u16(0)
        l.u16({ normal: 0, multiply: 1, screen: 2, overlay: 3, add: 16 }[layer.blend])
        l.u8(Math.round(layer.opacity * 255))
        l.zeros(3)
        l.str(layer.name)
        chunks.push(chunk(0x2004, l))
      }
      if (doc.animations.length) {
        const t = new Writer()
        t.u16(doc.animations.length)
        t.zeros(8)
        for (const a of doc.animations) {
          t.u16(a.from)
          t.u16(a.to)
          t.u8(a.direction === 'pingpong' ? 2 : 0)
          t.u16(0)
          t.zeros(6)
          t.bytes([0, 0, 0])
          t.u8(0)
          t.str(a.name)
        }
        chunks.push(chunk(0x2018, t))
      }
    }
    doc.layers.forEach((layer, li) => {
      const cel = doc.cels[layer.id]?.[f]
      if (!cel) return
      const c = new Writer()
      c.u16(li)
      c.u16(0)
      c.u16(0)
      c.u8(255)
      c.u16(2)
      c.u16(0)
      c.zeros(5)
      c.u16(doc.width)
      c.u16(doc.height)
      c.bytes(deflate(cel, { level: 6 }))
      chunks.push(chunk(0x2005, c))
    })
    const body = chunks.flat()
    const fw = new Writer()
    fw.u32(16 + body.length)
    fw.u16(0xf1fa)
    fw.u16(Math.min(0xffff, chunks.length))
    fw.u16(frame.duration)
    fw.zeros(2)
    fw.u32(chunks.length)
    fw.bytes(body)
    frames.push(fw.parts)
  })
  const all = frames.flat()
  const h = new Writer()
  h.u32(128 + all.length)
  h.u16(0xa5e0)
  h.u16(doc.frames.length)
  h.u16(doc.width)
  h.u16(doc.height)
  h.u16(8)
  h.u32(1)
  h.u16(100)
  h.zeros(8)
  h.u8(0)
  h.zeros(3)
  h.u16(doc.palette.length + 1)
  h.u8(1)
  h.u8(1)
  h.zeros(128 - h.parts.length)
  return Uint8Array.from([...h.parts, ...all])
}
