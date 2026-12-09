import { describe, expect, it } from 'vitest'
import { EffectDocSchema, validateEffect, type EffectDocInput } from '@shared/effects/format'
import { dissolveThreshold } from '@shared/sprite-dissolve'
import { distortCalm } from '@shared/effects/distort'
import { EffectSim, PARTICLE, PARTICLE_STRIDE, PICTURE_FALLBACK_COUNT, type SimFrame } from './sim'
import { makePictureSource, pictureCells, pictureChunk, unpackCellColor, type PixelReader } from './source'

/** A 4 x 4 picture: the bottom two rows red, top-left pixel blue, the rest see-through. */
const SMALL: PixelReader = (x, y, out) => {
  const red = y < 2
  const blue = x === 0 && y === 3
  out[0] = red ? 255 : 0
  out[1] = 0
  out[2] = blue ? 255 : 0
  out[3] = red || blue ? 255 : 0
}

const FRAME: SimFrame = { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], windX: 0, windZ: 0, ground: null }

const doc = (part: Record<string, unknown>, extra: Partial<EffectDocInput> = {}) =>
  EffectDocSchema.parse({ format: 'foliage.effect', loop: false, duration: 1, emitters: [{ name: 'pieces', lifetime: 1, speed: 0, rotation: 0, shape: { type: 'picture' }, ...part }], ...extra })

/** A picture 2 m wide and 2 m tall standing at x = 10. */
const quad = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 10, 1, 0, 1]

describe('the object\'s picture as a source', () => {
  it('cuts drawn pixels into cells in dissolve order, with their colors', () => {
    const cut = pictureCells(SMALL, { width: 4, height: 4 })
    expect(cut.count).toBe(9)
    const ts: number[] = []
    for (let i = 0; i < cut.count; i++) {
      const x = Math.round((cut.cells[i * 3]! + 0.5) * 4 - 0.5)
      const y = Math.round((cut.cells[i * 3 + 1]! + 0.5) * 4 - 0.5)
      ts.push(dissolveThreshold('noise', x, y, 4, 4))
      const rgb = [0, 0, 0]
      expect(unpackCellColor(cut.cells[i * 3 + 2]!, rgb)).toBe(true)
      if (y === 3) expect(rgb[2]).toBeCloseTo(1)
      else expect(rgb[0]).toBeCloseTo(1)
    }
    expect([...ts].sort((a, b) => a - b)).toEqual(ts)
  })

  it('makes bigger pieces when asked, or when the picture has more pixels than the part may have', () => {
    expect(pictureChunk(64, 64, { max: 2048 })).toBe(2)
    expect(pictureChunk(16, 16, { max: 2048 })).toBe(1)
    expect(pictureChunk(16, 16, { chunk: 4 })).toBe(4)
    // Blocks of 2 x 2: the two red ones, and the one with a blue pixel (a quarter of it drawn); the empty one is none.
    const cut = pictureCells(SMALL, { width: 4, height: 4, chunk: 2 })
    expect(cut.count).toBe(3)
  })

  it('sends one piece per cell from where it is, as big as it is, in its color', () => {
    const cut = pictureCells(SMALL, { width: 4, height: 4 })
    const source = makePictureSource(cut, 4, 4, () => quad, true)
    const sim = new EffectSim(doc({ bursts: [{ time: 0, count: 5000 }], max: 100 }), { source })
    sim.step(1 / 30, FRAME)
    const e = sim.emitters[0]!
    expect(e.count).toBe(9)
    for (let i = 0; i < e.count; i++) {
      const o = i * PARTICLE_STRIDE
      // Half a meter a pixel (2 m / 4 px), inside the picture's square at x 9..11, y 0..2.
      expect(e.data[o + PARTICLE.SIZE]).toBeCloseTo(0.5)
      expect(e.data[o + PARTICLE.X]!).toBeGreaterThan(9)
      expect(e.data[o + PARTICLE.X]!).toBeLessThan(11)
      expect(e.data[o + PARTICLE.Y]!).toBeGreaterThan(0)
      expect(e.data[o + PARTICLE.Y]!).toBeLessThan(2)
      expect(e.data[o + PARTICLE.COLOR]!).toBeGreaterThanOrEqual(1)
    }
    // Broken once: nothing more comes, and it said it is all gone.
    expect(source.emitted).toBe(9)
    sim.step(1 / 30, FRAME)
    expect(e.count).toBe(9)
  })

  it('crumbles over its break time, telling how much went', () => {
    const shares: number[] = []
    const cut = pictureCells(SMALL, { width: 4, height: 4 })
    const source = makePictureSource(cut, 4, 4, () => quad, true)
    source.onProgress = (s) => shares.push(s)
    const sim = new EffectSim(doc({ shape: { type: 'picture', breakTime: 0.5 }, rate: 0, max: 100, lifetime: 5 }, { duration: 1 }), { source })
    for (let t = 0; t < 0.25; t += 1 / 30) sim.step(1 / 30, FRAME)
    expect(source.emitted).toBeGreaterThan(2)
    expect(source.emitted).toBeLessThan(9)
    for (let t = 0; t < 0.5; t += 1 / 30) sim.step(1 / 30, FRAME)
    expect(source.emitted).toBe(9)
    expect(shares[shares.length - 1]).toBe(1)
    expect([...shares].sort((a, b) => a - b)).toEqual(shares)
  })

  it('comes from a small ball, a few at a time, without a picture', () => {
    const sim = new EffectSim(doc({ bursts: [{ time: 0, count: 5000 }], max: 5000, shape: { type: 'picture', radius: 0.5 } }))
    sim.step(1 / 30, FRAME)
    expect(sim.emitters[0]!.count).toBe(PICTURE_FALLBACK_COUNT)
  })

  it('validates: picture pieces are particles; bends are particles that draw no color', () => {
    const base = { format: 'foliage.effect', emitters: [{ name: 'a', rate: 1 }] }
    expect(validateEffect({ ...base, emitters: [{ name: 'a', rate: 1, distort: { kind: 'shockwave' } }] }).ok).toBe(true)
    expect(validateEffect({ ...base, emitters: [{ name: 'a', rate: 1, distort: {}, beam: {} }] }).ok).toBe(false)
    expect(validateEffect({ ...base, emitters: [{ name: 'a', rate: 1, distort: {}, shape: { type: 'picture' } }] }).ok).toBe(false)
    expect(validateEffect({ ...base, emitters: [{ name: 'a', rate: 1, distort: { kind: 'tornado' } }] }).ok).toBe(false)
    const crumble = validateEffect({ ...base, emitters: [{ name: 'a', rate: 0, shape: { type: 'picture', breakTime: 1 } }] })
    expect(crumble.ok && crumble.warnings).toEqual([])
  })
})

describe('bends and the player\'s shaking setting', () => {
  it('turns shockwaves and screen-filling bends down, leaves small shimmers', () => {
    expect(distortCalm('shockwave', 0.1, 1)).toBe(1)
    expect(distortCalm('shockwave', 0.1, 0.3)).toBe(0.3)
    expect(distortCalm('haze', 0.1, 0.3)).toBe(1)
    expect(distortCalm('wobble', 0.8, 0)).toBe(0)
    expect(distortCalm('swirl', 0.2, 0)).toBe(1)
  })
})
