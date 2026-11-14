/**
 * PNG encoding and decoding in plain TypeScript (no canvas: canvas round
 * trips premultiply alpha and change semi-transparent colors).
 *
 * Encoding writes an indexed PNG (PLTE + tRNS) when the image has at most
 * 256 distinct colors, which is smaller and exact for pixel art, and RGBA
 * otherwise. Decoding reads every standard color type and bit depth,
 * interlaced or not, into 8-bit RGBA.
 */
import { deflate, inflate } from './zlib'

export interface RgbaImage {
  width: number
  height: number
  /** Straight (not premultiplied) RGBA, 4 bytes per pixel, rows top to bottom. */
  data: Uint8ClampedArray | Uint8Array
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
/** Images larger than this many pixels are refused (decoding). */
export const MAX_PNG_PIXELS = 64 * 1024 * 1024

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

class Out {
  parts: Uint8Array[] = []
  size = 0
  add(bytes: Uint8Array): void {
    this.parts.push(bytes)
    this.size += bytes.length
  }
  chunk(type: string, data: Uint8Array): void {
    const out = new Uint8Array(12 + data.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, data.length)
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
    out.set(data, 8)
    view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length))
    this.add(out)
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.size)
    let p = 0
    for (const part of this.parts) {
      out.set(part, p)
      p += part.length
    }
    return out
  }
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** Filters rows (choosing the cheapest filter per row) into the raw scanline stream. */
function filterRows(pixels: Uint8Array, width: number, height: number, bpp: number, adaptive: boolean): Uint8Array {
  const stride = width * bpp
  const raw = new Uint8Array((stride + 1) * height)
  const candidate = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const row = y * stride
    const prevRow = (y - 1) * stride
    const outRow = y * (stride + 1)
    let bestFilter = 0
    let bestCost = Infinity
    const filters = adaptive ? [0, 1, 2, 3, 4] : [0]
    for (const f of filters) {
      let cost = 0
      for (let i = 0; i < stride; i++) {
        const x = pixels[row + i]!
        const a = i >= bpp ? pixels[row + i - bpp]! : 0
        const b = y > 0 ? pixels[prevRow + i]! : 0
        const c = y > 0 && i >= bpp ? pixels[prevRow + i - bpp]! : 0
        let v: number
        switch (f) {
          case 0: v = x; break
          case 1: v = x - a; break
          case 2: v = x - b; break
          case 3: v = x - ((a + b) >> 1); break
          default: v = x - paeth(a, b, c)
        }
        v &= 255
        candidate[i] = v
        cost += v < 128 ? v : 256 - v
      }
      if (cost < bestCost) {
        bestCost = cost
        bestFilter = f
        raw[outRow] = f
        raw.set(candidate, outRow + 1)
      }
    }
    void bestFilter
  }
  return raw
}

export interface EncodePngOptions {
  /** Compression level 1..9 (default 9). */
  level?: number
  /** Allow an indexed PNG when the image has at most 256 colors (default true). */
  indexed?: boolean
}

/** Encodes RGBA pixels as PNG bytes. Deterministic. */
export function encodePng(image: RgbaImage, options: EncodePngOptions = {}): Uint8Array {
  const { width, height } = image
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error('Image size must be at least 1 x 1.')
  const data = image.data
  const out = new Out()
  out.add(new Uint8Array(SIGNATURE))
  const header = new Uint8Array(13)
  const hv = new DataView(header.buffer)
  hv.setUint32(0, width)
  hv.setUint32(4, height)
  header[8] = 8
  header[10] = 0
  header[11] = 0
  header[12] = 0

  // Try an indexed image: colors in order of first appearance (fully transparent pixels share one entry).
  let indexed: Uint8Array | null = null
  let palette: number[] = []
  if (options.indexed !== false) {
    const map = new Map<number, number>()
    const px = new Uint8Array(width * height)
    let ok = true
    for (let i = 0, p = 0; p < width * height; i += 4, p++) {
      const a = data[i + 3]!
      const key = a === 0 ? 0 : ((data[i]! << 24) | (data[i + 1]! << 16) | (data[i + 2]! << 8) | a) >>> 0
      let index = map.get(key)
      if (index === undefined) {
        if (map.size >= 256) {
          ok = false
          break
        }
        index = map.size
        map.set(key, index)
        palette.push(key)
      }
      px[p] = index
    }
    if (ok) indexed = px
    else palette = []
  }

  if (indexed) {
    const bits = palette.length <= 2 ? 1 : palette.length <= 4 ? 2 : palette.length <= 16 ? 4 : 8
    header[8] = bits
    header[9] = 3
    out.chunk('IHDR', header)
    const plte = new Uint8Array(palette.length * 3)
    const trns = new Uint8Array(palette.length)
    let lastAlpha = -1
    palette.forEach((key, i) => {
      plte[i * 3] = key >>> 24
      plte[i * 3 + 1] = (key >>> 16) & 255
      plte[i * 3 + 2] = (key >>> 8) & 255
      trns[i] = key & 255
      if ((key & 255) !== 255) lastAlpha = i
    })
    out.chunk('PLTE', plte)
    if (lastAlpha >= 0) out.chunk('tRNS', trns.subarray(0, lastAlpha + 1))
    // Pack indices into `bits` per pixel.
    const stride = Math.ceil((width * bits) / 8)
    const packed = new Uint8Array(stride * height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = indexed[y * width + x]!
        const bitPos = x * bits
        packed[y * stride + (bitPos >> 3)]! |= v << (8 - bits - (bitPos & 7))
      }
    }
    const raw = filterRows(packed, stride, height, 1, false)
    out.chunk('IDAT', deflate(raw, { level: options.level ?? 9 }))
  } else {
    header[9] = 6
    out.chunk('IHDR', header)
    const pixels = data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    const raw = filterRows(pixels, width, height, 4, true)
    out.chunk('IDAT', deflate(raw, { level: options.level ?? 9 }))
  }
  out.chunk('IEND', new Uint8Array(0))
  return out.bytes()
}

/** True when the bytes start with the PNG signature. */
export function isPng(bytes: Uint8Array): boolean {
  return bytes.length > 8 && SIGNATURE.every((b, i) => bytes[i] === b)
}

/** Decodes PNG bytes to 8-bit RGBA. Throws a readable error on anything invalid. */
export function decodePng(bytes: Uint8Array): RgbaImage & { data: Uint8ClampedArray } {
  if (!isPng(bytes)) throw new Error('Not a PNG file.')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let pos = 8
  let width = 0
  let height = 0
  let depth = 0
  let colorType = 0
  let interlace = 0
  let plte: Uint8Array | null = null
  let trns: Uint8Array | null = null
  const idat: Uint8Array[] = []
  let idatSize = 0
  while (pos + 8 <= bytes.length) {
    const length = view.getUint32(pos)
    const type = String.fromCharCode(bytes[pos + 4]!, bytes[pos + 5]!, bytes[pos + 6]!, bytes[pos + 7]!)
    const start = pos + 8
    const end = start + length
    if (end + 4 > bytes.length) throw new Error('PNG file is truncated.')
    const body = bytes.subarray(start, end)
    if (type === 'IHDR') {
      width = view.getUint32(start)
      height = view.getUint32(start + 4)
      depth = body[8]!
      colorType = body[9]!
      interlace = body[12]!
    } else if (type === 'PLTE') plte = body
    else if (type === 'tRNS') trns = body
    else if (type === 'IDAT') {
      idat.push(body)
      idatSize += body.length
    } else if (type === 'IEND') break
    pos = end + 4
  }
  if (!width || !height) throw new Error('PNG file has no image header.')
  if (width * height > MAX_PNG_PIXELS) throw new Error(`PNG image is too large (${width} x ${height}).`)
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0
  if (!channels || ![1, 2, 4, 8, 16].includes(depth)) throw new Error(`Unsupported PNG format (color type ${colorType}, depth ${depth}).`)
  if (colorType === 3 && !plte) throw new Error('Indexed PNG without a palette.')
  const joined = new Uint8Array(idatSize)
  let p = 0
  for (const part of idat) {
    joined.set(part, p)
    p += part.length
  }
  const bitsPerPixel = channels * depth
  const bpp = Math.max(1, bitsPerPixel >> 3)
  const passes = interlace
    ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    : [[0, 0, 1, 1]]
  let expected = 0
  for (const [x0, y0, dx, dy] of passes) {
    const pw = Math.ceil((width - x0!) / dx!)
    const ph = Math.ceil((height - y0!) / dy!)
    if (pw > 0 && ph > 0) expected += (Math.ceil((pw * bitsPerPixel) / 8) + 1) * ph
  }
  const raw = inflate(joined, expected + 1024, expected)
  const out = new Uint8ClampedArray(width * height * 4)
  const maxValue = (1 << depth) - 1
  let offset = 0
  for (const [x0, y0, dx, dy] of passes) {
    const pw = Math.ceil((width - x0!) / dx!)
    const ph = Math.ceil((height - y0!) / dy!)
    if (pw <= 0 || ph <= 0) continue
    const stride = Math.ceil((pw * bitsPerPixel) / 8)
    let prev = new Uint8Array(stride)
    for (let y = 0; y < ph; y++) {
      if (offset + 1 + stride > raw.length) throw new Error('PNG image data is truncated.')
      const filter = raw[offset]!
      const line = raw.slice(offset + 1, offset + 1 + stride)
      offset += stride + 1
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? line[i - bpp]! : 0
        const b = prev[i]!
        const c = i >= bpp ? prev[i - bpp]! : 0
        let v = line[i]!
        switch (filter) {
          case 0: break
          case 1: v += a; break
          case 2: v += b; break
          case 3: v += (a + b) >> 1; break
          case 4: v += paeth(a, b, c); break
          default: throw new Error(`Invalid PNG row filter ${filter}.`)
        }
        line[i] = v & 255
      }
      prev = line
      const sample = (index: number): number => {
        if (depth === 8) return line[index]!
        if (depth === 16) return line[index * 2]!
        const bit = index * depth
        const v = (line[bit >> 3]! >> (8 - depth - (bit & 7))) & maxValue
        return v
      }
      const scale = (v: number) => (colorType === 3 ? v : depth < 8 ? Math.round((v * 255) / maxValue) : v)
      for (let x = 0; x < pw; x++) {
        const tx = x0! + x * dx!
        const ty = y0! + y * dy!
        const o = (ty * width + tx) * 4
        let r: number
        let g: number
        let bl: number
        let al = 255
        if (colorType === 3) {
          const index = sample(x)
          r = plte![index * 3] ?? 0
          g = plte![index * 3 + 1] ?? 0
          bl = plte![index * 3 + 2] ?? 0
          al = trns && index < trns.length ? trns[index]! : 255
        } else if (colorType === 0 || colorType === 4) {
          const raw16 = depth === 16 ? (line[x * channels * 2]! << 8) | line[x * channels * 2 + 1]! : -1
          r = g = bl = scale(sample(x * channels))
          if (colorType === 4) al = scale(sample(x * channels + 1))
          else if (trns && trns.length >= 2) {
            const key = (trns[0]! << 8) | trns[1]!
            const value = depth === 16 ? raw16 : sample(x)
            if (value === key) al = 0
          }
        } else {
          r = scale(sample(x * channels))
          g = scale(sample(x * channels + 1))
          bl = scale(sample(x * channels + 2))
          if (colorType === 6) al = scale(sample(x * channels + 3))
          else if (trns && trns.length >= 6 && depth === 8) {
            if (r === trns[1] && g === trns[3] && bl === trns[5]) al = 0
          }
        }
        out[o] = r
        out[o + 1] = g
        out[o + 2] = bl
        out[o + 3] = al
      }
    }
  }
  return { width, height, data: out }
}
