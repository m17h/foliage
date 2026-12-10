/**
 * Torch and lava tiles give 2D light by themselves (shared/tilemap/lights.ts):
 * merged per 4 x 4 cells, only visible layers, scaled by the map's `tileLight`
 * (0: off), gathered again only for changed chunks. Old maps without the
 * field read as 1.
 */
import { describe, expect, it } from 'vitest'
import { builtinAtlas } from '@shared/tilemap/art/atlas'
import { chunkKey, TilemapData } from '@shared/tilemap/data'
import { defaultLayers, TilemapDocSchema, type TilemapDoc } from '@shared/tilemap/format'
import { layerIndex, terrainValue } from '@shared/tilemap/ops'
import { generateMap } from '@shared/tilemap/generate'
import { chunkKeysOf, chunkLights, DEFAULT_TILE_LIGHT, GLOWING_MATERIALS, LIGHT_MERGE, tileLightOf } from '@shared/tilemap/lights'
import { TilemapView, type TileLights } from './view'

function cave(extra: Partial<TilemapDoc> = {}) {
  const doc = TilemapDocSchema.parse({ format: 'foliage.tilemap', size: [64, 32], view: 'side', look: 'rich', layers: defaultLayers('side'), terrains: [{ id: 'side-stone' }, { id: 'side-torch' }, { id: 'lava' }], ...extra })
  const data = new TilemapData(64, 32, doc.layers.length)
  const details = doc.layers.findIndex((l) => l.id === 'details')
  return { doc, data, details, torch: terrainValue(doc, 'side-torch'), lava: terrainValue(doc, 'lava'), stone: terrainValue(doc, 'side-stone') }
}

describe('light from glowing tiles', () => {
  it('one light per torch, at the cell middle, like the kit torch object', () => {
    const { doc, data, details, torch, stone } = cave()
    data.set(details, 5, 10, torch)
    data.set(details, 20, 10, torch)
    data.set(doc.layers.findIndex((l) => l.id === 'ground'), 6, 11, stone)
    const lights = chunkLights(doc, data, chunkKey(0, 0))
    expect(lights).toHaveLength(2)
    expect(lights[0]).toMatchObject({ x: 5.5, y: -10.5, color: GLOWING_MATERIALS.fire!.color, intensity: GLOWING_MATERIALS.fire!.intensity, range: GLOWING_MATERIALS.fire!.range })
  })

  it('merges a lava pool into a few brighter lights, with a cap on how bright', () => {
    const { doc, data, details, lava } = cave()
    for (let x = 0; x < 16; x++) for (let y = 20; y < 24; y++) data.set(details, x, y, lava)
    const lights = chunkLights(doc, data, chunkKey(0, 0))
    expect(lights).toHaveLength(16 / LIGHT_MERGE)
    for (const l of lights) expect(l.intensity).toBeCloseTo(GLOWING_MATERIALS.lava!.intensity * 2.5, 5)
  })

  it('hidden layers and maps without glowing tiles give none; the strength defaults to 1', () => {
    const { doc, data, details, torch } = cave()
    data.set(details, 5, 10, torch)
    const hidden = { ...doc, layers: doc.layers.map((l, i) => (i === details ? { ...l, visible: false } : l)) }
    expect(chunkLights(hidden, data, chunkKey(0, 0))).toEqual([])
    expect(tileLightOf(doc)).toBe(DEFAULT_TILE_LIGHT)
    expect(tileLightOf(TilemapDocSchema.parse({ ...doc, tileLight: 0 }))).toBe(0)
    expect(TilemapDocSchema.safeParse({ ...doc, tileLight: 9 }).success).toBe(false)
  })

  it('the map\'s reach scales how far they light, only that', () => {
    const { doc, data, details, torch } = cave()
    data.set(details, 5, 10, torch)
    const [usual] = chunkLights(doc, data, chunkKey(0, 0))
    const [far] = chunkLights({ ...doc, tileLightReach: 2 }, data, chunkKey(0, 0))
    expect(far).toEqual({ ...usual, range: usual!.range * 2 })
    expect(TilemapDocSchema.safeParse({ ...doc, tileLightReach: 9 }).success).toBe(false)
  })

  it('a wall torch goes over the walls: on its own layer, or above in maps made before it', () => {
    const doc = TilemapDocSchema.parse({ format: 'foliage.tilemap', size: [32, 32], view: 'top', look: 'rich', layers: defaultLayers('top') })
    const ids = doc.layers.map((l) => l.id)
    expect(ids[layerIndex(doc, undefined, 'torch')]).toBe('on-walls')
    expect(ids.indexOf('on-walls')).toBeGreaterThan(ids.indexOf('walls'))
    const older = { ...doc, layers: doc.layers.filter((l) => l.id !== 'on-walls') }
    expect(older.layers[layerIndex(older, undefined, 'torch')]!.id).toBe('above')
  })

  it('a generated dungeon has no light from tiles nobody sees', () => {
    const { doc, data } = generateMap({ start: 'dungeon', seed: 3, size: [48, 48] })
    expect([...chunkKeysOf(data)].flatMap((k) => chunkLights(doc, data, k))).toEqual([])
  })

  it('the view publishes them for the 2D renderer, follows edits and the strength, and drops them at 0', () => {
    const { doc, data, details, torch } = cave()
    builtinAtlas(doc.look, doc.view)
    const view = new TilemapView()
    view.setMap(doc, data)
    view.prepare(null, 0, 1000)
    expect(view.object.userData.tileLights).toBeUndefined()
    data.set(details, 40, 3, torch)
    view.prepare(null, 0, 1000)
    const lights = view.object.userData.tileLights as TileLights
    expect(lights.points).toHaveLength(1)
    expect(lights.points[0]).toMatchObject({ x: 40.5, y: -3.5 })
    expect(lights.strength).toBe(1)
    view.setMap({ ...doc, tileLight: 2 }, data)
    view.prepare(null, 0, 1000)
    expect((view.object.userData.tileLights as TileLights).strength).toBe(2)
    view.setMap({ ...doc, tileLight: 0 }, data)
    view.prepare(null, 0, 1000)
    expect(view.object.userData.tileLights).toBeUndefined()
    view.dispose()
  })

  it('the kit starts with torches and lava get lights, few enough for a big map', () => {
    for (const start of ['cave-run', 'castle'] as const) {
      const { doc, data } = generateMap({ start, look: 'rich', seed: 7 })
      const all = [...chunkKeysOf(data)].flatMap((key) => chunkLights(doc, data, key))
      expect(all.length, start).toBeGreaterThan(3)
      expect(all.length, start).toBeLessThan(doc.size[0] * doc.size[1] / 40)
    }
  })
})
