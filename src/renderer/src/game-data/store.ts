/**
 * The project's game data (`data/*.data.json` tables, `data/*.inventory.json`
 * inventories) as the editor shows and changes it (the Data screen;
 * docs/design/2026-12-10-game-data.md).
 *
 * - Every file is read when the project opens (they are small) and followed:
 *   Claude's writes and other programs' are taken as they are.
 * - Every hand change is one undo step, in the Data screen's own history and in
 *   the world's Ctrl+Z (shared stamps; `addWorldHistory`). A step may change
 *   several files (renaming a row's id fixes links in other tables). A drag of a
 *   number is a gesture: live changes, one step at its end.
 * - Undo puts back only what its step changed and nobody changed since
 *   (shared/game-data/merge.ts), so Claude's later edits stay.
 * - Saved with `project:writeFile` at once (the main process tracks the
 *   editor's writes); a removed table goes to the trash. Our own writes coming
 *   back from the watcher are recognised and ignored.
 * - Every change reaches a running game (`set-data`, sent by the play
 *   controller, which subscribes here).
 */
import { create } from 'zustand'
import {
  dataIdOf,
  inventoryPath,
  isDataPath,
  isGameDataPath,
  isInventoryPath,
  parseDataTable,
  parseInventory,
  readDataTable,
  readInventory,
  serializeDataTable,
  serializeInventory,
  tablePath,
  type DataTable,
  type InventoryKind,
} from '@shared/game-data/format'
import { relinkRows } from '@shared/game-data/ops'
import { revertChange } from '@shared/game-data/merge'
import { newEditStamp, nextHistoryStamp } from '@/store/history-stamp'
import { addWorldHistory } from '@/terrain/store'

const MAX_HISTORY = 200

export type DataDoc = DataTable | InventoryKind

export interface DataEntry {
  path: string
  /** The file name without its ending: what code uses ("weapons"). */
  id: string
  kind: 'table' | 'inventory'
  /** The document (null: it never read well). */
  doc: DataDoc | null
  /** Why the file can't be used; the last good document stays. */
  error: string | null
}

export interface DataChange {
  path: string
  /** null: the file is absent. */
  before: DataDoc | null
  after: DataDoc | null
}

export interface DataStep {
  label: string
  changes: DataChange[]
  /** When the step last moved (made, undone, redone), on the clock the world's histories share. */
  stamp: number
}

export interface GameDataState {
  connected: boolean
  loading: boolean
  /** By path, in no order (`tableEntries`, `inventoryEntries` sort them). */
  files: Record<string, DataEntry>
  past: DataStep[]
  future: DataStep[]
  /** A drag goes on in this file (its changes are live, not yet a step). */
  gesture: string | null
  saveError: string | null
}

export const gameDataStore = create<GameDataState>(() => ({ connected: false, loading: false, files: {}, past: [], future: [], gesture: null, saveError: null }))
export const useGameData = gameDataStore

export interface GameDataIo {
  /** Every data file of the project (project-relative paths). */
  list(): Promise<string[]>
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>
  remove(path: string): Promise<{ ok: true } | { ok: false; error: string }>
}

let io: GameDataIo | null = null
let session = 0

interface FileSync {
  /** The text we believe is on disk (null: no file). */
  disk: string | null
  echoes: string[]
  writing: Promise<void> | null
  /** A newer version to write (or remove: null) once the one in flight is done. */
  pending: { doc: DataDoc | null } | null
  /** An outside change that arrived during a drag (read when it ends). */
  deferred: boolean
}
const syncs = new Map<string, FileSync>()

const norm = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '')
const kindOf = (path: string): 'table' | 'inventory' => (isDataPath(path) ? 'table' : 'inventory')
const serialize = (path: string, doc: DataDoc) => (isDataPath(path) ? serializeDataTable(doc as DataTable) : serializeInventory(doc as InventoryKind))
const parse = (path: string, text: string): { ok: true; doc: DataDoc } | { ok: false; error: string } => {
  if (isDataPath(path)) {
    const r = parseDataTable(text)
    return r.ok ? { ok: true, doc: r.table } : r
  }
  const r = parseInventory(text)
  return r.ok ? { ok: true, doc: r.inventory } : r
}
/** A document read again (a merge result must still be a valid file). */
const valid = (path: string, doc: unknown): DataDoc | null => {
  if (isDataPath(path)) {
    const r = readDataTable(doc)
    return r.ok ? r.table : null
  }
  const r = readInventory(doc)
  return r.ok ? r.inventory : null
}
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

function sync(path: string): FileSync {
  let f = syncs.get(path)
  if (!f) syncs.set(path, (f = { disk: null, echoes: [], writing: null, pending: null, deferred: false }))
  return f
}

/** Connects to the open project (null: none) and reads every data file. */
export function connectGameData(next: GameDataIo | null): Promise<void> {
  session++
  io = next
  syncs.clear()
  gesture = null
  gameDataStore.setState({ connected: !!next, loading: !!next, files: {}, past: [], future: [], gesture: null, saveError: null })
  return next ? loadAll() : Promise.resolve()
}

async function loadAll(): Promise<void> {
  const mine = session
  const paths = io ? await io.list().catch(() => [] as string[]) : []
  const entries = await Promise.all(paths.filter(followsDataPath).map(async (p) => ({ path: norm(p), text: io ? await io.read(norm(p)).catch(() => null) : null })))
  if (mine !== session) return
  const files: Record<string, DataEntry> = { ...gameDataStore.getState().files }
  for (const { path, text } of entries) {
    if (text === null || files[path]) continue
    sync(path).disk = text
    const r = parse(path, text)
    files[path] = { path, id: dataIdOf(path), kind: kindOf(path), doc: r.ok ? r.doc : null, error: r.ok ? null : r.error }
  }
  gameDataStore.setState({ files, loading: false })
}

// --- reading ----------------------------------------------------------------------------------------

const byName = (a: DataEntry, b: DataEntry) => (a.doc?.name || a.id).localeCompare(b.doc?.name || b.id, undefined, { sensitivity: 'base' })

/** Tables, by name. */
export function tableEntries(files = gameDataStore.getState().files): DataEntry[] {
  return Object.values(files).filter((e) => e.kind === 'table').sort(byName)
}
export function inventoryEntries(files = gameDataStore.getState().files): DataEntry[] {
  return Object.values(files).filter((e) => e.kind === 'inventory').sort(byName)
}

/** Every table that reads, by id. */
export function tablesById(files = gameDataStore.getState().files): Record<string, DataTable> {
  const out: Record<string, DataTable> = {}
  for (const e of Object.values(files)) if (e.kind === 'table' && e.doc) out[e.id] = e.doc as DataTable
  return out
}

export function getTable(id: string): DataTable | null {
  return (gameDataStore.getState().files[tablePath(id)]?.doc as DataTable | undefined) ?? null
}
export function getInventory(id: string): InventoryKind | null {
  return (gameDataStore.getState().files[inventoryPath(id)]?.doc as InventoryKind | undefined) ?? null
}

// --- saving -------------------------------------------------------------------------------------------

function save(path: string, doc: DataDoc | null): void {
  const f = sync(path)
  if (f.writing) {
    f.pending = { doc }
    return
  }
  const mine = session
  const text = doc ? serialize(path, doc) : null
  if (text === f.disk) return
  if (text !== null) f.echoes = [...f.echoes.slice(-7), text]
  f.writing = (async () => {
    const result = !io ? { ok: false as const, error: 'no project is open' } : text === null ? await io.remove(path).catch((error: unknown) => ({ ok: false as const, error: String(error) })) : await io.write(path, text).catch((error: unknown) => ({ ok: false as const, error: String(error) }))
    if (mine !== session) return
    if (result.ok) {
      f.disk = text
      if (gameDataStore.getState().saveError) gameDataStore.setState({ saveError: null })
    } else gameDataStore.setState({ saveError: `${path} could not be ${text === null ? 'removed' : 'saved'}: ${result.error}` })
  })()
  void f.writing.finally(() => {
    f.writing = null
    const next = f.pending
    f.pending = null
    if (next && mine === session) save(path, next.doc)
  })
}

/** Waits for every save in flight (before Claude reads a file, before the project closes). */
export async function flushGameData(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    const busy = [...syncs.values()].map((f) => f.writing).filter((w): w is Promise<void> => !!w)
    if (!busy.length) return
    await Promise.all(busy)
  }
}

// --- changing ---------------------------------------------------------------------------------------------

/** Shows documents (null: the file goes away), without a step. */
function show(changes: readonly { path: string; doc: DataDoc | null }[]): void {
  gameDataStore.setState((s) => {
    const files = { ...s.files }
    for (const { path, doc } of changes) {
      if (doc === null) delete files[path]
      else files[path] = { path, id: dataIdOf(path), kind: kindOf(path), doc, error: null }
    }
    return { files }
  })
}

function pushStep(label: string, changes: DataChange[]): void {
  const step: DataStep = { label, changes, stamp: newEditStamp() }
  gameDataStore.setState((s) => ({ past: [...s.past, step].slice(-MAX_HISTORY), future: [] }))
}

/**
 * Changes files by hand: one undo step (none when nothing changed). `doc` null removes the file.
 * Returns whether anything changed.
 */
export function commitData(label: string, changes: readonly { path: string; doc: DataDoc | null }[]): boolean {
  if (gesture) endDataGesture()
  const files = gameDataStore.getState().files
  const real: DataChange[] = []
  for (const c of changes) {
    const path = norm(c.path)
    const before = files[path]?.doc ?? null
    if (same(before, c.doc)) continue
    real.push({ path, before, after: c.doc })
  }
  if (!real.length) return false
  show(real.map((c) => ({ path: c.path, doc: c.after })))
  pushStep(label, real)
  for (const c of real) save(c.path, c.after)
  return true
}

/** Changes one table (one step). */
export function changeTable(id: string, label: string, change: (table: DataTable) => DataTable): boolean {
  const table = getTable(id)
  if (!table) return false
  const next = change(table)
  return next !== table && commitData(label, [{ path: tablePath(id), doc: next }])
}

/** Changes one inventory kind (one step). */
export function changeInventory(id: string, label: string, change: (inv: InventoryKind) => InventoryKind): boolean {
  const inv = getInventory(id)
  if (!inv) return false
  const next = change(inv)
  return next !== inv && commitData(label, [{ path: inventoryPath(id), doc: next }])
}

/** A file id not taken by a table or inventory ("weapons", "weapons-2"). */
export function freeId(base: string): string {
  const files = gameDataStore.getState().files
  const taken = (id: string) => !!files[tablePath(id)] || !!files[inventoryPath(id)]
  const clean = base.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'table'
  if (!taken(clean)) return clean
  for (let n = 2; ; n++) if (!taken(`${clean}-${n}`)) return `${clean}-${n}`
}

/** Adds a table (one step); returns its id. */
export function addTable(table: DataTable, id = freeId(table.name)): string {
  commitData(`New table “${table.name}”`, [{ path: tablePath(id), doc: table }])
  return id
}

export function addInventory(inv: InventoryKind, id = freeId(inv.name)): string {
  commitData(`New inventory “${inv.name}”`, [{ path: inventoryPath(id), doc: inv }])
  return id
}

/** Removes a table or inventory (its file goes to the trash; undo brings it back). */
export function removeDataFile(path: string): boolean {
  const entry = gameDataStore.getState().files[norm(path)]
  if (!entry) return false
  return commitData(`Delete ${entry.kind} “${entry.doc?.name || entry.id}”`, [{ path: entry.path, doc: null }])
}

/**
 * Changes what code calls a table (its file name), in one step: the file moves, and links into it
 * from every table and every inventory's tables follow. Returns the new id, or null when taken.
 */
export function renameTableId(from: string, to: string): string | null {
  const table = getTable(from)
  const id = to.trim().toLowerCase()
  if (!table || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) return null
  if (id === from) return from
  const files = gameDataStore.getState().files
  if (files[tablePath(id)] || files[inventoryPath(id)]) return null
  const changes: { path: string; doc: DataDoc | null }[] = [{ path: tablePath(from), doc: null }]
  const retarget = (t: string) => (t === from ? id : t)
  const fixTable = (t: DataTable): DataTable => {
    const fields = t.fields.map((f) => {
      if (f.type === 'link') return f.table === from ? { ...f, table: id } : f
      if (f.type === 'list') return { ...f, ...(f.of?.type === 'link' && f.of.table === from ? { of: { ...f.of, table: id } } : {}), ...(f.fields ? { fields: f.fields.map((x) => (x.type === 'link' && x.table === from ? { ...x, table: id } : x)) } : {}) }
      return f
    })
    return same(fields, t.fields) ? t : { ...t, fields }
  }
  changes.push({ path: tablePath(id), doc: fixTable(table) })
  for (const e of Object.values(files)) {
    if (!e.doc || e.path === tablePath(from)) continue
    if (e.kind === 'table') {
      const fixed = fixTable(e.doc as DataTable)
      if (fixed !== e.doc) changes.push({ path: e.path, doc: fixed })
    } else {
      const inv = e.doc as InventoryKind
      const next: InventoryKind = {
        ...inv,
        holds: inv.holds.map(retarget),
        slots: inv.slots.map((s) => (s.takes?.tables ? { ...s, takes: { ...s.takes, tables: s.takes.tables.map(retarget) } } : s)),
        start: inv.start.map((s) => (s.item.startsWith(`${from}/`) ? { ...s, item: `${id}/${s.item.slice(from.length + 1)}` } : s)),
      }
      if (!same(next, inv)) changes.push({ path: e.path, doc: next })
    }
  }
  commitData(`Rename table “${table.name}” in code to “${id}”`, changes)
  return id
}

/** After a row's id changed in `table`: links to it in other tables and inventories' starting items, as changes to add to the same step. */
export function relinkChanges(table: string, from: string, to: string): { path: string; doc: DataDoc }[] {
  const out: { path: string; doc: DataDoc }[] = []
  for (const e of Object.values(gameDataStore.getState().files)) {
    if (!e.doc || (e.kind === 'table' && e.id === table)) continue
    if (e.kind === 'table') {
      const fixed = relinkRows(e.doc as DataTable, table, from, to)
      if (fixed !== e.doc) out.push({ path: e.path, doc: fixed })
    } else {
      const inv = e.doc as InventoryKind
      const start = inv.start.map((s) => (s.item === `${table}/${from}` ? { ...s, item: `${table}/${to}` } : s))
      if (!same(start, inv.start)) out.push({ path: e.path, doc: { ...inv, start } })
    }
  }
  return out
}

// --- gestures (dragging a number) ---------------------------------------------------------------------------

let gesture: { path: string; base: DataDoc; label: string; last: DataDoc } | null = null

/** A drag starts in a file: its changes show at once and become one step when it ends. */
export function beginDataGesture(path: string, label: string): boolean {
  const p = norm(path)
  if (gesture) endDataGesture()
  const doc = gameDataStore.getState().files[p]?.doc
  if (!doc) return false
  gesture = { path: p, base: doc, label, last: doc }
  gameDataStore.setState({ gesture: p })
  return true
}

/** The drag's document so far (from where it began). */
export function updateDataGesture(change: (base: DataDoc) => DataDoc): void {
  const g = gesture
  if (!g) return
  const next = change(g.base)
  if (same(next, g.last)) return
  g.last = next
  show([{ path: g.path, doc: next }])
}

export function endDataGesture(label?: string): void {
  const g = gesture
  if (!g) return
  gesture = null
  gameDataStore.setState({ gesture: null })
  if (!same(g.base, g.last)) {
    pushStep(label ?? g.label, [{ path: g.path, before: g.base, after: g.last }])
    save(g.path, g.last)
  }
  const f = sync(g.path)
  if (f.deferred) {
    f.deferred = false
    void dataFileChanged(g.path)
  }
}

/** Where the drag going on began (null: none). */
export function dataGestureBase(): DataDoc | null {
  return gesture?.base ?? null
}

export function cancelDataGesture(): void {
  const g = gesture
  if (!g) return
  gesture = null
  gameDataStore.setState({ gesture: null })
  show([{ path: g.path, doc: g.base }])
}

// --- undo ----------------------------------------------------------------------------------------------------

function move(direction: 'undo' | 'redo'): void {
  if (gesture) endDataGesture()
  const { past, future, files } = gameDataStore.getState()
  const from = direction === 'undo' ? past : future
  const step = from[from.length - 1]
  if (!step) return
  const rest = from.slice(0, -1)
  const moved = { ...step, stamp: nextHistoryStamp(step.stamp) }
  if (direction === 'undo') gameDataStore.setState({ past: rest, future: [...future, moved] })
  else gameDataStore.setState({ past: [...past, moved], future: rest })
  const out: { path: string; doc: DataDoc | null }[] = []
  for (const c of step.changes) {
    const [a, b] = direction === 'undo' ? [c.after, c.before] : [c.before, c.after]
    const current = files[c.path]?.doc ?? null
    let next: DataDoc | null
    if (same(current, a)) next = b
    else if (current && a && b) next = valid(c.path, revertChange(current, a, b)) ?? current
    // The file was made or removed since by someone else: theirs stays.
    else next = current
    if (!same(next, current)) out.push({ path: c.path, doc: next })
  }
  if (!out.length) return
  show(out)
  for (const c of out) save(c.path, c.doc)
}

export function undoData(): void {
  move('undo')
}
export function redoData(): void {
  move('redo')
}
export const canUndoData = (s: GameDataState = gameDataStore.getState()) => s.past.length > 0 || s.gesture !== null
export const canRedoData = (s: GameDataState = gameDataStore.getState()) => s.future.length > 0

addWorldHistory('game-data', {
  lastUndo: () => (gesture ? { label: gesture.label, stamp: Number.MAX_SAFE_INTEGER } : (gameDataStore.getState().past.at(-1) ?? null)),
  nextRedo: () => gameDataStore.getState().future.at(-1) ?? null,
  undo: undoData,
  redo: redoData,
})

// --- changes from outside --------------------------------------------------------------------------------------

/** A data file changed on disk (Claude, another program): taken as it is. Our own writes are skipped. */
export async function dataFileChanged(path: string): Promise<void> {
  const p = norm(path)
  if (!io || !isGameDataPath(p)) return
  const f = sync(p)
  if (gesture?.path === p) {
    f.deferred = true
    return
  }
  const mine = session
  const text = await io.read(p).catch(() => null)
  if (mine !== session) return
  const entry = gameDataStore.getState().files[p]
  const ours = entry?.doc ?? null
  if (text !== null && ((ours && text === serialize(p, ours)) || f.echoes.includes(text))) {
    f.disk = text
    return
  }
  if (gesture?.path === p) {
    f.deferred = true
    return
  }
  f.disk = text
  if (text === null) {
    if (!entry || f.writing || f.pending) return
    // Gone from outside: its steps stay (an undo then finds it gone and leaves it so).
    show([{ path: p, doc: null }])
    return
  }
  const r = parse(p, text)
  if (!r.ok) {
    // A broken write: the last good document stays (and is not written over it).
    gameDataStore.setState((s) => ({ files: { ...s.files, [p]: { path: p, id: dataIdOf(p), kind: kindOf(p), doc: s.files[p]?.doc ?? null, error: r.error } } }))
    return
  }
  show([{ path: p, doc: r.doc }])
}

/** Whether a path is one this store follows. */
export const followsDataPath = (path: string): boolean => isGameDataPath(norm(path)) && (isDataPath(path) || isInventoryPath(path)) && norm(path).split('/').length === 2 && norm(path).startsWith('data/')
