import { describe, expect, it } from 'vitest'
import {
  CALM_WIND,
  DEFAULT_SWAY,
  gustSpeed,
  IDLE_BREEZE,
  MAX_BEND,
  nextSway,
  SpriteSwaySchema,
  stepSway,
  swayPhase,
  swayReach,
  swayRowShift,
  swayWindOf,
  touchPush,
  windBend,
  windParts,
  type SwayMover,
  type SwayWind,
} from './sway'
import { SpriteComponentSchema } from './scene'
import { builtinTerrain } from './tilemap/terrains'
import { terrainSway } from './tilemap/sway'
import { TilemapDocSchema } from './tilemap/format'
import { generateMap } from './tilemap/generate'

const EAST: SwayWind = { strength: 0.6, dirX: 1, dirY: 0 }

describe('sway setting', () => {
  it('is optional on sprites and fills its defaults', () => {
    expect(SpriteComponentSchema.parse({}).sway).toBeUndefined()
    expect(SpriteComponentSchema.parse({ sway: {} }).sway).toEqual(DEFAULT_SWAY)
    expect(DEFAULT_SWAY).toMatchObject({ amount: 0.5, anchor: 'bottom', touch: 0.6, stiffness: 0.5, speed: 1 })
    expect(SpriteSwaySchema.safeParse({ anchor: 'sideways' }).success).toBe(false)
  })

  it('merges changes and drops an empty rustle', () => {
    expect(nextSway(undefined, { anchor: 'top' })).toEqual({ ...DEFAULT_SWAY, anchor: 'top' })
    const s = nextSway(DEFAULT_SWAY, { rustle: 'builtin:falling-leaves' })
    expect(s.rustle).toBe('builtin:falling-leaves')
    expect('rustle' in nextSway(s, { rustle: undefined })).toBe(false)
    expect(() => nextSway(DEFAULT_SWAY, { amount: 9 })).toThrow()
  })
})

describe('wind', () => {
  it('reads the scene wind on the 2D plane (north is up)', () => {
    expect(swayWindOf(null)).toEqual(CALM_WIND)
    const east = swayWindOf({ x: 5, z: 0, strength: 0.5 })
    expect(east.dirX).toBeCloseTo(1)
    expect(east.dirY).toBeCloseTo(0)
    const north = swayWindOf({ x: 0, z: -3, strength: 0.3 })
    expect(north.dirY).toBeCloseTo(1)
  })

  it('keeps a small breeze when calm, never a lean', () => {
    let most = 0
    for (let t = 0; t < 20; t += 0.05) {
      const p = windParts(t, 3, 1, CALM_WIND, 1.2)
      expect(p.lean).toBe(0)
      expect(p.gust).toBe(0)
      most = Math.max(most, Math.abs(p.flutter))
    }
    expect(most).toBeGreaterThan(IDLE_BREEZE * 0.6)
    expect(most).toBeLessThanOrEqual(IDLE_BREEZE + 1e-9)
  })

  it('leans downwind, more in a storm', () => {
    const avg = (wind: SwayWind) => {
      let sum = 0
      for (let t = 0; t < 30; t += 0.1) sum += windBend(t, 2, 0, wind, 0.4)
      return sum / 300
    }
    expect(avg(EAST)).toBeGreaterThan(0.3)
    expect(avg({ ...EAST, dirX: -1 })).toBeLessThan(-0.3)
    expect(avg({ ...EAST, strength: 1 })).toBeGreaterThan(avg({ ...EAST, strength: 0.25 }))
  })

  it('sends gusts across the scene: a neighbour downwind gets the same gust a moment later', () => {
    const at = (t: number, x: number) => windParts(t, x, 0, EAST, 0).gust
    const travel = gustSpeed(EAST.strength)
    for (const t of [1, 2.5, 4]) expect(at(t + 0.5, 4 + travel * 0.5)).toBeCloseTo(at(t, 4), 1)
    // ...so neighbours are not in lockstep.
    expect(Math.abs(at(3, 0) - at(3, 4))).toBeGreaterThan(0.01)
  })

  it('gives every place its own phase', () => {
    const phases = new Set([0, 1, 2, 3, 4, 5].map((x) => swayPhase(x, 0).toFixed(3)))
    expect(phases.size).toBe(6)
    for (const p of phases) expect(Number(p)).toBeGreaterThanOrEqual(0)
  })
})

describe('spring', () => {
  it('follows its target, overshoots once let go and settles', () => {
    const s = { bend: 0, velocity: 0 }
    for (let i = 0; i < 120; i++) stepSway(s, 1.5, 1 / 60, 0.5, 'bottom')
    expect(s.bend).toBeCloseTo(1.5, 1)
    let low = Infinity
    for (let i = 0; i < 60; i++) {
      stepSway(s, 0, 1 / 60, 0.5, 'bottom')
      low = Math.min(low, s.bend)
    }
    expect(low).toBeLessThan(-0.2)
    for (let i = 0; i < 600; i++) stepSway(s, 0, 1 / 60, 0.5, 'bottom')
    expect(Math.abs(s.bend)).toBeLessThan(0.02)
  })

  it('stays bounded with long frames and huge targets', () => {
    const s = { bend: 0, velocity: 0 }
    for (let i = 0; i < 50; i++) stepSway(s, 100, 0.5, 1, 'top')
    expect(Math.abs(s.bend)).toBeLessThanOrEqual(MAX_BEND)
    expect(Number.isFinite(s.velocity)).toBe(true)
  })
})

describe('touch', () => {
  const plant = { x: 0, bottom: 0, halfW: 0.5, height: 1 }
  const mover = (x: number, vx = 0, bottom = 0): SwayMover => ({ x, bottom, halfW: 0.4, height: 1.5, vx, vy: 0 })

  it('bends away from a mover part way in, not at all once it is past', () => {
    expect(touchPush(plant, [mover(-0.4)], false)).toBeGreaterThan(0.3)
    expect(touchPush(plant, [mover(0.4)], false)).toBeLessThan(-0.3)
    expect(touchPush(plant, [mover(2)], false)).toBe(0)
    expect(touchPush(plant, [mover(-0.4, 0, 3)], false)).toBe(0)
  })

  it('adds the push of many movers, within limits', () => {
    const one = touchPush(plant, [mover(-0.4)], false)
    const many = touchPush(plant, [mover(-0.4), mover(-0.35), mover(-0.3), mover(-0.45)], false)
    expect(many).toBeGreaterThan(one)
    expect(many).toBeLessThanOrEqual(2.2)
  })

  it('seen from above, only feet at the base push', () => {
    expect(touchPush(plant, [mover(-0.4, 0, 0.1)], true)).toBeGreaterThan(0.3)
    // Walking behind it (feet well above its base on screen).
    expect(touchPush(plant, [mover(-0.4, 0, 0.8)], true)).toBe(0)
  })
})

describe('rows', () => {
  it('moves pixel art in whole pixels, rows by the base least', () => {
    const rows = Array.from({ length: 16 }, (_, r) => swayRowShift(r, 16, 3, 'bottom', true))
    for (const s of rows) expect(Number.isInteger(s)).toBe(true)
    expect(rows[0]).toBe(0)
    expect(rows[15]).toBe(3)
    for (let r = 1; r < 16; r++) expect(rows[r]!).toBeGreaterThanOrEqual(rows[r - 1]!)
    // Row bands: several neighbouring rows share a shift.
    expect(new Set(rows).size).toBeLessThan(8)
  })

  it('hangs from the top: the top row stays, the bottom swings most', () => {
    expect(swayRowShift(15, 16, -4, 'top', true)).toBe(0)
    expect(swayRowShift(0, 16, -4, 'top', true)).toBe(-4)
  })

  it('bends smooth art smoothly and moves bobbing art as one', () => {
    const a = swayRowShift(10.3, 32, 5, 'bottom', false)
    expect(Number.isInteger(a)).toBe(false)
    expect(swayRowShift(0, 32, 2, 'whole', true)).toBe(swayRowShift(31, 32, 2, 'whole', true))
  })

  it('reaches a few pixels for small plants and scales with tall art', () => {
    expect(swayReach(0.5, 'bottom', 16)).toBeCloseTo(1.6)
    expect(swayReach(0.5, 'bottom', 8)).toBeCloseTo(1.5)
    expect(swayReach(0.5, 'bottom', 64)).toBeGreaterThan(swayReach(0.5, 'bottom', 16))
    expect(swayReach(0, 'top', 64)).toBe(0)
  })
})

describe('plant tiles', () => {
  const kind = (id: string) => terrainSway(builtinTerrain(id)!)

  it('knows which built-in terrains are plants and how they move', () => {
    for (const id of ['tufts', 'flowers', 'reeds', 'crops', 'bush', 'grass-tufts', 'side-flowers']) expect(kind(id)).toMatchObject({ kind: 'bend', anchor: 'bottom' })
    for (const id of ['oak', 'pine', 'birch', 'palm', 'side-tree', 'side-bush']) expect(kind(id)).toMatchObject({ kind: 'bend', anchor: 'bottom' })
    expect(kind('vines')).toMatchObject({ kind: 'bend', anchor: 'top' })
    expect(kind('chain')).toMatchObject({ kind: 'bend', anchor: 'top' })
    expect(kind('tall-grass')).toEqual({ kind: 'ripple' })
    for (const id of ['grass', 'water', 'rock', 'boulder', 'pebbles', 'mushrooms', 'lilies', 'leaves', 'hedge', 'torch', 'stone-wall', 'earth', 'side-torch']) expect(kind(id)).toBeNull()
    // Trees bend less than a tuft.
    const oak = kind('oak') as { amount: number }
    const tuft = kind('tufts') as { amount: number }
    expect(oak.amount).toBeLessThan(tuft.amount)
  })

  it('is off for maps that do not say, on for new maps', () => {
    const old = TilemapDocSchema.parse({ format: 'foliage.tilemap', size: [32, 32], layers: [{ id: 'ground', name: 'Ground' }] })
    expect(old.sway).toBeUndefined()
    const made = generateMap({ start: 'meadow', seed: 3 }).doc
    expect(made.sway).toEqual({ amount: 1, touch: 0.7 })
    expect(TilemapDocSchema.parse(made).sway).toEqual(made.sway)
  })
})
