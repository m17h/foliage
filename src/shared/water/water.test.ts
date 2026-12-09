import { describe, expect, it } from 'vitest'
import { TilemapData } from '../tilemap/data'
import { defaultLayers, TilemapDocSchema, validateTilemapDoc } from '../tilemap/format'
import { SceneDocSchema } from '../scene'
import { newWaterArea, resolveWater, WATER_DEFAULTS, WaterAreaSchema, waterSettingsOf } from './format'
import { tileWaterShape, type CellMeaning } from './tiles'
import { COLUMNS_PER_METER, idleAmplitude, idleWave, MAX_WAVE, WaveColumns } from './waves'

describe('water settings', () => {
  it('fills in defaults and keeps what is set', () => {
    expect(resolveWater(undefined)).toEqual(WATER_DEFAULTS)
    expect(resolveWater({})).toEqual(WATER_DEFAULTS)
    const r = resolveWater({ strength: 0.9, color: '#112233', reflect: false })
    expect(r.strength).toBe(0.9)
    expect(r.color).toBe('#112233')
    expect(r.reflect).toBe(false)
    expect(r.waves).toBe(WATER_DEFAULTS.waves)
  })

  it('is optional on tile maps: maps without it stay as they were', () => {
    const base = { format: 'foliage.tilemap', size: [16, 8], view: 'side', layers: defaultLayers('side') }
    const plain = TilemapDocSchema.parse(base)
    expect(plain.water).toBeUndefined()
    const living = validateTilemapDoc({ ...base, water: { strength: 0.7 } })
    expect(living.ok && living.doc.water).toEqual({ strength: 0.7 })
    expect(validateTilemapDoc({ ...base, water: { strength: 3 } }).ok).toBe(false)
  })

  it('makes a Water area component that a scene accepts', () => {
    const side = newWaterArea('side')
    const top = newWaterArea('top')
    expect(side.view).toBe('side')
    expect(top.view).toBe('top')
    const scene = SceneDocSchema.parse({ format: 'foliage.scene', mode: '2d', entities: [{ id: 'w', components: { water: { size: [4, 2], ripple: 0.2 } } }] })
    expect(scene.entities[0]!.components.water).toEqual({ size: [4, 2], view: 'side', ripple: 0.2 })
    expect(WaterAreaSchema.safeParse({ size: [0, 2] }).success).toBe(false)
    expect(waterSettingsOf({ size: [1, 1], view: 'top', wobble: 0.1 })).toEqual({ wobble: 0.1 })
  })

  it('lets a sprite say it does not reflect', () => {
    const scene = SceneDocSchema.parse({ format: 'foliage.scene', entities: [{ id: 's', components: { sprite: { image: 'a.png', reflect: false } } }] })
    expect(scene.entities[0]!.components.sprite!.reflect).toBe(false)
  })
})

describe('wave columns', () => {
  it('starts still and costs nothing until pushed', () => {
    const w = new WaveColumns(4, 0.5)
    expect(w.count).toBe(4 * COLUMNS_PER_METER + 1)
    expect(w.settled).toBe(true)
    w.step(1)
    expect(w.heightAt(2)).toBe(0)
  })

  it('a push spreads out both ways and settles back to still water', () => {
    const w = new WaveColumns(8, 0.6)
    w.push(4, -3, 0.4)
    expect(w.settled).toBe(false)
    for (let i = 0; i < 6; i++) w.step(1 / 60)
    expect(w.heightAt(4)).toBeLessThan(0)
    for (let i = 0; i < 18; i++) w.step(1 / 60)
    // The wave has travelled: columns a meter away moved too.
    expect(Math.abs(w.heightAt(2.8)) + Math.abs(w.heightAt(5.2))).toBeGreaterThan(0.001)
    // Symmetric about the push.
    expect(w.heightAt(3)).toBeCloseTo(w.heightAt(5), 4)
    for (let i = 0; i < 60 * 30 && !w.settled; i++) w.step(1 / 60)
    expect(w.settled).toBe(true)
    expect(w.heightAt(4)).toBe(0)
  })

  it('never rises past the most a wave can, whatever the push', () => {
    const w = new WaveColumns(3, 1)
    for (let i = 0; i < 30; i++) {
      w.push(1.5, -100, 1)
      w.step(1 / 30)
    }
    for (let i = 0; i < w.count; i++) expect(Math.abs(w.h[i]!)).toBeLessThanOrEqual(MAX_WAVE)
  })

  it('lively water carries waves longer than calm water', () => {
    const energy = (waves: number) => {
      const w = new WaveColumns(10, waves)
      w.push(5, -2)
      for (let i = 0; i < 90; i++) w.step(1 / 60)
      let e = 0
      for (let i = 0; i < w.count; i++) e += w.h[i]! ** 2
      return e
    }
    expect(energy(0.9)).toBeGreaterThan(energy(0.2))
  })

  it('a long hitch does not run away', () => {
    const w = new WaveColumns(4, 0.5)
    w.push(2, -2)
    w.step(5)
    for (let i = 0; i < w.count; i++) expect(Number.isFinite(w.h[i]!)).toBe(true)
  })

  it('idle waves follow the wind and are still without it', () => {
    expect(idleAmplitude(0, 0.5)).toBeGreaterThan(0)
    expect(idleAmplitude(1, 0.5)).toBeGreaterThan(idleAmplitude(0, 0.5))
    expect(idleAmplitude(1, 0)).toBe(0)
    expect(idleWave(1, 2, 0.5, 1, 0)).toBe(0)
    expect(Math.abs(idleWave(1.3, 2, 1, 1, 1))).toBeLessThanOrEqual(idleAmplitude(1, 1) + 1e-9)
    // Blows the other way: the pattern moves the other way.
    expect(idleWave(0.7, 1.1, 1, 1, 1)).not.toBeCloseTo(idleWave(0.7, 1.1, 1, -1, 1), 6)
  })
})

describe('tile map water shapes', () => {
  const WATER = 1
  const STONE = 2
  const LAVA = 3
  const meaning = (v: number): CellMeaning | null => (v === WATER ? { water: true, hazard: false, blocks: false } : v === STONE ? { water: false, hazard: false, blocks: true } : v === LAVA ? { water: false, hazard: true, blocks: false } : null)
  const side = (rows: string[]) => {
    const w = rows[0]!.length
    const h = rows.length
    const doc = { view: 'side' as const, layers: defaultLayers('side') }
    const data = new TilemapData(w, h, doc.layers.length)
    rows.forEach((row, y) => [...row].forEach((c, x) => data.set(1, x, y, c === '~' ? WATER : c === '#' ? STONE : c === '^' ? LAVA : 0)))
    return { doc, data }
  }

  it('finds a pond: one stretch of surface over its columns', () => {
    const { doc, data } = side(['........', '.~~~~~..', '#~~~~~##', '########'])
    const shape = tileWaterShape(doc, data, meaning)
    expect(shape.cells).toBe(10)
    expect(shape.segments).toEqual([{ x0: 1, x1: 6, y: 1 }])
    expect(shape.runs).toHaveLength(5)
    expect(shape.runs.every((r) => r.segment === 0 && r.top === 1 && r.bottom === 3)).toBe(true)
  })

  it('splits stretches at different heights and leaves water under a ceiling without a surface', () => {
    const { doc, data } = side(['..####..', '.~~~~~~.', '.~~~~~~.', '........'])
    const shape = tileWaterShape(doc, data, meaning)
    // Under the roof (x 2..5) no surface; the open columns 1 and 6 each have one.
    expect(shape.segments).toEqual([
      { x0: 1, x1: 2, y: 1 },
      { x0: 6, x1: 7, y: 1 },
    ])
    expect(shape.runs.filter((r) => r.segment < 0).map((r) => r.x)).toEqual([2, 3, 4, 5])
  })

  it('does not count lava as water', () => {
    const { doc, data } = side(['....', '.^^.', '####'])
    expect(tileWaterShape(doc, data, meaning).cells).toBe(0)
  })

  it('merges top-down water into rectangles', () => {
    const doc = { view: 'top' as const, layers: defaultLayers('top') }
    const data = new TilemapData(6, 4, doc.layers.length)
    for (let y = 1; y < 3; y++) for (let x = 1; x < 5; x++) data.set(0, x, y, WATER)
    const shape = tileWaterShape(doc, data, meaning)
    expect(shape.rects).toEqual([{ x: 1, y: 1, w: 4, h: 2 }])
    expect(shape.runs).toHaveLength(0)
  })

  it('skips hidden layers', () => {
    const { doc, data } = side(['....', '.~~.', '####'])
    const hidden = { ...doc, layers: doc.layers.map((l, i) => (i === 1 ? { ...l, visible: false } : l)) }
    expect(tileWaterShape(hidden, data, meaning).cells).toBe(0)
  })
})
