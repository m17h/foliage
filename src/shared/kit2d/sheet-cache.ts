/**
 * Getting a 2D kit sheet without stalling a frame (a character is 100-odd
 * drawn frames, about a second of work):
 *
 *   1. built already in this page: at once
 *   2. kept in the page's IndexedDB from an earlier session (keyed by the
 *      kit's art version, so a change to the art builds it again): a few ms
 *   3. built by a maker the host installed (the editor runs the builder in a
 *      worker: `setKitSheetMaker`), then kept
 *   4. otherwise built here a frame at a time in short tasks, then kept
 *
 * Every step falls through to the next when it is not available (tests in
 * Node, a page without storage, a failed worker).
 */
import type { PixelImage } from '../rig/image'
import type { SpriteSheet } from '../sprite'
import { buildKitSheetSteps, type KitItemDef, type KitSheet } from './item'
import { activePalette, paletteKey, type PaletteDoc } from './palette'

/** Bump when kit art changes: kept sheets of other versions are rebuilt (and deleted). */
export const KIT2D_ART_VERSION = 9

export interface KitSheetData {
  width: number
  height: number
  image: ArrayBuffer
  normal: ArrayBuffer
  sheet: SpriteSheet
  frame: KitSheet['frame']
}

/** Builds the sheet of a sprite value in a palette (null: the kit's own colors). */
export type KitSheetMaker = (value: string, palette: PaletteDoc | null, lane: number) => Promise<KitSheetData>

let maker: KitSheetMaker | null = null
let parallel = false
const queues: (Promise<KitSheet> | undefined)[] = []

/** The host's way of building sheets off the main thread (the editor's worker). */
export function setKitSheetMaker(next: KitSheetMaker | null, parallelAnimations = false): void {
  maker = next
  parallel = !!next && parallelAnimations
}

export function toSheetData(s: KitSheet): KitSheetData {
  return { width: s.image.width, height: s.image.height, image: s.image.data.slice().buffer, normal: s.normal.data.slice().buffer, sheet: s.sheet, frame: s.frame }
}

export function fromSheetData(d: KitSheetData): KitSheet {
  const img = (buf: ArrayBuffer): PixelImage => ({ width: d.width, height: d.height, data: new Uint8ClampedArray(buf) })
  return { image: img(d.image), normal: img(d.normal), sheet: d.sheet, frame: d.frame, ms: 0 }
}

// --- IndexedDB ---------------------------------------------------------------------------------
// Shared code builds without DOM types: the few IndexedDB calls used, typed loosely.
/* eslint-disable @typescript-eslint/no-explicit-any */
type IDBDatabase = any
const indexedDB: any = (globalThis as any).indexedDB

const DB = 'foliage-kit2d-sheets'
const STORE = 'sheets'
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

/** Kept sheets: by art version, palette (none for the kit's colors) and sprite value. */
const keyOf = (value: string, palette = paletteKey()) => `${KIT2D_ART_VERSION}:${palette ? `${palette}:` : ''}${value}`

export async function loadKept(value: string, palette = paletteKey()): Promise<KitSheetData | null> {
  const store = await db()
  if (!store) return null
  return new Promise((resolve) => {
    try {
      const request = store.transaction(STORE, 'readonly').objectStore(STORE).get(keyOf(value, palette))
      request.onsuccess = () => {
        const v = request.result as KitSheetData | undefined
        resolve(v && v.image instanceof ArrayBuffer && v.image.byteLength === v.width * v.height * 4 ? v : null)
      }
      request.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

let pruned = false

let prunedFor = ''

export async function keep(value: string, data: KitSheetData, palette = paletteKey()): Promise<void> {
  const store = await db()
  if (!store) return
  try {
    const tx = store.transaction(STORE, 'readwrite')
    const objects = tx.objectStore(STORE)
    if (!pruned || prunedFor !== palette) {
      pruned = true
      prunedFor = palette
      // Older versions' sheets go, and those of other palettes (trying colors would otherwise fill the disk);
      // the kit's own colors stay.
      const all = objects.getAllKeys()
      all.onsuccess = () => {
        for (const key of all.result) {
          if (typeof key !== 'string') continue
          if (!key.startsWith(`${KIT2D_ART_VERSION}:`)) objects.delete(key)
          else if (/^\d+:p[0-9a-z]+:/.test(key) && !key.startsWith(`${KIT2D_ART_VERSION}:${palette}:`)) objects.delete(key)
        }
      }
    }
    objects.put(data, keyOf(value, palette))
  } catch {
    // Storage full or unavailable: the sheet is simply built again next time.
  }
}

// --- building in slices --------------------------------------------------------------------------

const yieldTask = (): Promise<void> =>
  new Promise((resolve) => {
    const MC = (globalThis as any).MessageChannel
    if (typeof MC === 'function') {
      const ch = new MC()
      ch.port1.onmessage = () => resolve()
      ch.port2.postMessage(0)
    } else setTimeout(resolve, 0)
  })

/** Builds a sheet in tasks of about `budgetMs`, yielding between them. */
export async function buildSliced(def: KitItemDef, look: Parameters<typeof buildKitSheetSteps>[1], view: Parameters<typeof buildKitSheetSteps>[2], budgetMs = 6): Promise<KitSheet> {
  const steps = buildKitSheetSteps(def, look, view)
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
  let start = now()
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
    if (now() - start > budgetMs) {
      await yieldTask()
      start = now()
    }
  }
}

/** Kept sheet, else the host's maker, else built in slices; the result is kept for the next session. */
export function obtainSheet(value: string, def: KitItemDef, look: Parameters<typeof buildKitSheetSteps>[1], view: Parameters<typeof buildKitSheetSteps>[2]): Promise<KitSheet> {
  // Keep one request at a time per worker. An animated sheet can take hundreds
  // of times longer than a prop. On multi-core editors let the props go ahead.
  const lane = parallel && def.anims ? 1 : 0
  const previous = queues[lane] ?? Promise.resolve()
  const job = previous.catch(() => undefined).then(() => buildOrLoad(value, def, look, view, lane))
  queues[lane] = job
  return job.finally(() => {
    if (queues[lane] === job) queues[lane] = undefined
  })
}

async function buildOrLoad(value: string, def: KitItemDef, look: Parameters<typeof buildKitSheetSteps>[1], view: Parameters<typeof buildKitSheetSteps>[2], lane: number): Promise<KitSheet> {
  const palette = paletteKey()
  const colors = activePalette()
  const kept = await loadKept(value, palette)
  if (kept) return fromSheetData(kept)
  let sheet: KitSheet | null = null
  if (maker) {
    try {
      sheet = fromSheetData(await maker(value, colors, lane))
    } catch {
      sheet = null
    }
  }
  sheet ??= await buildSliced(def, look, view)
  if (palette === paletteKey()) void keep(value, toSheetData(sheet), palette)
  return sheet
}
