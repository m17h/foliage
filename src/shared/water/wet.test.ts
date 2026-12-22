import { describe, expect, it } from 'vitest'
import { importedAtlas, TilesetFileSchema } from '../tilemap/imported'
import { builtinAtlas } from '../tilemap/art/atlas'
import { MapResolver } from '../tilemap/autotile'
import { TilemapData } from '../tilemap/data'
import { defaultLayers, type TilemapDoc } from '../tilemap/format'
import { applyOps, terrainValue } from '../tilemap/ops'
import { tileWaterShape } from './tiles'
import { WetTiles } from './wet'

const T = 8
/** A corner set of water: each wet corner is a quarter of its tile; the rest is see-through, or painted ground. */
function pond(dry: 'see-through' | 'painted') {
  const data = new Uint8ClampedArray(T * 16 * T * 4)
  const tiles = Array.from({ length: 16 }, (_, k) => ({ id: k, corners: [k & 1, (k >> 1) & 1, (k >> 2) & 1, (k >> 3) & 1] as [number, number, number, number] }))
  for (const { id, corners } of tiles) for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const wet = corners[(y >= T / 2 ? 2 : 0) + (x >= T / 2 ? 1 : 0)]
    data.set(wet ? [40, 120, 200, 255] : dry === 'painted' ? [90, 160, 60, 255] : [0, 0, 0, 0], (y * T * 16 + id * T + x) * 4)
  }
  const file = TilesetFileSchema.parse({ type: 'autotile', rule: 'corner16', tileSize: [T, T], image: 'pond.png', columns: 16, water: true, tiles })
  return importedAtlas('art/pond.tileset.json', { width: T * 16, height: T, data }, file, { tile: T, look: 'classic', view: 'top' })
}

function map(dry: 'see-through' | 'painted') {
  const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [10, 10], look: 'classic', view: 'top', layers: defaultLayers('top'), terrains: [], tiles: [], places: [], seed: 1 }
  const data = TilemapData.forDoc(doc)
  terrainValue(doc, 'grass')
  doc.terrains.push({ id: 'pond', source: 'art/pond.tileset.json#pond' })
  const atlas = pond(dry)
  const imported = { atlas: 1, pics: [...atlas.terrains.values()][0]! }
  const r = new MapResolver(doc, { atlases: [builtinAtlas('classic', 'top'), atlas], importedTerrain: () => imported })
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) data.set(0, x, y, 1)
  // Three by three: the corner tiles have one wet corner, the sides two, the middle all four.
  for (let y = 3; y < 6; y++) for (let x = 3; x < 6; x++) data.set(0, x, y, 2)
  return { doc, data, wet: new WetTiles(doc, data, r), r }
}

describe('water of a project’s own tiles, seen from above', () => {
  for (const dry of ['see-through', 'painted'] as const) it(`is only where the tile is wet (${dry} shore)`, () => {
    const { doc, data, wet, r } = map(dry)
    const shape = tileWaterShape(doc, data, (v) => r.meaningOfValue(v), (l, x, y) => wet.at(l, x, y))
    // The middle whole, the four sides half, the four corners a quarter: 4 cells' worth, not 9.
    expect(shape.rects.reduce((sum, q) => sum + q.w * q.h, 0)).toBeCloseTo(4)
    for (const q of shape.rects) {
      expect(q.x).toBeGreaterThanOrEqual(3.5)
      expect(q.y + q.h).toBeLessThanOrEqual(5.5)
    }
    // The outer corner tile: wet at its inner corner, dry elsewhere.
    expect(wet.wetAt(3, 3, 0.9, 0.9)).toBe(true)
    expect(wet.wetAt(3, 3, 0.2, 0.2)).toBe(false)
    expect(wet.wetAt(3, 3, 0.9, 0.2)).toBe(false)
    expect(wet.wetAt(4, 4, 0.1, 0.1)).toBe(true)
  })

  it('follows the map when it is painted', () => {
    const { data, wet } = map('see-through')
    expect(wet.wetAt(3, 3, 0.2, 0.2)).toBe(false)
    for (let y = 2; y < 7; y++) for (let x = 2; x < 7; x++) data.set(0, x, y, 2)
    expect(wet.wetAt(3, 3, 0.2, 0.2)).toBe(true)
  })

  it('leaves the built-in water whole', () => {
    const { doc, data, r, wet } = map('see-through')
    applyOps(doc, data, [{ op: 'fill', terrain: 'water', all: true }])
    const resolver = new MapResolver(doc, r.source)
    const own = new WetTiles(doc, data, resolver)
    expect(tileWaterShape(doc, data, (v) => resolver.meaningOfValue(v), (l, x, y) => own.at(l, x, y)).rects).toEqual([{ x: 0, y: 0, w: 10, h: 10 }])
    expect(own.wetAt(0, 0, 0.01, 0.01)).toBe(true)
    void wet
  })
})
