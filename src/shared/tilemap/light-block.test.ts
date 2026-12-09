import { describe, expect, it } from 'vitest'
import { defaultLayers, type TilemapDoc } from './format'
import { TilemapData } from './data'
import { builtinAtlas } from './art/atlas'
import { MapResolver } from './autotile'
import { terrainValue } from './ops'
import { cellLightBlock, DEPTH_SCALE, LightBlockGrid, mapBlocksLight } from './light-block'

function blank(w: number, h: number, view: 'top' | 'side'): { doc: TilemapDoc; data: TilemapData } {
  const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [w, h], look: 'classic', view, layers: defaultLayers(view), terrains: [], tiles: [], places: [], seed: 1 }
  return { doc, data: TilemapData.forDoc(doc) }
}

const layerOf = (doc: TilemapDoc, id: string) => doc.layers.findIndex((l) => l.id === id)

describe('tiles that block 2D light', () => {
  it('walls block light as deep as their face; floors, water and decor let it through', () => {
    const { doc, data } = blank(16, 16, 'top')
    const walls = layerOf(doc, 'walls')
    for (let x = 2; x < 10; x++) for (let y = 2; y < 5; y++) data.set(walls, x, y, terrainValue(doc, 'stone-wall'))
    data.set(0, 3, 8, terrainValue(doc, 'water'))
    data.set(layerOf(doc, 'details'), 4, 8, terrainValue(doc, 'bones'))
    data.set(0, 5, 8, terrainValue(doc, 'stone-floor'))
    const r = new MapResolver(doc, { atlases: [builtinAtlas('classic', 'top')] })
    // Stone walls are two cells tall: their face is lit two cells deep.
    expect(cellLightBlock(doc, data, r, 4, 3)).toBe(2)
    expect(cellLightBlock(doc, data, r, 3, 8)).toBe(0)
    expect(cellLightBlock(doc, data, r, 4, 8)).toBe(0)
    expect(cellLightBlock(doc, data, r, 5, 8)).toBe(0)
    expect(cellLightBlock(doc, data, r, 12, 12)).toBe(0)
    // Outside the map nothing blocks.
    expect(cellLightBlock(doc, data, r, -1, 3)).toBe(0)
  })

  it('side-view ground blocks one cell deep; platforms and slopes do not block', () => {
    const { doc, data } = blank(16, 16, 'side')
    const ground = layerOf(doc, 'ground')
    for (let x = 0; x < 16; x++) data.set(ground, x, 12, terrainValue(doc, 'earth'))
    data.set(ground, 3, 8, terrainValue(doc, 'platform'))
    data.set(ground, 5, 11, terrainValue(doc, 'earth-slope'))
    const r = new MapResolver(doc, { atlases: [builtinAtlas('classic', 'side')] })
    expect(cellLightBlock(doc, data, r, 2, 12)).toBe(1)
    expect(cellLightBlock(doc, data, r, 3, 8)).toBe(0)
    expect(cellLightBlock(doc, data, r, 5, 11)).toBe(0)
  })

  it('a terrain or the whole map can let light through', () => {
    const { doc, data } = blank(8, 8, 'top')
    const walls = layerOf(doc, 'walls')
    data.set(walls, 2, 2, terrainValue(doc, 'stone-wall'))
    data.set(walls, 5, 5, terrainValue(doc, 'fence'))
    doc.terrains = doc.terrains.map((t) => (t.id === 'fence' ? { ...t, blocksLight: false } : t))
    const r = new MapResolver(doc, { atlases: [builtinAtlas('classic', 'top')] })
    expect(cellLightBlock(doc, data, r, 2, 2)).toBeGreaterThan(0)
    expect(cellLightBlock(doc, data, r, 5, 5)).toBe(0)
    const grid = new LightBlockGrid(doc, data, r)
    expect(grid.at(2, 2)).toBe(2 * DEPTH_SCALE)
    const off = { ...doc, blocksLight: false }
    expect(mapBlocksLight(off)).toBe(false)
    expect(new LightBlockGrid(off, data, r).at(2, 2)).toBe(0)
  })

  it('the grid works chunks out again when their cells change', () => {
    const { doc, data } = blank(40, 40, 'top')
    const walls = layerOf(doc, 'walls')
    const wall = terrainValue(doc, 'stone-wall')
    const r = new MapResolver(doc, { atlases: [builtinAtlas('classic', 'top')] })
    const grid = new LightBlockGrid(doc, data, r)
    expect(grid.at(35, 35)).toBe(0)
    const before = grid.version
    data.set(walls, 35, 35, wall)
    expect(grid.version).toBeGreaterThan(before)
    expect(grid.at(35, 35)).toBeGreaterThan(0)
    grid.dispose()
    expect(data.listeners.size).toBe(0)
  })
})
