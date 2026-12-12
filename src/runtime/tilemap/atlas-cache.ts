/**
 * Getting the built-in tile atlas (shared/tilemap/art/atlas.ts) without
 * stalling a frame. Building one takes about 1-2.5 seconds, so a map asks
 * for it here and draws when it arrives:
 *
 *   1. built already in this page: at once
 *   2. kept in the page's IndexedDB from an earlier session (keyed by the
 *      art's version, so a change to the pictures builds them again)
 *   3. reused from the editor for Play's opening map, or built by the
 *      editor's worker (`setAtlasMaker`), then kept
 *   4. otherwise built here in a task of its own (then kept)
 *
 * Every step falls through to the next when it is not available (tests in
 * Node, a page without storage, a failed worker). Like the terrain's ground
 * textures (terrain/ground-cache.ts).
 */
import type { TilemapLook, TilemapView } from '@shared/tilemap/format'
import { ATLAS_VERSION, atlasPreviewKey, builtinAtlas, builtinAtlasKey, builtinAtlasReady, rememberBuiltinAtlas, type TileAtlas } from '@shared/tilemap/art/atlas'
import { activePalette, paletteKey, type PaletteDoc } from '@shared/kit2d/palette'
import { readAtlasData, atlasToData, type AtlasData } from '@shared/tilemap/art/atlas-data'
import type { Host } from '../host'

type StoredAtlas = AtlasData<ArrayBuffer | Blob>
/** Builds the atlas of a look and view in a game palette (null: the kit's colors). */
export type AtlasMaker = (look: TilemapLook, view: TilemapView, palette: PaletteDoc | null) => Promise<StoredAtlas | null>

let maker: AtlasMaker | null = null

/** The host's way of building atlases off the main thread (the editor's worker). */
export function setAtlasMaker(next: AtlasMaker | null): void {
  maker = next
}

/** Only the first cold atlas of the opening scene can ask for the editor's copy. */
export function playAtlasPreview(host: Pick<Host, 'listen' | 'post'>, mark?: (phase: string) => void): AtlasMaker {
  let asked = false
  return async (look, view) => {
    if (asked) return null
    asked = true
    mark?.('atlasRequested')
    return new Promise<StoredAtlas | null>((resolve) => {
      const stop = host.listen((message) => {
        if (message.type === 'atlas-preview') finish(message.data)
      })
      const timer = setTimeout(() => finish(null), 1000)
      function finish(data: StoredAtlas | null) {
        stop()
        clearTimeout(timer)
        mark?.(data ? 'atlasReceived' : 'atlasMiss')
        resolve(data)
      }
      host.post({ type: 'need-atlas', key: atlasPreviewKey(look, view) })
    })
  }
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

async function restore(data: StoredAtlas | null | undefined, look: TilemapLook, view: TilemapView, palette: string): Promise<TileAtlas | null> {
  if (!data || data.look !== look || data.view !== view || (data.palette ?? '') !== palette) return null
  return readAtlasData(data, ATLAS_VERSION)
}

async function load(look: TilemapLook, view: TilemapView, palette: string): Promise<TileAtlas | null> {
  const store = await db()
  if (!store) return null
  return new Promise((resolve) => {
    try {
      const request = store.transaction(STORE, 'readonly').objectStore(STORE).get(keyOf(look, view, palette))
      request.onsuccess = () => resolve(restore(request.result, look, view, palette))
      request.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function save(data: StoredAtlas): Promise<void> {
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

// Prepare only an existing atlas. Never generate or install one just because
// the editor suggested it. Play still reads the actual scene and tilemap.
async function findAtlas(look: TilemapLook, view: TilemapView, palette: string, source: AtlasMaker | null) {
  const kept = await load(look, view, palette)
  if (kept) return { atlas: kept, data: null }
  if (!source || paletteKey() !== palette || builtinAtlasReady(look, view)) return null
  try {
    const data = await source(look, view, activePalette())
    const atlas = await restore(data, look, view, palette)
    return atlas ? { atlas, data } : null
  } catch {
    return null
  }
}

const opening = new WeakMap<AtlasMaker, { key: string; found: ReturnType<typeof findAtlas> }>()

/** Prime at most one lookup per Play frame, after its own palette is known. */
export function hintPlayAtlas(preview: AtlasMaker, hint: { look: TilemapLook; view: TilemapView; key: string }, mark?: (phase: string) => void): void {
  const { look, view, key } = hint
  if (key !== atlasPreviewKey(look, view) || opening.has(preview) || builtinAtlasReady(look, view)) return
  mark?.('atlasHint')
  const found = findAtlas(look, view, paletteKey(), preview)
  void found.then(result => { if (result) mark?.('atlasUsable') })
  opening.set(preview, { key, found })
}

export function forgetPlayAtlasHint(preview: AtlasMaker): void {
  opening.delete(preview)
}

/** Where the last atlas came from (diagnostics: 'kept', 'editor', 'worker', 'here'). */
export const atlasOrigin = new Map<string, string>()

/** The built-in atlas of a look and view, found or built without holding up a frame (see above). */
export function requestBuiltinAtlas(look: TilemapLook, view: TilemapView, preview?: AtlasMaker): Promise<TileAtlas> {
  if (builtinAtlasReady(look, view)) return Promise.resolve(builtinAtlas(look, view))
  const palette = paletteKey()
  const key = builtinAtlasKey(look, view, palette)
  const running = pending.get(key)
  if (running) return running
  const job = (async () => {
    const hint = preview && opening.get(preview)
    const found = await (hint?.key === atlasPreviewKey(look, view) ? hint.found : findAtlas(look, view, palette, preview ?? maker))
    // The palette changed while this was on its way: whoever asks again gets the new one.
    if (paletteKey() !== palette) return requestBuiltinAtlas(look, view)
    if (builtinAtlasReady(look, view)) return builtinAtlas(look, view)
    if (found) {
      rememberBuiltinAtlas(found.atlas)
      atlasOrigin.set(key, found.data ? (preview ? 'editor' : 'worker') : 'kept')
      if (found.data) void save(found.data)
      return found.atlas
    }
    // In a task of its own (not inside whatever asked).
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (paletteKey() !== palette) return requestBuiltinAtlas(look, view)
    const made = builtinAtlas(look, view)
    atlasOrigin.set(key, 'here')
    void save(atlasToData(made, ATLAS_VERSION))
    return made
  })()
  pending.set(key, job)
  void job.finally(() => pending.delete(key))
  return job
}
