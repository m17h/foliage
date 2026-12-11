/**
 * Getting the built-in tile atlas (shared/tilemap/art/atlas.ts) without
 * stalling a frame. Building one takes about 1-2.5 seconds, so a map asks
 * for it here and draws when it arrives:
 *
 *   1. built already in this page: at once
 *   2. kept in the page's IndexedDB from an earlier session (keyed by the
 *      art's version, so a change to the pictures builds them again)
 *   3. built by a maker the host installed (the editor builds it in a
 *      worker: `setAtlasMaker`), then kept
 *   4. otherwise built here in a task of its own (then kept)
 *
 * Every step falls through to the next when it is not available (tests in
 * Node, a page without storage, a failed worker). Like the terrain's ground
 * textures (terrain/ground-cache.ts).
 */
import type { TilemapLook, TilemapView } from '@shared/tilemap/format'
import { ATLAS_VERSION, builtinAtlas, builtinAtlasKey, builtinAtlasReady, rememberBuiltinAtlas, type TileAtlas } from '@shared/tilemap/art/atlas'
import { activePalette, paletteKey, type PaletteDoc } from '@shared/kit2d/palette'
import { atlasFromData, atlasToData, type AtlasData } from '@shared/tilemap/art/atlas-data'

/** Builds the atlas of a look and view in a game palette (null: the kit's colors). */
export type AtlasMaker = (look: TilemapLook, view: TilemapView, palette: PaletteDoc | null) => Promise<AtlasData>

let maker: AtlasMaker | null = null

/** The host's way of building atlases off the main thread (the editor's worker). */
export function setAtlasMaker(next: AtlasMaker | null): void {
  maker = next
}

const DB = 'foliage-tile-atlases'
const STORE = 'atlases'
let dbPromise: Promise<IDBDatabase | null> | null = null

function db(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const request = indexedDB.open(DB, 1)
      request.onupgradeneeded = () => request.result.createObjectStore(STORE)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

/** Kept atlases: by art version, look, view and palette (none for the kit's colors). */
const keyOf = (look: string, view: string, palette: string) => `${ATLAS_VERSION}:${look}:${view}${palette ? `:${palette}` : ''}`

async function load(look: TilemapLook, view: TilemapView, palette: string): Promise<TileAtlas | null> {
  const store = await db()
  if (!store) return null
  return new Promise((resolve) => {
    try {
      const request = store.transaction(STORE, 'readonly').objectStore(STORE).get(keyOf(look, view, palette))
      request.onsuccess = () => {
        const value = request.result as AtlasData | undefined
        resolve(value ? atlasFromData(value, ATLAS_VERSION) : null)
      }
      request.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function save(data: AtlasData): Promise<void> {
  const store = await db()
  if (!store) return
  try {
    const tx = store.transaction(STORE, 'readwrite')
    const objects = tx.objectStore(STORE)
    // Older versions' atlases go (they will never be asked for again).
    // and those of other palettes (trying colors would otherwise fill the disk); the kit's own colors stay.
    const all = objects.getAllKeys()
    const palette = data.palette ?? ''
    all.onsuccess = () => {
      for (const key of all.result) {
        if (typeof key !== 'string') continue
        if (!key.startsWith(`${ATLAS_VERSION}:`)) objects.delete(key)
        else if (key.split(':').length > 3 && !key.endsWith(`:${palette}`)) objects.delete(key)
      }
    }
    objects.put(data, keyOf(data.look, data.view, palette))
  } catch {
    // Storage full or unavailable: built again next time.
  }
}

const pending = new Map<string, Promise<TileAtlas>>()

/** Where the last atlas came from (diagnostics: 'page', 'kept', 'worker', 'here'). */
export const atlasOrigin = new Map<string, string>()

/** The built-in atlas of a look and view, found or built without holding up a frame (see above). */
export function requestBuiltinAtlas(look: TilemapLook, view: TilemapView): Promise<TileAtlas> {
  if (builtinAtlasReady(look, view)) return Promise.resolve(builtinAtlas(look, view))
  const palette = paletteKey()
  const doc = activePalette()
  const key = builtinAtlasKey(look, view, palette)
  const running = pending.get(key)
  if (running) return running
  const job = (async () => {
    const kept = await load(look, view, palette)
    // The palette changed while this was on its way: whoever asks again gets the new one.
    if (paletteKey() !== palette) return requestBuiltinAtlas(look, view)
    if (kept && !builtinAtlasReady(look, view)) {
      rememberBuiltinAtlas(kept)
      atlasOrigin.set(key, 'kept')
      return kept
    }
    if (builtinAtlasReady(look, view)) return builtinAtlas(look, view)
    let made: TileAtlas | null = null
    let data: AtlasData | null = null
    if (maker) {
      try {
        data = await maker(look, view, doc)
        made = atlasFromData(data, ATLAS_VERSION)
      } catch {
        made = null
      }
    }
    if (paletteKey() !== palette) return requestBuiltinAtlas(look, view)
    if (builtinAtlasReady(look, view)) return builtinAtlas(look, view)
    if (made) {
      rememberBuiltinAtlas(made)
      atlasOrigin.set(key, 'worker')
    } else {
      // In a task of its own (not inside whatever asked).
      await new Promise((resolve) => setTimeout(resolve, 0))
      made = builtinAtlas(look, view)
      atlasOrigin.set(key, 'here')
    }
    void save(data ?? atlasToData(made, ATLAS_VERSION))
    return made
  })()
  pending.set(key, job)
  void job.finally(() => pending.delete(key))
  return job
}
