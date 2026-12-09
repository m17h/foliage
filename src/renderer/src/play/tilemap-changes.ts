/**
 * Tile maps changed in the editor reach a running or paused game at once
 * (`set-tilemap`, shared/play.ts), the way object edits do: a map setting
 * changed in the inspector (water, sway, color cycles, light, look),
 * painting, undo, Claude's tilemap_edit and a map file changed on disk all
 * go through the tile map store (tilemap/store.ts), which this watches.
 *
 * Only what changed is sent, at most once a frame: the description when it
 * differs from what the game was last given, and the cells written since
 * (each chunk is remembered just before its first write, then compared), so
 * cells the game changed itself (`game.tilemap.setTerrain`) stay unless the
 * editor changes the same ones. A map resized or given other layers is sent
 * whole. Saving and undo are not touched: the store saves as before.
 *
 * While a game is starting, changes are kept and sent once it has started
 * (it reads the map files as they were saved right before).
 */
import { CHUNK, type TilemapDoc } from '@shared/tilemap/format'
import { chunkOf, type ChunkKey, type TilemapData } from '@shared/tilemap/data'
import type { HostMessage, TilemapChunkCells } from '@shared/play'
import { tilemapStore, type OpenTilemap } from '@/tilemap/store'

/** More changed cells than this in one chunk: the whole chunk is sent. */
const CELLS_PER_CHUNK = 160
const FRAME_MS = 16

/** none: no game; hold: one is starting (keep changes); live: one runs (send them). */
export type TilemapLinkState = 'none' | 'hold' | 'live'

interface Watched {
  path: string
  /** The map's cells this watches (a resized map has new ones). */
  data: TilemapData | null
  hook: ((key: ChunkKey) => void) | null
  /** Each chunk's cells just before its first write since the last send. */
  before: Map<ChunkKey, (Uint16Array | null)[]>
  /** The description as the game was last given it (or read it). */
  sentDoc: string
  /** Send the whole map next time (resized, layers changed, reloaded). */
  whole: boolean
}

export interface TilemapLink {
  /** Sends what is waiting now (the game has just started). */
  flush(): void
  dispose(): void
}

/** Keeps a game's tile maps in step with the editor's. `post` sends to the game; `state` says whether one runs. */
export function linkTilemapsToGame(post: (message: HostMessage) => void, state: () => TilemapLinkState): TilemapLink {
  const watched = new Map<string, Watched>()
  let timer: ReturnType<typeof setTimeout> | null = null

  const schedule = () => {
    timer ??= setTimeout(() => {
      timer = null
      flush()
    }, FRAME_MS)
  }

  const attach = (entry: Watched, map: OpenTilemap) => {
    detach(entry)
    const data = map.data
    const hook = (key: ChunkKey) => {
      if (state() === 'none') return
      if (!entry.before.has(key)) entry.before.set(key, data.snapshotChunk(key))
      schedule()
    }
    data.writeHooks.add(hook)
    entry.data = data
    entry.hook = hook
  }

  const detach = (entry: Watched) => {
    if (entry.data && entry.hook) entry.data.writeHooks.delete(entry.hook)
    entry.data = null
    entry.hook = null
    entry.before.clear()
  }

  const reset = () => {
    for (const entry of watched.values()) detach(entry)
    watched.clear()
  }

  /** Follows the store's open maps: new ones are watched (the game read them from their files), changed ones sent. */
  const sync = () => {
    const now = state()
    if (now === 'none') {
      reset()
      return
    }
    const maps = tilemapStore.getState().maps
    for (const [path, map] of Object.entries(maps)) {
      let entry = watched.get(path)
      if (!entry) {
        entry = { path, data: null, hook: null, before: new Map(), sentDoc: JSON.stringify(map.doc), whole: false }
        watched.set(path, entry)
        attach(entry, map)
        continue
      }
      if (entry.data !== map.data) {
        // Resized, layers changed or loaded again: the game takes it whole.
        attach(entry, map)
        entry.whole = true
      }
      schedule()
    }
    for (const entry of watched.values()) if (!maps[entry.path] && entry.data) detach(entry)
  }

  const flush = () => {
    if (state() !== 'live') return
    const maps = tilemapStore.getState().maps
    for (const entry of watched.values()) {
      const map = maps[entry.path]
      if (!map || map.data !== entry.data) continue
      const message = changesOf(entry, map)
      if (message) post(message)
    }
  }

  const unsubscribe = tilemapStore.subscribe((s, previous) => {
    if (s.maps !== previous.maps || s.version !== previous.version) sync()
  })
  sync()
  return {
    flush: () => {
      sync()
      flush()
    },
    dispose: () => {
      unsubscribe()
      if (timer) clearTimeout(timer)
      timer = null
      reset()
    },
  }
}

/** What changed in a map since the game was last told (null: nothing). Forgets the remembered chunks. */
function changesOf(entry: Watched, map: OpenTilemap): Extract<HostMessage, { type: 'set-tilemap' }> | null {
  const docText = JSON.stringify(map.doc)
  const docChanged = docText !== entry.sentDoc
  entry.sentDoc = docText
  const doc: TilemapDoc | undefined = docChanged || entry.whole ? map.doc : undefined
  if (entry.whole) {
    entry.whole = false
    entry.before.clear()
    const chunks = [...map.data.usedChunks()].map((key) => chunkCells(map.data, key))
    return { type: 'set-tilemap', path: entry.path, doc, chunks, whole: true }
  }
  const cells: number[] = []
  const chunks: TilemapChunkCells[] = []
  for (const [key, before] of entry.before) {
    const [cx, cy] = chunkOf(key)
    const found: number[] = []
    for (let layer = 0; layer < map.data.layers.length && found.length <= CELLS_PER_CHUNK * 4; layer++) {
      const was = before[layer] ?? null
      const now = map.data.chunk(layer, key)
      if (!was && !now) continue
      for (let i = 0; i < CHUNK * CHUNK; i++) {
        const v = now ? now[i]! : 0
        if ((was ? was[i]! : 0) !== v) found.push(layer, cx * CHUNK + (i % CHUNK), cy * CHUNK + Math.floor(i / CHUNK), v)
      }
    }
    if (found.length > CELLS_PER_CHUNK * 4) chunks.push(chunkCells(map.data, key))
    else for (const n of found) cells.push(n)
  }
  entry.before.clear()
  if (!doc && !cells.length && !chunks.length) return null
  return { type: 'set-tilemap', path: entry.path, ...(doc ? { doc } : {}), ...(cells.length ? { cells: Int32Array.from(cells) } : {}), ...(chunks.length ? { chunks } : {}) }
}

function chunkCells(data: TilemapData, key: ChunkKey): TilemapChunkCells {
  return { key, layers: data.layers.map((layer) => layer.get(key)?.slice() ?? null) }
}
