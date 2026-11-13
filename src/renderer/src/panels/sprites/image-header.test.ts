import { describe, expect, it } from 'vitest'
import { readImageSize } from './image-header'

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)))

const u32be = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const u16le = (n: number) => [n & 255, (n >> 8) & 255]

describe('readImageSize', () => {
  it('reads PNG', () => {
    const png = bytes([0x89], 'PNG', [13, 10, 26, 10], u32be(13), 'IHDR', u32be(640), u32be(48), [8, 6, 0, 0, 0])
    expect(readImageSize(png)).toEqual({ width: 640, height: 48 })
  })
  it('reads GIF', () => {
    expect(readImageSize(bytes('GIF89a', u16le(32), u16le(16), [0, 0]))).toEqual({ width: 32, height: 16 })
  })
  it('reads JPEG start-of-frame after other segments', () => {
    const jpeg = bytes([0xff, 0xd8], [0xff, 0xe0, 0, 4, 0, 0], [0xff, 0xc0, 0, 17, 8, 0, 120, 0, 200, 3], new Array(12).fill(0))
    expect(readImageSize(jpeg)).toEqual({ width: 200, height: 120 })
  })
  it('reads WebP (lossless and extended)', () => {
    const w = 300 - 1
    const h = 150 - 1
    const bits = w | (h << 14)
    const vp8l = bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8L', [0, 0, 0, 0], [0x2f], [bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >> 24) & 255], new Array(8).fill(0))
    expect(readImageSize(vp8l)).toEqual({ width: 300, height: 150 })
    const vp8x = bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8X', [10, 0, 0, 0], [0, 0, 0, 0], [99, 0, 0], [49, 0, 0], [0, 0])
    expect(readImageSize(vp8x)).toEqual({ width: 100, height: 50 })
  })
  it('returns null for anything else', () => {
    expect(readImageSize(bytes('hello world, not an image at all'))).toBeNull()
  })
})
