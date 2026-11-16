/** AI tile batches are all or nothing, one undo step, and copy only what they change. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene } from '@shared/scene'
import { defaultLayers, type TilemapDoc } from '@shared/tilemap/format'
import { TilemapData } from '@shared/tilemap/data'
import type { OpenTilemap } from './store'

const PATH = 'tilemaps/level.tilemap.json'
let store: typeof import('./store')
let actions: typeof import('./actions')
let terrain: typeof import('@/terrain/store')
let scene: typeof import('@/store/scene')

beforeAll(async () => {
  vi.stubGlobal('window', { bridge: { invoke: async () => ({ ok: true, value: null }), on: () => () => undefined, send: () => undefined } })
  vi.stubGlobal('fetch', async () => ({ ok: false }))
  store = await import('./store')
  actions = await import('./actions')
  terrain = await import('@/terrain/store')
  scene = await import('@/store/scene')
})
afterAll(() => vi.unstubAllGlobals())

let map: OpenTilemap
beforeEach(() => {
  const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [1024, 1024], look: 'classic', view: 'top', layers: defaultLayers('top'), terrains: [], tiles: [], places: [], seed: 1 }
  map = { path: PATH, doc, data: TilemapData.forDoc(doc), files: new Set(), texts: new Map(), problems: [] }
  store.tilemapStore.setState({ maps: { [PATH]: map } })
  terrain.terrainStore.setState({ past: [], future: [] })
  const sceneDoc = createEmptyScene('Level')
  scene.sceneStore.getState().load(sceneDoc, 'level.scene.json', serializeScene(sceneDoc))
})

const cells = () => {
  let n = 0
  for (let l = 0; l < map.doc.layers.length; l++) for (const key of map.data.layers[l]!.keys()) n += map.data.chunk(l, key)!.filter((v) => v).length
  return n
}

describe('AI tile batches', () => {
  it('a batch that fails part-way changes nothing and makes no undo step', async () => {
    await actions.runTilemapOps(PATH, [{ op: 'fill', terrain: 'grass', rect: [0, 0, 10, 10] }], 'Paint')
    const docBefore = JSON.stringify(map.doc)
    const before = cells()
    const steps = terrain.terrainStore.getState().past.length
    await expect(actions.runTilemapOps(PATH, [
      { op: 'fill', terrain: 'water', rect: [20, 20, 30, 30] },
      { op: 'fill', terrain: 'no-such-terrain', rect: [0, 0, 5, 5] },
    ], 'AI: edit')).rejects.toThrow(/Unknown terrain "no-such-terrain".*Nothing was changed/)
    expect(cells()).toBe(before)
    expect(map.data.get(0, 25, 25)).toBe(map.data.get(0, 60, 60))
    expect(JSON.stringify(map.doc)).toBe(docBefore)
    expect(terrain.terrainStore.getState().past).toHaveLength(steps)
  })

  it('a batch that succeeds is one undo step, undone and redone whole', async () => {
    await actions.runTilemapOps(PATH, [
      { op: 'fill', terrain: 'grass', rect: [0, 0, 40, 40] },
      { op: 'fill', terrain: 'water', rect: [5, 5, 4, 4] },
    ], 'AI: edit')
    const after = cells()
    expect(after).toBeGreaterThan(0)
    expect(map.doc.terrains.map((t) => t.id)).toEqual(['grass', 'water'])
    expect(terrain.terrainStore.getState().past).toHaveLength(1)
    terrain.worldUndoTarget().undo()
    expect(cells()).toBe(0)
    expect(store.getTilemap(PATH)!.doc.terrains).toEqual([])
    terrain.worldUndoTarget().redo()
    expect(cells()).toBe(after)
  })

  it('copies only the chunks a batch changes for undo', async () => {
    await actions.runTilemapOps(PATH, [{ op: 'fill', terrain: 'grass', all: true }], 'Ground')
    await actions.runTilemapOps(PATH, [{ op: 'stamp', terrain: 'water', at: [[3, 3]] }], 'AI: edit')
    const step = terrain.terrainStore.getState().past.at(-1)!
    // One 32 x 32 chunk before and after (all layers), not the whole 1024 x 1024 map.
    expect(step.patch?.bytes ?? 0).toBeLessThan(64 * 1024)
  })

  it('refuses an oversized batch before changing anything', async () => {
    const huge = { op: 'fill', terrain: 'grass', all: true } as const
    await expect(actions.runTilemapOps(PATH, [huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge, huge])).rejects.toThrow(/limit is .* cells per call.*Nothing was changed/)
    expect(cells()).toBe(0)
  })
})
