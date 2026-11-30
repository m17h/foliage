/**
 * Pixel store: the live pixel art documents (`*.pixel.json`) of the open
 * project. It is the ONE path for every change, whether it comes from the
 * Pixel Studio screen, an agent tool or a paint script, so agent drawing
 * shows up live and the user can undo it.
 *
 * For the editor screen:
 * - `open(path)` loads a document (documents load on demand; `paths` lists
 *   every document in the project). `file(path)` / `usePixelFile(path)`
 *   give `{ doc, error, warnings, past, future, dirty, saveError, version }`.
 * - `apply(path, ops, { target, label })` runs document operations
 *   (`@shared/pixel/ops`: drawing, clean-up, layers, frames, palette...) as
 *   ONE undo step. `setCels` replaces whole cels. `replace` commits any new
 *   document.
 * - `beginGesture(path, label)` for continuous drawing: every `apply` of the
 *   gesture shows at once, `end()` makes the whole stroke one undo step,
 *   `cancel()` puts the document back.
 * - `undo(path)` / `redo(path)`; history entries carry a label and source.
 * - `onPixelChange(path, listener)`: what changed in each step (dirty
 *   rectangles per cel, or `structure` when layers/frames/palette/size
 *   changed), so a canvas redraws only what it must.
 * - `view(path)` / `setView(path, patch)`: the active layer, frame and
 *   selection mask of the editor (kept out of the document and history).
 *
 * Saving: edits save shortly after (debounced) and are flushed on close.
 * A save writes the document (one atomic file), then its export (sprite
 * sheet PNG, `*.sprite.json`, normal map) when that changed. Outside
 * edits to the file reload as an undoable step; unsaved work is merged
 * cel by cel (`mergePixelDocs`), never dropped.
 *
 * The store never touches IPC itself: `connectPixel(io)` wires it to a
 * project (pixel-sync.ts does that with the real bridge; tests pass fakes).
 */
import { create } from 'zustand'
import { buildExportAsync } from './pixel-export'
import { isPixelDocPath, parsePixelDoc, pixelDocBaseName, serializePixelDoc, validatePixelDoc, type PixelDoc } from '@shared/pixel/format'
import { mergePixelDocs } from '@shared/pixel/merge'
import { freeExportSettings } from '@shared/pixel/export-names'
import { applyPixelOps, setCels as setDocCels, type CelChange, type OpTarget, type OpsResult, type PixelOp } from '@shared/pixel/ops'
import type { PaintRunRequest, PaintRunResult } from '@shared/pixel/rpc'
import type { EditOrigin } from '@shared/agent'
import { currentAiOrigin, isAiEdit } from './ai-edits'
import { checkAiPixelWrite, stampAiLocks } from '@shared/pixel/protect'
import { noteRefusal, replyRunning, scopeForAiWrite } from './pixel-scope'
import { noteDocumentSave } from './document-saves'

export const MAX_PIXEL_HISTORY = 100
/** Edits are written this long after the last change. */
export const PIXEL_SAVE_DELAY_MS = 350

export interface PixelHistoryEntry {
  label: string
  source: 'user' | 'ai' | 'file'
  doc: PixelDoc
  /** The reply and action of Claude's that made this step (ai-edits.ts); absent for the user's. */
  origin?: EditOrigin | null
}

export interface PixelFile {
  path: string
  doc: PixelDoc | null
  /** The file exists but cannot be read; editing waits until it is fixed. */
  error: string | null
  /** Repairs made while reading. */
  warnings: string[]
  loaded: boolean
  past: PixelHistoryEntry[]
  future: PixelHistoryEntry[]
  /** Changes not written yet. */
  dirty: boolean
  saveError: string | null
  exportError: string | null
  /** Bumped by every change of `doc`. */
  version: number
  /** Cels both the file and the editor changed during the last merge (the editor's were kept). */
  conflicts: string[]
}

export interface PixelView {
  layer: string | null
  frame: number
  /** Selection mask (width * height, non-zero = selected), or null for none. */
  selection: Uint8Array | null
}

export interface PixelChange {
  path: string
  doc: PixelDoc
  cels: CelChange[]
  structure: boolean
  reason: 'edit' | 'undo' | 'redo' | 'reload' | 'open'
  /** Who made the change: the user (the Pixel Studio, the editor), the AI (its tools and scripts) or the file on disk. Undo and redo carry the source of the step they move over. */
  source: 'user' | 'ai' | 'file'
  /** History label of the step ("AI: outline", "Draw", "Changes from the file"). */
  label: string
}

export interface ApplyOptions {
  target?: OpTarget
  label?: string
  source?: 'user' | 'ai'
}

export interface PixelGesture {
  apply(ops: readonly (PixelOp & OpTarget)[], target?: OpTarget): OpsResult
  setCels(updates: { layer: string; frame: number; data: Uint8Array | null }[]): OpsResult
  /** Makes the gesture one undo step. */
  end(): void
  /** Puts the document back as it was before the gesture. */
  cancel(): void
}

export interface PixelIo {
  /** Project-relative paths of every pixel document. */
  list(): Promise<string[]>
  read(path: string): Promise<string | null>
  readBytes(path: string): Promise<Uint8Array | null>
  write(path: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>
  writeBytes(path: string, bytes: Uint8Array): Promise<{ ok: true } | { ok: false; error: string }>
  runScript(request: PaintRunRequest): Promise<PaintRunResult>
  /** Label for changes that arrive from disk. */
  externalLabel?(): string
}

export interface PixelState {
  connected: boolean
  /** Every pixel document in the project (loaded or not). */
  paths: string[]
  files: Record<string, PixelFile>
  views: Record<string, PixelView>
}

const emptyFile = (path: string): PixelFile => ({
  path, doc: null, error: null, warnings: [], loaded: false, past: [], future: [], dirty: false, saveError: null, exportError: null, version: 0, conflicts: [],
})

export const usePixelStore = create<PixelState>(() => ({ connected: false, paths: [], files: {}, views: {} }))
export const pixelStore = usePixelStore

// --- change events ------------------------------------------------------------------------------

const listeners = new Map<string, Set<(change: PixelChange) => void>>()
const anyListeners = new Set<(change: PixelChange) => void>()

/** Listens to changes of one document (or of every document with path "*"). Returns an unsubscribe function. */
export function onPixelChange(path: string, listener: (change: PixelChange) => void): () => void {
  if (path === '*') {
    anyListeners.add(listener)
    return () => anyListeners.delete(listener)
  }
  let set = listeners.get(path)
  if (!set) listeners.set(path, (set = new Set()))
  set.add(listener)
  return () => set!.delete(listener)
}

function notify(change: PixelChange): void {
  for (const l of listeners.get(change.path) ?? []) l(change)
  for (const l of anyListeners) l(change)
}

/** Cels that differ between two documents (for undo, redo and reloads). */
export function diffDocs(a: PixelDoc, b: PixelDoc): { cels: CelChange[]; structure: boolean } {
  const structure = a.width !== b.width || a.height !== b.height || a.frames.length !== b.frames.length || a.layers !== b.layers || a.palette !== b.palette ||
    a.frames !== b.frames || a.animations !== b.animations || a.ramps !== b.ramps || a.export !== b.export || a.pivot !== b.pivot || a.references !== b.references
  if (a.width !== b.width || a.height !== b.height) return { cels: [], structure: true }
  const cels: CelChange[] = []
  for (const layer of b.layers) {
    const la = a.cels[layer.id]
    const lb = b.cels[layer.id]
    if (!la || !lb) continue
    for (let f = 0; f < Math.min(la.length, lb.length); f++) {
      if (la[f] !== lb[f]) cels.push({ layer: layer.id, frame: f, rect: { x: 0, y: 0, w: b.width, h: b.height } })
    }
  }
  return { cels, structure }
}

// --- connection ---------------------------------------------------------------------------------

interface FileSync {
  diskText: string | null
  diskDoc: PixelDoc | null
  echoes: string[]
  timer: ReturnType<typeof setTimeout> | null
  writing: Promise<void> | null
  again: boolean
  /** Last export written per file path: text, or bytes as a string key. */
  exported: Map<string, string>
  loading: Promise<PixelFile> | null
}

interface Connection {
  io: PixelIo
  live: () => boolean
  sync: Map<string, FileSync>
  save(path: string): void
  load(path: string): Promise<PixelFile>
}

let conn: Connection | null = null
let session = 0
/** Open gestures: `before` is the document the gesture's undo step returns to; `committing` marks the gesture's own commits. */
const gestures = new Map<string, { before: PixelDoc; label: string; source: 'user' | 'ai'; committing: boolean; origin: EditOrigin | null }>()

const state = () => pixelStore.getState()

function patchFile(path: string, patch: Partial<PixelFile>): void {
  pixelStore.setState((s) => {
    const file = s.files[path]
    return file ? { files: { ...s.files, [path]: { ...file, ...patch } } } : s
  })
}

function requireConn(): Connection {
  if (!conn || !conn.live()) throw new Error('No project is open in the editor.')
  return conn
}

function bytesKey(bytes: Uint8Array): string {
  let h = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i]!, 0x01000193)
  return `${bytes.length}:${h >>> 0}`
}

export interface PixelConnection {
  fileChanged(path: string, kind: 'added' | 'changed' | 'removed'): void
  rescan(): void
  flush(): Promise<void>
  disconnect(): void
}

/** Connects the store to a project. Only one connection is active. */
export function connectPixel(io: PixelIo): PixelConnection {
  conn?.live() && disconnectCurrent()
  const id = ++session
  const live = () => id === session
  gestures.clear()
  pixelStore.setState({ connected: true, paths: [], files: {}, views: {} })
  const sync = new Map<string, FileSync>()
  const fileSync = (path: string) => {
    let s = sync.get(path)
    if (!s) sync.set(path, (s = { diskText: null, diskDoc: null, echoes: [], timer: null, writing: null, again: false, exported: new Map(), loading: null }))
    return s
  }

  const writeExport = async (path: string, doc: PixelDoc, s: FileSync) => {
    if (!doc.export.enabled) return
    let files
    try {
      files = await buildExportAsync(doc, path)
      if (!live()) return
    } catch (err) {
      patchFile(path, { exportError: err instanceof Error ? err.message : String(err) })
      return
    }
    const writes: [string, () => Promise<{ ok: true } | { ok: false; error: string }>, string][] = []
    const imageKey = bytesKey(files.image.bytes)
    if (s.exported.get(files.image.path) !== imageKey) writes.push([files.image.path, () => io.writeBytes(files.image.path, files.image.bytes), imageKey])
    if (files.normal) {
      const nk = bytesKey(files.normal.bytes)
      const normal = files.normal
      if (s.exported.get(normal.path) !== nk) writes.push([normal.path, () => io.writeBytes(normal.path, normal.bytes), nk])
    }
    const sheet = files.sheet
    if (sheet && s.exported.get(sheet.path) !== sheet.text) writes.push([sheet.path, () => io.write(sheet.path, sheet.text), sheet.text])
    let error: string | null = null
    // Images first, then the sheet that points at them.
    for (const [file, write, key] of writes) {
      // Exported for this pixel file: whoever changed it changed these (store/document-saves.ts).
      noteDocumentSave(path, file)
      const result = await write()
      if (!live()) return
      if (result.ok) s.exported.set(file, key)
      else error = result.error
    }
    patchFile(path, { exportError: error })
  }

  const writeNow = async (path: string) => {
    const s = fileSync(path)
    if (s.timer) {
      clearTimeout(s.timer)
      s.timer = null
    }
    if (s.writing) {
      s.again = true
      return s.writing
    }
    s.writing = (async () => {
      do {
        s.again = false
        const file = state().files[path]
        if (!file?.doc || file.error) break
        const doc = file.doc
        let text: string
        try {
          text = serializePixelDoc(doc)
        } catch (err) {
          patchFile(path, { saveError: err instanceof Error ? err.message : String(err) })
          break
        }
        if (text !== s.diskText) {
          s.echoes.push(text)
          if (s.echoes.length > 6) s.echoes.shift()
          const result = await io.write(path, text)
          if (!live()) return
          if (!result.ok) {
            patchFile(path, { saveError: result.error })
            break
          }
          s.diskText = text
          s.diskDoc = doc
        }
        if (state().files[path]?.doc === doc) patchFile(path, { dirty: false, saveError: null })
        await writeExport(path, doc, s)
      } while (s.again && live())
    })().finally(() => {
      s.writing = null
    })
    return s.writing
  }

  const save = (path: string) => {
    if (!live()) return
    const s = fileSync(path)
    if (s.timer) clearTimeout(s.timer)
    s.timer = setTimeout(() => void writeNow(path), PIXEL_SAVE_DELAY_MS)
  }

  /** Compares the export on disk with what the document produces and rewrites it when different. */
  const healExport = async (path: string, doc: PixelDoc, s: FileSync) => {
    if (!doc.export.enabled) return
    try {
      const files = await buildExportAsync(doc, path)
      const checks: [string, string, Promise<string | null>][] = [
        [files.image.path, bytesKey(files.image.bytes), io.readBytes(files.image.path).then((b) => (b ? bytesKey(b) : null))],
      ]
      if (files.sheet) checks.push([files.sheet.path, files.sheet.text, io.read(files.sheet.path)])
      if (files.normal) checks.push([files.normal.path, bytesKey(files.normal.bytes), io.readBytes(files.normal.path).then((b) => (b ? bytesKey(b) : null))])
      for (const [file, want, have] of checks) if ((await have) === want) s.exported.set(file, want)
      if (live()) await writeExport(path, doc, s)
    } catch {
      // Reported on the next save.
    }
  }

  const load = (path: string): Promise<PixelFile> => {
    const s = fileSync(path)
    if (s.loading) return s.loading
    s.loading = (async () => {
      if (!state().files[path]) pixelStore.setState((st) => ({ files: { ...st.files, [path]: emptyFile(path) } }))
      const text = await io.read(path)
      if (!live()) return emptyFile(path)
      if (text === null) {
        patchFile(path, { loaded: true, error: 'The file does not exist.' })
        return state().files[path]!
      }
      const parsed = parsePixelDoc(text, pixelDocBaseName(path))
      s.diskText = text
      if (!parsed.ok) {
        patchFile(path, { loaded: true, error: parsed.error })
        return state().files[path]!
      }
      s.diskDoc = parsed.doc
      patchFile(path, { doc: parsed.doc, loaded: true, error: null, warnings: parsed.warnings, version: (state().files[path]?.version ?? 0) + 1 })
      notify({ path, doc: parsed.doc, cels: [], structure: true, reason: 'open', source: 'file', label: 'Open' })
      void healExport(path, parsed.doc, s)
      return state().files[path]!
    })().finally(() => {
      s.loading = null
    })
    return s.loading
  }

  const reload = async (path: string) => {
    const s = fileSync(path)
    const file = state().files[path]
    if (!file?.loaded) return
    const text = await io.read(path)
    if (!live() || text === null || text === s.diskText || s.echoes.includes(text)) return
    const parsed = parsePixelDoc(text, pixelDocBaseName(path))
    if (!parsed.ok) {
      // Keep editing what we have; report the broken file.
      patchFile(path, { warnings: [`The file on disk cannot be read: ${parsed.error}`] })
      s.diskText = text
      return
    }
    const current = state().files[path]
    const base = s.diskDoc
    s.diskText = text
    s.diskDoc = parsed.doc
    if (!current?.doc || current.error) {
      patchFile(path, { doc: parsed.doc, error: null, warnings: parsed.warnings, version: (current?.version ?? 0) + 1 })
      notify({ path, doc: parsed.doc, cels: [], structure: true, reason: 'reload', source: 'file', label: io.externalLabel?.() ?? 'Changes from the file' })
      return
    }
    let next = parsed.doc
    let conflicts: string[] = []
    if (current.dirty && base) {
      const merged = mergePixelDocs(base, current.doc, parsed.doc)
      next = merged.doc
      conflicts = merged.conflicts
    }
    const before = current.doc
    const label = io.externalLabel?.() ?? 'Changes from the file'
    // A file written while Claude works (its Write tool, a script) is held to the same limits as its pixel tools:
    // when it touches what is protected, the editor's version stays and is written back.
    if (replyRunning()) {
      const refused = checkAiPixelWrite(path, before, next, scopeForAiWrite(null))
      if (refused) {
        noteRefusal(path, refused, true)
        patchFile(path, { dirty: true, warnings: parsed.warnings })
        save(path)
        return
      }
    }
    patchFile(path, {
      doc: next,
      warnings: parsed.warnings,
      conflicts,
      past: [...current.past, { label, source: 'file' as const, doc: before }].slice(-MAX_PIXEL_HISTORY),
      future: [],
      version: current.version + 1,
      dirty: next !== parsed.doc,
    })
    notify({ path, doc: next, ...diffDocs(before, next), reason: 'reload', source: 'file', label })
    if (next !== parsed.doc) save(path)
  }

  const rescan = async () => {
    let paths: string[]
    try {
      paths = (await io.list()).filter(isPixelDocPath).sort()
    } catch {
      return
    }
    if (live()) pixelStore.setState({ paths })
  }

  conn = { io, live, sync, save, load }
  void rescan()

  const flush = async () => {
    // oxlint-disable-next-line typescript/no-misused-promises -- checks whether a write is pending, not its result
    const pending = [...sync.entries()].filter(([, s]) => s.timer || s.writing).map(([path]) => writeNow(path))
    await Promise.all(pending)
  }
  activeFlush = flush

  return {
    fileChanged(path, kind) {
      if (!live() || !isPixelDocPath(path)) return
      if (kind === 'added' && !state().paths.includes(path)) pixelStore.setState((s) => ({ paths: [...s.paths, path].sort() }))
      if (kind === 'removed') {
        pixelStore.setState((s) => ({ paths: s.paths.filter((p) => p !== path) }))
        const file = state().files[path]
        if (file && !file.dirty) patchFile(path, { warnings: ['The file was deleted on disk. Editing it saves it again.'] })
        return
      }
      void reload(path)
    },
    rescan() {
      if (live()) void rescan()
    },
    flush,
    disconnect() {
      if (live()) disconnectCurrent()
    },
  }
}

let activeFlush: (() => Promise<void>) | null = null

function disconnectCurrent(): void {
  session++
  conn = null
  activeFlush = null
  gestures.clear()
  pixelStore.setState({ connected: false, paths: [], files: {}, views: {} })
}

/** Resolves once pending pixel saves (and their exports) are on disk. */
export function flushPixelSaves(): Promise<void> {
  return activeFlush?.() ?? Promise.resolve()
}

// --- operations -----------------------------------------------------------------------------------

export function file(path: string): PixelFile | null {
  return state().files[normalizePath(path)] ?? null
}

export function normalizePath(path: string): string {
  return path.replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+/, '')
}

/** Loads a document into the store (once) and returns it. Throws when it cannot be read. */
export async function openPixelDoc(path: string): Promise<PixelDoc> {
  const c = requireConn()
  const p = normalizePath(path)
  if (!isPixelDocPath(p)) throw new Error(`"${path}" is not a pixel document (it must end in .pixel.json).`)
  const current = state().files[p]
  const f = current?.loaded && current.doc ? current : await c.load(p)
  if (f.error || !f.doc) throw new Error(`${p}: ${f.error ?? 'could not be read'}`)
  return f.doc
}

/**
 * Creates a document file (fails when it exists already) and opens it.
 * Its export never writes over existing files (the image it was made from,
 * a sheet made for that image, unrelated art): taken names move to
 * "<name>-pixel..." unless `exportOver` says writing over them is wanted.
 */
export async function createPixelDocFile(path: string, doc: PixelDoc, options: { exportOver?: boolean } = {}): Promise<string> {
  const c = requireConn()
  const p = normalizePath(path)
  if (!isPixelDocPath(p)) throw new Error('Pixel documents end in .pixel.json.')
  const errors = validatePixelDoc(doc)
  if (errors.length) throw new Error(errors.join(' '))
  if (state().files[p]?.doc || (await c.io.read(p)) !== null) throw new Error(`${p} exists already.`)
  if (doc.export.enabled && !options.exportOver) {
    const taken = async (file: string) => (await c.io.readBytes(file)) !== null || (await c.io.read(file)) !== null
    doc = { ...doc, export: await freeExportSettings(p, doc.export, taken) }
  }
  pixelStore.setState((s) => ({
    paths: s.paths.includes(p) ? s.paths : [...s.paths, p].sort(),
    files: { ...s.files, [p]: { ...emptyFile(p), doc, loaded: true, dirty: true, version: 1 } },
  }))
  const s = c.sync.get(p)
  if (s) {
    s.diskText = null
    s.diskDoc = null
  }
  notify({ path: p, doc, cels: [], structure: true, reason: 'open', source: 'user', label: 'Create' })
  c.save(p)
  await flushPixelSaves()
  return p
}

/**
 * Claude's changes respect the reply's limits, the user's approvals and the user's locks
 * (`@shared/pixel/protect`): returns the change to commit (Claude's own locks marked as its own),
 * or throws the refusal Claude reads (nothing changes).
 */
function guardAiChange(path: string, before: PixelDoc, next: PixelDoc): PixelDoc {
  const stamped = stampAiLocks(before, next)
  const refused = checkAiPixelWrite(path, before, stamped, scopeForAiWrite(currentAiOrigin()))
  if (refused) {
    noteRefusal(path, refused, false)
    throw new Error(refused)
  }
  return stamped
}

function commitDoc(path: string, next: PixelDoc, label: string, source: 'user' | 'ai', change: { cels: CelChange[]; structure: boolean }): void {
  const c = requireConn()
  const f = state().files[path]!
  if (next === f.doc) return
  if (source === 'ai') next = guardAiChange(path, f.doc!, next)
  const gesture = gestures.get(path)
  // Part of the open gesture: history waits for its end.
  const inGesture = !!gesture && gesture.source === source && gesture.committing
  let past: PixelHistoryEntry[]
  if (inGesture) past = f.past
  else if (gesture) {
    // Someone else (the AI) commits during the user's stroke: the stroke so far becomes its own step, the
    // other change gets its own, and the stroke continues from the new document, so one Undo never takes
    // back both.
    past = f.doc !== gesture.before ? [...f.past, { label: gesture.label, source: gesture.source, doc: gesture.before, origin: gesture.origin }] : f.past
    past = [...past, { label, source, doc: f.doc!, origin: currentAiOrigin() }]
    gesture.before = next
  } else past = [...f.past, { label, source, doc: f.doc!, origin: currentAiOrigin() }]
  patchFile(path, {
    doc: next,
    past: past.slice(-MAX_PIXEL_HISTORY),
    future: inGesture ? f.future : [],
    dirty: true,
    version: f.version + 1,
  })
  notify({ path, doc: next, ...change, reason: 'edit', source, label: inGesture ? gesture!.label : label })
  c.save(path)
}

function requireLoaded(path: string): { path: string; doc: PixelDoc } {
  requireConn()
  const p = normalizePath(path)
  const f = state().files[p]
  if (!f?.doc) throw new Error(`${p} is not open (call openPixelDoc first).`)
  if (f.error) throw new Error(`${p} cannot be edited: ${f.error}`)
  return { path: p, doc: f.doc }
}

/** Applies operations as one undoable step. Throws (changing nothing) when an operation is invalid. */
export function applyPixel(path: string, ops: readonly (PixelOp & OpTarget)[], options: ApplyOptions = {}): OpsResult {
  const { path: p, doc } = requireLoaded(path)
  const result = applyPixelOps(doc, ops, options.target ?? {})
  const label = options.label ?? (result.summary.length === 1 ? result.summary[0]!.replace(/[.:].*$/, '') : `${ops.length} edits`)
  commitDoc(p, result.doc, `${options.source === 'ai' ? 'AI: ' : ''}${label}`, options.source ?? 'user', result)
  return result
}

/** Replaces whole cels as one step (paint scripts, imports, the editor's own brush buffers). */
export function setPixelCels(path: string, updates: { layer: string; frame: number; data: Uint8Array | null }[], label: string, source: 'user' | 'ai' = 'user'): OpsResult {
  const { path: p, doc } = requireLoaded(path)
  const result = setDocCels(doc, updates)
  commitDoc(p, result.doc, label, source, result)
  return result
}

/** Commits any new version of the document as one step. */
export function replacePixelDoc(path: string, next: PixelDoc, label: string, source: 'user' | 'ai' = 'user'): void {
  const { path: p, doc } = requireLoaded(path)
  const errors = validatePixelDoc(next)
  if (errors.length) throw new Error(errors.join(' '))
  commitDoc(p, next, label, source, diffDocs(doc, next))
}

/** Starts a continuous edit (a brush stroke): one undo step when it ends. */
export function beginPixelGesture(path: string, label: string, source: 'user' | 'ai' = 'user'): PixelGesture {
  const { path: p, doc } = requireLoaded(path)
  if (gestures.has(p)) endGesture(p)
  const g = { before: doc, label, source, committing: false, origin: currentAiOrigin() }
  gestures.set(p, g)
  const own = (next: PixelDoc, change: { cels: CelChange[]; structure: boolean }) => {
    g.committing = true
    try {
      commitDoc(p, next, label, source, change)
    } finally {
      g.committing = false
    }
  }
  return {
    apply: (ops, target) => {
      const { doc: cur } = requireLoaded(p)
      const result = applyPixelOps(cur, ops, target ?? {})
      own(result.doc, result)
      return result
    },
    setCels: (updates) => {
      const { doc: cur } = requireLoaded(p)
      const result = setDocCels(cur, updates)
      own(result.doc, result)
      return result
    },
    end: () => endGesture(p),
    cancel: () => {
      const g = gestures.get(p)
      if (!g) return
      gestures.delete(p)
      const f = state().files[p]
      if (!f?.doc) return
      const now = f.doc
      patchFile(p, { doc: g.before, version: f.version + 1 })
      notify({ path: p, doc: g.before, ...diffDocs(now, g.before), reason: 'undo', source: g.source, label: g.label })
      requireConn().save(p)
    },
  }
}

function endGesture(path: string): void {
  const g = gestures.get(path)
  if (!g) return
  gestures.delete(path)
  const f = state().files[path]
  if (!f?.doc || f.doc === g.before) return
  patchFile(path, { past: [...f.past, { label: g.label, source: g.source, doc: g.before, origin: g.origin }].slice(-MAX_PIXEL_HISTORY), future: [] })
}

function travel(path: string, direction: 'undo' | 'redo', steps = 1): number {
  const p = normalizePath(path)
  endGesture(p)
  let moved = 0
  for (let i = 0; i < steps; i++) {
    const f = state().files[p]
    if (!f?.doc) break
    const from = direction === 'undo' ? f.past : f.future
    const entry = from[from.length - 1]
    if (!entry) break
    // Claude's undo and redo (pixel_draw history) go through the same limits as its edits.
    if (isAiEdit()) guardAiChange(p, f.doc, entry.doc)
    const opposite: PixelHistoryEntry = { label: entry.label, source: entry.source, doc: f.doc, origin: entry.origin }
    patchFile(p, direction === 'undo'
      ? { doc: entry.doc, past: f.past.slice(0, -1), future: [...f.future, opposite], dirty: true, version: f.version + 1 }
      : { doc: entry.doc, future: f.future.slice(0, -1), past: [...f.past, opposite], dirty: true, version: f.version + 1 })
    notify({ path: p, doc: entry.doc, ...diffDocs(f.doc, entry.doc), reason: direction, source: entry.source, label: entry.label })
    moved++
  }
  if (moved) requireConn().save(p)
  return moved
}

export const undoPixel = (path: string, steps = 1) => travel(path, 'undo', steps)
export const redoPixel = (path: string, steps = 1) => travel(path, 'redo', steps)

export function pixelView(path: string): PixelView {
  return state().views[normalizePath(path)] ?? { layer: null, frame: 0, selection: null }
}

export function setPixelView(path: string, patch: Partial<PixelView>): void {
  const p = normalizePath(path)
  pixelStore.setState((s) => ({ views: { ...s.views, [p]: { ...pixelView(p), ...patch } } }))
}

/** File access of the current connection (for tools that read reference images and shared paint modules). */
export function pixelIo(): PixelIo {
  return requireConn().io
}

/** Writes a document (and its export) now. */
export async function savePixelNow(path: string): Promise<void> {
  const c = requireConn()
  c.save(normalizePath(path))
  await flushPixelSaves()
}
