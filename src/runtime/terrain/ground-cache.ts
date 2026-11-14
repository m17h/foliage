/**
 * Getting the built-in ground textures (textures.ts) without stalling a
 * frame. Making one takes 20-250 ms, so a terrain shows flat stand-ins and
 * asks for its materials here, one at a time:
 *
 *   1. made already in this page: at once
 *   2. kept in the page's IndexedDB from an earlier session (keyed by the
 *      generator's version, so a change to the art makes them again): a few
 *      milliseconds, off the main thread
 *   3. made by a maker the host installed (the editor runs the generator in
 *      a worker: `setGroundPixelMaker`), then kept
 *   4. otherwise made here in one task (the game page the first time), then kept
 *
 * Every step falls through to the next when it is not available (tests in
 * Node, a page without storage, a failed worker).
 */
import type { BuiltinGroundMaterial } from '@shared/terrain/format'
import { GROUND_TEXTURE_VERSION, groundMaterialPixels, groundMaterialReady, rememberGroundPixels } from './textures'

export type GroundPixelMaker = (material: BuiltinGroundMaterial, size: number) => Promise<Uint8Array>

let maker: GroundPixelMaker | null = null

/** The host's way of making ground pixels off the main thread (the editor's worker). */
export function setGroundPixelMaker(next: GroundPixelMaker | null): void {
  maker = next
}

const DB = 'foliage-ground-textures'
const STORE = 'pixels'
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

const keyOf = (material: string, size: number) => `${GROUND_TEXTURE_VERSION}:${material}:${size}`

async function load(material: string, size: number): Promise<Uint8Array | null> {
  const store = await db()
  if (!store) return null
  return new Promise((resolve) => {
    try {
      const request = store.transaction(STORE, 'readonly').objectStore(STORE).get(keyOf(material, size))
      request.onsuccess = () => {
        const value = request.result as ArrayBuffer | undefined
        resolve(value instanceof ArrayBuffer && value.byteLength === size * size * 4 ? new Uint8Array(value) : null)
      }
      request.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function save(material: string, size: number, pixels: Uint8Array): Promise<void> {
  const store = await db()
  if (!store) return
  try {
    const tx = store.transaction(STORE, 'readwrite')
    const objects = tx.objectStore(STORE)
    // Older versions' textures go (they will never be asked for again).
    const all = objects.getAllKeys()
    all.onsuccess = () => {
      for (const key of all.result) if (typeof key === 'string' && !key.startsWith(`${GROUND_TEXTURE_VERSION}:`)) objects.delete(key)
    }
    objects.put(pixels.slice().buffer, keyOf(material, size))
  } catch {
    // Storage full or unavailable: made again next time.
  }
}

const pending = new Map<string, Promise<Uint8Array>>()

/** The pixels of a built-in ground material at `size`, made or found without holding up a frame (see above). */
export function requestGroundPixels(material: BuiltinGroundMaterial, size: number): Promise<Uint8Array> {
  if (groundMaterialReady(material, size)) return Promise.resolve(groundMaterialPixels(material, size))
  const key = `${material}:${size}`
  const running = pending.get(key)
  if (running) return running
  const job = (async () => {
    const kept = await load(material, size)
    if (kept) {
      rememberGroundPixels(material, size, kept)
      return kept
    }
    let made: Uint8Array | null = null
    if (maker) {
      try {
        made = await maker(material, size)
      } catch {
        made = null
      }
    }
    if (!made) {
      // In a task of its own (not inside whatever asked).
      await new Promise((resolve) => setTimeout(resolve, 0))
      made = groundMaterialPixels(material, size)
    }
    rememberGroundPixels(material, size, made)
    void save(material, size, made)
    return made
  })()
  pending.set(key, job)
  void job.finally(() => pending.delete(key))
  return job
}
