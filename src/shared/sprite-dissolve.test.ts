import { describe, expect, it } from 'vitest'
import { DEFAULT_DISSOLVE, dissolveGrain, dissolveHash, dissolveState, dissolveThreshold, SpriteDissolveSchema } from './sprite-dissolve'
import { SpriteComponentSchema } from './scene'

/** The GLSL hash (runtime/render/sprites/dissolve.ts) step by step in exact unsigned 32-bit arithmetic. */
function glslHash(x: number, y: number): number {
  const M = 0xffffffffn
  const u = (v: number) => BigInt.asUintN(32, BigInt(v))
  let h = (u(x) * 1664525n + u(y) * 1013904223n + 374761393n) & M
  h ^= h >> 15n
  h = (h * 0x85ebca6bn) & M
  h ^= h >> 13n
  h = (h * 0xc2b2ae35n) & M
  h ^= h >> 16n
  return Number(h >> 8n) / 16777216
}

describe('sprite dissolve', () => {
  it('hashes pixels with the same bits as the shader', () => {
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [15, 15], [255, 3], [4095, 4095], [-1, 7], [37, -2]] as const) {
      expect(dissolveHash(x, y), `${x},${y}`).toBe(glslHash(x, y))
    }
  })

  it('gives every pixel a threshold strictly inside 0..1, so 0 shows all and 1 none', () => {
    for (const pattern of ['noise', 'dither', 'bottom', 'top'] as const) {
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const t = dissolveThreshold(pattern, x, y, 16, 16)
          expect(t).toBeGreaterThan(0)
          expect(t).toBeLessThan(1)
          expect(dissolveState(t, 0, 0.1)).toBe('kept')
          expect(dissolveState(t, 1, 0.1)).toBe('gone')
        }
      }
    }
  })

  it('goes from the bottom up (or the top down) with a ragged edge', () => {
    const row = (pattern: 'bottom' | 'top', y: number) => Array.from({ length: 16 }, (_, x) => dissolveThreshold(pattern, x, y, 16, 16)).reduce((a, b) => a + b) / 16
    expect(row('bottom', 0)).toBeLessThan(row('bottom', 8))
    expect(row('bottom', 8)).toBeLessThan(row('bottom', 15))
    expect(row('top', 15)).toBeLessThan(row('top', 0))
  })

  it('dither spreads the pixels evenly: every 4 x 4 block loses one pixel per sixteenth', () => {
    const at = (amount: number) => {
      let gone = 0
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if (dissolveState(dissolveThreshold('dither', x, y, 16, 16), amount, 0) === 'gone') gone++
      return gone
    }
    expect(at(0.3)).toBeGreaterThanOrEqual(4)
    expect(at(0.3)).toBeLessThanOrEqual(6)
    expect(at(0.75)).toBeGreaterThanOrEqual(11)
  })

  it('has an edge just ahead of what is gone', () => {
    expect(dissolveState(0.42, 0.4, 0.05)).toBe('edge')
    expect(dissolveState(0.5, 0.4, 0.05)).toBe('kept')
    expect(dissolveState(0.39, 0.4, 0.05)).toBe('gone')
  })

  it('dissolves painted art in blobs and pixel art pixel by pixel', () => {
    expect(dissolveGrain(16, 16, false)).toBe(1)
    expect(dissolveGrain(512, 256, true)).toBeGreaterThan(8)
    // Blobs: neighbours inside a blob are close in time.
    const a = dissolveThreshold('noise', 100, 100, 512, 512, 12)
    const b = dissolveThreshold('noise', 101, 100, 512, 512, 12)
    expect(Math.abs(a - b)).toBeLessThan(0.05)
  })

  it('is an optional sprite field: old sprites read as before', () => {
    expect(SpriteComponentSchema.parse({ image: 'a.png' }).dissolve).toBeUndefined()
    expect(SpriteComponentSchema.parse({ image: 'a.png', dissolve: { amount: 0.5 } }).dissolve).toEqual({ ...DEFAULT_DISSOLVE, amount: 0.5 })
    expect(SpriteDissolveSchema.safeParse({ amount: 2 }).success).toBe(false)
    expect(SpriteDissolveSchema.safeParse({ pattern: 'spiral' }).success).toBe(false)
  })
})
