/**
 * Icons for exported games (pure, no Electron): a small PNG encoder, the
 * neutral icon a game gets when its project has none, and the Windows .ico
 * and macOS .icns containers. Both containers hold PNG images, which every
 * Windows since Vista and every macOS since 10.7 read at all sizes.
 */
import { crc32, deflateSync } from 'node:zlib'

/** Sizes in the Windows .ico (Explorer lists, tiles, large icons). */
export const ICO_SIZES = [16, 32, 48, 256] as const
/** Sizes in the macOS .icns (Finder and the Dock pick the nearest; 1024 is rarely needed). */
export const ICNS_SIZES = [16, 32, 64, 128, 256, 512] as const

export interface SizedPng {
  size: number
  png: Uint8Array
}

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'latin1')
  out.set(data, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)) >>> 0, 8 + data.length)
  return out
}

/** A PNG of `width` × `height` RGBA pixels (row by row, 4 bytes each). */
export function encodePng(rgba: Uint8Array, width: number, height: number): Buffer {
  if (rgba.length !== width * height * 4) throw new Error('The pixel data does not match the image size.')
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bits per channel
  header[9] = 6 // RGBA
  const rows = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    rows[y * (width * 4 + 1)] = 0 // no filter
    rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1)
  }
  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', new Uint8Array(0))])
}

/** Width and height of a PNG, or null when the bytes are not one. */
export function pngSize(png: Uint8Array): { width: number; height: number } | null {
  if (png.length < 24 || !PNG_SIGNATURE.every((b, i) => png[i] === b)) return null
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/**
 * The neutral game icon: a rounded slate tile with a soft "play" triangle.
 * Drawn with 4×4 supersampling so small sizes stay smooth.
 */
export function defaultIconRgba(size: number): Uint8Array {
  const out = new Uint8Array(size * size * 4)
  const samples = 4
  const radius = 0.22
  const inside = (u: number, v: number) => {
    // Rounded square covering [0.04, 0.96].
    const lo = 0.04 + radius
    const hi = 0.96 - radius
    const dx = Math.max(lo - u, 0, u - hi)
    const dy = Math.max(lo - v, 0, v - hi)
    return dx * dx + dy * dy <= radius * radius
  }
  // Play triangle, its centroid slightly right of the middle.
  const ax = 0.39, ay = 0.29, bx = 0.39, by = 0.71, cx = 0.73, cy = 0.5
  const inTriangle = (u: number, v: number) => {
    const d1 = (u - bx) * (ay - by) - (ax - bx) * (v - by)
    const d2 = (u - cx) * (by - cy) - (bx - cx) * (v - cy)
    const d3 = (u - ax) * (cy - ay) - (cx - ax) * (v - ay)
    const neg = d1 < 0 || d2 < 0 || d3 < 0
    const pos = d1 > 0 || d2 > 0 || d3 > 0
    return !(neg && pos)
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let tile = 0
      let mark = 0
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (x + (sx + 0.5) / samples) / size
          const v = (y + (sy + 0.5) / samples) / size
          if (!inside(u, v)) continue
          tile++
          if (inTriangle(u, v)) mark++
        }
      }
      const n = samples * samples
      const coverage = tile / n
      if (coverage === 0) continue
      const t = mark / Math.max(1, tile)
      // Slate gradient, lighter at the top; the mark is a warm off-white.
      const v = y / Math.max(1, size - 1)
      const r = Math.round((0x3b + (0x22 - 0x3b) * v) * (1 - t) + 0xf2 * t)
      const g = Math.round((0x47 + (0x29 - 0x47) * v) * (1 - t) + 0xee * t)
      const b = Math.round((0x63 + (0x3a - 0x63) * v) * (1 - t) + 0xe4 * t)
      const i = (y * size + x) * 4
      out[i] = r
      out[i + 1] = g
      out[i + 2] = b
      out[i + 3] = Math.round(coverage * 255)
    }
  }
  return out
}

/** The neutral icon as PNGs, one per size. */
export function defaultIconPngs(sizes: readonly number[]): SizedPng[] {
  return sizes.map((size) => ({ size, png: encodePng(defaultIconRgba(size), size, size) }))
}

/** A Windows .ico holding the PNGs as they are (one entry per size, largest last). */
export function buildIco(images: readonly SizedPng[]): Buffer {
  if (images.length === 0 || images.length > 255) throw new Error('An icon needs between 1 and 255 images.')
  const sorted = [...images].sort((a, b) => a.size - b.size)
  for (const image of sorted) {
    const dims = pngSize(image.png)
    if (!dims || dims.width !== image.size || dims.height !== image.size || image.size > 256) throw new Error(`The ${image.size}×${image.size} icon image is not a square PNG of that size.`)
  }
  const header = Buffer.alloc(6 + 16 * sorted.length)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // icon
  header.writeUInt16LE(sorted.length, 4)
  let offset = header.length
  sorted.forEach((image, i) => {
    const at = 6 + 16 * i
    header[at] = image.size >= 256 ? 0 : image.size
    header[at + 1] = image.size >= 256 ? 0 : image.size
    header[at + 2] = 0 // no palette
    header[at + 3] = 0
    header.writeUInt16LE(1, at + 4) // planes
    header.writeUInt16LE(32, at + 6) // bits per pixel
    header.writeUInt32LE(image.png.length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += image.png.length
  })
  return Buffer.concat([header, ...sorted.map((image) => Buffer.from(image.png))])
}

/** Sizes (and byte lengths) of the images in a .ico, for checks. */
export function readIcoSizes(ico: Uint8Array): number[] {
  const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength)
  if (ico.length < 6 || view.getUint16(0, true) !== 0 || view.getUint16(2, true) !== 1) throw new Error('Not an .ico file.')
  const count = view.getUint16(4, true)
  return Array.from({ length: count }, (_, i) => ico[6 + 16 * i] || 256)
}

const ICNS_TYPES: Record<number, string> = { 16: 'icp4', 32: 'icp5', 64: 'icp6', 128: 'ic07', 256: 'ic08', 512: 'ic09', 1024: 'ic10' }

/** A macOS .icns holding the PNGs (sizes 16, 32, 64, 128, 256, 512 or 1024). */
export function buildIcns(images: readonly SizedPng[]): Buffer {
  const parts: Buffer[] = []
  for (const image of [...images].sort((a, b) => a.size - b.size)) {
    const type = ICNS_TYPES[image.size]
    if (!type) throw new Error(`A macOS icon cannot hold a ${image.size}×${image.size} image.`)
    const head = Buffer.alloc(8)
    head.write(type, 0, 'latin1')
    head.writeUInt32BE(8 + image.png.length, 4)
    parts.push(head, Buffer.from(image.png))
  }
  const body = Buffer.concat(parts)
  const head = Buffer.alloc(8)
  head.write('icns', 0, 'latin1')
  head.writeUInt32BE(8 + body.length, 4)
  return Buffer.concat([head, body])
}

/** The entry types in a .icns, for checks. */
export function readIcnsTypes(icns: Uint8Array): string[] {
  const buf = Buffer.from(icns.buffer, icns.byteOffset, icns.byteLength)
  if (buf.toString('latin1', 0, 4) !== 'icns' || buf.readUInt32BE(4) !== buf.length) throw new Error('Not an .icns file.')
  const types: string[] = []
  for (let at = 8; at + 8 <= buf.length; ) {
    const length = buf.readUInt32BE(at + 4)
    if (length < 8) break
    types.push(buf.toString('latin1', at, at + 4))
    at += length
  }
  return types
}
