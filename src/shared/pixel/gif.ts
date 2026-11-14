/**
 * Animated GIF encoding (GIF89a, global palette, 1-bit transparency, LZW),
 * for sharing animations outside the engine. Frames with more than 255
 * colors (soft layer opacity) are reduced to a palette first.
 */
import type { RgbaImage } from './png'
import { extractPalette, snapToPalette } from './quantize'

class Bytes {
  buf: number[] = []
  byte(v: number): void {
    this.buf.push(v & 255)
  }
  word(v: number): void {
    this.byte(v)
    this.byte(v >> 8)
  }
  bytes(list: ArrayLike<number>): void {
    for (let i = 0; i < list.length; i++) this.buf.push(list[i]!)
  }
}

/** LZW-compresses indices with the given minimum code size, as GIF image data sub-blocks. */
function lzw(indices: Uint8Array, minCodeSize: number, out: Bytes): void {
  const clear = 1 << minCodeSize
  const end = clear + 1
  let codeSize = minCodeSize + 1
  let next = end + 1
  let dict = new Map<number, number>()
  const data: number[] = []
  let acc = 0
  let bits = 0
  const emit = (code: number) => {
    acc |= code << bits
    bits += codeSize
    while (bits >= 8) {
      data.push(acc & 255)
      acc >>>= 8
      bits -= 8
    }
  }
  emit(clear)
  let prefix = indices[0] ?? 0
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i]!
    const key = (prefix << 8) | k
    const found = dict.get(key)
    if (found !== undefined) {
      prefix = found
      continue
    }
    emit(prefix)
    if (next < 4096) {
      dict.set(key, next++)
      if (next > 1 << codeSize && codeSize < 12) codeSize++
    } else {
      emit(clear)
      dict = new Map()
      codeSize = minCodeSize + 1
      next = end + 1
    }
    prefix = k
  }
  emit(prefix)
  emit(end)
  if (bits > 0) data.push(acc & 255)
  out.byte(minCodeSize)
  for (let i = 0; i < data.length; i += 255) {
    const n = Math.min(255, data.length - i)
    out.byte(n)
    for (let j = 0; j < n; j++) out.byte(data[i + j]!)
  }
  out.byte(0)
}

export interface GifOptions {
  /** Milliseconds per frame (one value or one per frame). */
  delays: number | number[]
  /** Loop forever (default true). */
  loop?: boolean
  /** Integer upscale (default 1). */
  scale?: number
}

export function encodeGif(frames: readonly RgbaImage[], options: GifOptions): Uint8Array {
  if (!frames.length) throw new Error('A GIF needs at least one frame.')
  const s = Math.max(1, Math.min(16, Math.round(options.scale ?? 1)))
  const w = frames[0]!.width
  const h = frames[0]!.height
  // Global palette: index 0 is transparent, then up to 255 colors.
  const colors = new Map<number, number>()
  let tooMany = false
  for (const f of frames) for (let i = 0; i < f.data.length; i += 4) {
    if (f.data[i + 3]! < 128) continue
    const key = (f.data[i]! << 16) | (f.data[i + 1]! << 8) | f.data[i + 2]!
    if (!colors.has(key)) {
      if (colors.size >= 255) {
        tooMany = true
        break
      }
      colors.set(key, colors.size + 1)
    }
  }
  let palette: [number, number, number][] = [...colors.keys()].map((k) => [k >> 16, (k >> 8) & 255, k & 255])
  let indexed: Uint8Array[]
  if (tooMany) {
    const all = { width: w, height: h * frames.length, data: new Uint8ClampedArray(w * h * 4 * frames.length) }
    frames.forEach((f, i) => all.data.set(f.data, i * w * h * 4))
    const reduced = extractPalette(all, 255)
    palette = reduced.map((c) => [c[0], c[1], c[2]])
    indexed = frames.map((f) => snapToPalette(f, reduced).data)
  } else {
    indexed = frames.map((f) => {
      const out = new Uint8Array(w * h)
      for (let p = 0; p < w * h; p++) {
        const i = p * 4
        if (f.data[i + 3]! < 128) continue
        out[p] = colors.get((f.data[i]! << 16) | (f.data[i + 1]! << 8) | f.data[i + 2]!) ?? 0
      }
      return out
    })
  }
  let bits = 1
  while (1 << bits < palette.length + 1) bits++
  const out = new Bytes()
  out.bytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  out.word(w * s)
  out.word(h * s)
  out.byte(0x80 | ((bits - 1) << 4) | (bits - 1))
  out.byte(0)
  out.byte(0)
  for (let i = 0; i < 1 << bits; i++) {
    const c = i === 0 ? [0, 0, 0] : palette[i - 1] ?? [0, 0, 0]
    out.bytes(c)
  }
  if (options.loop !== false && frames.length > 1) {
    out.bytes([0x21, 0xff, 0x0b, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 0x03, 0x01, 0x00, 0x00, 0x00])
  }
  const delays = Array.isArray(options.delays) ? options.delays : frames.map(() => options.delays as number)
  indexed.forEach((px, f) => {
    // Graphic control: restore to background between frames, index 0 transparent.
    out.bytes([0x21, 0xf9, 0x04, 0x09])
    out.word(Math.max(2, Math.round((delays[f] ?? 100) / 10)))
    out.byte(0)
    out.byte(0)
    out.byte(0x2c)
    out.word(0)
    out.word(0)
    out.word(w * s)
    out.word(h * s)
    out.byte(0)
    const scaled = s === 1 ? px : (() => {
      const big = new Uint8Array(w * s * h * s)
      for (let y = 0; y < h * s; y++) for (let x = 0; x < w * s; x++) big[y * w * s + x] = px[Math.floor(y / s) * w + Math.floor(x / s)]!
      return big
    })()
    lzw(scaled, Math.max(2, bits), out)
  })
  out.byte(0x3b)
  return Uint8Array.from(out.buf)
}
