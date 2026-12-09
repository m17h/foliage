/**
 * A tile map changed in the editor while the game runs (`set-tilemap`): the game's copy takes the
 * new description and the changed cells at once, and a resized map whole.
 */
import { describe, expect, it } from 'vitest'
import { CHUNK, defaultLayers, serializeTilemapDoc, type TilemapDoc } from '@shared/tilemap/format'
import { chunkKey } from '@shared/tilemap/data'
import { TilemapAssets, type LoadedTilemap } from './runtime'

const PATH = 'tilemaps/pond.tilemap.json'
const doc = (extra: Partial<TilemapDoc> = {}): TilemapDoc => ({ format: 'foliage.tilemap', version: 1, size: [64, 40], look: 'classic', view: 'top', layers: defaultLayers('top'), terrains: [{ id: 'grass' }, { id: 'water' }], tiles: [], places: [], seed: 1, ...extra })

async function loaded(): Promise<{ assets: TilemapAssets; changes: LoadedTilemap[]; drawn: () => number }> {
  let draws = 0
  const assets = new TilemapAssets({ url: (p) => p, read: async (p) => (p === PATH ? serializeTilemapDoc(doc({ water: {} })) : null), onChange: () => draws++ })
  await assets.load(PATH)
  const changes: LoadedTilemap[] = []
  assets.subscribe(PATH, (m) => changes.push(m))
  return { assets, changes, drawn: () => draws }
}

describe('tile maps changed while playing', () => {
  it('takes a new description and the changed cells', async () => {
    const { assets, changes } = await loaded()
    const before = assets.get(PATH)!
    assets.applyLive(PATH, { doc: doc({ water: { color: '#112233', waves: 0.9 }, sway: { amount: 1, touch: 0.7 } }), cells: Int32Array.from([0, 3, 4, 2, 1, 40, 4, 1]) })
    const now = assets.get(PATH)!
    expect(now).toBe(before)
    expect(now.doc.water).toEqual({ color: '#112233', waves: 0.9 })
    expect(now.doc.sway).toEqual({ amount: 1, touch: 0.7 })
    expect(now.data.get(0, 3, 4)).toBe(2)
    expect(now.data.get(1, 40, 4)).toBe(1)
    expect(changes).toHaveLength(1)
  })

  it('redraws for cells alone, without remaking the map', async () => {
    const { assets, changes, drawn } = await loaded()
    const at = drawn()
    assets.applyLive(PATH, { chunks: [{ key: chunkKey(1, 0), layers: [new Uint16Array(CHUNK * CHUNK).fill(1), null, null, null] }] })
    expect(assets.get(PATH)!.data.get(0, 40, 10)).toBe(1)
    expect(changes).toHaveLength(0)
    expect(drawn()).toBeGreaterThan(at)
  })

  it('starts again from a whole map when it was resized, and ignores one that does not fit', async () => {
    const { assets, changes } = await loaded()
    const cells = new Uint16Array(CHUNK * CHUNK)
    cells[5] = 2
    assets.applyLive(PATH, { doc: doc({ size: [96, 40] }), cells: Int32Array.from([0, 1, 1, 1]) })
    expect(assets.get(PATH)!.doc.size).toEqual([64, 40])
    assets.applyLive(PATH, { doc: doc({ size: [96, 40] }), chunks: [{ key: chunkKey(2, 0), layers: [cells, null, null, null] }], whole: true })
    const now = assets.get(PATH)!
    expect(now.doc.size).toEqual([96, 40])
    expect(now.data.width).toBe(96)
    expect(now.data.get(0, 69, 0)).toBe(2)
    expect(changes.at(-1)).toBe(now)
  })

  it('ignores a map the game never loaded and a description that is not valid', async () => {
    const { assets, changes } = await loaded()
    assets.applyLive('tilemaps/other.tilemap.json', { doc: doc() })
    assets.applyLive(PATH, { doc: { format: 'foliage.tilemap', size: 'big' } })
    expect(changes).toHaveLength(0)
    expect(assets.get(PATH)!.doc.size).toEqual([64, 40])
  })
})
