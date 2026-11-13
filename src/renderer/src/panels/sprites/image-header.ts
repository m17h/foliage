/**
 * Reads an image's pixel size from the first bytes of its file (PNG, JPEG,
 * GIF, WebP, BMP) without decoding it. Thumbnails use it to decide how
 * large to decode before any pixels are touched.
 */
export interface ImageSize {
  width: number
  height: number
}

/** Bytes worth reading to find the size of nearly every file (JPEG headers can be long). */
export const HEADER_BYTES = 64 * 1024

export function readImageSize(bytes: Uint8Array): ImageSize | null {
  const b = bytes
  const u16be = (o: number) => (b[o]! << 8) | b[o + 1]!
  const u16le = (o: number) => b[o]! | (b[o + 1]! << 8)
  const u32be = (o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0
  const u24le = (o: number) => b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16)
  const ascii = (o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n))
  const ok = (s: ImageSize | null) => (s && s.width > 0 && s.height > 0 ? s : null)

  if (b.length >= 24 && b[0] === 0x89 && ascii(1, 3) === 'PNG' && ascii(12, 4) === 'IHDR') {
    return ok({ width: u32be(16), height: u32be(20) })
  }
  if (b.length >= 10 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) {
    return ok({ width: u16le(6), height: u16le(8) })
  }
  if (b.length >= 26 && ascii(0, 2) === 'BM') {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
    return ok({ width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true)) })
  }
  if (b.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const chunk = ascii(12, 4)
    if (chunk === 'VP8X') return ok({ width: u24le(24) + 1, height: u24le(27) + 1 })
    if (chunk === 'VP8L' && b[20] === 0x2f) {
      const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)
      return ok({ width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 })
    }
    if (chunk === 'VP8 ') return ok({ width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff })
    return null
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let o = 2
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) return null
      const marker = b[o + 1]!
      if (marker === 0xff) {
        o++
        continue
      }
      // Start-of-frame markers carry the size (C0-CF except C4 DHT, C8 JPG, CC DAC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return ok({ width: u16be(o + 7), height: u16be(o + 5) })
      }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        o += 2
        continue
      }
      o += 2 + u16be(o + 2)
    }
  }
  return null
}
