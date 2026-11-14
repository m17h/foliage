import { deflateSync, inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { base64ToBytes, bytesToBase64 } from '@shared/pixel/base64'
import { decodePng, encodePng } from '@shared/pixel/png'
import { deflate, inflate, limitedCodeLengths } from '@shared/pixel/zlib'

function rand(seed: number) {
  let s = seed
  return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
}

describe('zlib', () => {
  const samples: Uint8Array[] = [
    new Uint8Array(0),
    new Uint8Array([1]),
    new Uint8Array(100_000),
    Uint8Array.from({ length: 70_000 }, (_, i) => (i * 7) % 13),
    (() => { const r = rand(3); return Uint8Array.from({ length: 50_000 }, () => Math.floor(r() * 256)) })(),
    (() => { const r = rand(9); return Uint8Array.from({ length: 200_000 }, (_, i) => (r() < 0.05 ? Math.floor(r() * 8) : i % 5)) })(),
  ]
  it('round-trips through node zlib in both directions', () => {
    for (const data of samples) {
      for (const level of [1, 6, 9]) {
        const ours = deflate(data, { level })
        expect(new Uint8Array(inflateSync(ours))).toEqual(data)
      }
      expect(inflate(new Uint8Array(deflateSync(data)))).toEqual(data)
      expect(inflate(new Uint8Array(deflateSync(data, { level: 0 })))).toEqual(data)
    }
  })
  it('compresses close to zlib on repetitive data and is deterministic', () => {
    const data = samples[5]!
    const ours = deflate(data, { level: 9 })
    expect(ours.length).toBeLessThan(deflateSync(data, { level: 9 }).length * 1.15)
    expect(deflate(data, { level: 9 })).toEqual(ours)
  })
  it('limits code lengths', () => {
    const freqs = Array.from({ length: 40 }, (_, i) => 2 ** Math.min(i, 30))
    const lengths = limitedCodeLengths(freqs, 7)
    expect(Math.max(...lengths)).toBeLessThanOrEqual(7)
    expect([...lengths].reduce((s, l) => s + 2 ** -l, 0)).toBeLessThanOrEqual(1)
  })
  it('rejects corrupt or oversized data', () => {
    expect(() => inflate(new Uint8Array([1, 2, 3, 4, 5, 6]))).toThrow()
    expect(() => inflate(new Uint8Array(deflateSync(new Uint8Array(10_000))), 100)).toThrow(/larger than allowed/)
  })
})

describe('base64', () => {
  it('matches Buffer', () => {
    for (const n of [0, 1, 2, 3, 4, 5, 1000]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37) & 255)
      expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'))
      expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes)
    }
  })
})

describe('png', () => {
  it('round-trips indexed and truecolor images exactly, including partial alpha', () => {
    const small = { width: 3, height: 2, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0, 10, 20, 30, 128, 1, 2, 3, 255, 255, 0, 0, 255, 0, 0, 0, 0]) }
    const decoded = decodePng(encodePng(small))
    expect(decoded.width).toBe(3)
    // Fully transparent pixels decode as 0,0,0,0.
    expect(Array.from(decoded.data)).toEqual(Array.from(small.data))
    const r = rand(5)
    const big = { width: 40, height: 30, data: new Uint8ClampedArray(40 * 30 * 4).map((_, i) => (i % 4 === 3 ? 255 : Math.floor(r() * 256))) }
    expect(Array.from(decodePng(encodePng(big)).data)).toEqual(Array.from(big.data))
    expect(encodePng(big, { indexed: false }).length).toBeGreaterThan(0)
  })
  it('writes 1-bit images for two colors (packed rows)', () => {
    const img = { width: 9, height: 3, data: new Uint8ClampedArray(9 * 3 * 4).map((_, i) => (i % 4 === 3 ? 255 : (Math.floor(i / 4) % 2) * 255)) }
    const bytes = encodePng(img)
    expect(bytes[24]).toBe(1)
    expect(Array.from(decodePng(bytes).data)).toEqual(Array.from(img.data))
  })
})
