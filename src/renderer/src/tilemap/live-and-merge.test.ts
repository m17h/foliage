/**
 * Tile maps changed in the editor reach a running game (play/tilemap-changes.ts), and a map file
 * changed on disk (Claude rewrote it) keeps the settings changed by hand and not saved yet.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultLayers, serializeTilemapDoc, type TilemapDoc } from '@shared/tilemap/format'
import type { FileChangeEvent } from '@shared/project'
import type { HostMessage } from '@shared/play'

const MAP = 'tilemaps/pond.tilemap.json'
const listeners: ((event: FileChangeEvent) => void)[] = []
const disk = new Map<string, string>()
let tiles: typeof import('./store')
let link: typeof import('@/play/tilemap-changes')
const stops: (() => void)[] = []

beforeAll(async () => {
  vi.stubGlobal('window', { bridge: {
    invoke: async () => ({ ok: true, value: [] }),
    on: (channel: string, listener: (event: FileChangeEvent) => void) => {
      if (channel === 'project:fileChanged') listeners.push(listener)
      return () => undefined
    },
    send: () => undefined,
  } })
  vi.stubGlobal('fetch', async (url: string) => {
    const path = [...disk.keys()].find((p) => decodeURIComponent(String(url)).endsWith(p))
    return path ? { ok: true, text: async () => disk.get(path)!, arrayBuffer: async () => new ArrayBuffer(2) } : { ok: false }
  })
  tiles = await import('./store')
  link = await import('@/play/tilemap-changes')
  await Promise.all([import('./dev'), import('./learn')])
  stops.push(tiles.startTilemapSync())
})
afterAll(() => {
  for (const stop of stops) stop()
  vi.unstubAllGlobals()
})

const doc = (extra: Partial<TilemapDoc> = {}): TilemapDoc => ({ format: 'foliage.tilemap', version: 1, size: [64, 40], look: 'classic', view: 'top', layers: defaultLayers('top'), terrains: [{ id: 'grass' }, { id: 'water' }], tiles: [], places: [], seed: 1, ...extra })
const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms))
const changedOnDisk = async (text: string) => {
  disk.set(MAP, text)
  for (const listener of listeners) listener({ path: MAP, kind: 'changed', isDirectory: false })
  await wait(20)
}

let written: Map<string, string>
beforeEach(() => {
  disk.clear()
  written = new Map()
  tiles.tilemapStore.setState({ maps: {}, errors: {}, unsaved: {}, version: 0 })
  tiles.setTilemapWriter({ text: async (path, text) => void written.set(path, text) })
})

describe('a map file changed on disk', () => {
  it('keeps a water setting changed by hand and takes the file’s other changes', async () => {
    disk.set(MAP, serializeTilemapDoc(doc({ water: { waves: 0.3 } })))
    const map = (await tiles.openTilemap(MAP))!
    // By hand, not saved yet: the water's color.
    map.doc = { ...map.doc, water: { ...map.doc.water, color: '#ff0000' } }
    tiles.tilemapDocChanged(MAP)
    // Claude rewrote the file from what it read before: livelier waves, more tile light.
    await changedOnDisk(serializeTilemapDoc(doc({ water: { waves: 0.8 }, tileLight: 2 })))
    const now = tiles.getTilemap(MAP)!.doc
    expect(now.water).toEqual({ waves: 0.8, color: '#ff0000' })
    expect(now.tileLight).toBe(2)
    // Saved with both.
    await tiles.flushTilemapSaves()
    expect(JSON.parse(written.get(MAP)!).water).toEqual({ waves: 0.8, color: '#ff0000' })
  })

  it('takes the file as it is when nothing was changed by hand', async () => {
    disk.set(MAP, serializeTilemapDoc(doc({ water: {} })))
    await tiles.openTilemap(MAP)
    await changedOnDisk(serializeTilemapDoc(doc({ sway: { amount: 1.5, touch: 0.7 } })))
    const now = tiles.getTilemap(MAP)!.doc
    expect(now.water).toBeUndefined()
    expect(now.sway).toEqual({ amount: 1.5, touch: 0.7 })
    expect(tiles.tilemapStore.getState().unsaved[MAP]).toBeUndefined()
  })

  it('keeps the hand-set value when both changed the same setting', async () => {
    disk.set(MAP, serializeTilemapDoc(doc({ tileLight: 1 })))
    const map = (await tiles.openTilemap(MAP))!
    map.doc = { ...map.doc, tileLight: 0.5 }
    tiles.tilemapDocChanged(MAP)
    await changedOnDisk(serializeTilemapDoc(doc({ tileLight: 3, blocksLight: false })))
    const now = tiles.getTilemap(MAP)!.doc
    expect(now.tileLight).toBe(0.5)
    expect(now.blocksLight).toBe(false)
  })
})

describe('tile map changes reach the running game', () => {
  it('sends the description, changed cells and a resized map whole', async () => {
    disk.set(MAP, serializeTilemapDoc(doc({ water: {} })))
    const map = (await tiles.openTilemap(MAP))!
    const sent: HostMessage[] = []
    let state: 'none' | 'hold' | 'live' = 'hold'
    const game = link.linkTilemapsToGame((m) => sent.push(m), () => state)
    try {
      game.flush()
      // While the game starts: kept.
      map.data.batch(() => {
        map.data.set(0, 3, 4, 2)
        map.data.set(0, 40, 4, 1)
      })
      map.doc = { ...map.doc, water: { color: '#112233' } }
      tiles.tilemapDocChanged(MAP)
      await wait()
      expect(sent).toEqual([])
      // Started: sent together.
      state = 'live'
      game.flush()
      expect(sent).toHaveLength(1)
      const first = sent[0] as Extract<HostMessage, { type: 'set-tilemap' }>
      expect(first.path).toBe(MAP)
      expect((first.doc as TilemapDoc).water).toEqual({ color: '#112233' })
      expect([...first.cells!]).toEqual(expect.arrayContaining([0, 3, 4, 2]))
      expect([...first.cells!]).toEqual(expect.arrayContaining([0, 40, 4, 1]))
      expect(first.cells!.length).toBe(8)
      // A big change: the whole chunk.
      sent.length = 0
      map.data.batch(() => {
        for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) map.data.set(1, x, y, 1)
      })
      await wait()
      const big = sent[0] as Extract<HostMessage, { type: 'set-tilemap' }>
      expect(big.doc).toBeUndefined()
      expect(big.chunks?.[0]?.layers[1]?.every((v) => v === 1)).toBe(true)
      // Resized: the whole map.
      sent.length = 0
      const { TilemapData } = await import('@shared/tilemap/data')
      const grown = { ...map.doc, size: [80, 40] as [number, number] }
      const data = new TilemapData(80, 40, grown.layers.length)
      data.set(0, 70, 2, 1)
      map.data = data
      tiles.setTilemapDoc(map, grown)
      await wait()
      const whole = sent.at(-1) as Extract<HostMessage, { type: 'set-tilemap' }>
      expect(whole.whole).toBe(true)
      expect((whole.doc as TilemapDoc).size).toEqual([80, 40])
      expect(whole.chunks?.some((c) => c.layers[0]?.some((v) => v === 1))).toBe(true)
      // Stopped: nothing more is sent.
      sent.length = 0
      state = 'none'
      game.flush()
      map.data.set(0, 1, 1, 2)
      await wait()
      expect(sent).toEqual([])
    } finally {
      game.dispose()
    }
  })
})
