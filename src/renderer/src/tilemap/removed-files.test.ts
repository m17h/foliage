/**
 * A tile map or terrain whose file is removed (deleted elsewhere, or an undo
 * of Claude's changes took away a file Claude made) is closed: the editor
 * stops holding it, and nothing writes it back.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultLayers, type TilemapDoc } from '@shared/tilemap/format'
import { TilemapData } from '@shared/tilemap/data'
import type { FileChangeEvent } from '@shared/project'
import type { OpenTerrain } from '@/terrain/store'

const MAP = 'tilemaps/level.tilemap.json'
const TERRAIN = 'terrains/hills.terrain.json'
const listeners: ((event: FileChangeEvent) => void)[] = []
/** Paths that still exist on disk (everything else reads as missing). */
const onDisk = new Set<string>()
let tiles: typeof import('./store')
let terrain: typeof import('@/terrain/store')
const stops: (() => void)[] = []

beforeAll(async () => {
  vi.stubGlobal('window', { bridge: {
    invoke: async () => ({ ok: true, value: null }),
    on: (channel: string, listener: (event: FileChangeEvent) => void) => {
      if (channel === 'project:fileChanged') listeners.push(listener)
      return () => undefined
    },
    send: () => undefined,
  } })
  vi.stubGlobal('fetch', async (url: string) => {
    const path = [...onDisk].find((p) => decodeURIComponent(String(url)).includes(p))
    return path ? { ok: true, text: async () => '{}', arrayBuffer: async () => new ArrayBuffer(2) } : { ok: false }
  })
  tiles = await import('./store')
  terrain = await import('@/terrain/store')
  // What starting the syncs loads in the background, loaded first so it is done before the tests end.
  await Promise.all([import('./dev'), import('./learn'), import('@/terrain/dev')])
  stops.push(tiles.startTilemapSync(), terrain.startTerrainSync())
})
afterAll(() => {
  for (const stop of stops) stop()
  vi.unstubAllGlobals()
})

const removed = async (path: string) => {
  for (const listener of listeners) listener({ path, kind: 'removed', isDirectory: false })
  await new Promise((r) => setTimeout(r, 10))
}

let written: string[]
beforeEach(() => {
  onDisk.clear()
  written = []
  tiles.setTilemapWriter({ text: async (path) => { written.push(path) } })
  terrain.setTerrainWriter({ text: async (path) => { written.push(path) }, base64: async (path) => { written.push(path) } })
  const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [64, 64], look: 'classic', view: 'top', layers: defaultLayers('top'), terrains: [], tiles: [], places: [], seed: 1 }
  tiles.tilemapStore.setState({ maps: { [MAP]: { path: MAP, doc, data: TilemapData.forDoc(doc), files: new Set(), texts: new Map(), problems: [] } }, unsaved: {} })
  terrain.terrainStore.setState({ terrains: { [TERRAIN]: { path: TERRAIN } as unknown as OpenTerrain }, unsaved: {}, past: [], future: [] })
})

describe('removed map and terrain files', () => {
  it('closes a tile map whose file is gone, with its undo steps and pending save', async () => {
    terrain.pushWorldStep(MAP, 'Paint', { undo: () => undefined, redo: () => undefined })
    tiles.markTilemapUnsaved(MAP, true, 5)
    await removed(MAP)
    expect(tiles.getTilemap(MAP)).toBeNull()
    expect(tiles.tilemapStore.getState().unsaved[MAP]).toBeUndefined()
    expect(terrain.terrainStore.getState().past).toEqual([])
    await new Promise((r) => setTimeout(r, 30))
    expect(written).toEqual([])
  })

  it('keeps a tile map whose file was only replaced (it still exists)', async () => {
    onDisk.add(MAP)
    await removed(MAP)
    expect(tiles.getTilemap(MAP)).not.toBeNull()
  })

  it('closes a terrain whose file is gone', async () => {
    terrain.pushWorldStep(TERRAIN, 'Raise', { undo: () => undefined, redo: () => undefined })
    await removed(TERRAIN)
    expect(terrain.getTerrain(TERRAIN)).toBeNull()
    expect(terrain.terrainStore.getState().past).toEqual([])
    expect(written).toEqual([])
  })

  it('keeps a terrain whose file was only replaced', async () => {
    onDisk.add(TERRAIN)
    await removed(TERRAIN)
    expect(terrain.getTerrain(TERRAIN)).not.toBeNull()
  })
})
