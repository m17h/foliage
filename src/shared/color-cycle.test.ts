import { describe, expect, it } from 'vitest'
import {
  activeCycles,
  cycleLimitProblem,
  applyCyclesToRgba,
  colorCycle,
  ColorCycleSchema,
  cyclePeriod,
  cyclePosition,
  cycleMatches,
  cycleStep,
  cycleValueMap,
  describeCycle,
  MAX_CYCLES,
  shiftedIndex,
} from './color-cycle'
import { parseSpriteSheet, serializeSpriteSheet } from './sprite'
import { SpriteComponentSchema } from './scene'
import { parseTilemapDoc, serializeTilemapDoc, TilemapDocSchema, defaultLayers } from './tilemap/format'
import { TilesetFileSchema } from './tilemap/imported'

const RAMP = ['#102040', '#204080', '#4080c0', '#80c0ff']

describe('color cycle timing', () => {
  it('loops round and round at its speed', () => {
    const c = colorCycle({ colors: RAMP, speed: 4 })
    const offsets = [0, 0.25, 0.5, 0.75, 1, 1.25].map((t) => cycleStep(c, t + 0.01).a)
    expect(offsets).toEqual([0, 1, 2, 3, 0, 1])
    expect(cyclePeriod(c)).toBe(4)
  })

  it('goes to the end and back in back-and-forth mode', () => {
    const c = colorCycle({ colors: RAMP, speed: 1, mode: 'back-and-forth' })
    const offsets = Array.from({ length: 8 }, (_, i) => cycleStep(c, i + 0.5).a)
    expect(offsets).toEqual([0, 1, 2, 3, 2, 1, 0, 1])
    expect(cyclePeriod(c)).toBe(6)
  })

  it('holds still when off, at speed 0 or with one color', () => {
    expect(cycleStep(colorCycle({ colors: RAMP, on: false }), 3)).toEqual({ a: 0, b: 0, mix: 0 })
    expect(cycleStep(colorCycle({ colors: RAMP, speed: 0 }), 3).a).toBe(0)
    expect(cycleStep({ ...colorCycle({ colors: RAMP }), colors: ['#fff'] }, 3).a).toBe(0)
  })

  it('blends towards the next step only when smooth', () => {
    const hard = cycleStep(colorCycle({ colors: RAMP, speed: 1 }), 2.25)
    expect(hard).toEqual({ a: 2, b: 3, mix: 0 })
    const soft = cycleStep(colorCycle({ colors: RAMP, speed: 1, smooth: true }), 2.25)
    expect(soft.a).toBe(2)
    expect(soft.mix).toBeCloseTo(0.25)
  })

  it('makes uneven steps that never run backwards and keep the average speed', () => {
    const c = colorCycle({ colors: RAMP, speed: 6, unevenness: 1 })
    let last = -Infinity
    const lengths: number[] = []
    let stepStart = 0
    let step = 0
    for (let t = 0; t < 20; t += 0.001) {
      const p = cyclePosition(c, t, 3)
      expect(p).toBeGreaterThanOrEqual(last - 1e-9)
      last = p
      if (Math.floor(p) !== step) {
        lengths.push(t - stepStart)
        stepStart = t
        step = Math.floor(p)
      }
    }
    expect(Math.abs(last - 120)).toBeLessThan(1)
    // Uneven: step lengths differ clearly (steady steps would all be 1/6 s).
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeGreaterThan(0.05)
    // Steady cycles are exact.
    expect(cyclePosition(colorCycle({ colors: RAMP, speed: 6 }), 2)).toBeCloseTo(12)
  })

  it('shifts colors so a pattern drawn in order flows from the first color towards the last', () => {
    // Pixel k shows colors[k - a]: after one step the first color shows where the second was drawn.
    expect(shiftedIndex(1, 1, 4)).toBe(0)
    expect(shiftedIndex(0, 1, 4)).toBe(3)
  })
})

describe('recoloring pixels', () => {
  const pixel = (hex: string, alpha = 255) => {
    const n = parseInt(hex.slice(1), 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha]
  }

  it('moves exact colors along the ramp and leaves the rest and alpha alone', () => {
    const data = new Uint8ClampedArray([...pixel(RAMP[0]!), ...pixel(RAMP[1]!, 128), ...pixel('#ff0000'), ...pixel(RAMP[3]!, 0)])
    applyCyclesToRgba(data, [colorCycle({ colors: RAMP, speed: 1 })], 1.5)
    expect([...data.slice(0, 4)]).toEqual(pixel(RAMP[3]!))
    expect([...data.slice(4, 8)]).toEqual(pixel(RAMP[0]!, 128))
    expect([...data.slice(8, 12)]).toEqual(pixel('#ff0000'))
    expect([...data.slice(12, 16)]).toEqual(pixel(RAMP[3]!, 0))
  })

  it('matches near colors only within the tolerance (imported art)', () => {
    const near = [0x13, 0x23, 0x43, 255]
    const exact = new Uint8ClampedArray(near)
    applyCyclesToRgba(exact, [colorCycle({ colors: RAMP, speed: 1 })], 1.5)
    expect([...exact]).toEqual(near)
    const loose = new Uint8ClampedArray(near)
    applyCyclesToRgba(loose, [colorCycle({ colors: RAMP, speed: 1, tolerance: 4 })], 1.5)
    expect([...loose]).toEqual(pixel(RAMP[3]!))
  })

  it('blends between steps when smooth', () => {
    const data = new Uint8ClampedArray(pixel('#000000'))
    applyCyclesToRgba(data, [colorCycle({ colors: ['#000000', '#ffffff'], speed: 1, smooth: true })], 0.5)
    expect(data[0]).toBeGreaterThan(100)
    expect(data[0]).toBeLessThan(160)
  })

  it('tells which colors cycle', () => {
    const cycles = [colorCycle({ colors: RAMP, tolerance: 3 })]
    expect(cycleMatches(cycles, 0x11, 0x21, 0x41)).toBe(true)
    expect(cycleMatches(cycles, 0x20, 0x20, 0x40)).toBe(false)
  })

  it('maps palette values exactly for indexed art', () => {
    const map = cycleValueMap([{ values: [3, 5, 7], cycle: colorCycle({ colors: RAMP.slice(0, 3), speed: 1 }) }], 1.5)
    expect([map[3], map[5], map[7], map[4]]).toEqual([7, 3, 5, 4])
  })

  it('keeps at most 8 cycles and 64 colors together, switched-off ones left out', () => {
    const many = Array.from({ length: 12 }, () => colorCycle({ colors: RAMP }))
    expect(activeCycles(many)).toHaveLength(MAX_CYCLES)
    const big = Array.from({ length: 3 }, () => colorCycle({ colors: Array.from({ length: 30 }, (_, i) => `#0000${i.toString(16).padStart(2, '0')}`) }))
    expect(activeCycles(big)).toHaveLength(2)
    expect(activeCycles([colorCycle({ colors: RAMP, on: false })], [colorCycle({ colors: RAMP })])).toHaveLength(1)
    expect(describeCycle(colorCycle({ name: 'water', colors: RAMP, mode: 'back-and-forth', unevenness: 0.3 }), 0)).toBe('water: 4 colors, 8 steps/s, back-and-forth, unevenness 0.3')
  })

  it('a cycle too big for what is left is skipped, smaller ones after it still act, and the ones left out are named', () => {
    const ramp = (n: number) => Array.from({ length: n }, (_, i) => `#00${i.toString(16).padStart(2, '0')}00`)
    const sheet = [colorCycle({ name: 'sea', colors: ramp(30) }), colorCycle({ name: 'lava', colors: ramp(30) })]
    const own = [colorCycle({ name: 'falls', colors: ramp(10) }), colorCycle({ name: 'runes', colors: RAMP })]
    // 30 + 30 fit, 10 more do not (70 > 64), the 4 of runes do.
    expect(activeCycles(sheet, own).map((c) => c.name)).toEqual(['sea', 'lava', 'runes'])
    const problem = cycleLimitProblem('"art/cave.sprite.json"', sheet, own)!
    expect(problem).toContain('"falls" (10 colors)')
    expect(problem).not.toContain('"runes"')
    expect(problem).toMatch(/at most 8 cycles and 64 colors in all/)
    expect(cycleLimitProblem('x', sheet)).toBeNull()
    // Nine small cycles: the ninth is left out.
    const nine = Array.from({ length: 9 }, (_, i) => colorCycle({ name: `c${i}`, colors: RAMP }))
    expect(cycleLimitProblem('x', nine)).toContain('"c8"')
    // Switched-off cycles are no problem.
    expect(cycleLimitProblem('x', [...nine.slice(0, 8), colorCycle({ colors: RAMP, on: false })])).toBeNull()
  })
})

describe('cycles in files', () => {
  it('validates cycles and fills defaults', () => {
    expect(ColorCycleSchema.safeParse({ colors: ['#fff'] }).success).toBe(false)
    expect(ColorCycleSchema.safeParse({ colors: ['#fff', 'blue'] }).success).toBe(false)
    expect(ColorCycleSchema.parse({ colors: ['#fff', '#000'] })).toEqual({ colors: ['#fff', '#000'], speed: 8, mode: 'loop', unevenness: 0, smooth: false, on: true })
  })

  it('round-trips sprite sheets with cycles; sheets without them stay as they were', () => {
    const text = JSON.stringify({ format: 'foliage.sprite', image: 'water.png', cycles: [{ name: 'water', colors: RAMP, speed: 6 }] })
    const parsed = parseSpriteSheet(text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.sheet.cycles?.[0]).toMatchObject({ name: 'water', speed: 6, mode: 'loop' })
    const again = parseSpriteSheet(serializeSpriteSheet(parsed.sheet))
    expect(again.ok && again.sheet.cycles).toEqual(parsed.sheet.cycles)
    const plain = parseSpriteSheet(JSON.stringify({ image: 'a.png' }))
    expect(plain.ok && 'cycles' in plain.sheet).toBe(false)
  })

  it('takes cycles on sprite components (optional, absent by default)', () => {
    expect('cycles' in SpriteComponentSchema.parse({})).toBe(false)
    expect(SpriteComponentSchema.parse({ cycles: [{ colors: RAMP }] }).cycles).toHaveLength(1)
    expect(SpriteComponentSchema.safeParse({ cycles: Array.from({ length: 9 }, () => ({ colors: RAMP })) }).success).toBe(false)
  })

  it('round-trips tile maps and tilesets with cycles', () => {
    const doc = TilemapDocSchema.parse({ size: [8, 8], layers: defaultLayers('top'), cycles: [{ name: 'water', colors: RAMP, mode: 'back-and-forth' }] })
    const back = parseTilemapDoc(serializeTilemapDoc(doc))
    expect(back.ok && back.doc.cycles).toEqual(doc.cycles)
    const old = TilemapDocSchema.parse({ size: [8, 8], layers: defaultLayers('top') })
    expect('cycles' in old).toBe(false)
    expect(TilesetFileSchema.parse({ tileSize: [16, 16], image: 'lava.png', cycles: [{ colors: RAMP }] }).cycles).toHaveLength(1)
  })
})
