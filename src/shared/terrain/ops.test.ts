import { describe, expect, it } from 'vitest'
import { TerrainData } from './data'
import { defaultLayers, defaultScatter, TerrainDocSchema, type TerrainDoc } from './format'
import { TerrainEdit, undoPatch } from './history'
import { applyTerrainOps, regionMask, TerrainOpSchema } from './ops'
import { paintByRules, ruleContext, ruleWeight } from './rules'
import { placeObjects } from './scatter'
import { generateTerrain } from './generate'
import { renderTerrainMap } from './maps'

function setup(size = 128): { doc: TerrainDoc; data: TerrainData } {
  const doc = TerrainDocSchema.parse({ size, resolution: size, layers: defaultLayers(), scatter: defaultScatter() })
  return { doc, data: TerrainData.forDoc(doc) }
}

/** A slope rising to the east: 0 m at x = -64, `steep` m per m. */
function ramp(data: TerrainData, steep: number): void {
  for (let iz = 0; iz < data.n; iz++) for (let ix = 0; ix < data.n; ix++) data.heights[iz * data.n + ix] = (data.sampleX(ix) + data.half) * steep
}

describe('rules', () => {
  it('weights conditions softly and paints later rules over earlier ones', () => {
    const { doc, data } = setup()
    // West half flat, east half a 45 degree slope.
    for (let iz = 0; iz < data.n; iz++) for (let ix = 0; ix < data.n; ix++) data.heights[iz * data.n + ix] = Math.max(0, data.sampleX(ix))
    const ctx = ruleContext(data, doc)
    expect(ruleWeight(ctx, { slope: [33, 90] }, 100, 64)).toBeGreaterThan(0.9)
    expect(ruleWeight(ctx, { slope: [33, 90] }, 20, 64)).toBe(0)
    paintByRules(data, doc, [{ layer: 'grass' }, { layer: 'rock', slope: [33, 90] }], null)
    const rock = doc.layers.findIndex((l) => l.id === 'rock')
    expect(data.paintAt(40, 0)[rock]).toBeGreaterThan(0.9)
    expect(data.paintAt(-40, 0)[0]).toBeGreaterThan(0.9)
    expect(() => paintByRules(data, doc, [{ layer: 'lava' }], null)).toThrow(/no layer "lava"/)
  })
})

describe('scattering', () => {
  const place = (data: TerrainData, doc: TerrainDoc, density: number, seed = 1, where?: Parameters<typeof placeObjects>[2][number]['where']) =>
    placeObjects(data, doc, [{ type: doc.scatter.find((t) => t.id === 'pine')!, density, where }], null, { minX: -64, minZ: -64, maxX: 64, maxZ: 64, weight: () => 1, seed })

  it('places about the asked density, never closer than the spacing, the same way for the same seed', () => {
    const a = setup()
    const n = place(a.data, a.doc, 2)
    // 128 m x 128 m = 163.84 x 100 m²; spacing (4 m) removes some.
    expect(n).toBeGreaterThan(163 * 2 * 0.6)
    expect(n).toBeLessThan(163 * 2 * 1.1)
    const all = a.data.allObjects()
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(Math.hypot(all[i]!.x - all[j]!.x, all[i]!.z - all[j]!.z)).toBeGreaterThanOrEqual(4 - 1e-9)
    const b = setup()
    place(b.data, b.doc, 2)
    expect(b.data.allObjects()).toEqual(all)
    // Painting the same ground again adds nothing (the spots are taken).
    expect(place(a.data, a.doc, 2)).toBe(0)
    const c = setup()
    place(c.data, c.doc, 2, 99)
    expect(c.data.allObjects()).not.toEqual(all)
  })

  it('respects slope and height limits and stays out of the water', () => {
    const { doc, data } = setup()
    ramp(data, 0.2)
    place(data, doc, 3, 1, { height: [0, 10] })
    for (const o of data.allObjects()) expect(data.heightAt(o.x, o.z)).toBeLessThanOrEqual(10.5)
    const wet = setup()
    wet.doc.water = { ...wet.doc.water, enabled: true, level: 5 }
    ramp(wet.data, 0.2)
    place(wet.data, wet.doc, 3)
    for (const o of wet.data.allObjects()) expect(wet.data.heightAt(o.x, o.z)).toBeGreaterThan(5)
  })
})

describe('operations by description', () => {
  it('reads regions in world coordinates with soft edges', () => {
    const { data } = setup()
    const m = regionMask({ circle: { center: [110, 10], radius: 20 }, feather: 5 }, data, [100, 0])
    expect(m.at(10, 10)).toBe(1)
    expect(m.at(10 + 17.5, 10)).toBeGreaterThan(0)
    expect(m.at(10 + 17.5, 10)).toBeLessThan(1)
    expect(m.at(10 + 21, 10)).toBe(0)
    const path = regionMask({ path: { points: [[-50, 0], [50, 0]], width: 10 } }, data)
    expect(path.at(0, 0)).toBe(1)
    expect(path.at(0, 6)).toBe(0)
    const poly = regionMask({ polygon: [[0, 0], [40, 0], [0, 40]], feather: 0 }, data)
    expect(poly.at(5, 5)).toBe(1)
    expect(poly.at(35, 35)).toBe(0)
  })

  it('raises, flattens and adds features where asked, as one undoable edit', () => {
    const { doc, data } = setup()
    const edit = new TerrainEdit(data, 'agent')
    const ops = [
      { op: 'feature', kind: 'mountain', at: [20, -20], size: 30, height: 40 },
      { op: 'raise', region: { rect: { min: [-60, 20], max: [-20, 60] } }, amount: 5 },
      { op: 'flatten', region: { circle: { center: [-40, 40], radius: 8 } }, height: 3 },
      { op: 'water', water: { enabled: true, level: 1 } },
      { op: 'feature', kind: 'riverbed', path: [[-60, -60], [60, -50]], size: 8, height: 2 },
    ].map((o) => TerrainOpSchema.parse(o))
    const result = applyTerrainOps({ data, doc, edit, origin: [0, 0, 0], seed: 1 }, ops)
    // A mountain of about the asked height (its ridges vary it).
    expect(data.heightAt(20, -20)).toBeGreaterThan(28)
    expect(data.heightAt(20, -20)).toBeLessThan(52)
    expect(data.heightAt(-40, 40)).toBeCloseTo(3, 1)
    expect(data.heightAt(-25, 25)).toBeGreaterThan(3)
    expect(result.doc.water.enabled).toBe(true)
    expect(data.heightAt(0, -55)).toBeLessThan(-1)
    expect(result.lines).toHaveLength(5)
    undoPatch(data, edit.finish()!)
    expect(data.heights.every((v) => v === 0)).toBe(true)
  })

  it('names what is wrong instead of half-applying', () => {
    const { doc, data } = setup()
    const edit = new TerrainEdit(data, 'agent')
    expect(() => applyTerrainOps({ data, doc, edit, origin: [0, 0, 0], seed: 1 }, [TerrainOpSchema.parse({ op: 'paint', layer: 'lava' })])).toThrow(/no layer "lava".*grass/)
    expect(() => applyTerrainOps({ data, doc, edit, origin: [0, 0, 0], seed: 1 }, [TerrainOpSchema.parse({ op: 'scatter', type: 'palm', density: 1 })])).toThrow(/no scatter type "palm"/)
    expect(TerrainOpSchema.safeParse({ op: 'explode' }).success).toBe(false)
  })
})

describe('starting points and maps', () => {
  it('makes every start painted and planted, deterministic by seed', () => {
    for (const start of ['hills', 'island', 'valley', 'mountains', 'flat'] as const) {
      const a = generateTerrain({ start, size: 128, resolution: 128, seed: 7 })
      const b = generateTerrain({ start, size: 128, resolution: 128, seed: 7 })
      expect(a.data.heights).toEqual(b.data.heights)
      expect(a.data.objectCount()).toBe(b.data.objectCount())
      expect(a.data.objectCount(), start).toBeGreaterThan(10)
      if (start === 'island') {
        expect(a.doc.water.enabled).toBe(true)
        // Water at the edges, land in the middle.
        expect(a.data.heightAt(-63, -63)).toBeLessThan(a.doc.water.level)
        expect(a.data.heightAt(0, 0)).toBeGreaterThan(a.doc.water.level)
      }
    }
  })

  it('draws a top-down map at the asked size', () => {
    const { doc, data } = generateTerrain({ start: 'valley', size: 128, resolution: 128, seed: 2 })
    for (const kind of ['height', 'paint', 'scatter'] as const) {
      const map = renderTerrainMap(data, doc, { kind, size: 96 })
      expect(map.width).toBe(96)
      expect(map.data.length).toBe(96 * 96 * 4)
      expect(map.metersPerPixel).toBeCloseTo(128 / 96, 5)
    }
  })
})
