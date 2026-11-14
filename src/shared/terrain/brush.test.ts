import { describe, expect, it } from 'vitest'
import { TerrainData } from './data'
import { coverDab, falloffWeight, paintDab, sculptDab, StrokePath } from './brush'
import { erodeTerrain } from './erode'
import { TerrainEdit, undoPatch } from './history'
import { MAX_LAYERS } from './format'

const flat = (size = 64) => new TerrainData(size, size)
const h = (d: TerrainData, x: number, z: number) => d.heightAt(x, z)

describe('brush falloff', () => {
  it('is 1 in the hard core, falls smoothly to 0 at the rim', () => {
    expect(falloffWeight(0, 0.5)).toBe(1)
    expect(falloffWeight(0.5, 0.5)).toBe(1)
    expect(falloffWeight(0.75, 0.5)).toBeCloseTo(0.5, 5)
    expect(falloffWeight(1, 0.5)).toBe(0)
    expect(falloffWeight(0.99, 0)).toBe(1)
    // Monotonic.
    let prev = 1
    for (let t = 0; t <= 1; t += 0.01) {
      const w = falloffWeight(t, 0.8)
      expect(w).toBeLessThanOrEqual(prev + 1e-12)
      prev = w
    }
  })
})

describe('strokes', () => {
  it('spaces dabs evenly along the path whatever the pointer speed', () => {
    const fast = new StrokePath(() => 1)
    const slow = new StrokePath(() => 1)
    const a = [...fast.to(0, 0), ...fast.to(10, 0)]
    const b = [...slow.to(0, 0)]
    for (let x = 0.3; x <= 10.0001; x += 0.3) b.push(...slow.to(Math.min(10, x), 0))
    b.push(...slow.to(10, 0))
    expect(a.map((d) => Math.round(d.x * 1000) / 1000)).toEqual(b.map((d) => Math.round(d.x * 1000) / 1000))
    expect(a.length).toBe(11)
    for (let i = 1; i < a.length; i++) expect(a[i]!.x - a[i - 1]!.x).toBeCloseTo(1, 6)
  })

  it('interpolates pen pressure between samples', () => {
    const path = new StrokePath(() => 1)
    path.to(0, 0, 0)
    const dabs = path.to(4, 0, 1)
    expect(dabs.map((d) => d.pressure)).toEqual([0.25, 0.5, 0.75, 1])
  })
})

describe('sculpting', () => {
  it('raises most at the center, lowers when inverted, and undoes exactly', () => {
    const d = flat()
    const edit = new TerrainEdit(d, 'raise')
    sculptDab(d, edit, { x: 0, z: 0, pressure: 1 }, { tool: 'raise', radius: 8, strength: 1, falloff: 0.6 })
    expect(h(d, 0, 0)).toBeGreaterThan(0)
    expect(h(d, 0, 0)).toBeGreaterThan(h(d, 5, 0))
    expect(h(d, 9, 0)).toBe(0)
    sculptDab(d, edit, { x: 10, z: 10, pressure: 1 }, { tool: 'raise', radius: 8, strength: 1, falloff: 0.6, invert: true })
    expect(h(d, 10, 10)).toBeLessThan(0)
    undoPatch(d, edit.finish()!)
    expect(d.heights.every((v) => v === 0)).toBe(true)
  })

  it('flattens towards the height under the first click and smooths bumps', () => {
    const d = flat()
    for (let i = 0; i < d.count; i++) d.heights[i] = (i % d.n) * 0.2
    const target = h(d, 0, 0)
    for (let k = 0; k < 30; k++) sculptDab(d, null, { x: 0, z: 0, pressure: 1 }, { tool: 'flatten', radius: 6, strength: 1, falloff: 0.3, target })
    expect(h(d, 2, 0)).toBeCloseTo(target, 2)
    const bumpy = flat()
    for (let i = 0; i < bumpy.count; i++) bumpy.heights[i] = (i % 2) * 2
    const before = Math.abs(bumpy.sample(32, 32) - bumpy.sample(33, 32))
    for (let k = 0; k < 5; k++) sculptDab(bumpy, null, { x: 0, z: 0, pressure: 1 }, { tool: 'smooth', radius: 10, strength: 1, falloff: 0.5 })
    expect(Math.abs(bumpy.sample(32, 32) - bumpy.sample(33, 32))).toBeLessThan(before * 0.2)
  })

  it('ramps evenly between two heights', () => {
    const d = flat()
    const ramp = { ax: -20, az: 0, ah: 0, bx: 20, bz: 0, bh: 10 }
    for (let x = -20; x <= 20; x += 2) for (let k = 0; k < 4; k++) sculptDab(d, null, { x, z: 0, pressure: 1 }, { tool: 'ramp', radius: 4, strength: 1, falloff: 0.2, ramp })
    expect(h(d, 0, 0)).toBeCloseTo(5, 0)
    expect(h(d, -10, 0)).toBeCloseTo(2.5, 0)
    expect(h(d, 10, 0)).toBeCloseTo(7.5, 0)
  })

  it('stays within the height limits', () => {
    const d = flat()
    for (let k = 0; k < 200; k++) sculptDab(d, null, { x: 0, z: 0, pressure: 1 }, { tool: 'raise', radius: 10, strength: 1, falloff: 0.5, limits: [-1, 3] })
    expect(d.heightBounds()[1]).toBeLessThanOrEqual(3)
  })

  it('erodes a spike into a natural slope and moves material, not creates it', () => {
    const d = flat(64)
    for (let iz = 0; iz < d.n; iz++) for (let ix = 0; ix < d.n; ix++) d.heights[iz * d.n + ix] = Math.max(0, 20 - Math.hypot(ix - 32, iz - 32) * 2)
    const volume = (x: TerrainData) => x.heights.reduce((s, v) => s + v, 0)
    const before = volume(d)
    const steepBefore = Math.abs(d.sample(32, 32) - d.sample(34, 32))
    erodeTerrain(d, undefined, { droplets: 200, thermal: 20, talus: 30, seed: 3 })
    expect(Math.abs(d.sample(32, 32) - d.sample(34, 32))).toBeLessThan(steepBefore)
    expect(Math.abs(volume(d) - before) / before).toBeLessThan(0.05)
  })
})

describe('painting', () => {
  it('keeps weights summing to 255 and blends smoothly at the edge', () => {
    const d = flat()
    paintDab(d, null, { x: 0, z: 0, pressure: 1 }, { channel: 3, radius: 10, strength: 1, falloff: 0.7 })
    for (let i = 0; i < d.count; i++) {
      let sum = 0
      for (let l = 0; l < MAX_LAYERS; l++) sum += d.paint[l * d.count + i]!
      expect(sum).toBe(255)
    }
    const center = d.paintAt(0, 0)[3]!
    const edge = d.paintAt(8.5, 0)[3]!
    expect(center).toBeGreaterThan(0.95)
    expect(edge).toBeGreaterThan(0)
    expect(edge).toBeLessThan(center)
    // Inverting gives the ground back to the base layer.
    for (let k = 0; k < 10; k++) paintDab(d, null, { x: 0, z: 0, pressure: 1 }, { channel: 3, radius: 10, strength: 1, falloff: 0.7, invert: true })
    expect(d.paintAt(0, 0)[3]).toBeLessThan(0.05)
    expect(d.paintAt(0, 0)[0]).toBeGreaterThan(0.95)
  })

  it('paints and erases ground cover density', () => {
    const d = flat()
    coverDab(d, null, { x: 0, z: 0, pressure: 1 }, { channel: 1, radius: 6, strength: 1, falloff: 0.3, density: 0.8 })
    expect(d.coverAt(0, 0, 1)).toBeCloseTo(0.8, 1)
    expect(d.coverAt(0, 0, 0)).toBe(0)
    coverDab(d, null, { x: 0, z: 0, pressure: 1 }, { channel: 1, radius: 6, strength: 1, falloff: 0.3, invert: true })
    expect(d.coverAt(0, 0, 1)).toBe(0)
  })
})
