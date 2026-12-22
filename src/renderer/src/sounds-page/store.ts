/**
 * The project's sound files as the Sounds page shows and changes them: songs (`*.song.json`),
 * recipes (`*.sound.json`) and the sound book (`sounds/sounds.json`: names of audio files, and what
 * was replaced with what). Kept as the JSON that is on disk, so a hand edit changes only what it
 * touches.
 *
 * - Every hand change is one undo step, in the page's own history and in the world's Ctrl+Z
 *   (shared stamps). A drag is a gesture: live changes, one step at its end.
 * - Undo puts back only what its step changed and nobody changed since (shared/game-data/merge).
 * - Saved at once through one writer per path (store/document-writes); the AI's writes and other
 *   programs' are taken as they are.
 */
import { create } from 'zustand'
import { revertChange } from '@shared/game-data/merge'
import { isSongRef } from '@shared/music/rendered'
import { songText } from '@shared/music/edit'
import { isProgram } from '@shared/program/format'
import { isSoundPath, parseSound } from '@shared/sound/format'
import { EMPTY_SOUND_BOOK, parseSoundBook, SOUND_BOOK_FILE, soundBookText, type SoundBook } from '@shared/sound/book'
import { stringifyPretty } from '@shared/scene'
import { newEditStamp, nextHistoryStamp } from '@/store/history-stamp'
import { flushWrites, saveMessage, unsavedWrites, writeDocument, type DocumentWrite } from '@/store/document-writes'
import { addWorldHistory } from '@/terrain/store'

const MAX_HISTORY = 200

export type SoundDocument = Record<string, unknown>

export interface SoundEntry {
  path: string
  /** The document as written (null: it never read well). */
  doc: SoundDocument | null
  /** Why the file can't be used; the last good document stays. */
  error: string | null
}

export interface SoundChange {
  path: string
  /** null: the file is absent. */
  before: SoundDocument | null
  after: SoundDocument | null
}

export interface SoundStep {
  label: string
  changes: SoundChange[]
  stamp: number
  /** A version the person chose by ear: the AI is told that instead of what is different (versions.ts). */
  chosen?: boolean
}

export interface SoundFilesState {
  connected: boolean
  loading: boolean
  files: Record<string, SoundEntry>
  past: SoundStep[]
  future: SoundStep[]
  /** A drag goes on in this file. */
  gesture: string | null
  saveError: string | null
}

export const soundFilesStore = create<SoundFilesState>(() => ({ connected: false, loading: false, files: {}, past: [], future: [], gesture: null, saveError: null }))
export const useSoundFiles = soundFilesStore

type Written = { ok: true } | { ok: false; error: string }
export interface SoundFilesIo {
  list(): Promise<string[]>
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<Written>
  create?(path: string, text: string): Promise<Written>
  remove(path: string): Promise<Written>
}

let io: SoundFilesIo | null = null
let session = 0
interface FileSync extends DocumentWrite {
  /** An outside change that arrived during a drag (read when it ends). */
  deferred: boolean
}
const syncs = new Map<string, FileSync>()
let gesture: { path: string; base: SoundDocument; label: string; last: SoundDocument } | null = null

const norm = (path: string): string => path.replaceAll('\\', '/').replace(/^\.\//, '')
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)
export const followsSoundFile = (path: string): boolean => isSongRef(path) || isSoundPath(path) || norm(path) === SOUND_BOOK_FILE || holdsCode(norm(path))

/** Code of an instrument that a chosen version of a song brought back: held as `{ text }`, so undo covers it too. */
const isCode = (path: string): boolean => /\.[cm]?[jt]s$/i.test(path) || (/\.json$/i.test(path) && !isSongRef(path) && !isSoundPath(path) && path !== SOUND_BOOK_FILE)
const holdsCode = (path: string): boolean => isCode(path) && path in soundFilesStore.getState().files

const serialize = (path: string, doc: SoundDocument): string =>
  isCode(path) ? String(doc.text) : path === SOUND_BOOK_FILE ? soundBookText(doc as unknown as SoundBook) : isSongRef(path) || isProgram(doc) ? songText(doc) : stringifyPretty(doc)

function parse(path: string, text: string): { ok: true; doc: SoundDocument } | { ok: false; error: string } {
  if (path === SOUND_BOOK_FILE) {
    const r = parseSoundBook(text)
    return r.ok ? { ok: true, doc: r.book as unknown as SoundDocument } : r
  }
  if (isCode(path)) return { ok: true, doc: { text } }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    return { ok: false, error: `Not valid JSON: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'The file holds no sound.' }
  // Songs say what is wrong with them where they are rendered (music/service).
  if (!isSongRef(path)) {
    const r = parseSound(text)
    if (!r.ok) return { ok: false, error: r.error }
  }
  return { ok: true, doc: value as SoundDocument }
}

function sync(path: string): FileSync {
  let f = syncs.get(path)
  if (!f) syncs.set(path, (f = { disk: null, echoes: [], writing: null, deferred: false }))
  return f
}

/** Connects to the open project (null: none) and reads its sound files. */
export async function connectSoundFiles(next: SoundFilesIo | null): Promise<void> {
  const mine = ++session
  io = next
  syncs.clear()
  gesture = null
  soundFilesStore.setState({ connected: !!next, loading: !!next, files: {}, past: [], future: [], gesture: null, saveError: null })
  if (!next) return
  const paths = await next.list().catch(() => [] as string[])
  const entries = await Promise.all(paths.map(norm).filter(followsSoundFile).map(async (path) => ({ path, text: await next.read(path).catch(() => null) })))
  if (mine !== session) return
  const files = { ...soundFilesStore.getState().files }
  for (const { path, text } of entries) {
    if (text === null || files[path]) continue
    sync(path).disk = text
    const r = parse(path, text)
    files[path] = { path, doc: r.ok ? r.doc : null, error: r.ok ? null : r.error }
  }
  soundFilesStore.setState({ files, loading: false })
}

/** The sound book, empty when there is none. */
export function soundBook(files = soundFilesStore.getState().files): SoundBook {
  return (files[SOUND_BOOK_FILE]?.doc as unknown as SoundBook | null | undefined) ?? EMPTY_SOUND_BOOK
}

export const soundDocument = (path: string): SoundDocument | null => soundFilesStore.getState().files[norm(path)]?.doc ?? null

// --- saving ---------------------------------------------------------------------------------------

function write(path: string, text: string | null): void {
  const f = sync(path)
  writeDocument(f, path, text, io, () => syncs.get(path) === f, () => soundFilesStore.setState({ saveError: saveMessage(syncs) }), soundFileChanged)
}
const save = (path: string, doc: SoundDocument | null): void => write(path, doc ? serialize(path, doc) : null)

export const unsavedSoundFiles = () => unsavedWrites(syncs, gesture?.path ?? null)
export const flushSoundFiles = (): Promise<void> => flushWrites(syncs, gesture?.path ?? null, write)

// --- changing -------------------------------------------------------------------------------------

function show(changes: readonly { path: string; doc: SoundDocument | null }[]): void {
  soundFilesStore.setState((s) => {
    const files = { ...s.files }
    for (const { path, doc } of changes) {
      if (doc === null) delete files[path]
      else files[path] = { path, doc, error: null }
    }
    return { files }
  })
}

const listeners = new Set<(change: SoundChange, byHand: boolean) => void>()
/** Calls `fn` with every new change of a file: by hand here, or from outside (the AI, another program). Not with undo and redo. */
export function whenSoundsChange(fn: (change: SoundChange, byHand: boolean) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
const tell = (change: SoundChange, byHand: boolean): void => {
  for (const fn of listeners) fn(change, byHand)
}

function pushStep(label: string, changes: SoundChange[], chosen = false): void {
  const step: SoundStep = { label, changes, stamp: newEditStamp(), ...(chosen ? { chosen } : {}) }
  soundFilesStore.setState((s) => ({ past: [...s.past, step].slice(-MAX_HISTORY), future: [] }))
  if (!chosen) for (const change of changes) tell(change, true)
}

/** Holds the code of an instrument as it is on disk, so a step may change it. */
export function holdCode(path: string, text: string | null): void {
  const p = norm(path)
  sync(p).disk = text
  show([{ path: p, doc: text === null ? null : { text } }])
}

/** Changes files by hand: one undo step (none when nothing changed). `doc` null removes the file. */
export function commitSoundFiles(label: string, changes: readonly { path: string; doc: SoundDocument | null }[], options: { chosen?: boolean } = {}): boolean {
  if (gesture) endSoundGesture()
  const { files } = soundFilesStore.getState()
  const real = changes
    .map((c) => ({ path: norm(c.path), before: files[norm(c.path)]?.doc ?? null, after: c.doc }))
    .filter((c) => !same(c.before, c.after))
  if (!real.length) return false
  show(real.map((c) => ({ path: c.path, doc: c.after })))
  pushStep(label, real, options.chosen)
  for (const c of real) save(c.path, c.after)
  return true
}

/** Changes the sound book (one step), as part of a step with other files when given. */
export function changeSoundBook(label: string, change: (book: SoundBook) => SoundBook, others: readonly { path: string; doc: SoundDocument | null }[] = []): boolean {
  return commitSoundFiles(label, [{ path: SOUND_BOOK_FILE, doc: change(soundBook()) as unknown as SoundDocument }, ...others])
}

/** A drag starts in a file: its changes show at once and become one step when it ends. */
export function beginSoundGesture(path: string, label: string): boolean {
  if (gesture) endSoundGesture()
  const doc = soundDocument(path)
  if (!doc) return false
  gesture = { path: norm(path), base: doc, label, last: doc }
  soundFilesStore.setState({ gesture: gesture.path })
  return true
}

/** The drag's document so far, from where it began. */
export function updateSoundGesture(change: (base: SoundDocument) => SoundDocument): void {
  if (!gesture) return
  const next = change(gesture.base)
  if (same(next, gesture.last)) return
  gesture.last = next
  show([{ path: gesture.path, doc: next }])
}

export function endSoundGesture(): void {
  const g = gesture
  if (!g) return
  gesture = null
  soundFilesStore.setState({ gesture: null })
  if (!same(g.base, g.last)) {
    pushStep(g.label, [{ path: g.path, before: g.base, after: g.last }])
    save(g.path, g.last)
  }
  const f = sync(g.path)
  if (f.deferred) {
    f.deferred = false
    void soundFileChanged(g.path)
  }
}

// --- undo ----------------------------------------------------------------------------------------

function move(direction: 'undo' | 'redo'): void {
  if (gesture) endSoundGesture()
  const { past, future, files } = soundFilesStore.getState()
  const step = (direction === 'undo' ? past : future).at(-1)
  if (!step) return
  const moved = { ...step, stamp: nextHistoryStamp(step.stamp) }
  soundFilesStore.setState(direction === 'undo' ? { past: past.slice(0, -1), future: [...future, moved] } : { past: [...past, moved], future: future.slice(0, -1) })
  const out: { path: string; doc: SoundDocument | null }[] = []
  for (const c of step.changes) {
    const [from, to] = direction === 'undo' ? [c.after, c.before] : [c.before, c.after]
    const current = files[c.path]?.doc ?? null
    // Made or removed since by someone else: theirs stays.
    const next = same(current, from) ? to : current && from && to ? (revertChange(current, from, to) as SoundDocument) : current
    if (!same(next, current)) out.push({ path: c.path, doc: next })
  }
  show(out)
  for (const c of out) save(c.path, c.doc)
}

export const undoSounds = (): void => move('undo')
export const redoSounds = (): void => move('redo')

export const soundsHistory = {
  lastUndo: () => (gesture ? { label: gesture.label, stamp: Number.MAX_SAFE_INTEGER } : (soundFilesStore.getState().past.at(-1) ?? null)),
  nextRedo: () => soundFilesStore.getState().future.at(-1) ?? null,
  undo: undoSounds,
  redo: redoSounds,
}
addWorldHistory('sounds', soundsHistory)

// --- changes from outside ------------------------------------------------------------------------

/** A sound file changed on disk (the AI, another program): taken as it is. Our own writes are skipped. */
export async function soundFileChanged(path: string): Promise<void> {
  const p = norm(path)
  if (!io || !followsSoundFile(p)) return
  const f = sync(p)
  if (gesture?.path === p) {
    f.deferred = true
    return
  }
  const mine = session
  const current = (): boolean => mine === session && syncs.get(p) === f
  if (f.writing) await f.writing
  if (!current()) return
  const text = await io.read(p).catch(() => null)
  if (!current() || f.writing) return
  if (f.failure) {
    // The local edit is kept for a guarded retry, unless the disk has it now.
    if (text !== null && text === f.failure.text) {
      f.disk = text
      delete f.failure
      soundFilesStore.setState({ saveError: saveMessage(syncs) })
    }
    return
  }
  const doc = soundFilesStore.getState().files[p]?.doc ?? null
  if (text !== null && ((doc && text === serialize(p, doc)) || f.echoes.includes(text))) {
    f.disk = text
    return
  }
  if ((gesture as { path: string } | null)?.path === p) {
    f.deferred = true
    return
  }
  f.disk = text
  if (text === null) {
    if (doc || soundFilesStore.getState().files[p]) show([{ path: p, doc: null }])
    tell({ path: p, before: doc, after: null }, false)
    return
  }
  const r = parse(p, text)
  if (r.ok) {
    show([{ path: p, doc: r.doc }])
    if (!same(doc, r.doc)) tell({ path: p, before: doc, after: r.doc }, false)
  }
  // A broken write: the last good document stays, and is not written over it.
  else soundFilesStore.setState((s) => ({ files: { ...s.files, [p]: { path: p, doc, error: r.error } } }))
}
