/**
 * What the user changed by hand since their last message in a conversation,
 * told to Claude with the next one (`AgentEditorContext.handEdits`), so a
 * follow-up turn keeps what the user tuned instead of putting it back.
 *
 * The scene is followed change by change (each new document against the one
 * before): a change is the user's unless it is a step stamped for an AI call
 * (history-stamp.ts), a change made while an AI call runs (ai-edits.ts; the
 * user's drags and undos always count as theirs), or a file brought in from
 * disk ("External change": another program, or "Undo Claude's changes",
 * which Claude is told about separately). Per object and setting it keeps the
 * value before the user first touched it and the value they left, so a value
 * set back is no change, and one put back since (a restore) is dropped.
 *
 * Other documents (tile maps, terrain, pixel art, characters, plan boards,
 * controls) are told coarsely, by the labels of the user's new undo steps;
 * sliders with their values; values in the code changed by hand (Live
 * numbers, also through a Tuning slider) by name, file:line and value.
 *
 * A conversation's window opens when a message is sent and is read (and
 * opened again) when the next one is; the first message of a conversation
 * has nothing to tell. The summary is capped (`MAX_LINES`).
 */
import type { Entity, SceneDoc } from '@shared/scene'
import { SLIDERS_FILE, type SlidersDoc } from '@shared/sliders/format'
import { slidersStore } from '@/sliders/store'
import { gameDataStore } from '@/game-data/store'
import { soundLines } from '@/sounds-page/hand-lines'
import { followsSoundFile, soundFilesStore } from '@/sounds-page/store'
import { takeAnswers } from '@/sounds-page/versions'
import { isGameDataPath, rowTitle, type DataTable } from '@shared/game-data/format'
import { isLiveStep, liveChangesSince } from '@/live-numbers/store'
import { pauseEditStore } from '@/play/edit/store'
import { snapBackLines } from '@/play/edit/snap-backs'
import { isAiEdit } from './ai-edits'
import { isAiStamp } from './history-stamp'
import { sceneStore, type SceneState } from './scene'
import { editorSteps } from './turn-edits'
import { openedWayLines } from './way-outs'

/** Lines told at most (the last says how many more there were). */
export const MAX_LINES = 25
/** Characters per line at most. */
export const MAX_LINE = 300
/** Changes listed per object at most. */
const MAX_PARTS = 6

/** A setting's value before the user first changed it, and the value they left. */
interface Change {
  from: unknown
  to: unknown
}

interface ObjectChanges {
  name: string
  /** By setting key (see `keyOf`). */
  keys: Map<string, Change>
  /** Changed while the game was paused to be changed (BUILD-PLAN 4g): told "(in the paused game)". */
  paused?: boolean
}

interface Window {
  /** By scene path, then object id ('' is the scene's own settings). */
  scenes: Map<string, Map<string, ObjectChanges>>
  /** History steps of other documents already there when the window opened. */
  seen: WeakSet<object>
  /** When it opened (ms): ways out of the play area the user's edits opened since are told (store/way-outs.ts). */
  since: number
}

const windows = new Map<string, Window>()

// --- keys --------------------------------------------------------------------

/** `v` a value, `p` whether it is there; the path into the entity (or the scene). */
const SEP = '\u0001'
const keyOf = (kind: 'v' | 'p', ...path: string[]) => `${kind}${path.join(SEP)}`
const EXISTS = 'exists'

function read(target: unknown, key: string): unknown {
  let value: unknown = target
  for (const part of key.slice(1).split(SEP)) {
    if (!value || typeof value !== 'object') return undefined
    value = (value as Record<string, unknown>)[part]
  }
  return key[0] === 'p' ? value !== undefined : value
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a as object)
  const kb = Object.keys(b as object)
  if (ka.length !== kb.length) return false
  return ka.every((k) => equal((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

/** The settings that differ between two versions of an object (by key). */
function entityKeys(before: Entity, after: Entity, out: (key: string) => void): void {
  for (const field of ['name', 'enabled', 'parent', 'layer'] as const) if (before[field] !== after[field]) out(keyOf('v', field))
  if (before.transform !== after.transform) {
    for (const field of ['position', 'rotation', 'scale'] as const) if (before.transform?.[field] !== after.transform?.[field]) out(keyOf('v', 'transform', field))
  }
  const bc = (before.components ?? {}) as Record<string, unknown>
  const ac = (after.components ?? {}) as Record<string, unknown>
  if (bc === ac) return
  for (const comp of new Set([...Object.keys(bc), ...Object.keys(ac)])) {
    const b = bc[comp]
    const a = ac[comp]
    if (b === a) continue
    if (comp === 'locked') out(keyOf('v', 'components', comp))
    else if (b === undefined || a === undefined) out(keyOf('p', 'components', comp))
    else if (comp === 'behaviors' && isObject(b) && isObject(a)) {
      for (const name of new Set([...Object.keys(b), ...Object.keys(a)])) {
        const bp = b[name]
        const ap = a[name]
        if (bp === ap) continue
        if (bp === undefined || ap === undefined || !isObject(bp) || !isObject(ap)) out(keyOf('p', 'components', comp, name))
        else for (const param of new Set([...Object.keys(bp), ...Object.keys(ap)])) if (bp[param] !== ap[param]) out(keyOf('v', 'components', comp, name, param))
      }
    } else if (isObject(b) && isObject(a)) {
      for (const field of new Set([...Object.keys(b), ...Object.keys(a)])) if (b[field] !== a[field]) out(keyOf('v', 'components', comp, field))
    } else out(keyOf('v', 'components', comp))
  }
}

/** The scene's own settings that differ (environment, gravity, 2D layers...). */
function sceneKeys(before: SceneDoc, after: SceneDoc, out: (key: string) => void): void {
  for (const field of ['name', 'mode', 'gravity', 'sort2d', 'layers'] as const) if (before[field] !== after[field]) out(keyOf('v', field))
  if (before.environment === after.environment) return
  const b = (before.environment ?? {}) as Record<string, unknown>
  const a = (after.environment ?? {}) as Record<string, unknown>
  for (const field of new Set([...Object.keys(b), ...Object.keys(a)])) if (b[field] !== a[field]) out(keyOf('v', 'environment', field))
}

interface Noted { id: string; name: string; key: string; from: unknown; to: unknown }

/** Every setting that changed from `before` to `after`. */
function sceneChanges(before: SceneDoc, after: SceneDoc): Noted[] {
  const out: Noted[] = []
  if (before.entities !== after.entities) {
    const old = new Map(before.entities.map((e) => [e.id, e]))
    const still = new Set<string>()
    for (const entity of after.entities) {
      still.add(entity.id)
      const was = old.get(entity.id)
      if (was === entity) continue
      if (!was) out.push({ id: entity.id, name: entity.name, key: EXISTS, from: false, to: true })
      else entityKeys(was, entity, (key) => out.push({ id: entity.id, name: entity.name, key, from: read(was, key), to: read(entity, key) }))
    }
    for (const entity of before.entities) if (!still.has(entity.id)) out.push({ id: entity.id, name: entity.name, key: EXISTS, from: true, to: false })
  }
  sceneKeys(before, after, (key) => out.push({ id: '', name: 'Scene settings', key, from: read(before, key), to: read(after, key) }))
  return out
}

function note(window: Window, path: string, changes: readonly Noted[], paused = false): void {
  let scene = window.scenes.get(path)
  if (!scene) window.scenes.set(path, (scene = new Map()))
  for (const c of changes) {
    let object = scene.get(c.id)
    if (!object) scene.set(c.id, (object = { name: c.name, keys: new Map() }))
    object.name = c.name
    if (paused) object.paused = true
    const known = object.keys.get(c.key)
    if (known) known.to = c.to
    else object.keys.set(c.key, { from: c.from, to: c.to })
  }
}

// --- following the scene -----------------------------------------------------

/** Whether the change from `prev` to `next` is the user's (null: not an edit at all, a scene loaded). */
export function userChange(next: SceneState, prev: SceneState): boolean | null {
  if (next.doc === prev.doc || !next.doc || !prev.doc || next.path !== prev.path) return null
  // A scene (re)loaded: its history starts over.
  if (next.past !== prev.past && next.past.length === 0 && next.future.length === 0) return null
  const top = next.past.at(-1)
  if (top && top !== prev.past.at(-1) && top.id === top.stamp && next.future.length === 0) {
    // A new step (an undone or redone one keeps its id under a new stamp).
    if (top.label === 'External change') return false
    return !isAiStamp(top.stamp)
  }
  // Live updates of a drag are the user's; anything else (undo, redo) is whoever is acting now.
  if (prev.gestureBase && next.gestureBase) return true
  return !isAiEdit()
}

function followScene(next: SceneState, prev: SceneState): void {
  if (!windows.size) return
  const user = userChange(next, prev)
  if (!user) return
  const changes = sceneChanges(prev.doc!, next.doc!)
  if (!changes.length) return
  const paused = pauseEditStore.getState().editing
  for (const window of windows.values()) note(window, next.path!, changes, paused)
}

// --- describing --------------------------------------------------------------

const round = (n: number) => {
  const r = Math.round(n * 100) / 100
  return Object.is(r, -0) ? 0 : r
}

/** A value as told (null: too large to show). */
function show(value: unknown, missing = 'none'): string | null {
  if (value === undefined || value === null) return missing
  if (typeof value === 'number') return String(round(value))
  if (typeof value === 'boolean') return String(value)
  if (typeof value === 'string') return value.length <= 40 ? JSON.stringify(value) : null
  if (Array.isArray(value) && value.length <= 4 && value.every((v) => typeof v === 'number')) return `[${value.map((v) => round(v as number)).join(', ')}]`
  return null
}

function fromTo(what: string, change: Change, missing?: string): string {
  const from = show(change.from, missing)
  const to = show(change.to, missing)
  return from !== null && to !== null ? `${what} ${from} → ${to}` : `${what} changed`
}

function describe(key: string, change: Change, nameOf: (id: string) => string): string {
  const path = key.slice(1).split(SEP)
  const presence = key[0] === 'p'
  const [head, second, third, fourth] = path
  if (head === 'name') return `renamed ${show(change.from) ?? '…'} → ${show(change.to) ?? '…'}`
  if (head === 'enabled') return change.to === false ? 'turned off' : 'turned on'
  if (head === 'parent') return typeof change.to === 'string' ? `moved under ${nameOf(change.to)}` : 'moved to the top level'
  if (head === 'layer') return fromTo('layer', change, 'default')
  if (head === 'transform') {
    const verb = second === 'position' ? 'moved to' : second === 'rotation' ? 'rotated to' : 'resized to'
    return show(change.to) ? `${verb} ${show(change.to)}` : `${verb} changed`
  }
  if (head === 'components') {
    if (second === 'locked') return change.to === true ? 'locked' : 'unlocked'
    if (second === 'behaviors' && third !== undefined) {
      if (presence) return `${change.to ? 'added' : 'removed'} behavior ${third}`
      return fromTo(`${third}.${fourth}`, change, 'default')
    }
    if (presence) return `${change.to ? 'added' : 'removed'} ${second}`
    return third === undefined ? `${second} changed` : fromTo(`${second}.${third}`, change)
  }
  // The scene's own settings.
  if (head === 'environment') return fromTo(second ?? 'environment', change)
  if (head === 'layers') return '2D layers changed'
  return fromTo(head ?? '', change)
}

const clip = (line: string) => (line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line)

/** One line per object the user changed (and for the scene's own settings). */
function sceneLines(path: string, objects: Map<string, ObjectChanges>): string[] {
  const state = sceneStore.getState()
  // The open scene: changes put back since (a restore, an undo) are no longer told.
  const now = state.path === path ? state.doc : null
  const byId = now ? new Map(now.entities.map((e) => [e.id, e])) : null
  const nameOf = (id: string) => byId?.get(id)?.name ?? id
  const where = now || !path ? '' : ` [${path}]`
  const lines: string[] = []
  for (const [id, object] of objects) {
    const current = byId ? (id ? byId.get(id) : now) : undefined
    const keys = [...object.keys].filter(([key, change]) => {
      if (equal(change.from, change.to)) return false
      if (!byId) return true
      const value = key === EXISTS ? current !== undefined : read(current, key)
      return !equal(value, change.from)
    })
    if (!keys.length) continue
    const exists = keys.find(([key]) => key === EXISTS)?.[1]
    // Gone now and not deleted by the user (a reply undone, the scene changed on disk): nothing to keep.
    if (byId && id && !current && !exists) continue
    let parts: string[]
    if (exists) parts = [exists.to ? 'added' : 'deleted']
    else {
      parts = keys.map(([key, change]) => describe(key, change, nameOf))
      // A component added or removed says it all.
      const whole = new Set(keys.filter(([key]) => key[0] === 'p').map(([key]) => key.slice(1)))
      if (whole.size) parts = keys.filter(([key]) => key[0] === 'p' || ![...whole].some((w) => key.slice(1).startsWith(w + SEP))).map(([key, change]) => describe(key, change, nameOf))
    }
    if (parts.length > MAX_PARTS) parts = [...parts.slice(0, MAX_PARTS - 1), `${parts.length - MAX_PARTS + 1} more`]
    const label = id ? `${current?.name ?? object.name} (${id})` : object.name
    lines.push(clip(`${label}${where}${object.paused ? ' (in the paused game)' : ''}: ${parts.join('; ')}`))
  }
  return lines
}

/** Slider values the user's new steps changed: `Slider "Jump height": 4 → 6`. */
function sliderLines(seen: WeakSet<object>): string[] {
  const changes = new Map<string, { label: string; from: unknown; to: unknown; added: boolean; removed: boolean; other: boolean }>()
  for (const step of slidersStore.getState().past) {
    if (seen.has(step) || isAiStamp(step.stamp) || /^(?:Changes? (?:sliders )?from (?:the )?file|Remove sliders\.json)/i.test(step.label)) continue
    const before = new Map((step.before as SlidersDoc).sliders.map((s) => [s.id, s]))
    const after = new Map((step.after as SlidersDoc).sliders.map((s) => [s.id, s]))
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const b = before.get(id)
      const a = after.get(id)
      if (b === a) continue
      const known = changes.get(id)
      const entry = known ?? { label: (a ?? b)!.label, from: b?.value, to: a?.value, added: !b, removed: false, other: false }
      entry.label = (a ?? b)!.label
      entry.to = a?.value
      entry.removed = !a
      if (a && b && !equal({ ...a, value: 0 }, { ...b, value: 0 })) entry.other = true
      changes.set(id, entry)
    }
  }
  const lines: string[] = []
  for (const c of changes.values()) {
    if (c.added && c.removed) continue
    const what = c.added ? 'added' : c.removed ? 'removed' : [...(!equal(c.from, c.to) ? [fromTo('value', c).replace(/^value /, '')] : []), ...(c.other ? ['settings changed'] : [])].join('; ')
    if (what) lines.push(clip(`Slider ${JSON.stringify(c.label)} (${SLIDERS_FILE}): ${what}`))
  }
  return lines
}

/**
 * Game data the user changed by hand (the Data screen), cell by cell from the first value to the last:
 * `data/weapons.data.json (Weapons): Iron sword attack 5 → 7; added Bow; field "weight" added`.
 */
function dataLines(seen: WeakSet<object>): string[] {
  const files = new Map<string, { name: string; cells: Map<string, Change>; rows: Map<string, string>; other: Set<string> }>()
  for (const step of gameDataStore.getState().past) {
    if (seen.has(step) || isAiStamp(step.stamp)) continue
    for (const c of step.changes) {
      let file = files.get(c.path)
      if (!file) files.set(c.path, (file = { name: (c.after ?? c.before)?.name ?? c.path, cells: new Map(), rows: new Map(), other: new Set() }))
      if (!c.before || !c.after) {
        file.other.add(c.after ? 'made' : 'deleted')
        continue
      }
      if (!('rows' in c.before) || !('rows' in c.after)) {
        file.other.add('settings changed')
        continue
      }
      const a = c.before as DataTable
      const b = c.after as DataTable
      const beforeRows = new Map(a.rows.map((r) => [r.id, r]))
      const afterRows = new Map(b.rows.map((r) => [r.id, r]))
      for (const [id, r] of afterRows) {
        const old = beforeRows.get(id)
        if (!old) {
          file.rows.set(id, `added ${rowTitle(b, r)}`)
          continue
        }
        for (const f of b.fields) {
          if (equal(old[f.key], r[f.key])) continue
          const key = `${rowTitle(b, r)} ${f.key}`
          const known = file.cells.get(key)
          file.cells.set(key, { from: known ? known.from : old[f.key], to: r[f.key] })
        }
      }
      for (const [id, r] of beforeRows) if (!afterRows.has(id)) file.rows.set(id, `deleted ${rowTitle(a, r)}`)
      const fieldsBefore = new Set(a.fields.map((f) => f.key))
      const fieldsAfter = new Set(b.fields.map((f) => f.key))
      for (const k of fieldsAfter) if (!fieldsBefore.has(k)) file.other.add(`field "${k}" added`)
      for (const k of fieldsBefore) if (!fieldsAfter.has(k)) file.other.add(`field "${k}" removed`)
      if (!equal(a.fields, b.fields) && equal([...fieldsBefore], [...fieldsAfter])) file.other.add('fields changed')
      if (!equal({ ...a, rows: [], fields: [] }, { ...b, rows: [], fields: [] })) file.other.add('table settings changed')
      if (!equal(a.rows.map((r) => r.id), b.rows.map((r) => r.id)) && a.rows.length === b.rows.length) file.other.add('rows reordered')
    }
  }
  const lines: string[] = []
  for (const [path, file] of files) {
    const cells = [...file.cells].filter(([, c]) => !equal(c.from, c.to)).map(([key, c]) => `${key} ${JSON.stringify(c.from) ?? 'empty'} → ${JSON.stringify(c.to) ?? 'empty'}`)
    const parts = [...cells, ...file.rows.values(), ...file.other]
    if (!parts.length) continue
    const shown = parts.length > 10 ? [...parts.slice(0, 9), `${parts.length - 9} more`] : parts
    lines.push(clip(`${path} (${file.name}, game data set by hand; keep it): ${shown.join('; ')}`))
  }
  return lines
}

/** Other documents the user's new steps changed, by their undo labels: `terrain/a.terrain.json: Sculpt ×3`. */
function documentLines(seen: WeakSet<object>, scenePaths: Set<string>): string[] {
  const byPath = new Map<string, Map<string, number>>()
  for (const step of editorSteps()) {
    if (!step.done || seen.has(step.entry) || step.ai || step.external) continue
    if (scenePaths.has(step.path) || step.path === SLIDERS_FILE || isLiveStep(step.entry) || isGameDataPath(step.path) || followsSoundFile(step.path)) continue
    let labels = byPath.get(step.path)
    if (!labels) byPath.set(step.path, (labels = new Map()))
    labels.set(step.label, (labels.get(step.label) ?? 0) + 1)
  }
  return [...byPath].map(([path, labels]) => {
    const list = [...labels].map(([label, n]) => (n > 1 ? `${label} ×${n}` : label))
    return clip(`${path}: ${list.slice(0, 3).join(', ')}${list.length > 3 ? `, +${list.length - 3} more` : ''}`)
  })
}

/** Values in the code the user changed by hand: `Jump power in behaviors/Hero.ts:12 (a number in the code): 7 → 9`. */
function liveLines(since: number): string[] {
  const byId = new Map<string, { file: string; line: number; label: string; from: string; to: string }>()
  for (const c of liveChangesSince(since)) {
    const known = byId.get(c.id)
    if (known) {
      known.to = c.to
      known.line = c.line
    } else byId.set(c.id, { file: c.file, line: c.line, label: c.label, from: c.from, to: c.to })
  }
  const lines: string[] = []
  for (const c of byId.values()) {
    if (c.from === c.to) continue
    lines.push(clip(`${c.label} in ${c.file}:${c.line} (a value written in the code, changed by hand; keep it): ${c.from} → ${c.to}`))
  }
  return lines
}

/** Every history step there is now (the window's baseline for other documents). */
function seenNow(): WeakSet<object> {
  const seen = new WeakSet<object>()
  try {
    for (const step of editorSteps()) seen.add(step.entry)
  } catch { /* a store not ready: nothing seen */ }
  for (const step of [...slidersStore.getState().past, ...slidersStore.getState().future]) seen.add(step)
  for (const step of [...gameDataStore.getState().past, ...gameDataStore.getState().future]) seen.add(step)
  return seen
}

function summarize(window: Window): string[] {
  const scene = sceneStore.getState()
  const scenePaths = new Set([...window.scenes.keys(), ...(scene.path ? [scene.path] : [])])
  // The open scene first.
  const paths = [...window.scenes.keys()].sort((a, b) => Number(b === scene.path) - Number(a === scene.path))
  const lines = [
    // A way out of the play area the user's edit opened (the editor told them): first, it is easy to miss.
    ...openedWayLines(window.since).map(clip),
    ...paths.flatMap((path) => sceneLines(path, window.scenes.get(path)!)),
    // Behaviors that ignored the user's hand move (the engine restarted them): Claude can add edited().
    ...snapBackLines(window.since).map(clip),
    ...sliderLines(window.seen),
    ...liveLines(window.since),
    ...dataLines(window.seen),
    ...soundLines(soundFilesStore.getState().past.filter((step) => !window.seen.has(step) && !isAiStamp(step.stamp))).map(clip),
    ...documentLines(window.seen, scenePaths),
  ]
  if (lines.length <= MAX_LINES) return lines
  return [...lines.slice(0, MAX_LINES - 1), `… and ${lines.length - MAX_LINES + 1} more changes`]
}

// --- the API -----------------------------------------------------------------

export interface HandEditsTaken {
  /** What the user changed by hand since the conversation's last message (empty: nothing, or its first message). */
  lines: string[]
  /** The message was not sent after all: what was taken counts toward the next one. */
  giveBack(): void
}

/**
 * A message is being sent in `threadId`: what the user changed by hand since
 * its last one, and a new window from now.
 */
export function takeHandEdits(threadId: string): HandEditsTaken {
  const old = windows.get(threadId) ?? null
  let lines: string[] = []
  try { if (old) lines = summarize(old) } catch { lines = [] }
  // Which version of a song the user chose by ear, also when that was before a restart.
  const answers = takeAnswers(old?.since ?? null)
  lines = [...answers.lines, ...lines]
  const fresh: Window = { scenes: new Map(), seen: seenNow(), since: Date.now() }
  windows.set(threadId, fresh)
  return {
    lines,
    giveBack() {
      answers.giveBack()
      if (windows.get(threadId) !== fresh) return
      if (!old) {
        windows.delete(threadId)
        return
      }
      // What changed since stays on top of what was taken.
      for (const [path, objects] of fresh.scenes) {
        for (const [id, object] of objects) {
          note(old, path, [...object.keys].map(([key, change]) => ({ id, name: object.name, key, from: change.from, to: change.to })), object.paused)
        }
      }
      windows.set(threadId, old)
    },
  }
}

/** The conversation is gone (closed, or the project changed): `threadId` omitted, every one. */
export function forgetHandEdits(threadId?: string): void {
  if (threadId === undefined) windows.clear()
  else windows.delete(threadId)
}

/** Starts following the user's edits. Returns a function that stops it. */
export function startHandEdits(): () => void {
  const stop = sceneStore.subscribe(followScene)
  return () => {
    stop()
    windows.clear()
  }
}
