/**
 * Live numbers in the editor: the values written in the project's code
 * (shared/live-numbers/format.ts) as hand controls, in the inspector, the
 * code view and the Tuning panel.
 *
 * - Scans: per code file, read from the main process (`live:scan`) when a view
 *   needs them and again whenever the file changes on disk.
 * - A drag (or a typed value) changes the running game at once
 *   (`set-live-value`, only when the game runs this file's code as it is on
 *   disk), and when it ends the literal is written into the file
 *   (`live:write`): an editor write, one undo step in the world's Ctrl+Z
 *   (undo writes the old value back and gives it to the game).
 * - The rebuild that follows a write changes only values the game already
 *   has, so the play controller keeps the game running (`liveValuesOnly`).
 * - The game says how it reads a changed value (`live-value-applied`): as it
 *   plays, or only when things start; the row then offers to start the
 *   behavior again, or the game.
 * - What the user changed is kept (`liveChangesSince`) for the note Claude
 *   gets with the next message (store/hand-edits.ts).
 */
import { create } from 'zustand'
import {
  fitsKind,
  formatNumber,
  runtimeValue,
  sameLiveValue,
  widenRange,
  type LiveNumber,
  type LiveScan,
  type LiveValue,
  type LiveWriteResult,
} from '@shared/live-numbers/format'
import { wordsPattern } from '@shared/live-numbers/words'
import type { HostMessage, LiveReadsKind } from '@shared/play'
import type { LiveBuildInfo } from '@shared/live-numbers/format'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { newEditStamp, nextHistoryStamp } from '@/store/history-stamp'
import { addWorldHistory, worldUndoTarget } from '@/terrain/store'
import { DEV_HOOKS } from '@/lib/dev-hooks'

const MAX_HISTORY = 200
const MAX_CHANGES = 300
const RELOAD_DELAY_MS = 120

export interface LiveStep {
  label: string
  file: string
  anchor: string
  kind: LiveNumber['kind']
  name: string
  section: string
  line: number
  before: LiveValue
  after: LiveValue
  /** When the step last moved, on the clock the world's histories share. */
  stamp: number
}

/** How the running game reads a value it was given (this run). */
export interface LiveNote {
  reads: LiveReadsKind
  /** Behaviors its file defines (what "Start it again" restarts). */
  behaviors: string[]
}

/** A value the user changed by hand (told to Claude with the next message). */
export interface LiveChange {
  at: number
  id: string
  file: string
  line: number
  label: string
  from: string
  to: string
}

/** The running game's copy of the code (Play only). */
interface LiveSession {
  /** sha1 of each file as the running bundle has it. */
  files: Record<string, string>
  /** Hashes of files the editor wrote since, that changed only values the game has (same code otherwise). */
  compatible: Record<string, string[]>
}

export interface LiveNumbersState {
  /** Scans by project file (null: not a code file, or it could not be read). */
  scans: Record<string, LiveScan | null>
  /** Values shown while a drag goes on or a write is under way, by id. */
  pending: Record<string, LiveValue>
  /** How the game reads values changed this run, by id. */
  notes: Record<string, LiveNote>
  /** Ranges widened by typed values (this session), by id. */
  ranges: Record<string, { min: number; max: number }>
  session: LiveSession | null
  past: LiveStep[]
  future: LiveStep[]
}

export const useLiveNumbers = create<LiveNumbersState>(() => ({ scans: {}, pending: {}, notes: {}, ranges: {}, session: null, past: [], future: [] }))
export const liveNumbersStore = useLiveNumbers

// --- the game -------------------------------------------------------------------------------------

interface GameLink {
  post(message: HostMessage): boolean
  restartGame(): void
}

let link: GameLink | null = null
/** Values given to the running game this run (as the game reads them), by id. */
let sent = new Map<string, LiveValue>()
/** What words (and colors of the CSS) changed this run say on the screen now, by id (else: what the file says). */
let said = new Map<string, string>()

/** The play controller connects the running game (null: none). */
export function connectLiveGame(next: GameLink | null): void {
  link = next
}

/** A game started (its bundle's live numbers) or stopped (null). */
export function setLiveSession(info: LiveBuildInfo | null): void {
  sent = new Map()
  said = new Map()
  useLiveNumbers.setState({ session: info ? { files: { ...info.files }, compatible: {} } : null, notes: {} })
}

/**
 * Whether a new build differs from the running one only in values the game
 * already has (the editor wrote them): then the game keeps running.
 */
export function liveValuesOnly(running: LiveBuildInfo | null | undefined, next: LiveBuildInfo | null | undefined): boolean {
  if (!running || !next || running.shape !== next.shape) return false
  let changed = false
  for (const [id, value] of Object.entries(next.values)) {
    if (sameLiveValue(running.values[id], value)) continue
    const given = sent.get(id)
    if (given === undefined || !sameLiveValue(given, value)) return false
    changed = true
  }
  return changed || Object.keys(next.files).some((f) => next.files[f] !== running.files[f])
}

/**
 * The running game now has this build's code (it only changed values it already had). A build may be
 * a step behind what was written meanwhile: files the game already had the later values of stay known,
 * or a change right after another would not reach the game.
 */
export function adoptLiveBuild(info: LiveBuildInfo): void {
  useLiveNumbers.setState((s) => {
    if (!s.session) return {}
    const compatible: Record<string, string[]> = {}
    for (const [file, hashes] of Object.entries(s.session.compatible)) {
      const same = [s.session.files[file]!, ...hashes]
      if (same.includes(info.files[file]!)) compatible[file] = same.slice(-50)
    }
    return { session: { files: { ...info.files }, compatible } }
  })
}

export type GameState = 'running' | 'stale' | 'absent' | 'stopped'

/** Whether the running game has this file's code as the editor sees it. */
export function gameStateOf(session: LiveSession | null, file: string, hash: string | undefined): GameState {
  if (!session || !link) return 'stopped'
  const built = session.files[file]
  if (built === undefined) return 'absent'
  if (hash === undefined) return 'stale'
  return built === hash || session.compatible[file]?.includes(hash) ? 'running' : 'stale'
}

function sendToGame(n: LiveNumber, value: LiveValue, report: boolean): GameState {
  const state = useLiveNumbers.getState()
  const scan = state.scans[n.file]
  const game = gameStateOf(state.session, n.file, scan?.hash)
  if (game !== 'running') return game
  const v = runtimeValue(n, value)
  const before = said.get(n.id) ?? n.value
  const shown = n.css && before !== value ? { from: String(before), to: String(value), css: n.css } : n.words && before !== value ? { from: wordsPattern({ holes: n.holes }, String(before)), to: wordsPattern({ holes: n.holes }, String(value)) } : null
  if (!link?.post({ type: 'set-live-value', id: n.id, value: v, ...(report ? { report: true } : {}), ...(shown ? { shown } : {}) })) return 'stopped'
  sent.set(n.id, v)
  if (n.words || n.css) said.set(n.id, String(value))
  return 'running'
}

/** Whether a value in the code was changed by hand since that moment (history-stamp.ts). */
export const liveChangedSince = (state: Pick<LiveNumbersState, 'past'>, since: number): boolean => state.past.some((s) => s.stamp > since)

/** Shows the game the values changed since that moment as they were then, or as they are now (Compare); nothing is written. */
export function showLiveOf(when: 'before' | 'now', since: number): void {
  const first = new Map<string, LiveValue>()
  for (const step of useLiveNumbers.getState().past) {
    const id = `${step.file}#${step.anchor}`
    if (step.stamp > since && !first.has(id)) first.set(id, step.before)
  }
  for (const [id, before] of first) {
    const n = liveNumberById(id)
    if (n) sendToGame(n, when === 'before' ? before : n.value, false)
  }
}

/** Words set on an object changed: what the running game shows of them now says the new ones. False: no game runs. */
export function swapWordsOnScreen(from: string, to: string): boolean {
  return link?.post({ type: 'swap-words', from, to }) ?? false
}

/** The game said how it reads a value. */
export function noteLiveReads(id: string, reads: LiveReadsKind, behaviors: string[]): void {
  useLiveNumbers.setState((s) => ({ notes: { ...s.notes, [id]: { reads, behaviors } } }))
}

/** Starts these behaviors again on every object (a value their setup read changed). */
export function restartBehaviorsFor(names: readonly string[]): void {
  if (!names.length || !link) return
  link.post({ type: 'restart-behaviors', names: [...names] })
  // Its values are read again as it starts: nothing more to say about them.
  useLiveNumbers.setState((s) => {
    const notes = { ...s.notes }
    for (const [id, note] of Object.entries(notes)) if (note.reads === 'start' && note.behaviors.some((b) => names.includes(b))) delete notes[id]
    return { notes }
  })
}

export function restartGameForLive(): void {
  link?.restartGame()
}

/** The game started behaviors again. */
export function noteBehaviorsRestarted(names: readonly string[], restarted: number, failed: number): void {
  const what = names.length === 1 ? names[0] : `${names.length} behaviors`
  if (failed > 0) toast.warning(`${what} could not start again on ${failed} object${failed === 1 ? '' : 's'}`, { description: 'Restart the game to see the change there.' })
  else if (restarted > 0) toast.success(`${what} started again`, { description: `On ${restarted} object${restarted === 1 ? '' : 's'}, with the new value.`, duration: 2200 })
  else toast.info(`Nothing uses ${what} right now`, { description: 'The new value is used when it starts.' })
}

// --- scans ----------------------------------------------------------------------------------------

const loads = new Map<string, Promise<LiveScan | null>>()

/**
 * A file's new scan. A number keeps the slider range it was first shown with (this session), so the
 * scale does not jump when a value written back makes a new one; values past an end widen it.
 */
function withScan(s: LiveNumbersState, file: string, scan: LiveScan | null): Partial<LiveNumbersState> {
  let ranges = s.ranges
  for (const n of scan?.numbers ?? []) {
    if (n.kind !== 'number' || n.min === undefined || n.max === undefined) continue
    const known = ranges[n.id]
    const next = known ? widenRange(known, n.value as number) : { min: n.min, max: n.max }
    if (known && next.min === known.min && next.max === known.max) continue
    if (ranges === s.ranges) ranges = { ...s.ranges }
    ranges[n.id] = next
  }
  return { scans: { ...s.scans, [file]: scan }, ...(ranges !== s.ranges ? { ranges } : {}) }
}
const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '')
export const isLiveCodeFile = (path: string) => /\.(?:[cm]?[jt]sx?)$/i.test(path) && !/\.d\.[cm]?ts$/i.test(path)

/** Reads a file's live numbers (again, with `force`). */
export function loadLiveScan(path: string, force = false): Promise<LiveScan | null> {
  const file = normalize(path)
  if (!isLiveCodeFile(file)) return Promise.resolve(null)
  const known = useLiveNumbers.getState().scans[file]
  if (!force && known !== undefined) return Promise.resolve(known)
  const running = loads.get(file)
  if (running && !force) return running
  const load = bridge
    .invoke('live:scan', file)
    .catch(() => null)
    .then((scan) => {
      if (loads.get(file) === load) loads.delete(file)
      useLiveNumbers.setState((s) => withScan(s, file, scan))
      return scan
    })
  loads.set(file, load)
  return load
}

/** A live number by file and anchor (null: not there; undefined: the file is not read yet). */
export function liveNumber(file: string, anchor: string): LiveNumber | null | undefined {
  const scan = useLiveNumbers.getState().scans[normalize(file)]
  if (scan === undefined) {
    void loadLiveScan(file)
    return undefined
  }
  return scan?.numbers.find((n) => n.anchor === anchor) ?? null
}

export function liveNumberById(id: string): LiveNumber | null {
  const at = id.indexOf('#')
  if (at <= 0) return null
  return liveNumber(id.slice(0, at), id.slice(at + 1)) ?? null
}

/** The value a control shows: the one being dragged or written, else the file's. */
export function shownValue(state: Pick<LiveNumbersState, 'pending'>, n: LiveNumber): LiveValue {
  return state.pending[n.id] ?? n.value
}

/** The slider range for a number, widened by values typed past its ends. */
export function rangeOf(state: Pick<LiveNumbersState, 'ranges'>, n: LiveNumber, value?: number): { min: number; max: number; step: number } {
  const base = state.ranges[n.id] ?? { min: n.min ?? 0, max: n.max ?? 10 }
  const range = typeof value === 'number' ? widenRange(base, value) : base
  return { ...range, step: n.step ?? 0.1 }
}

let followed: (() => void) | null = null

const reloads = new Map<string, ReturnType<typeof setTimeout>>()

/** A project file changed on disk (the AI or another program, or our own write): a code file shown is read again. */
export function liveFileChanged(event: { path: string; isDirectory?: boolean }): void {
  const file = normalize(event.path)
  if (event.isDirectory || !followed || useLiveNumbers.getState().scans[file] === undefined) return
  const t = reloads.get(file)
  if (t) clearTimeout(t)
  reloads.set(file, setTimeout(() => {
    reloads.delete(file)
    // Our own write under way brings the file's new scan with it, and knows that the game has it.
    const reload = () => void loadLiveScan(file, true)
    void (writing.get(file) ?? Promise.resolve()).then(reload, reload)
  }, RELOAD_DELAY_MS))
}

/** Starts following code files (the play controller passes on file changes: `liveFileChanged`). Returns a function that stops it. */
export function startLiveNumbers(): () => void {
  followed = () => {
    for (const t of reloads.values()) clearTimeout(t)
    reloads.clear()
  }
  if (DEV_HOOKS) {
    // Scripted checks (UI tests, shot.mjs): window.__foliage.live. window.__foliage is set up after the stores start (main.tsx).
    setTimeout(() => {
      const hooks = window as unknown as { __foliage?: Record<string, unknown> }
      if (hooks.__foliage) hooks.__foliage.live = Object.assign(useLiveNumbers, { worldUndo: () => worldUndoTarget().undo() })
    }, 0)
  }
  return () => {
    followed?.()
    followed = null
  }
}

/** Another project opened: nothing of the last one stays. */
export function resetLiveNumbers(): void {
  loads.clear()
  gesture = null
  changes = []
  sent = new Map()
  said = new Map()
  useLiveNumbers.setState({ scans: {}, pending: {}, notes: {}, ranges: {}, session: null, past: [], future: [] })
}

// --- changing values --------------------------------------------------------------------------------

let gesture: { id: string; base: LiveValue } | null = null
let changes: LiveChange[] = []

/** Shown value for a literal as code text, for the note to Claude ("7" → "9"). */
const codeText = (n: Pick<LiveNumber, 'kind'>, value: LiveValue) => (n.kind === 'number' && typeof value === 'number' ? formatNumber(value) : n.kind === 'text' ? JSON.stringify(value) : String(value))

function recordChange(n: LiveNumber, from: LiveValue, to: LiveValue, line: number): void {
  changes.push({ at: Date.now(), id: n.id, file: n.file, line, label: n.label, from: codeText(n, from), to: codeText(n, to) })
  if (changes.length > MAX_CHANGES) changes = changes.slice(-MAX_CHANGES)
}

/** What the user changed in code values since `since` (ms), oldest first. */
export function liveChangesSince(since: number): LiveChange[] {
  return changes.filter((c) => c.at >= since)
}

function setPending(id: string, value: LiveValue | undefined): void {
  useLiveNumbers.setState((s) => {
    const pending = { ...s.pending }
    if (value === undefined) delete pending[id]
    else pending[id] = value
    return { pending }
  })
}

/** A drag starts on a value. */
export function beginLive(n: LiveNumber): void {
  if (gesture?.id === n.id) return
  if (gesture) endLive()
  gesture = { id: n.id, base: shownValue(useLiveNumbers.getState(), n) }
}

/** The drag moved: the game shows it at once (nothing is written yet). */
export function previewLive(n: LiveNumber, value: LiveValue): void {
  if (!fitsKind(n.kind, value)) return
  if (!gesture || gesture.id !== n.id) beginLive(n)
  setPending(n.id, value)
  sendToGame(n, value, false)
}

/** The drag ended: the value is written into the file (one undo step). */
export function endLive(): void {
  const g = gesture
  gesture = null
  if (!g) return
  const n = liveNumberById(g.id)
  const value = useLiveNumbers.getState().pending[g.id]
  if (!n || value === undefined) return
  if (sameLiveValue(value, g.base)) {
    setPending(g.id, undefined)
    return
  }
  void writeLive(n, value, { step: true })
}

/** A typed value, a switch, a picked color: written at once (one undo step). */
export function commitLive(n: LiveNumber, value: LiveValue): Promise<boolean> {
  if (gesture?.id === n.id) gesture = null
  if (!fitsKind(n.kind, value)) return Promise.resolve(false)
  if (typeof value === 'number') {
    // A value typed past the slider's ends widens it (this session).
    const range = rangeOf(useLiveNumbers.getState(), n)
    if (value < range.min || value > range.max) useLiveNumbers.setState((s) => ({ ranges: { ...s.ranges, [n.id]: widenRange(range, value) } }))
  }
  if (sameLiveValue(value, n.value)) {
    setPending(n.id, undefined)
    return Promise.resolve(true)
  }
  return writeLive(n, value, { step: true })
}

/** Esc during a drag: back to where it was, nothing written. */
export function cancelLive(): void {
  const g = gesture
  gesture = null
  if (!g) return
  const n = liveNumberById(g.id)
  setPending(g.id, undefined)
  if (n) sendToGame(n, g.base, false)
}

/**
 * Changes a value from a Tuning slider (its step is the slider's): the game
 * at once; the file too unless `live` (a drag frame). No undo step here.
 */
export function driveLive(n: LiveNumber, value: LiveValue, live: boolean): void {
  if (!fitsKind(n.kind, value)) return
  if (live) {
    setPending(n.id, value)
    sendToGame(n, value, false)
    return
  }
  if (sameLiveValue(value, n.value)) {
    setPending(n.id, undefined)
    sendToGame(n, value, true)
    return
  }
  void writeLive(n, value, { step: false })
}

/** Writes are made one after another per value, each from the file as it is then. */
const writing = new Map<string, Promise<unknown>>()

async function writeLive(n: LiveNumber, value: LiveValue, options: { step: boolean; undo?: LiveStep; expect?: LiveValue }): Promise<boolean> {
  setPending(n.id, value)
  sendToGame(n, value, true)
  const previous = writing.get(n.file) ?? Promise.resolve()
  const run = async (): Promise<boolean> => {
    // The file as it is now (an earlier write may have changed it).
    const current = liveNumberById(n.id) ?? n
    const expect = options.expect ?? current.value
    const hashBefore = useLiveNumbers.getState().scans[n.file]?.hash
    let result: LiveWriteResult
    try {
      result = await bridge.invoke('live:write', { file: n.file, anchor: current.anchor, kind: n.kind, expect, value, label: current.label, section: current.section })
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
    if (result.scan) {
      const scan = result.scan
      useLiveNumbers.setState((s) => withScan(s, n.file, scan))
    }
    if (useLiveNumbers.getState().pending[n.id] !== undefined && sameLiveValue(useLiveNumbers.getState().pending[n.id], value)) setPending(n.id, undefined)
    if (!result.ok) {
      toast.error(`“${n.label}” was not changed`, { description: result.error })
      // The game goes back to what the file has.
      const back = liveNumberById(n.id) ?? current
      sendToGame(back, back.value, false)
      return false
    }
    // The game's copy of the file differs from it only in this value now.
    if (hashBefore && result.scan) {
      const hashAfter = result.scan.hash
      useLiveNumbers.setState((s) => {
        if (!s.session) return {}
        const built = s.session.files[n.file]
        const known = s.session.compatible[n.file] ?? []
        if (built !== hashBefore && !known.includes(hashBefore)) return {}
        return { session: { ...s.session, compatible: { ...s.session.compatible, [n.file]: [...known, hashAfter].slice(-50) } } }
      })
    }
    recordChange(result.number, expect, value, result.number.line)
    if (options.step) {
      const step: LiveStep = {
        label: `Change ${result.number.label}`,
        file: n.file,
        anchor: result.number.anchor,
        kind: n.kind,
        name: result.number.label,
        section: result.number.section,
        line: result.number.line,
        before: expect,
        after: value,
        stamp: newEditStamp(false),
      }
      useLiveNumbers.setState((s) => ({ past: [...s.past, step].slice(-MAX_HISTORY), future: [] }))
    }
    return true
  }
  const next = previous.then(run, run)
  writing.set(n.file, next)
  void next.finally(() => {
    if (writing.get(n.file) === next) writing.delete(n.file)
  })
  return next
}

/** Resolves once writes under way are done (tests, Play starting). */
export async function flushLiveWrites(): Promise<void> {
  await Promise.all([...writing.values()].map((p) => p.catch(() => undefined)))
}

// --- undo --------------------------------------------------------------------------------------------

/** Steps of this history, for telling them apart from other documents' (store/hand-edits.ts). */
export function isLiveStep(entry: object): boolean {
  const { past, future } = useLiveNumbers.getState()
  return past.includes(entry as LiveStep) || future.includes(entry as LiveStep)
}

function move(direction: 'undo' | 'redo'): void {
  if (gesture) endLive()
  const { past, future } = useLiveNumbers.getState()
  const from = direction === 'undo' ? past : future
  const step = from.at(-1)
  if (!step) return
  const moved = { ...step, stamp: nextHistoryStamp(step.stamp) }
  if (direction === 'undo') useLiveNumbers.setState({ past: past.slice(0, -1), future: [...future, moved] })
  else useLiveNumbers.setState({ past: [...past, moved], future: future.slice(0, -1) })
  const target = direction === 'undo' ? step.before : step.after
  const expect = direction === 'undo' ? step.after : step.before
  const scan = useLiveNumbers.getState().scans[step.file]
  const n = scan?.numbers.find((x) => x.anchor === step.anchor) ?? {
    // The file was not read since (another project view): enough to find it again.
    id: `${step.file}#${step.anchor}`, file: step.file, anchor: step.anchor, kind: step.kind, value: expect, raw: '', label: step.name,
    context: '', line: step.line, column: 0, endColumn: 0, start: 0, end: 0, minor: false, section: step.section, reads: 'inline' as const,
  }
  void writeLive(n, target, { step: false, expect }).then((ok) => {
    if (ok) return
    // It could not be undone (the code changed): the step is dropped, nothing else moves.
    useLiveNumbers.setState((s) => ({ past: s.past.filter((x) => x.stamp !== moved.stamp), future: s.future.filter((x) => x.stamp !== moved.stamp) }))
  })
}

export function undoLive(): void {
  move('undo')
}

export function redoLive(): void {
  move('redo')
}

addWorldHistory('live-numbers', {
  lastUndo: () => (gesture ? { label: 'Change a value', stamp: Number.MAX_SAFE_INTEGER } : (useLiveNumbers.getState().past.at(-1) ?? null)),
  nextRedo: () => useLiveNumbers.getState().future.at(-1) ?? null,
  undo: undoLive,
  redo: redoLive,
})
