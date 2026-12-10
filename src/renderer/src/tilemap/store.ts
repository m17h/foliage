/**
 * Tilemaps open in the editor: their description and cells in memory,
 * saving only the chunks that changed (a moment after a change, never
 * during a stroke), the chunk pack for the game, reloading what changed on
 * disk from elsewhere (the AI editing files), and undo shared with the
 * scene's and terrains' (one step per stroke or AI edit).
 */
import { create } from 'zustand'
import { chunkFileName, isTilemapPath, parseChunkPath, parseTilemapDoc, serializeTilemapDoc, tilemapDataDir, type TilemapDoc } from '@shared/tilemap/format'
import { chunkKey, chunkOf, TilemapData, type ChunkKey } from '@shared/tilemap/data'
import { allChunks, decodeChunk, encodeChunk, loadTilemapData, takeDirtyChunks } from '@shared/tilemap/chunks'
import { encodePack, PACK_NAME } from '@shared/tilemap/pack'
import { changedTilemapSettings, mergeTilemapDoc } from '@shared/tilemap/merge'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { noteDataFileSave } from '@/store/document-saves'
import { projectFileUrl } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { dropWorldSteps, pushWorldStep } from '@/terrain/store'
import { installAtlasMaker } from './atlas-maker'

export interface OpenTilemap {
  path: string
  doc: TilemapDoc
  data: TilemapData
  /** Chunk files known to exist (an emptied chunk still has its file rewritten). */
  files: Set<string>
  /** What each chunk file holds on disk, by file name (for the pack). */
  texts: Map<string, string>
  problems: string[]
}

export interface TilemapStoreState {
  maps: Record<string, OpenTilemap>
  errors: Record<string, string>
  unsaved: Record<string, true>
  /** Bumped when any map's description changed or a map was (re)loaded. */
  version: number
}

export const useTilemapStore = create<TilemapStoreState>(() => ({ maps: {}, errors: {}, unsaved: {}, version: 0 }))
export const tilemapStore = useTilemapStore

const SAVE_DELAY_MS = 500
const PACK_DELAY_MS = 3000

async function readText(path: string): Promise<string | null> {
  try {
    const response = await fetch(projectFileUrl(path), { cache: 'no-store' })
    return response.ok ? await response.text() : null
  } catch {
    return null
  }
}

/** What we wrote last per path, so the watcher's echo of our own saves is ignored. */
const ownWrites = new Map<string, string>()
/** Each open map's description as the file has it (read or last saved): what an outside change is merged against. */
const diskDocs = new Map<string, TilemapDoc>()

export interface TilemapWriter {
  text(path: string, text: string): Promise<void>
}
const bridgeWriter: TilemapWriter = {
  async text(path, text) {
    ownWrites.set(path, text)
    noteDataFileSave(path)
    const result = await bridge.invoke('project:writeFile', path, text)
    if (!result.ok) throw new Error(result.error)
  },
}
let writer: TilemapWriter = bridgeWriter
export function setTilemapWriter(next: TilemapWriter | null): void {
  writer = next ?? bridgeWriter
}

// --- loading -------------------------------------------------------------------------------

const loads = new Map<string, Promise<OpenTilemap | null>>()

export function getTilemap(path: string): OpenTilemap | null {
  return tilemapStore.getState().maps[path] ?? null
}

function adopt(map: OpenTilemap): void {
  tilemapStore.setState((s) => {
    const errors = { ...s.errors }
    delete errors[map.path]
    return { maps: { ...s.maps, [map.path]: map }, errors, version: s.version + 1 }
  })
}

export function openTilemap(path: string): Promise<OpenTilemap | null> {
  const open = getTilemap(path)
  if (open) return Promise.resolve(open)
  let promise = loads.get(path)
  if (promise) return promise
  promise = (async () => {
    try {
      const raw = await readText(path)
      if (raw === null) throw new Error(`The tilemap file "${path}" does not exist.`)
      const parsed = parseTilemapDoc(raw)
      if (!parsed.ok) throw new Error(`The tilemap file "${path}" is not valid: ${parsed.error}`)
      const texts = new Map<string, string>()
      const dir = tilemapDataDir(path) + '/'
      const list = await listChunks(path)
      const { data, problems, files } = await loadTilemapData(path, parsed.doc, {
        read: async (p) => {
          const text = await readText(p)
          if (text !== null) texts.set(p.slice(dir.length), text)
          return text
        },
        list: list ? async () => list : undefined,
      })
      const map: OpenTilemap = { path, doc: parsed.doc, data, files, texts, problems: problems.map((p) => `${p.path}: ${p.error}`) }
      diskDocs.set(path, structuredClone(parsed.doc))
      adopt(map)
      schedulePack(path)
      return map
    } catch (error) {
      tilemapStore.setState((s) => ({ errors: { ...s.errors, [path]: error instanceof Error ? error.message : String(error) } }))
      return null
    } finally {
      loads.delete(path)
    }
  })()
  loads.set(path, promise)
  return promise
}

/** Chunk files of a map, from the project's file list (null when it cannot be listed). */
async function listChunks(path: string): Promise<string[] | null> {
  try {
    const tree = await bridge.invoke('project:listFiles')
    const dir = tilemapDataDir(path)
    const out: string[] = []
    const walk = (nodes: { path: string; children?: unknown[] }[]) => {
      for (const n of nodes) {
        const p = n.path.replaceAll('\\', '/')
        if (p.startsWith(dir + '/') && p.endsWith('.chunk')) out.push(p.slice(dir.length + 1))
        if (n.children) walk(n.children as { path: string; children?: unknown[] }[])
      }
    }
    walk(tree as unknown as { path: string; children?: unknown[] }[])
    return out
  } catch {
    return null
  }
}

/** Adds a map made in memory (a new one): writes the description now and the chunks right after. */
export async function addTilemap(path: string, doc: TilemapDoc, data: TilemapData): Promise<OpenTilemap> {
  const map: OpenTilemap = { path, doc, data, files: new Set(), texts: new Map(), problems: [] }
  for (const key of data.usedChunks()) data.dirty.add(key)
  await writer.text(path, serializeTilemapDoc(doc))
  diskDocs.set(path, structuredClone(doc))
  adopt(map)
  await saveTilemap(path)
  return map
}

// --- saving -----------------------------------------------------------------------------------

const timers = new Map<string, ReturnType<typeof setTimeout>>()
const packTimers = new Map<string, ReturnType<typeof setTimeout>>()
const docDirty = new Set<string>()
const saving = new Map<string, Promise<void>>()
let strokes = 0

export function tileStrokeStarted(): void {
  strokes++
}
export function tileStrokeEnded(): void {
  strokes = Math.max(0, strokes - 1)
}

export function markTilemapUnsaved(path: string, docChanged = false, delay = SAVE_DELAY_MS): void {
  if (docChanged) docDirty.add(path)
  if (!tilemapStore.getState().unsaved[path]) tilemapStore.setState((s) => ({ unsaved: { ...s.unsaved, [path]: true } }))
  const t = timers.get(path)
  if (t) clearTimeout(t)
  timers.set(path, setTimeout(() => void saveTilemap(path, true), delay))
}

/** Saves a map's changed chunks (and description). `background`: waits while a stroke goes on. */
export async function saveTilemap(path: string, background = false): Promise<void> {
  const t = timers.get(path)
  if (t) clearTimeout(t)
  timers.delete(path)
  if (background && strokes > 0) {
    markTilemapUnsaved(path)
    return
  }
  await saving.get(path)?.catch(() => undefined)
  const map = getTilemap(path)
  if (!map) return
  const run = (async () => {
    const writes = takeDirtyChunks(path, map.doc, map.data)
    const docText = docDirty.has(path) ? serializeTilemapDoc(map.doc) : null
    docDirty.delete(path)
    const dir = tilemapDataDir(path) + '/'
    try {
      // Many small files: a few at a time.
      for (let i = 0; i < writes.length; i += 16) {
        await Promise.all(writes.slice(i, i + 16).map(async (w) => {
          const name = w.path.slice(dir.length)
          if (w.text === null) {
            // Emptied: keep the file (an empty chunk) only if one existed.
            if (!map.files.has(w.path)) return
            const empty = 'foliage.tilemap-chunk 1\n'
            await writer.text(w.path, empty)
            map.texts.delete(name)
            return
          }
          await writer.text(w.path, w.text)
          map.files.add(w.path)
          map.texts.set(name, w.text)
        }))
      }
      if (docText !== null) {
        await writer.text(path, docText)
        diskDocs.set(path, JSON.parse(docText) as TilemapDoc)
      }
      if (writes.length || docText !== null) schedulePack(path)
      if (!timers.has(path)) {
        tilemapStore.setState((s) => {
          const unsaved = { ...s.unsaved }
          delete unsaved[path]
          return { unsaved }
        })
      }
    } catch (error) {
      for (const w of writes) map.data.dirty.add(w.key)
      if (docText !== null) docDirty.add(path)
      tilemapStore.setState((s) => ({ errors: { ...s.errors, [path]: `Could not save the tilemap: ${error instanceof Error ? error.message : String(error)}` } }))
      timers.set(path, setTimeout(() => void saveTilemap(path, true), 3000))
    }
  })()
  saving.set(path, run)
  await run
  if (saving.get(path) === run) saving.delete(path)
}

function schedulePack(path: string): void {
  const t = packTimers.get(path)
  if (t) clearTimeout(t)
  packTimers.set(path, setTimeout(() => void writePack(path), PACK_DELAY_MS))
}

async function writePack(path: string): Promise<void> {
  const t = packTimers.get(path)
  if (t) clearTimeout(t)
  packTimers.delete(path)
  const map = getTilemap(path)
  if (!map) return
  if (strokes > 0 || timers.has(path)) {
    schedulePack(path)
    return
  }
  try {
    await writer.text(`${tilemapDataDir(path)}/${PACK_NAME}`, encodePack(map.texts))
  } catch {
    schedulePack(path)
  }
}

/** Saves every map with changes, packs included (before Play, before closing). */
export async function flushTilemapSaves(): Promise<void> {
  const paths = new Set([...timers.keys(), ...Object.keys(tilemapStore.getState().unsaved), ...saving.keys(), ...packTimers.keys()])
  await Promise.all([...paths].map((p) => saveTilemap(p)))
  await Promise.all([...paths].map((p) => writePack(p)))
}

// --- editing and undo ----------------------------------------------------------------------------

/**
 * An edit of a map's cells (a stroke, an AI edit): chunks are remembered the
 * first time they are touched; `commit` makes it one undo step.
 */
export class TilemapEdit {
  private readonly before = new Map<ChunkKey, (Uint16Array | null)[]>()
  private readonly docBefore: string

  constructor(
    readonly map: OpenTilemap,
    readonly label: string,
  ) {
    this.docBefore = JSON.stringify(map.doc)
  }

  /** Call before changing cells in this chunk. */
  touch(key: ChunkKey): void {
    if (!this.before.has(key)) this.before.set(key, this.map.data.snapshotChunk(key))
  }

  /** Remembers every chunk that a cell rectangle (with a 1 cell border) covers. */
  touchCells(x0: number, y0: number, x1: number, y1: number): void {
    const d = this.map.data
    for (let cy = Math.max(0, (y0 - 1) >> 5); cy <= Math.min(d.chunksY - 1, (y1 + 1) >> 5); cy++) for (let cx = Math.max(0, (x0 - 1) >> 5); cx <= Math.min(d.chunksX - 1, (x1 + 1) >> 5); cx++) this.touch(chunkKey(cx, cy))
  }

  /** Remembers every chunk (whole-map edits). */
  touchAll(): void {
    const d = this.map.data
    for (let cy = 0; cy < d.chunksY; cy++) for (let cx = 0; cx < d.chunksX; cx++) this.touch(chunkKey(cx, cy))
  }

  private watching: { previous: TilemapData['beforeWrite'] } | null = null

  /**
   * Remembers each chunk just before it is first written, until `unwatch`:
   * only what changes is copied (a whole 1024 x 1024 map would be megabytes).
   */
  watch(): void {
    if (this.watching) return
    const data = this.map.data
    const previous = data.beforeWrite
    this.watching = { previous }
    data.beforeWrite = (key) => {
      previous?.(key)
      this.touch(key)
    }
  }

  unwatch(): void {
    if (!this.watching) return
    this.map.data.beforeWrite = this.watching.previous
    this.watching = null
  }

  /** Puts back every remembered chunk as it was (a failed edit changes nothing). No undo step. */
  rollback(): void {
    this.unwatch()
    const data = this.map.data
    data.batch(() => {
      for (const [key, cells] of this.before) data.restoreChunk(key, cells)
    })
    this.before.clear()
  }

  commit(): boolean {
    const map = this.map
    const after = new Map<ChunkKey, (Uint16Array | null)[]>()
    let changed = false
    for (const [key, cells] of this.before) {
      const now = map.data.snapshotChunk(key)
      after.set(key, now)
      if (!changed && cells.some((c, i) => !same(c, now[i] ?? null))) changed = true
    }
    const docAfter = JSON.stringify(map.doc)
    const docChanged = docAfter !== this.docBefore
    if (!changed && !docChanged) return false
    for (const key of after.keys()) map.data.dirty.add(key)
    const before = this.before
    const docBefore = this.docBefore
    const apply = (cells: Map<ChunkKey, (Uint16Array | null)[]>, docText: string) => {
      const m = getTilemap(map.path)
      if (!m) return
      if (JSON.stringify(m.doc) !== docText) setTilemapDoc(m, JSON.parse(docText) as TilemapDoc)
      m.data.batch(() => {
        for (const [key, c] of cells) m.data.restoreChunk(key, c)
      })
      markTilemapUnsaved(map.path, docChanged)
    }
    const bytes = [...before.values(), ...after.values()].reduce((n, l) => n + l.reduce((k, c) => k + (c?.byteLength ?? 0), 0), 0)
    pushWorldStep(map.path, this.label, { undo: () => apply(before, docBefore), redo: () => apply(after, docAfter) }, bytes)
    markTilemapUnsaved(map.path, docChanged)
    if (docChanged) tilemapStore.setState((s) => ({ version: s.version + 1 }))
    return true
  }
}

function same(a: Uint16Array | null, b: Uint16Array | null): boolean {
  if (!a || !b) return !a && !b ? true : (a ?? b)!.every((v) => v === 0)
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

export function beginTilemapEdit(path: string, label: string): TilemapEdit | null {
  const map = getTilemap(path)
  return map ? new TilemapEdit(map, label) : null
}

/** Replaces a map's description (same size and layers; views redraw). */
export function setTilemapDoc(map: OpenTilemap, doc: TilemapDoc): void {
  map.doc = doc
  docDirty.add(map.path)
  tilemapStore.setState((s) => ({ version: s.version + 1 }))
}

/** Description changed in place (new terrains, places): views redraw, the file is saved. */
export function tilemapDocChanged(path: string): void {
  docDirty.add(path)
  tilemapStore.setState((s) => ({ version: s.version + 1 }))
  markTilemapUnsaved(path, true)
}

// --- syncing with the project ----------------------------------------------------------------------

/**
 * Closes a map whose file is gone (deleted elsewhere, or an undo of Claude's
 * changes took it away): nothing of it stays in memory to be saved back, and
 * its undo steps go. Views find it missing and stop showing it.
 */
function closeTilemap(path: string): void {
  for (const pending of [timers, packTimers]) {
    const t = pending.get(path)
    if (t) clearTimeout(t)
    pending.delete(path)
  }
  docDirty.delete(path)
  ownWrites.delete(path)
  diskDocs.delete(path)
  tilemapStore.setState((s) => {
    const maps = { ...s.maps }
    delete maps[path]
    const unsaved = { ...s.unsaved }
    delete unsaved[path]
    return { maps, unsaved, version: s.version + 1 }
  })
  dropWorldSteps(path)
}

async function fileChanged(path: string, kind: 'added' | 'changed' | 'removed'): Promise<void> {
  if (kind === 'removed' && isTilemapPath(path) && getTilemap(path)) {
    // Gone for good (not replaced at once, as a save by rename does): close it.
    if ((await readText(path)) === null && getTilemap(path)) closeTilemap(path)
    return
  }
  const text = kind === 'removed' ? null : await readText(path)
  if (text !== null && ownWrites.get(path) === text) return
  const maps = tilemapStore.getState().maps
  if (isTilemapPath(path) && maps[path]) {
    const parsed = text ? parseTilemapDoc(text) : null
    if (!parsed?.ok) return
    const map = maps[path]!
    const base = diskDocs.get(path)
    const same = parsed.doc.size.join() === map.doc.size.join() && parsed.doc.layers.map((l) => l.id).join() === map.doc.layers.map((l) => l.id).join()
    if (!same) {
      // A different map altogether: load it again. Settings changed by hand and not saved yet carry over.
      const hand = base ? changedTilemapSettings(base, map.doc) : {}
      tilemapStore.setState((s) => {
        const next = { ...s.maps }
        delete next[path]
        return { maps: next, version: s.version + 1 }
      })
      dropWorldSteps(path)
      const fresh = await openTilemap(path)
      if (fresh && Object.keys(hand).length) keepHandSettings(fresh, hand)
      return
    }
    // Changes made by hand and not saved yet stay (a water color set a moment before Claude's write): merged field by field.
    diskDocs.set(path, structuredClone(parsed.doc))
    const merged = base ? mergeTilemapDoc(base, map.doc, parsed.doc) : { doc: parsed.doc, kept: [], conflicts: [] }
    map.doc = merged.doc
    tilemapStore.setState((s) => ({ version: s.version + 1 }))
    if (merged.kept.length) markTilemapUnsaved(path, true)
    if (merged.conflicts.length) noteKeptHandSettings(path, merged.conflicts)
    return
  }
  for (const map of Object.values(maps)) {
    const c = parseChunkPath(map.path, path)
    if (!c) continue
    const key = chunkKey(c.cx, c.cy)
    try {
      if (text) decodeChunk(map.doc, map.data, key, text)
      else map.data.batch(() => map.doc.layers.forEach((_, l) => map.data.setChunk(l, key, null)))
      map.data.dirty.delete(key)
      if (text) {
        map.files.add(path)
        map.texts.set(chunkFileName(c.cx, c.cy), text)
      } else map.texts.delete(chunkFileName(c.cx, c.cy))
      schedulePack(map.path)
    } catch {
      continue
    }
    dropWorldSteps(map.path)
  }
}

/** Settings set by hand on a map that was then reloaded from disk: put back on it (saved). */
function keepHandSettings(map: OpenTilemap, hand: Partial<TilemapDoc>): void {
  const doc = { ...map.doc } as Record<string, unknown>
  for (const [key, value] of Object.entries(hand)) {
    if (value === undefined) delete doc[key]
    else doc[key] = value
  }
  map.doc = doc as unknown as TilemapDoc
  tilemapStore.setState((s) => ({ version: s.version + 1 }))
  markTilemapUnsaved(map.path, true)
  noteKeptHandSettings(map.path, Object.keys(hand))
}

const SETTING_NAMES: Record<string, string> = { water: 'water', sway: 'plant sway', cycles: 'color cycles', blocksLight: 'light blocking', tileLight: 'tile light', tileLightReach: 'tile light reach', liquidFront: 'water tint', ends: 'map ends', look: 'look' }

/** Says (once per change) that a hand-set value was kept over the file's when both changed it. */
function noteKeptHandSettings(path: string, keys: readonly string[]): void {
  const names = keys.map((k) => SETTING_NAMES[k] ?? k)
  const name = path.split('/').pop()?.replace(/\.tilemap\.json$/i, '') ?? path
  toast.info('Your map changes were kept', { description: `The file of ${name} changed on disk while you were changing its ${names.join(', ')}; your values stay.` })
}

export function startTilemapSync(): () => void {
  // Built-in atlases: built in a worker, kept between sessions (runtime/tilemap/atlas-cache.ts).
  installAtlasMaker()
  void import('./dev').then((m) => m.installTilemapDevHooks())
  // Make and Find: the tile map pictures and openers (learn/entries/tilemaps.ts names them).
  void import('./learn')
  const reset = () => {
    for (const t of [...timers.values(), ...packTimers.values()]) clearTimeout(t)
    timers.clear()
    packTimers.clear()
    docDirty.clear()
    diskDocs.clear()
    tilemapStore.setState({ maps: {}, errors: {}, unsaved: {}, version: 0 })
  }
  const a = projectStore.subscribe((state, previous) => {
    if (state.project?.path !== previous.project?.path) void flushTilemapSaves().finally(reset)
  })
  const b = bridge.on('project:fileChanged', (event) => {
    if (event.isDirectory) return
    const path = event.path.replaceAll('\\', '/')
    if (path.endsWith(PACK_NAME)) return
    if (isTilemapPath(path) || (path.includes('.tilemap/') && path.endsWith('.chunk'))) void fileChanged(path, event.kind)
  })
  return () => {
    a()
    b()
  }
}

/** Where the viewport's tilemap views get maps from. */
export const editorTilemapSource = {
  open: (path: string) => openTilemap(path),
  get: (path: string) => getTilemap(path),
  subscribe(fn: () => void): () => void {
    let version = tilemapStore.getState().version
    return tilemapStore.subscribe((state) => {
      if (state.version !== version) {
        version = state.version
        fn()
      }
    })
  },
}

export { chunkOf, encodeChunk, allChunks }
