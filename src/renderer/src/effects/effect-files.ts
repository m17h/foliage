/**
 * Effect files edited in the editor: the inspector's Particles section by
 * hand, the AI's `view_effect` `set` (effect-handlers.ts). One place reads,
 * changes and saves them:
 *
 *   - every change is a step in the world's Ctrl+Z (terrain/store.ts
 *     `pushWorldStep`, stamped for the AI when an AI call makes it), undone
 *     field by field on the file as it is then, so a change the AI made
 *     meanwhile stays;
 *   - while a slider moves, the editor's effects take the new settings at
 *     once (EffectAssets.put) and the file is saved a few times a second, so a
 *     running game follows too; the undo step is made when it is let go;
 *   - the fields the user sets by hand are marked in the file's own `hand`
 *     record (shared/effects/edit.ts `markHand`), so the AI's later changes
 *     keep them after a restart too (`mergeEffect`), and a whole-file write
 *     that drops them is answered with a warning (shared/file-check.ts).
 *
 * A built-in cannot change: the first change makes the project's own copy
 * for the objects being edited (`ownCopy`), one undo step of its own. A copy
 * (and "Start from…") is put in the project's effect style (effect-style.ts).
 */
import { useEffect } from 'react'
import { create } from 'zustand'
import { stringifyPretty } from '@shared/scene'
import { isBuiltinEffect, validateEffect, type EffectDoc } from '@shared/effects/format'
import { builtinEffect, builtinEffectSource } from '@shared/effects/library'
import {
  applyOps,
  copyEffectRaw,
  fieldKey,
  freeEffectPathIn,
  handValues,
  inverseOps,
  markHand,
  mergeEffect,
  pruneHand,
  sameValue,
  unmarkedFields,
  unmarkHand,
  type EffectRaw,
  type FieldOp,
  type FieldTarget,
  type TunedValue,
} from '@shared/effects/edit'
import type { FileNode } from '@shared/project'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { isAiEdit } from '@/store/ai-edits'
import { pushWorldStep } from '@/terrain/store'
import { getViewportHandle } from '@/viewport/handle'
import { inProjectStyle } from './effect-style'

export const EFFECTS_FOLDER = 'effects'
/** Saves at most this often while a slider moves (ms): a running game follows the drag. */
const LIVE_SAVE_MS = 120

export interface EffectFileState {
  /** The file's JSON as written (null while loading or when unreadable). */
  raw: EffectRaw | null
  /** The effect with every default filled in. */
  doc: EffectDoc | null
  /** What is wrong with the file, in the format's words. */
  error: string | null
  loading: boolean
}

interface EffectFilesState {
  files: Record<string, EffectFileState>
}

export const useEffectFiles = create<EffectFilesState>(() => ({ files: {} }))
export const effectFilesStore = useEffectFiles

const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '')

/** Texts the editor saved, whose watcher echo may still come back. */
const echoes = new Map<string, string[]>()
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>()
const pendingTexts = new Map<string, string>()
/** The last write of each file still on its way to the disk. */
const writing = new Map<string, Promise<void>>()
/** Files whose change on disk was read while the editor's own newer write was on its way. */
const staleReads = new Set<string>()

let started = false
let projectPath: string | null = null

function start(): void {
  if (started) return
  started = true
  projectPath = projectStore.getState().project?.path ?? null
  projectStore.subscribe((state) => {
    const next = state.project?.path ?? null
    if (next === projectPath) return
    projectPath = next
    reset()
  })
  if (typeof window !== 'undefined' && (window as { bridge?: unknown }).bridge) {
    bridge.on('project:fileChanged', (event) => {
      if (event.isDirectory) return
      const path = normalize(event.path)
      if (!useEffectFiles.getState().files[path]) return
      void reload(path)
    })
  }
}

/** Forgets every file (another project opened; tests). */
export function reset(): void {
  for (const timer of saveTimers.values()) clearTimeout(timer)
  saveTimers.clear()
  pendingTexts.clear()
  writing.clear()
  staleReads.clear()
  echoes.clear()
  useEffectFiles.setState({ files: {} })
}

function setFile(path: string, state: EffectFileState): void {
  useEffectFiles.setState((s) => ({ files: { ...s.files, [path]: state } }))
}

export function effectFile(path: string): EffectFileState | undefined {
  return useEffectFiles.getState().files[path]
}

function parse(text: string | null): EffectFileState {
  if (text === null) return { raw: null, doc: null, error: 'The file was not found.', loading: false }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { raw: null, doc: null, error: `It is not readable JSON: ${(error as Error).message}`, loading: false }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { raw: null, doc: null, error: 'It is not an effect.', loading: false }
  const checked = validateEffect(raw)
  return checked.ok ? { raw: raw as EffectRaw, doc: checked.doc, error: null, loading: false } : { raw: raw as EffectRaw, doc: null, error: checked.error, loading: false }
}

/** Starts reading a project effect file once (the hook below calls it). */
export function ensureEffectFile(path: string): void {
  start()
  if (isBuiltinEffect(path) || useEffectFiles.getState().files[path]) return
  setFile(path, { raw: null, doc: null, error: null, loading: true })
  void reload(path)
}

/** Reads the file again (it changed on disk); the echo of the editor's own save changes nothing. */
export async function reload(path: string): Promise<void> {
  const text = await readProjectText(path)
  const list = echoes.get(path)
  if (text !== null && list?.includes(text)) {
    // Our own save: drop the older ones. It stays known, as the watcher may tell of the same write twice.
    list.splice(0, list.indexOf(text))
    return
  }
  // A newer change of the editor is waiting or on its way to the disk: what was read is older than what
  // shows (it would undo a change just made). Read again once that write has landed.
  if (pendingTexts.has(path) || writing.has(path)) {
    staleReads.add(path)
    return
  }
  setFile(path, parse(text))
}

/** The effect file's state for a component (starts loading it). */
export function useEffectFile(path: string | null): EffectFileState | undefined {
  const state = useEffectFiles((s) => (path ? s.files[path] : undefined))
  useEffect(() => {
    if (path && !isBuiltinEffect(path)) ensureEffectFile(path)
  }, [path])
  return state
}

// --- saving ------------------------------------------------------------------------------------

const textOf = (raw: EffectRaw) => `${stringifyPretty(raw)}\n`

/** The editor's effects take the document now (no waiting for the save to land). */
function preview(path: string, doc: EffectDoc, text: string): void {
  const handle = getViewportHandle() as unknown as { sync?: { effects?: { assets?: { put?(path: string, doc: EffectDoc, text?: string): void } } } } | null
  handle?.sync?.effects?.assets?.put?.(path, doc, text)
}

function save(path: string, text: string, now: boolean): void {
  pendingTexts.set(path, text)
  const run = () => {
    saveTimers.delete(path)
    const latest = pendingTexts.get(path)
    if (latest === undefined) return
    pendingTexts.delete(path)
    const list = echoes.get(path) ?? []
    list.push(latest)
    echoes.set(path, list.slice(-12))
    const done = bridge.invoke('project:writeFile', path, latest).then((result) => {
      if (!result.ok) toast.error('The effect could not be saved', { description: result.error })
    }, () => undefined)
    writing.set(path, done)
    void done.then(() => {
      if (writing.get(path) !== done) return
      writing.delete(path)
      // A change on disk seen meanwhile: read it now (the editor's own write comes back as an echo).
      if (staleReads.has(path) && !pendingTexts.has(path)) {
        staleReads.delete(path)
        void reload(path)
      }
    })
  }
  if (now) {
    const timer = saveTimers.get(path)
    if (timer) clearTimeout(timer)
    run()
  } else if (!saveTimers.has(path)) saveTimers.set(path, setTimeout(run, LIVE_SAVE_MS))
}

/** Puts a new JSON in place: checked, shown, saved. False (and a message) when it is not a valid effect. */
function put(path: string, raw: EffectRaw, options: { now: boolean; quiet?: boolean }): boolean {
  const checked = validateEffect(raw)
  if (!checked.ok) {
    if (!options.quiet) toast.error('That change would break the effect', { description: checked.error })
    return false
  }
  const text = textOf(raw)
  setFile(path, { raw, doc: checked.doc, error: null, loading: false })
  preview(path, checked.doc, text)
  save(path, text, options.now)
  return true
}

/** Saves now whatever is waiting (before Play, closing); resolves when it is on disk. */
export async function flushEffectSaves(path?: string): Promise<void> {
  for (const p of [...pendingTexts.keys()]) if (!path || p === path) save(p, pendingTexts.get(p)!, true)
  await Promise.all(path ? [writing.get(path)] : [...writing.values()])
}

// --- hand-set values ---------------------------------------------------------------------------

/** The values the user set by hand in this file (its `hand` record; the AI's changes keep them). */
export function tunedValues(path: string): TunedValue[] {
  const raw = effectFile(path)?.raw
  return raw ? handValues(raw) : []
}

// --- changes -----------------------------------------------------------------------------------

/** Applies field changes to the file as it is now, marking (`mark`) or unmarking (`unmark`) fields as set by hand. */
function applyNow(path: string, ops: readonly FieldOp[], hand: { mark?: readonly FieldTarget[]; unmark?: readonly FieldTarget[] } = {}): void {
  const raw = effectFile(path)?.raw
  if (!raw) return
  put(path, unmarkHand(markHand(applyOps(raw, ops), hand.mark ?? []), hand.unmark ?? []), { now: true })
}

/**
 * The file after a change: the user's own changes mark what they set as set by hand (the AI's
 * are not marked). Returns the new JSON and the marks it added (an undo takes only those away).
 */
function withMarks(base: EffectRaw, ops: readonly FieldOp[]): { next: EffectRaw; marks: FieldTarget[] } {
  const next = applyOps(base, ops)
  if (isAiEdit()) return { next, marks: [] }
  const marks = unmarkedFields(next, ops)
  return { next: markHand(next, marks), marks }
}

/** Records a field change made from `before` (inverse ops) to `after` as one undo step; `marks`: the hand marks it added. */
function step(path: string, label: string, before: FieldOp[], after: FieldOp[], marks: FieldTarget[]): void {
  pushWorldStep(path, label, {
    undo: () => applyNow(path, before, { unmark: marks }),
    redo: () => applyNow(path, after, { mark: marks }),
  })
}

/** Changes fields of a project effect file as one undo step. False when nothing changed or it would not be valid. */
export function changeEffect(path: string, label: string, ops: readonly FieldOp[]): boolean {
  const raw = effectFile(path)?.raw
  if (!raw || ops.length === 0) return false
  if (sameValue(applyOps(raw, ops), raw)) return false
  const { next, marks } = withMarks(raw, ops)
  const before = inverseOps(raw, ops)
  if (!put(path, next, { now: true })) return false
  step(path, label, before, [...ops], marks)
  return true
}

/** Replaces the whole effect (start from a built-in, add or remove a part) as one undo step. */
export function replaceEffect(path: string, label: string, replacement: EffectRaw): boolean {
  const raw = effectFile(path)?.raw
  // A removed part's hand marks go with it.
  const next = raw ? pruneHand(raw, replacement, false) : replacement
  if (!raw || sameValue(raw, next)) return false
  if (!put(path, next, { now: true })) return false
  const before = raw
  pushWorldStep(path, label, { undo: () => void put(path, before, { now: true }), redo: () => void put(path, next, { now: true }) })
  return true
}

/** A continuous change of one field (slider, scrub, color drag, curve point): live while moving, one undo step at the end. */
export interface EffectGesture<V> {
  begin(): void
  live(value: V): void
  end(value: V): void
  commit(value: V): void
}

/**
 * `path()` names the file at the moment the gesture starts (a built-in becomes
 * the project's own copy there); `toOps` turns the control's value into field changes.
 */
export function effectGesture<V>(path: () => string | null, label: (value: V) => string, toOps: (value: V, raw: EffectRaw) => FieldOp[]): EffectGesture<V> {
  let active: { path: string; base: EffectRaw } | null = null
  const target = () => {
    const p = path()
    return p && effectFile(p)?.raw ? p : null
  }
  const gesture: EffectGesture<V> = {
    begin() {
      const p = target()
      const raw = p ? effectFile(p)?.raw : null
      active = p && raw ? { path: p, base: raw } : null
    },
    live(value) {
      if (!active) {
        gesture.commit(value)
        return
      }
      put(active.path, applyOps(active.base, toOps(value, active.base)), { now: false, quiet: true })
    },
    end(value) {
      if (!active) return
      const { path: p, base } = active
      active = null
      const ops = toOps(value, base)
      if (sameValue(applyOps(base, ops), base)) {
        put(p, base, { now: true, quiet: true })
        return
      }
      const { next, marks } = withMarks(base, ops)
      if (!put(p, next, { now: true })) {
        put(p, base, { now: true, quiet: true })
        return
      }
      step(p, label(value), inverseOps(base, ops), ops, marks)
    },
    commit(value) {
      const p = target()
      const raw = p ? effectFile(p)?.raw : null
      if (!p || !raw) return
      changeEffect(p, label(value), toOps(value, raw))
    },
  }
  return gesture
}

// --- built-ins and copies ------------------------------------------------------------------------

function allPaths(nodes: readonly FileNode[], out = new Set<string>()): Set<string> {
  for (const node of nodes) {
    out.add(normalize(node.path))
    if (node.children) allPaths(node.children, out)
  }
  return out
}

function takenPaths(): Set<string> {
  const taken = allPaths(projectStore.getState().files)
  for (const path of Object.keys(useEffectFiles.getState().files)) taken.add(path)
  return taken
}

/** These objects' effect components play `path` now (one undo step). */
export function pointObjectsAt(ids: readonly string[], path: string, label: string): void {
  pointAt(ids, path, label)
}

function pointAt(ids: readonly string[], path: string, label: string): void {
  sceneStore.getState().commit(label, (doc) => ({
    ...doc,
    entities: doc.entities.map((e) => (ids.includes(e.id) && e.components.effect ? { ...e, components: { ...e.components, effect: { ...e.components.effect, effect: path } } } : e)),
  }))
}

/** Writes a new effect file from `raw` under a free name in effects/ (shown at once, saved now). */
function newFile(raw: EffectRaw): string | null {
  const checked = validateEffect(raw)
  if (!checked.ok) return null
  const path = freeEffectPathIn(EFFECTS_FOLDER, String(raw.name ?? 'effect'), takenPaths())
  start()
  return put(path, raw, { now: true }) ? path : null
}

/** Writes a new effect file from `raw` and points `ids` at it as one undo step. */
function newFileFor(ids: readonly string[], raw: EffectRaw, label: string): string | null {
  const path = newFile(raw)
  if (path) pointAt(ids, path, label)
  return path
}

/**
 * The one way a built-in becomes the project's own: a copy named "My <name>" in effects/,
 * shown at once and saved now (`flushEffectSaves` waits for the disk). Returns its path; a
 * project effect is already the project's own and comes back as it is.
 */
export function copyBuiltin(ref: string): string | null {
  if (!isBuiltinEffect(ref)) return ref
  const id = ref.slice(8)
  const source = builtinEffectSource(id)
  if (!source) return null
  // In the project's effect style (its palette, its look): a new effect of this game.
  return newFile(inProjectStyle(copyEffectRaw(source, `My ${String(builtinEffect(id)?.name ?? id).toLowerCase()}`)))
}

/**
 * The project's own copy of a built-in for these objects ("Make my own from this…", and the
 * first change of a built-in, so a built-in can be tuned like any effect). Returns its path.
 */
export function ownCopy(ids: readonly string[], ref: string): string | null {
  if (!isBuiltinEffect(ref)) return ref
  const path = copyBuiltin(ref)
  if (path) pointAt(ids, path, `Make my own copy of ${builtinEffect(ref.slice(8))?.name ?? ref.slice(8)}`)
  return path
}

/** "Make a copy for this object": these objects get their own file, the others keep the shared one. */
export function copyForObjects(ids: readonly string[], path: string): string | null {
  const raw = effectFile(path)?.raw
  if (!raw) return null
  const name = `${String(raw.name ?? 'Effect')} copy`
  return newFileFor(ids, copyEffectRaw(raw, name), ids.length > 1 ? 'Give these objects their own effect' : 'Give this object its own effect')
}

/** "Start from…": the effect becomes a built-in's (keeping its own name), one undo step. */
export function startFrom(path: string, ref: string): boolean {
  const raw = effectFile(path)?.raw
  const source = isBuiltinEffect(ref) ? builtinEffectSource(ref.slice(8)) : null
  if (!raw || !source) return false
  const next = inProjectStyle(copyEffectRaw(source, String(raw.name ?? source.name ?? 'Effect')))
  return replaceEffect(path, `Start the effect from ${builtinEffect(ref.slice(8))?.name ?? ref}`, next)
}

// --- the AI's changes ----------------------------------------------------------------------------

/**
 * The AI's partial effect, merged into the file (see shared/effects/edit.ts
 * `mergeEffect`): one undo step, stamped as the AI's. Values the file's `hand`
 * record names stay unless `force` (which takes their marks away).
 */
export async function aiChangeEffect(path: string, patch: Record<string, unknown>, force: boolean): Promise<{ kept: TunedValue[]; changed: number; warnings: string[] }> {
  start()
  await flushEffectSaves(path)
  const text = await readProjectText(path)
  if (text === null) throw new Error(`Effect "${path}" was not found.`)
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new Error(`Effect "${path}" is not readable JSON (${(error as Error).message}); write the whole file instead.`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`Effect "${path}" is not an effect; write the whole file instead.`)
  const merged = mergeEffect(raw as EffectRaw, patch, { force })
  if (!merged.ok) throw new Error(`Nothing was changed: ${merged.error}`)
  if (merged.changed > 0) {
    const before = raw as EffectRaw
    const after = merged.raw
    put(path, after, { now: true })
    pushWorldStep(path, 'Change the effect', { undo: () => void put(path, before, { now: true }), redo: () => void put(path, after, { now: true }) })
    await flushEffectSaves(path)
  }
  return { kept: merged.kept, changed: merged.changed, warnings: merged.warnings }
}

/** For tests: the fields the file marks as set by hand, by key. */
export function _tunedKeys(path: string): string[] {
  return tunedValues(path).map((t) => fieldKey(t.target))
}

/** Field target helper for the effect itself. */
export const effectField = (...path: string[]): FieldTarget => ({ emitter: null, path })
