/**
 * Terrains open in the editor: their description and data in memory,
 * saving, reloading what changed on disk from elsewhere, and undo.
 *
 * Saving never holds up the editor: a moment after a change (never during a
 * stroke) the tiles it touched are copied out, compressed in a worker and
 * written in the background; changes made meanwhile wait for the next save.
 * The tile pack (one file for the game to load) is rewritten after a pause
 * in editing, and everything is written at once before Play and closing.
 *
 * Undo is shared with the scene's: Ctrl+Z undoes whichever came last, a
 * brush stroke or a scene edit. Every step carries a stamp from one shared
 * clock (store/history-stamp.ts), renewed when it is undone or redone; undo
 * takes the step with the newest stamp (see `worldUndoTarget`). Never the
 * histories' lengths: those stop growing once a history is full.
 */
import { create } from 'zustand'
import { isTerrainPath, parseTerrainDoc, parseTilePath, serializeTerrainDoc, terrainDataDir, tileFileName, tilePackPath, type TerrainDoc } from '@shared/terrain/format'
import { tileKey, type TerrainData } from '@shared/terrain/data'
import { redoPatch, TerrainEdit, undoPatch, type TerrainPatch } from '@shared/terrain/history'
import { clearTile, decodePack, decodeTile, encodePack, loadTerrainData, packMatches, takeDirtyPayloads, type PackEntry } from '@shared/terrain/tiles'
import { bridge } from '@/lib/bridge'
import { noteDataFileSave } from '@/store/document-saves'
import { projectFileUrl } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { sceneStore, selectCanRedo, selectCanUndo } from '@/store/scene'
import { lastEditStamp, newEditStamp, nextHistoryStamp } from '@/store/history-stamp'
import { installGroundMaker } from './ground-maker'

export interface OpenTerrain {
  path: string
  doc: TerrainDoc
  data: TerrainData
  /** Tile files known to exist (so tiles back to defaults are still overwritten). */
  files: Set<string>
  /** What each tile file holds on disk, by file name (to write the tile pack). */
  encoded: Map<string, Uint8Array>
  problems: string[]
}

interface HistoryItem {
  path: string
  label: string
  patch: TerrainPatch | null
  docBefore: TerrainDoc
  docAfter: TerrainDoc
  /** When this step last moved (made, undone or redone), on the clock all world histories share. */
  stamp: number
  /** Another kind of world step sharing this history (tilemap strokes): undone and redone by itself. */
  custom?: { undo(): void; redo(): void }
}

export interface TerrainStoreState {
  terrains: Record<string, OpenTerrain>
  loading: Record<string, true>
  errors: Record<string, string>
  past: HistoryItem[]
  future: HistoryItem[]
  /** Unsaved changes (paths). */
  unsaved: Record<string, true>
  /** Being written right now (paths). */
  saving: Record<string, true>
  /** Bumped when any terrain's description changed (UI re-reads docs). */
  docVersion: number
}

export const useTerrainStore = create<TerrainStoreState>(() => ({ terrains: {}, loading: {}, errors: {}, past: [], future: [], unsaved: {}, saving: {}, docVersion: 0 }))
export const terrainStore = useTerrainStore

const MAX_HISTORY_BYTES = 384 * 1024 * 1024
const SAVE_DELAY_MS = 600
/** The tile pack waits for a pause in editing (it holds the whole terrain). */
const PACK_DELAY_MS = 4000

async function readBytes(path: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(projectFileUrl(path), { cache: 'no-store' })
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null
  } catch {
    return null
  }
}

// --- files we wrote ourselves (the watcher reports them back) -------------------------------

// Recognised by content, not by time: what we last wrote to each path (length and FNV-1a hash), so the
// echo of our own save is skipped whenever it arrives and anyone else's change is read at once.
const ownWrites = new Map<string, string>()
function fingerprint(bytes: Uint8Array): string {
  let h = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i]!, 0x01000193)
  return `${bytes.length}:${(h >>> 0).toString(36)}`
}
function noteOwnWrite(path: string, bytes: Uint8Array): void {
  ownWrites.set(path, fingerprint(bytes))
}
function isOwnWrite(path: string, bytes: Uint8Array | null): boolean {
  return bytes !== null && ownWrites.get(path) === fingerprint(bytes)
}

/** Writes project files through the main process (atomically: temp file + rename). */
export interface TerrainWriter {
  text(path: string, text: string): Promise<void>
  /** Bytes as base64 (made in the worker, see worker-client.ts). */
  base64(path: string, base64: string): Promise<void>
}

const bridgeWriter: TerrainWriter = {
  async text(path, text) {
    noteOwnWrite(path, new TextEncoder().encode(text))
    noteDataFileSave(path)
    const result = await bridge.invoke('project:writeFile', path, text)
    if (!result.ok) throw new Error(result.error)
  },
  async base64(path, base64) {
    noteOwnWrite(path, Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))
    noteDataFileSave(path)
    const result = await bridge.invoke('project:writeBytes', path, base64)
    if (!result.ok) throw new Error(result.error)
  },
}
let writer: TerrainWriter = bridgeWriter
/** Tests and tools replace how files are written. */
export function setTerrainWriter(next: TerrainWriter | null): void {
  writer = next ?? bridgeWriter
}

// --- loading ----------------------------------------------------------------------------

const loads = new Map<string, Promise<OpenTerrain | null>>()

/** Loads a terrain (once); resolves with it, or null when it cannot be read. */
export function openTerrain(path: string): Promise<OpenTerrain | null> {
  const open = terrainStore.getState().terrains[path]
  if (open) return Promise.resolve(open)
  let promise = loads.get(path)
  if (promise) return promise
  terrainStore.setState((s) => ({ loading: { ...s.loading, [path]: true } }))
  promise = (async () => {
    try {
      const raw = await readBytes(path)
      if (!raw) throw new Error(`The terrain file "${path}" does not exist.`)
      const parsed = parseTerrainDoc(new TextDecoder().decode(raw))
      if (!parsed.ok) throw new Error(`The terrain file "${path}" is not valid: ${parsed.error}`)
      const files = new Set<string>()
      const encoded = new Map<string, Uint8Array>()
      const dir = terrainDataDir(path) + '/'
      const { data, problems } = await loadTerrainData(path, parsed.doc, {
        pack: false,
        read: async (p) => {
          const bytes = await readBytes(p)
          if (bytes) {
            files.add(p)
            encoded.set(p.slice(dir.length), bytes)
          }
          return bytes
        },
      })
      for (const kind of ['h', 'p', 'c', 'o'] as const) data.dirty[kind].clear()
      const terrain: OpenTerrain = { path, doc: parsed.doc, data, files, encoded, problems: problems.map((p) => `${p.path}: ${p.error}`) }
      adopt(terrain)
      // A pack that does not match the tiles (none yet, or tiles changed elsewhere) is rewritten.
      void readBytes(tilePackPath(path)).then((bytes) => {
        let ok = false
        try {
          ok = !!bytes && packMatches(decodePack(bytes), encoded)
        } catch {
          ok = false
        }
        if (!ok) schedulePack(path)
      })
      return terrain
    } catch (error) {
      terrainStore.setState((s) => ({ errors: { ...s.errors, [path]: error instanceof Error ? error.message : String(error) } }))
      return null
    } finally {
      loads.delete(path)
      terrainStore.setState((s) => {
        const loading = { ...s.loading }
        delete loading[path]
        return { loading }
      })
    }
  })()
  loads.set(path, promise)
  return promise
}

function adopt(terrain: OpenTerrain): void {
  terrainStore.setState((s) => {
    const errors = { ...s.errors }
    delete errors[terrain.path]
    return { terrains: { ...s.terrains, [terrain.path]: terrain }, errors, docVersion: s.docVersion + 1 }
  })
}

export function getTerrain(path: string): OpenTerrain | null {
  return terrainStore.getState().terrains[path] ?? null
}

/**
 * Adds a terrain made in memory (a new one): writes the description now and
 * every tile in the background (before Play and closing at the latest).
 */
export async function addTerrain(path: string, doc: TerrainDoc, data: TerrainData): Promise<OpenTerrain> {
  const terrain: OpenTerrain = { path, doc, data, files: new Set(), encoded: new Map(), problems: [] }
  for (const kind of ['h', 'p', 'c'] as const) data.touchAll(kind)
  for (let tz = 0; tz < data.tilesPerSide; tz++) for (let tx = 0; tx < data.tilesPerSide; tx++) data.dirty.o.add(tileKey(tx, tz))
  await writer.text(path, serializeTerrainDoc(doc))
  adopt(terrain)
  markUnsaved(path, 0)
  return terrain
}

// --- saving -------------------------------------------------------------------------------

const timers = new Map<string, ReturnType<typeof setTimeout>>()
const packTimers = new Map<string, ReturnType<typeof setTimeout>>()
const packDirty = new Set<string>()
const docDirty = new Set<string>()
const saving = new Map<string, Promise<void>>()
let strokes = 0

/** A brush stroke is going on: timed saves wait until it ends. */
export function strokeStarted(): void {
  strokes++
}
export function strokeEnded(): void {
  strokes = Math.max(0, strokes - 1)
}

function markUnsaved(path: string, delay = SAVE_DELAY_MS): void {
  if (!terrainStore.getState().unsaved[path]) terrainStore.setState((s) => ({ unsaved: { ...s.unsaved, [path]: true } }))
  const timer = timers.get(path)
  if (timer) clearTimeout(timer)
  timers.set(path, setTimeout(() => void saveTerrain(path, true), delay))
}

function setSaving(path: string, on: boolean): void {
  terrainStore.setState((s) => {
    if (!!s.saving[path] === on) return s
    const next = { ...s.saving }
    if (on) next[path] = true
    else delete next[path]
    return { saving: next }
  })
}

function clearUnsaved(path: string): void {
  terrainStore.setState((s) => {
    if (!s.unsaved[path]) return s
    const unsaved = { ...s.unsaved }
    delete unsaved[path]
    return { unsaved }
  })
}

/** Recent saves (ms), for diagnostics: copying the tiles out on the main thread, and the whole save. */
export const terrainSaveTimings: { path: string; tiles: number; copyMs: number; totalMs: number }[] = []

/** Writes what changed in a terrain. `background`: a timed save, which waits while a stroke goes on. */
export async function saveTerrain(path: string, background = false): Promise<void> {
  const timer = timers.get(path)
  if (timer) clearTimeout(timer)
  timers.delete(path)
  if (background && strokes > 0) {
    markUnsaved(path)
    return
  }
  const previous = saving.get(path)
  if (previous) await previous.catch(() => undefined)
  const terrain = getTerrain(path)
  if (!terrain) return
  const run = (async () => {
    const started = performance.now()
    // Copied out at once (cheap), so editing goes on while the copy is compressed and written.
    const writes = takeDirtyPayloads(path, terrain.doc, terrain.data, (p) => terrain.files.has(p))
    const copyMs = performance.now() - started
    const docText = docDirty.has(path) ? serializeTerrainDoc(terrain.doc) : null
    docDirty.delete(path)
    if (!writes.length && docText === null) {
      if (!timers.has(path)) clearUnsaved(path)
      return
    }
    setSaving(path, true)
    const dir = terrainDataDir(path) + '/'
    try {
      const real = writes.filter((w) => w.payload)
      const { encodeTilesAsync, base64Async } = await import('./worker-client')
      // In batches: bounded memory in flight, and the first tiles land quickly.
      for (let i = 0; i < real.length; i += 64) {
        const batch = real.slice(i, i + 64)
        const files = await encodeTilesAsync(batch.map((w) => w.payload!))
        const texts = await base64Async(files)
        await Promise.all(batch.map(async (w, k) => {
          await writer.base64(w.path, texts[k]!)
          terrain.files.add(w.path)
          terrain.encoded.set(w.path.slice(dir.length), files[k]!)
        }))
      }
      if (docText !== null) await writer.text(path, docText)
      if (real.length) schedulePack(path)
      terrainSaveTimings.push({ path, tiles: real.length, copyMs: Math.round(copyMs * 10) / 10, totalMs: Math.round(performance.now() - started) })
      if (terrainSaveTimings.length > 50) terrainSaveTimings.shift()
      // Changes made while this save ran are saved by the next one (their timer is running).
      if (!timers.has(path)) clearUnsaved(path)
    } catch (error) {
      // Mark the tiles dirty again so the next save tries again.
      for (const w of writes) terrain.data.dirty[w.kind].add(w.key)
      if (docText !== null) docDirty.add(path)
      terrainStore.setState((s) => ({ errors: { ...s.errors, [path]: `Could not save the terrain: ${error instanceof Error ? error.message : String(error)}` } }))
      timers.set(path, setTimeout(() => void saveTerrain(path, true), 3000))
    } finally {
      setSaving(path, false)
    }
  })()
  saving.set(path, run)
  await run
  if (saving.get(path) === run) saving.delete(path)
}

function schedulePack(path: string): void {
  packDirty.add(path)
  const timer = packTimers.get(path)
  if (timer) clearTimeout(timer)
  packTimers.set(path, setTimeout(() => void writePack(path, true), PACK_DELAY_MS))
}

/** Rewrites a terrain's tile pack from what its tile files hold (see tiles.ts). */
async function writePack(path: string, background = false): Promise<void> {
  const timer = packTimers.get(path)
  if (timer) clearTimeout(timer)
  packTimers.delete(path)
  if (!packDirty.has(path)) return
  // Tiles still to be written first; a stroke in progress: later.
  if (background && (strokes > 0 || timers.has(path) || saving.has(path))) {
    schedulePack(path)
    return
  }
  const terrain = getTerrain(path)
  if (!terrain) return
  packDirty.delete(path)
  const entries: PackEntry[] = []
  for (const [name, bytes] of terrain.encoded) {
    const m = /^([hpco])-(\d+)-(\d+)\.bin$/.exec(name)
    if (m) entries.push({ kind: m[1] as PackEntry['kind'], tx: Number(m[2]), tz: Number(m[3]), bytes })
  }
  entries.sort((a, b) => a.tz - b.tz || a.tx - b.tx || a.kind.localeCompare(b.kind))
  setSaving(path, true)
  try {
    const { base64Async } = await import('./worker-client')
    const [text] = await base64Async([encodePack(entries)])
    await writer.base64(tilePackPath(path), text!)
  } catch {
    packDirty.add(path)
  } finally {
    setSaving(path, false)
  }
}

/** Saves every terrain with changes, tile packs included (before Play, before closing). */
export async function flushTerrainSaves(): Promise<void> {
  const paths = new Set([...timers.keys(), ...Object.keys(terrainStore.getState().unsaved), ...saving.keys()])
  await Promise.all([...paths].map((p) => saveTerrain(p)))
  await Promise.all([...packDirty].map((p) => writePack(p)))
}

// --- editing ----------------------------------------------------------------------------

function pushHistory(fields: Omit<HistoryItem, 'stamp'>): void {
  const item: HistoryItem = { ...fields, stamp: newEditStamp() }
  terrainStore.setState((s) => {
    const past = [...s.past, item]
    // Keep memory bounded: drop the oldest steps.
    let bytes = past.reduce((n, h) => n + (h.patch?.bytes ?? 0), 0)
    while (bytes > MAX_HISTORY_BYTES && past.length > 1) bytes -= past.shift()!.patch?.bytes ?? 0
    return { past: past.slice(-300), future: [] }
  })
}

/** Starts an edit (a stroke): changes go straight into the data; `commit` makes it one undo step. */
export function beginEdit(path: string, label: string): TerrainEdit | null {
  const terrain = getTerrain(path)
  return terrain ? new TerrainEdit(terrain.data, label) : null
}

/** Ends an edit; `doc` when the description changed too. */
export function commitEdit(path: string, edit: TerrainEdit | null, doc?: TerrainDoc): void {
  const terrain = getTerrain(path)
  if (!terrain) return
  const patch = edit?.finish() ?? null
  const docBefore = terrain.doc
  const docAfter = doc ?? terrain.doc
  if (!patch && docAfter === docBefore) return
  if (docAfter !== docBefore) setDoc(terrain, docAfter)
  pushHistory({ path, label: edit?.label ?? 'Terrain settings', patch, docBefore, docAfter })
  markUnsaved(path)
}

/** The open terrain object stays the same (views hold it); `docVersion` tells everyone to read it again. */
function setDoc(terrain: OpenTerrain, doc: TerrainDoc): void {
  terrain.doc = doc
  docDirty.add(terrain.path)
  terrainStore.setState((s) => ({ docVersion: s.docVersion + 1 }))
}

/** Changes the description (water, layers, scatter types...) as one undo step. */
export function updateTerrainDoc(path: string, label: string, update: (doc: TerrainDoc) => TerrainDoc): void {
  const terrain = getTerrain(path)
  if (!terrain) return
  const next = update(terrain.doc)
  if (next === terrain.doc) return
  commitEdit(path, new TerrainEdit(terrain.data, label), next)
}

function applyItem(item: HistoryItem, direction: 'undo' | 'redo'): void {
  if (item.custom) {
    if (direction === 'undo') item.custom.undo()
    else item.custom.redo()
    return
  }
  const terrain = getTerrain(item.path)
  if (!terrain) return
  if (item.patch) (direction === 'undo' ? undoPatch : redoPatch)(terrain.data, item.patch)
  const doc = direction === 'undo' ? item.docBefore : item.docAfter
  if (doc !== terrain.doc) setDoc(terrain, doc)
  markUnsaved(item.path)
}

/**
 * Records a world step made elsewhere (a tilemap stroke) in this history, so
 * Ctrl+Z takes steps in the order they were made whatever they changed.
 */
export function pushWorldStep(path: string, label: string, custom: { undo(): void; redo(): void }, bytes = 0): void {
  const doc = Object.values(terrainStore.getState().terrains)[0]?.doc
  pushHistory({ path, label, patch: bytes ? { label, before: [], after: [], bytes } : null, docBefore: doc as TerrainDoc, docAfter: doc as TerrainDoc, custom })
}

/** Drops the world steps of one file (it was reloaded from disk; its steps no longer apply). */
export function dropWorldSteps(path: string): void {
  terrainStore.setState((s) => ({ past: s.past.filter((h) => h.path !== path), future: s.future.filter((h) => h.path !== path) }))
}

export function terrainUndo(): boolean {
  const { past, future } = terrainStore.getState()
  const item = past[past.length - 1]
  if (!item) return false
  applyItem(item, 'undo')
  terrainStore.setState({ past: past.slice(0, -1), future: [...future, { ...item, stamp: nextHistoryStamp(item.stamp) }] })
  return true
}

export function terrainRedo(): boolean {
  const { past, future } = terrainStore.getState()
  const item = future[future.length - 1]
  if (!item) return false
  applyItem(item, 'redo')
  terrainStore.setState({ past: [...past, { ...item, stamp: nextHistoryStamp(item.stamp) }], future: future.slice(0, -1) })
  return true
}

/**
 * Changes a terrain's description without an undo step of its own: for
 * sliders, which keep their own steps in the world's history (see
 * `registerWorldHistory`). False when the terrain is not open.
 */
export function setTerrainDocQuietly(path: string, doc: TerrainDoc): boolean {
  const terrain = getTerrain(path)
  if (!terrain) return false
  if (terrain.doc !== doc) {
    setDoc(terrain, doc)
    markUnsaved(path)
  }
  return true
}

/**
 * Takes back the last step and forgets it (no redo): for an AI call that made
 * a step and then failed, so the call changes nothing. False when the last
 * step is not one of `path`'s.
 */
export function discardLastWorldStep(path: string): boolean {
  const { past } = terrainStore.getState()
  const item = past[past.length - 1]
  if (!item || item.path !== path) return false
  applyItem(item, 'undo')
  terrainStore.setState({ past: past.slice(0, -1) })
  return true
}

/**
 * Another history sharing the world's Ctrl+Z (sliders, UI documents): its steps carry stamps from the
 * shared clock (store/history-stamp.ts), so undo takes whichever step moved last.
 */
export interface WorldHistory {
  lastUndo(): { label: string; stamp: number } | null
  nextRedo(): { label: string; stamp: number } | null
  undo(): void
  redo(): void
}

/** The other histories by name (insertion order breaks ties, which equal stamps never make). */
const otherHistories = new Map<string, WorldHistory>()

/** Adds (or replaces, or with null removes) a history joining the world's Ctrl+Z under a name ("ui-docs"). */
export function addWorldHistory(name: string, history: WorldHistory | null): void {
  if (history) otherHistories.set(name, history)
  else otherHistories.delete(name)
}

/** The sliders' history (the first one that joined; kept under its own name). */
export function registerWorldHistory(history: WorldHistory | null): void {
  addWorldHistory('sliders', history)
}

/** Of the other histories, the one whose undo (or redo) step moved last, with that step. */
function newestOther(pick: (h: WorldHistory) => { label: string; stamp: number } | null): { history: WorldHistory; step: { label: string; stamp: number } } | null {
  let best: { history: WorldHistory; step: { label: string; stamp: number } } | null = null
  for (const history of otherHistories.values()) {
    const step = pick(history)
    if (step && (!best || step.stamp > best.step.stamp)) best = { history, step }
  }
  return best
}

/**
 * Undo / redo for the world screen: the last change, whether a terrain
 * stroke, a slider, a UI document edit or a scene edit.
 */
export function worldUndoTarget(): { canUndo: boolean; canRedo: boolean; undo(): void; redo(): void; undoLabel: string | null; redoLabel: string | null; undoStamp: number | null; redoStamp: number | null } {
  const scene = sceneStore.getState()
  const { past, future } = terrainStore.getState()
  const lastTerrain = past[past.length - 1]
  const nextTerrain = future[future.length - 1]
  // Undo takes the step that moved last (newest stamp); redo the one undone last.
  const lastScene = scene.past[scene.past.length - 1]
  const nextScene = scene.future[scene.future.length - 1]
  const terrainFirstUndo = !!lastTerrain && (!lastScene || lastTerrain.stamp > lastScene.stamp)
  const terrainFirstRedo = !!nextTerrain && (!nextScene || nextTerrain.stamp > nextScene.stamp)
  // Another history's step goes first when it is newer than the scene's and terrain's (and is redone only when no edit came after it was undone).
  const undoOther = newestOther((h) => h.lastUndo())
  const redoOther = newestOther((h) => h.nextRedo())
  const lastOther = undoOther?.step ?? null
  const nextOther = redoOther?.step ?? null
  const otherFirstUndo = !!lastOther && lastOther.stamp > Math.max(lastScene?.stamp ?? 0, lastTerrain?.stamp ?? 0)
  const otherFirstRedo = !!nextOther && nextOther.stamp > lastEditStamp() && nextOther.stamp > Math.max(nextScene?.stamp ?? 0, nextTerrain?.stamp ?? 0)
  return {
    canUndo: selectCanUndo(scene) || !!lastTerrain || !!lastOther,
    canRedo: selectCanRedo(scene) || !!nextTerrain || otherFirstRedo,
    undoLabel: otherFirstUndo ? lastOther!.label : terrainFirstUndo ? lastTerrain!.label : (scene.past[scene.past.length - 1]?.label ?? lastTerrain?.label ?? lastOther?.label ?? null),
    redoLabel: otherFirstRedo ? nextOther!.label : terrainFirstRedo ? nextTerrain!.label : (scene.future[scene.future.length - 1]?.label ?? nextTerrain?.label ?? null),
    // The stamps of the steps undo and redo would take (the same choice as undo() and redo() below): who made them (history-stamp.ts isAiStamp).
    undoStamp: (otherFirstUndo || (!selectCanUndo(scene) && !lastTerrain) ? lastOther?.stamp : terrainFirstUndo || !selectCanUndo(scene) ? lastTerrain?.stamp : lastScene?.stamp) ?? null,
    redoStamp: (otherFirstRedo ? nextOther?.stamp : terrainFirstRedo || !selectCanRedo(scene) ? nextTerrain?.stamp : nextScene?.stamp) ?? null,
    undo: () => {
      if (otherFirstUndo || (!selectCanUndo(scene) && !lastTerrain)) undoOther?.history.undo()
      else if (terrainFirstUndo || !selectCanUndo(scene)) terrainUndo()
      else scene.undo()
    },
    redo: () => {
      if (otherFirstRedo) redoOther?.history.redo()
      else if (terrainFirstRedo || !selectCanRedo(scene)) terrainRedo()
      else scene.redo()
    },
  }
}

// --- syncing with the project ---------------------------------------------------------------

/** A project file changed on disk (not by us): reload the part of a terrain it holds. */
/**
 * Closes a terrain whose file is gone (deleted elsewhere, or an undo of
 * Claude's changes took it away): nothing of it stays in memory to be saved
 * back, and its undo steps go. Views find it missing and stop editing it.
 */
function closeTerrain(path: string): void {
  for (const pending of [timers, packTimers]) {
    const t = pending.get(path)
    if (t) clearTimeout(t)
    pending.delete(path)
  }
  packDirty.delete(path)
  docDirty.delete(path)
  ownWrites.delete(path)
  terrainStore.setState((s) => {
    const terrains = { ...s.terrains }
    delete terrains[path]
    const unsaved = { ...s.unsaved }
    delete unsaved[path]
    return { terrains, unsaved, past: s.past.filter((h) => h.path !== path), future: s.future.filter((h) => h.path !== path), docVersion: s.docVersion + 1 }
  })
}

async function fileChanged(path: string, kind: 'added' | 'changed' | 'removed'): Promise<void> {
  const read = kind === 'removed' ? null : await readBytes(path)
  if (isOwnWrite(path, read)) return
  if (kind === 'removed') ownWrites.delete(path)
  const terrains = terrainStore.getState().terrains
  if (isTerrainPath(path) && terrains[path]) {
    if (kind === 'removed') {
      // Gone for good (not replaced at once, as a save by rename does): close it.
      if ((await readBytes(path)) === null && getTerrain(path)) closeTerrain(path)
      return
    }
    const raw = read
    const parsed = raw ? parseTerrainDoc(new TextDecoder().decode(raw)) : null
    if (!parsed?.ok) return
    const terrain = terrains[path]!
    if (parsed.doc.size !== terrain.doc.size || parsed.doc.resolution !== terrain.doc.resolution) {
      // A different terrain altogether: load it again (history of the old one no longer applies).
      terrainStore.setState((s) => {
        const next = { ...s.terrains }
        delete next[path]
        return { terrains: next, past: s.past.filter((h) => h.path !== path), future: s.future.filter((h) => h.path !== path) }
      })
      await openTerrain(path)
      return
    }
    setDoc(terrain, parsed.doc)
    docDirty.delete(path)
    return
  }
  for (const terrain of Object.values(terrains)) {
    const tile = parseTilePath(terrain.path, path)
    if (!tile) continue
    const bytes = read
    try {
      if (bytes) {
        decodeTile(terrain.data, tile.kind, tile.tx, tile.tz, bytes)
        terrain.files.add(path)
        terrain.encoded.set(tileFileName(tile.kind, tile.tx, tile.tz), bytes)
      } else {
        clearTile(terrain.data, tile.kind, tile.tx, tile.tz)
        terrain.files.delete(path)
        terrain.encoded.delete(tileFileName(tile.kind, tile.tx, tile.tz))
      }
      schedulePack(terrain.path)
    } catch {
      continue
    }
    if (tile.kind === 'o') terrain.data.objectsChanged(tileKey(tile.tx, tile.tz))
    else terrain.data.touch(tile.kind, terrain.data.tileRect(tile.tx, tile.tz))
    terrain.data.dirty[tile.kind].delete(tileKey(tile.tx, tile.tz))
    // Steps made before this change no longer match what is on disk.
    terrainStore.setState((s) => ({ past: s.past.filter((h) => h.path !== terrain.path), future: s.future.filter((h) => h.path !== terrain.path) }))
  }
}

export function startTerrainSync(): () => void {
  // Ground textures are made in a worker (ground-maker.ts).
  installGroundMaker()
  void import('./dev').then((m) => m.installTerrainDevHooks())
  const reset = () => {
    for (const timer of [...timers.values(), ...packTimers.values()]) clearTimeout(timer)
    timers.clear()
    packTimers.clear()
    packDirty.clear()
    docDirty.clear()
    terrainStore.setState({ terrains: {}, loading: {}, errors: {}, past: [], future: [], unsaved: {}, saving: {} })
  }
  const unsubscribeProject = projectStore.subscribe((state, previous) => {
    if (state.project?.path !== previous.project?.path) {
      void flushTerrainSaves().finally(reset)
    }
  })
  const unsubscribeFiles = bridge.on('project:fileChanged', (event) => {
    if (event.isDirectory) return
    const path = event.path.replaceAll('\\', '/')
    if (isTerrainPath(path) || path.includes('.terrain/')) void fileChanged(path, event.kind)
  })
  return () => {
    unsubscribeProject()
    unsubscribeFiles()
  }
}

/** The store as the viewport's terrain views read it (see terrain-views.ts). */
export const editorTerrainSource = {
  subscribeFiles: (fn: (path: string) => void) =>
    bridge.on('project:fileChanged', (event) => {
      if (!event.isDirectory) fn(event.path.replaceAll('\\', '/'))
    }),
  open: (path: string) => openTerrain(path),
  get: (path: string) => getTerrain(path),
  subscribe(fn: () => void): () => void {
    let version = terrainStore.getState().docVersion
    return terrainStore.subscribe((state) => {
      if (state.docVersion !== version) {
        version = state.docVersion
        fn()
      }
    })
  },
}

/** Project-relative folder of a terrain's tiles. */
export { terrainDataDir }
