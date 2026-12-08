/**
 * The project's UI documents (`ui/*.ui.json`) as the editor changes them by
 * hand: in the paused game (move, size, retype a menu or HUD piece) and in
 * Preview screens (BUILD-PLAN 4g, design §6.5).
 *
 * - One document per file, read when first needed (`load`), kept while the
 *   project is open.
 * - Every hand edit is one undo step in the world's Ctrl+Z (scene edits,
 *   terrain strokes, sliders and these, ordered by the shared stamps;
 *   `addWorldHistory`). A drag is a gesture: live changes, one step at the end.
 * - Hand edits mark what they changed in the document's `hand` list, so
 *   Claude keeps them (`ui_screen` refuses to change them; the file check
 *   tells it when a write dropped them).
 * - Saved with `project:writeFile` after every step (the editor's writes are
 *   tracked by the main process); our own writes coming back from the
 *   watcher are recognised and ignored.
 * - Changed from outside (Claude wrote the file): the new version is taken,
 *   with every field the user set by hand put back (and written back when
 *   that changed it). A change arriving during a drag waits for its end.
 *   Undo then puts back only what its step changed (`revertStep`), never
 *   Claude's other changes.
 * - Every change of a document reaches the running game (`set-ui-doc`, sent
 *   by the play controller, which subscribes here).
 */
import { create } from 'zustand'
import { applySets, type NodeSet, type SetResult } from '@shared/ui-doc/edit'
import { parseUiDoc, serializeUiDoc, type UiDoc } from '@shared/ui-doc/format'
import { keepHandFields, revertStep } from '@shared/ui-doc/merge'
import { newEditStamp, nextHistoryStamp } from '@/store/history-stamp'
import { addWorldHistory } from '@/terrain/store'

const MAX_HISTORY = 200

export interface UiDocEntry {
  /** The document (null: the file is missing, or never read well). */
  doc: UiDoc | null
  /** Why the file can't be used (it doesn't read); the last good document stays. */
  error: string | null
  loaded: boolean
}

export interface UiDocStep {
  label: string
  path: string
  before: UiDoc
  after: UiDoc
  /** When the step last moved (made, undone, redone), on the clock the world's histories share. */
  stamp: number
}

export interface UiDocsState {
  docs: Record<string, UiDocEntry>
  past: UiDocStep[]
  future: UiDocStep[]
  /** A drag goes on in this document (its changes are live, not yet a step). */
  gesture: string | null
  /** A save failed (the change stays in the editor; it is tried again with the next one). */
  saveError: string | null
}

export const uiDocsStore = create<UiDocsState>(() => ({ docs: {}, past: [], future: [], gesture: null, saveError: null }))
export const useUiDocs = uiDocsStore

// --- files -----------------------------------------------------------------------------------------

export interface UiDocsIo {
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>
}

let io: UiDocsIo | null = null
/** Bumped when the project changes: answers for the old one are dropped. */
let session = 0

interface FileSync {
  /** The text we believe is on disk (null: no file). */
  disk: string | null
  /** Texts we wrote whose watcher echo may still arrive. */
  echoes: string[]
  writing: Promise<void> | null
  /** A newer version to write once the one in flight is done. */
  pending: UiDoc | null
  loading: Promise<UiDoc | null> | null
  /** An outside change that arrived during a drag (applied when it ends). */
  deferred: boolean
  /** An undo here took the file away (a save still in flight must not make it look present). */
  removed: boolean
}
const files = new Map<string, FileSync>()

const norm = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '')

function sync(path: string): FileSync {
  let f = files.get(path)
  if (!f) files.set(path, (f = { disk: null, echoes: [], writing: null, pending: null, loading: null, deferred: false, removed: false }))
  return f
}

/** Connects the store to the open project (null: none). Forgets every document and step of the last one. */
export function connectUiDocs(next: UiDocsIo | null): void {
  session++
  io = next
  files.clear()
  gesture = null
  uiDocsStore.setState({ docs: {}, past: [], future: [], gesture: null, saveError: null })
}

function setEntry(path: string, entry: Partial<UiDocEntry>): void {
  uiDocsStore.setState((s) => ({ docs: { ...s.docs, [path]: { doc: null, error: null, loaded: false, ...s.docs[path], ...entry } } }))
}

/** The document as the editor has it now (null: not read yet, or no such file). */
export function getUiDoc(path: string): UiDoc | null {
  return uiDocsStore.getState().docs[norm(path)]?.doc ?? null
}

/** Reads a document (once; later calls get the one in memory). */
export function loadUiDoc(path: string): Promise<UiDoc | null> {
  const p = norm(path)
  const entry = uiDocsStore.getState().docs[p]
  if (entry?.loaded) return Promise.resolve(entry.doc)
  const f = sync(p)
  if (f.loading) return f.loading
  const mine = session
  const run = (async () => {
    const text = io ? await io.read(p).catch(() => null) : null
    if (mine !== session) return null
    // A step made meanwhile (an adopted document) wins over what was read.
    const now = uiDocsStore.getState().docs[p]
    if (now?.loaded) return now.doc
    f.disk = text
    if (text === null) {
      setEntry(p, { doc: null, error: null, loaded: true })
      return null
    }
    const parsed = parseUiDoc(text)
    setEntry(p, parsed.ok ? { doc: parsed.doc, error: null, loaded: true } : { doc: null, error: parsed.error, loaded: true })
    return parsed.ok ? parsed.doc : null
  })()
  f.loading = run
  void run.finally(() => {
    if (f.loading === run) f.loading = null
  })
  return run
}

function save(path: string, doc: UiDoc): void {
  const f = sync(path)
  if (f.writing) {
    f.pending = doc
    return
  }
  const mine = session
  const text = serializeUiDoc(doc)
  if (text === f.disk) return
  f.echoes = [...f.echoes.slice(-7), text]
  f.writing = (async () => {
    const result = io ? await io.write(path, text).catch((error: unknown) => ({ ok: false as const, error: String(error) })) : { ok: false as const, error: 'no project is open' }
    if (mine !== session) return
    if (result.ok) {
      if (!f.removed) f.disk = text
      if (uiDocsStore.getState().saveError) uiDocsStore.setState({ saveError: null })
    } else uiDocsStore.setState({ saveError: `${path} could not be saved: ${result.error}` })
  })()
  void f.writing.finally(() => {
    f.writing = null
    const next = f.pending
    f.pending = null
    if (next && mine === session) save(path, next)
  })
}

/** Waits for every save in flight (before Claude reads a document, before the project closes). */
export async function flushUiDocs(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    const busy = [...files.values()].map((f) => f.writing).filter((w): w is Promise<void> => !!w)
    if (!busy.length) return
    await Promise.all(busy)
  }
}

// --- changing ---------------------------------------------------------------------------------------

/** Sets a document in memory (the game follows through the controller's subscription). */
function show(path: string, doc: UiDoc): void {
  setEntry(path, { doc, error: null, loaded: true })
}

function pushStep(step: Omit<UiDocStep, 'stamp'>): void {
  const item: UiDocStep = { ...step, stamp: newEditStamp() }
  uiDocsStore.setState((s) => ({ past: [...s.past, item].slice(-MAX_HISTORY), future: [] }))
}

const same = (a: UiDoc, b: UiDoc) => a === b || JSON.stringify(a) === JSON.stringify(b)

/**
 * Changes fields by hand (one undo step): `sets` as Claude's `ui_screen` takes them; what they set is
 * marked as set by hand. Returns what happened (null: the document is not loaded).
 */
export function applyUiDoc(path: string, sets: readonly NodeSet[], options: { label: string; byHand?: boolean }): SetResult | null {
  const p = norm(path)
  if (gesture?.path === p) endUiGesture()
  const doc = getUiDoc(p)
  if (!doc) return null
  const result = applySets(doc, sets, { force: true, byHand: options.byHand ?? true })
  if (result.errors.length || same(result.doc, doc)) return result
  commitDoc(p, doc, result.doc, options.label)
  return result
}

/** Replaces a document by hand (one undo step), e.g. a part moved up in its container. */
export function replaceUiDoc(path: string, next: UiDoc, label: string): void {
  const p = norm(path)
  const doc = getUiDoc(p)
  if (!doc || same(doc, next)) return
  commitDoc(p, doc, next, label)
}

function commitDoc(path: string, before: UiDoc, after: UiDoc, label: string): void {
  show(path, after)
  pushStep({ label, path, before, after })
  save(path, after)
}

/**
 * A document the editor has just written itself (Make this screen my own): in memory at once, its
 * text known as ours. No undo step (the step that wrote it holds the file).
 */
export function adoptUiDoc(path: string, doc: UiDoc): void {
  const p = norm(path)
  const f = sync(p)
  const text = serializeUiDoc(doc)
  f.removed = false
  f.disk = text
  f.echoes = [...f.echoes.slice(-7), text]
  show(p, doc)
}

// --- gestures (a drag of a handle) ------------------------------------------------------------------

let gesture: { path: string; base: UiDoc; label: string; last: UiDoc } | null = null

/** A drag starts: its changes show at once and become one step when it ends. */
export function beginUiGesture(path: string, label: string): boolean {
  const p = norm(path)
  if (gesture) endUiGesture()
  const doc = getUiDoc(p)
  if (!doc) return false
  gesture = { path: p, base: doc, label, last: doc }
  uiDocsStore.setState({ gesture: p })
  return true
}

/** The drag's changes so far, from where it started (each call replaces the last). */
export function updateUiGesture(sets: readonly NodeSet[]): SetResult | null {
  const g = gesture
  if (!g) return null
  const result = applySets(g.base, sets, { force: true, byHand: true })
  if (result.errors.length) return result
  if (!same(result.doc, g.last)) {
    g.last = result.doc
    show(g.path, result.doc)
  }
  return result
}

/** The drag ends: one undo step (none when nothing changed). `label` replaces the one it began with. */
export function endUiGesture(label?: string): void {
  const g = gesture
  if (!g) return
  gesture = null
  uiDocsStore.setState({ gesture: null })
  if (!same(g.base, g.last)) {
    pushStep({ label: label ?? g.label, path: g.path, before: g.base, after: g.last })
    save(g.path, g.last)
  }
  if (sync(g.path).deferred) {
    sync(g.path).deferred = false
    void fileChanged(g.path)
  }
}

/** Esc during a drag: back to where it started, no step. */
export function cancelUiGesture(): void {
  const g = gesture
  if (!g) return
  gesture = null
  uiDocsStore.setState({ gesture: null })
  show(g.path, g.base)
  if (sync(g.path).deferred) {
    sync(g.path).deferred = false
    void fileChanged(g.path)
  }
}

/** The path of the drag going on, if any. */
export function uiGesturePath(): string | null {
  return gesture?.path ?? null
}

// --- undo ----------------------------------------------------------------------------------------------

function move(direction: 'undo' | 'redo'): void {
  if (gesture) endUiGesture()
  const { past, future } = uiDocsStore.getState()
  const from = direction === 'undo' ? past : future
  const step = from[from.length - 1]
  if (!step) return
  const current = getUiDoc(step.path)
  const rest = from.slice(0, -1)
  const moved = { ...step, stamp: nextHistoryStamp(step.stamp) }
  if (direction === 'undo') uiDocsStore.setState({ past: rest, future: [...future, moved] })
  else uiDocsStore.setState({ past: [...past, moved], future: rest })
  // The file went (an undo elsewhere took it away): the step has nothing to change.
  if (!current) return
  const next = direction === 'undo' ? revertStep(current, step.after, step.before) : revertStep(current, step.before, step.after)
  if (same(next, current)) return
  show(step.path, next)
  save(step.path, next)
}

export function undoUiDoc(): void {
  move('undo')
}

export function redoUiDoc(): void {
  move('redo')
}

addWorldHistory('ui-docs', {
  // A drag going on is the newest change: undo takes it first (as its own step).
  lastUndo: () => (gesture ? { label: gesture.label, stamp: Number.MAX_SAFE_INTEGER } : (uiDocsStore.getState().past.at(-1) ?? null)),
  nextRedo: () => uiDocsStore.getState().future.at(-1) ?? null,
  undo: undoUiDoc,
  redo: redoUiDoc,
})

// --- changes from outside -----------------------------------------------------------------------------

/**
 * A document's file changed on disk (Claude, another program, an undo that wrote it back): the new
 * version is taken, keeping what the user set by hand. Our own writes are recognised and skipped.
 */
export async function fileChanged(path: string): Promise<void> {
  const p = norm(path)
  const entry = uiDocsStore.getState().docs[p]
  if (!entry?.loaded || !io) return
  const f = sync(p)
  if (gesture?.path === p) {
    f.deferred = true
    return
  }
  const mine = session
  const text = await io.read(p).catch(() => null)
  if (mine !== session) return
  // Our own write coming back (or one still on its way while a newer one follows).
  const ours = getUiDoc(p)
  if (text !== null && ours && (text === serializeUiDoc(ours) || f.echoes.includes(text))) {
    f.disk = text
    return
  }
  if (gesture?.path === p) {
    f.deferred = true
    return
  }
  // Already known to be gone (an undo here took it away): its steps stay for when redo brings it back.
  if (text === null && (f.removed || f.disk === null) && !ours) return
  f.removed = false
  f.disk = text
  if (text === null) {
    // Gone from outside: nothing of it is kept to save back, and its steps go.
    f.echoes = []
    f.pending = null
    setEntry(p, { doc: null, error: null, loaded: true })
    uiDocsStore.setState((s) => ({ past: s.past.filter((st) => st.path !== p), future: s.future.filter((st) => st.path !== p) }))
    return
  }
  const parsed = parseUiDoc(text)
  if (!parsed.ok) {
    // A broken write: the last good document stays (and is not written over it).
    setEntry(p, { error: parsed.error, loaded: true })
    return
  }
  const merged = ours ? keepHandFields(parsed.doc, ours) : parsed.doc
  show(p, merged)
  if (merged !== parsed.doc) save(p, merged)
}

/**
 * An undo or redo of the step that wrote a document (Make this screen my own) moves its file: `text`
 * null takes it away, else it comes back. Called just before the scene changes, so the document is in
 * the editor (and sent to the game) before the setting names it again. The document's own steps stay
 * (redo after the file comes back brings them again); only a file removed from outside drops them.
 */
export function fileRestored(path: string, text: string | null): void {
  const p = norm(path)
  const f = sync(p)
  if (gesture?.path === p) cancelUiGesture()
  f.deferred = false
  if (text === null) {
    f.disk = null
    f.removed = true
    f.pending = null
    f.echoes = []
    setEntry(p, { doc: null, error: null, loaded: true })
    return
  }
  const parsed = parseUiDoc(text)
  if (!parsed.ok) return
  f.removed = false
  f.disk = text
  f.echoes = [...f.echoes.slice(-7), text]
  show(p, parsed.doc)
}

/**
 * Ends a drag without a step of its own (it becomes part of another step: the drag that made a screen
 * one's own). Saves what it changed; returns the document after it (null: no drag, or nothing changed).
 */
export function endUiGestureInto(): UiDoc | null {
  const g = gesture
  if (!g) return null
  gesture = null
  uiDocsStore.setState({ gesture: null })
  const changed = !same(g.base, g.last)
  if (changed) save(g.path, g.last)
  if (sync(g.path).deferred) {
    sync(g.path).deferred = false
    void fileChanged(g.path)
  }
  return changed ? g.last : null
}

/** Files the store has read (the sync forwards only their changes). */
export function knowsUiDoc(path: string): boolean {
  return !!uiDocsStore.getState().docs[norm(path)]?.loaded
}
