/**
 * Sliders store: the open project's sliders (`sliders.json`) and what moving
 * them does.
 *
 * A slider is a remote control: moving it writes the real settings it drives
 * (the open scene's look and objects, other scenes' files, terrain
 * descriptions, material files), so every file always holds what the game
 * shows. Nothing is written per frame that is costly: scene changes go
 * straight into the open document (cheap, autosaved), terrain descriptions
 * a few times a second, material files fewer, other scenes when the drag
 * ends.
 *
 * Undo: every gesture (a drag, a typed value, an edit in the slider editor,
 * the AI's tool call) is one step in the world's history, shared with scene
 * edits and terrain strokes (`registerWorldHistory`). A step remembers the
 * sliders before and after; undoing moves the sliders back, which writes
 * their targets back (values are a pure function of slider value and base).
 *
 * The store reads and writes `sliders.json` like the controls store does
 * (`connectSliders`); changes made to the file by the AI or another tool are
 * applied (their targets move) and are one undo step.
 */
import { create } from 'zustand'
import {
  EMPTY_SLIDERS,
  EVERY_SCENE,
  SLIDERS_FILE,
  coerceSliderValue,
  parseSliders,
  serializeSliders,
  validateSliders,
  type Slider,
  type SliderValue,
  type SlidersDoc,
} from '@shared/sliders/format'
import { anchorTarget, unmixedTarget, applyToFilter, applyToMaterial, applyToScene, applyToTerrain, planSlider, resolveTarget, withCaptures, type SliderContext, type TargetWrite } from '@shared/sliders/apply'
import { isEveryScene, isSceneTarget, parseOn, sceneTerrainPath } from '@shared/sliders/address'
import { filterDoc, filterIds, filtersStore, setFilterDocQuietly, setFilterFollow } from '@/filters/store'
import { driveLive, liveNumber, liveNumberById, loadLiveScan, useLiveNumbers } from '@/live-numbers/store'
import { filterPath as filterPathOf, type FilterDoc } from '@shared/filters/format'
import { materialFileText, parseMaterialFile, type MaterialFields } from '@shared/material'
import { parseScene, SCENE_FILE_SUFFIX, serializeScene, type SceneDoc } from '@shared/scene'
import { findBehavior, playStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { getTerrain, openTerrain, registerWorldHistory, setTerrainDocQuietly, terrainStore } from '@/terrain/store'
import { newEditStamp, nextHistoryStamp } from '@/store/history-stamp'
import { isAiEdit } from '@/store/ai-edits'
import { lockProblems, lockRefusal } from '@shared/scene-locks'

const MAX_HISTORY = 200
/** Throttles (ms) per kind of target while dragging; the scene is written every frame. */
const TERRAIN_EVERY_MS = 70
const MATERIAL_EVERY_MS = 150
const SAVE_DELAY_MS = 300

export interface SlidersStep {
  label: string
  before: SlidersDoc
  after: SlidersDoc
  /** Removed sliders whose targets go back to their bases when this step is (re)done / undone. */
  putBackForward: string[]
  putBackBackward: string[]
  /** Controls moved between the Game and Here views: the targets they let go of go back to how they were first (both ways). */
  rescoped?: string[]
  /** When this step last moved (made, undone or redone), on the clock the world's histories share (store/history-stamp.ts). */
  stamp: number
}

export interface SlidersState {
  doc: SlidersDoc
  /** False while the project has no `sliders.json`. */
  exists: boolean
  /** Set when `sliders.json` exists but cannot be used (the AI is told through the tool). */
  error: string | null
  connected: boolean
  loading: boolean
  past: SlidersStep[]
  future: SlidersStep[]
  saveError: string | null
  /** Problems of the last application per slider id (targets that match nothing). */
  problems: Record<string, string[]>
  /** The panel shows itself and these sliders light up once (made or changed by the AI). */
  reveal: { ids: string[]; at: number } | null
  /** Bumped on every history change (the toolbar's undo buttons re-read the world history). */
  historyVersion: number
  /** Sliders with a setting edited by hand that the next move sets again (a color or on/off setting). */
  handEdited: string[]
  /** The slider being dragged (null: none). The running game rebuilds colliders once it is null again. */
  dragging: string | null
  /** Values game code set this run (`game.sliders.set`), shown as "set by the game" until the user moves the slider or Play stops. */
  gameValues: Record<string, SliderValue>
  /** Something in the running game keeps changing what a slider sets: one note per target (until Play stops or the slider changes). */
  fights: Record<string, string[]>
}

const initial = (): Omit<SlidersState, never> => ({
  doc: EMPTY_SLIDERS,
  exists: false,
  error: null,
  connected: false,
  loading: false,
  past: [],
  future: [],
  saveError: null,
  problems: {},
  reveal: null,
  historyVersion: 0,
  handEdited: [],
  dragging: null,
  gameValues: {},
  fights: {},
})

export const useSlidersStore = create<SlidersState>(() => initial())
export const slidersStore = useSlidersStore

// --- context: where targets are read from ---------------------------------------------------

const materials = new Map<string, MaterialFields | null>()
const materialLoads = new Map<string, Promise<void>>()
let io: SlidersIo | null = null

function loadMaterial(path: string): Promise<void> {
  let load = materialLoads.get(path)
  if (!load) {
    load = (async () => {
      const text = await io?.read(path)
      const parsed = text ? parseMaterialFile(text) : null
      materials.set(path, parsed && parsed.ok ? parsed.fields : null)
    })().finally(() => materialLoads.delete(path))
    materialLoads.set(path, load)
  }
  return load
}

/** A material file as the sliders last wrote or read it (undefined: not read yet). */
export function knownMaterial(path: string): MaterialFields | null | undefined {
  return materials.get(path)
}

/** Where targets are read from now (the open scene, open terrains, read materials, the project's behaviors). */
export function sliderContext(): SliderContext {
  return context()
}

function context(): SliderContext {
  const scene = sceneStore.getState()
  const play = playStore.getState()
  return {
    scenePath: scene.path,
    doc: scene.doc,
    terrain: (path) => getTerrain(path)?.doc ?? null,
    material: (path) => materials.get(path) ?? null,
    paramSpec: (behavior, param) => {
      if (!play.behaviorsLoaded) return undefined
      const info = findBehavior(play.behaviors, behavior)
      return info ? (info.params[param] ?? null) : undefined
    },
    behaviorParams: (behavior) => (play.behaviorsLoaded ? findBehavior(play.behaviors, behavior)?.params : undefined),
    filter: (id) => filterDoc(id),
    filterIds,
    code: (file, anchor) => liveNumber(file, anchor),
  }
}

/** Loads what a slider's targets need (terrains, materials) that is not loaded yet. Resolves when done. */
export async function prepareTargets(slider: Pick<Slider, 'targets'>): Promise<void> {
  const waits: Promise<unknown>[] = []
  const doc = sceneStore.getState().doc
  for (const target of slider.targets) {
    const parsed = parseOn(target.on)
    if (!parsed.ok) continue
    const on = parsed.on
    if (on.type === 'terrain') {
      const path = on.path ?? sceneTerrainPath(doc)
      if (path && !getTerrain(path)) waits.push(openTerrain(path))
    } else if (on.type === 'material' && !materials.has(on.path)) waits.push(loadMaterial(on.path))
    else if (on.type === 'code' && useLiveNumbers.getState().scans[on.file] === undefined) waits.push(loadLiveScan(on.file))
  }
  await Promise.all(waits)
}

// --- writing targets --------------------------------------------------------------------------

/** Writes into the open scene without an undo step of its own (the slider step is the undo step). */
function writeScene(writes: readonly TargetWrite[]): void {
  if (!writes.length) return
  const state = sceneStore.getState()
  if (!state.doc) return
  const doc = applyToScene(state.doc, writes)
  const gestureBase = state.gestureBase ? applyToScene(state.gestureBase, writes) : null
  if (doc !== state.doc || gestureBase !== state.gestureBase) sceneStore.setState({ doc, ...(gestureBase ? { gestureBase } : {}) })
}

/** Puts the open scene back to `doc` without an undo step (a refused AI slider change). */
function writeSceneDoc(doc: SceneDoc): void {
  const state = sceneStore.getState()
  if (state.doc) sceneStore.setState({ doc })
}

function writeTerrains(writes: readonly TargetWrite[]): void {
  const paths = new Set(writes.filter((w) => w.kind === 'terrain').map((w) => w.key))
  for (const path of paths) {
    const terrain = getTerrain(path)
    if (!terrain) continue
    const doc = applyToTerrain(terrain.doc, path, writes)
    if (doc !== terrain.doc) setTerrainDocQuietly(path, doc)
  }
}

function writeMaterials(writes: readonly TargetWrite[]): void {
  const paths = new Set(writes.filter((w) => w.kind === 'material').map((w) => w.key))
  for (const path of paths) {
    const fields = materials.get(path)
    if (!fields) continue
    const next = applyToMaterial(fields, path, writes)
    if (next === fields) continue
    materials.set(path, next)
    ownWrites.add(path)
    void io?.write(path, materialFileText(next))
  }
}

/**
 * Values written in the code (Live numbers): the running game takes them at once; the file is
 * written when the move ends (`live` false). The slider's own step is the undo step.
 */
function writeCode(writes: readonly TargetWrite[], live: boolean): void {
  for (const w of writes) {
    if (w.kind !== 'code' || w.value === undefined || w.value === null || Array.isArray(w.value)) continue
    const n = liveNumberById(w.key)
    if (n) driveLive(n, w.value, live)
  }
}

function writeFilters(writes: readonly TargetWrite[]): void {
  const ids = new Set(writes.filter((w) => w.kind === 'filter').map((w) => w.key))
  for (const id of ids) {
    const doc = filterDoc(id)
    if (!doc) continue
    const next = applyToFilter(doc, id, writes)
    if (next !== doc) setFilterDocQuietly(id, next)
  }
}

/**
 * Scene files of the project (every-scene targets patch them all): read once
 * when the project connects, then kept up to date from the file watcher.
 */
const knownScenes = new Set<string>()

export function projectScenes(): string[] {
  return [...knownScenes]
}

/** Scene targets in scenes that are not open (pinned to another scene, or every scene): their files are patched (when a gesture ends). */
async function writeOtherScenes(slider: Slider, value: SliderValue, mode: 'value' | 'putBack'): Promise<Slider> {
  const open = sceneStore.getState().path
  const scenes = new Set<string>()
  let every = false
  for (const t of slider.targets) {
    const parsed = parseOn(t.on)
    if (!parsed.ok || !isSceneTarget(parsed.on)) continue
    if (isEveryScene(t)) every = true
    else if (t.scene && t.scene !== open) scenes.add(t.scene)
  }
  if (every) for (const path of projectScenes()) if (path !== open) scenes.add(path)
  let result = slider
  for (const path of scenes) {
    const text = await io?.read(path)
    const parsed = text ? parseScene(text) : null
    if (!parsed?.ok) continue
    const only: Slider = { ...result, targets: result.targets.map((t) => (isEveryScene(t) ? t : t.scene === path ? { ...t, scene: undefined } : { ...t, on: '__other__' })) }
    const ctx: SliderContext = { ...context(), scenePath: path, doc: parsed.doc }
    const plan = planSlider(only, value, ctx, mode)
    const next = applyToScene(parsed.doc, plan.writes)
    // Bases recorded there belong to the targets of that scene.
    result = withCaptures(result, plan.captures)
    if (next !== parsed.doc) {
      try {
        await io?.write(path, serializeScene(next as SceneDoc))
      } catch {
        // A scene that cannot be written stays as it is; the slider still moved.
      }
    }
  }
  return result
}

interface Throttle {
  last: number
  timer: ReturnType<typeof setTimeout> | null
  pending: TargetWrite[] | null
}
const throttles = new Map<string, Throttle>()

function throttled(key: string, every: number, writes: TargetWrite[], run: (writes: TargetWrite[]) => void): void {
  let t = throttles.get(key)
  if (!t) throttles.set(key, (t = { last: 0, timer: null, pending: null }))
  const now = performance.now()
  if (now - t.last >= every && !t.timer) {
    t.last = now
    run(writes)
    return
  }
  t.pending = writes
  t.timer ??= setTimeout(() => {
    const entry = throttles.get(key)!
    entry.timer = null
    entry.last = performance.now()
    const pending = entry.pending
    entry.pending = null
    if (pending) run(pending)
  }, Math.max(0, every - (now - t.last)))
}

function flushThrottles(): void {
  for (const t of throttles.values()) {
    if (t.timer) clearTimeout(t.timer)
    t.timer = null
  }
  throttles.clear()
}

/**
 * Writes a slider's targets for `value`. `live` (dragging): heavy kinds are
 * throttled and other scenes wait. Returns the slider with any bases it
 * recorded.
 */
function applySlider(slider: Slider, value: SliderValue, options: { live?: boolean; mode?: 'value' | 'putBack' } = {}): Slider {
  const mode = options.mode ?? 'value'
  const plan = planSlider(slider, value, context(), mode)
  const scene = plan.writes.filter((w) => w.kind === 'environment' || w.kind === 'entity' || w.kind === 'layer')
  const terrain = plan.writes.filter((w) => w.kind === 'terrain')
  const material = plan.writes.filter((w) => w.kind === 'material')
  writeScene(scene)
  writeCode(plan.writes, options.live === true)
  // Screen filters change at once (the viewport and a running game follow); their files a few times a second.
  writeFilters(plan.writes)
  if (options.live) {
    if (terrain.length) throttled(`${slider.id}|terrain`, TERRAIN_EVERY_MS, terrain, writeTerrains)
    if (material.length) throttled(`${slider.id}|material`, MATERIAL_EVERY_MS, material, writeMaterials)
  } else {
    writeTerrains(terrain)
    writeMaterials(material)
  }
  const problems = plan.problems
  const current = slidersStore.getState().problems
  if (JSON.stringify(current[slider.id] ?? []) !== JSON.stringify(problems)) slidersStore.setState({ problems: { ...current, [slider.id]: problems } })
  return withCaptures(slider, plan.captures)
}

/**
 * Scene targets remember their scene: the open one when they are made
 * (their bases are that scene's objects). Targets without one get it here.
 * `everyScene` (sliders the AI made): game-wide targets (tags, behaviors,
 * all:<part>, the environment) apply in every scene ("*") instead, so "the
 * player's run speed" works in level 2 too; one object stays in its scene.
 */
export function fillScenes(doc: SlidersDoc, everyScene: readonly string[] = []): SlidersDoc {
  const open = sceneStore.getState().path
  if (!open) return doc
  let changed = false
  const sliders = doc.sliders.map((s) => {
    if (!s.targets.some((t) => !t.scene)) return s
    const wide = everyScene.includes(s.id)
    const targets = s.targets.map((t) => {
      if (t.scene) return t
      const parsed = parseOn(t.on)
      if (!parsed.ok || !isSceneTarget(parsed.on)) return t
      changed = true
      const gameWide = parsed.on.type === 'tag' || parsed.on.type === 'behavior' || parsed.on.type === 'all' || parsed.on.type === 'copies' || parsed.on.type === 'environment'
      return { ...t, scene: wide && gameWide ? EVERY_SCENE : open }
    })
    return { ...s, targets }
  })
  return changed ? { ...doc, sliders } : doc
}

/** Fingerprint of what decides a slider's targets' values (not its label or group). */
function driveKey(slider: Slider): string {
  return JSON.stringify([slider.kind, slider.min, slider.max, slider.options, slider.value, slider.toggle, slider.targets.map((t) => ({ ...t, base: undefined, origin: undefined }))])
}

/** What a target drives and where (not its recorded bases). */
function scopeKey(t: Slider['targets'][number]): string {
  return JSON.stringify([t.on, t.field, t.scene ?? null, t.map])
}

/**
 * Moves the world from one set of sliders to another: sliders whose value or
 * targets changed are applied; `putBack` ids (sliders gone in `to`) restore
 * their targets' bases. Returns `to` with any newly recorded bases.
 */
function transition(from: SlidersDoc, to: SlidersDoc, putBack: readonly string[], options: { live?: boolean; quiet?: readonly string[]; rescoped?: readonly string[] } = {}): SlidersDoc {
  const before = new Map(from.sliders.map((s) => [s.id, s]))
  // Moved between views: what the old targets drove goes back first (in other scenes too), then the new targets take over from there.
  for (const id of options.rescoped ?? []) {
    const was = before.get(id)
    const now = to.sliders.find((s) => s.id === id)
    if (!was || !now) continue
    const keep = new Set(now.targets.map(scopeKey))
    const gone: Slider = { ...was, targets: was.targets.filter((t) => !keep.has(scopeKey(t))) }
    if (!gone.targets.length) continue
    applySlider(gone, gone.value, { mode: 'putBack' })
    const open = sceneStore.getState().path
    if (!options.live && gone.targets.some((t) => t.scene && t.scene !== open)) queueOtherScenes(() => writeOtherScenes(gone, gone.value, 'putBack'))
  }
  let changed = false
  const sliders = to.sliders.map((s) => {
    const was = before.get(s.id)
    if (was && driveKey(was) === driveKey(s)) return s
    // Quiet: made where its targets cannot say their position (a hue of white light): record bases, move nothing.
    const next = options.quiet?.includes(s.id) ? withCaptures(s, planSlider(s, s.value, context(), 'putBack').captures) : applySlider(s, s.value, options)
    if (next !== s) changed = true
    return next
  })
  for (const id of putBack) {
    const gone = before.get(id)
    if (!gone || to.sliders.some((s) => s.id === id)) continue
    applySlider(gone, gone.value, { mode: 'putBack' })
    // Other scenes go back too (pinned to another scene, or every scene).
    if (!options.live && gone.targets.some((t) => t.scene && t.scene !== sceneStore.getState().path)) queueOtherScenes(() => writeOtherScenes(gone, gone.value, 'putBack'))
  }
  if (!options.live) patchOtherScenes(from, to)
  return changed ? { ...to, sliders } : to
}

/**
 * Other scenes' files are patched one slider after another, in order (a quick
 * second move waits for the first, so the bases the first recorded are there),
 * each with the slider as it is when its turn comes.
 */
let otherScenes: Promise<unknown> = Promise.resolve()

function queueOtherScenes(task: () => Promise<unknown>): void {
  otherScenes = otherScenes.then(task).catch((error: unknown) => {
    // Never stops the next one; said in the developer console (the slider itself moved).
    console.warn('Tuning: other scenes could not be updated:', error)
  })
}

/** Resolves once other scenes' files have been patched (tests, flushes). */
export function otherScenesSettled(): Promise<unknown> {
  return otherScenes
}

function patchOtherScenes(from: SlidersDoc, to: SlidersDoc): void {
  const open = sceneStore.getState().path
  const before = new Map(from.sliders.map((s) => [s.id, s]))
  for (const s of to.sliders) {
    const was = before.get(s.id)
    if (was && driveKey(was) === driveKey(s)) continue
    if (!s.targets.some((t) => t.scene && t.scene !== open)) continue
    const id = s.id
    queueOtherScenes(async () => {
      const current = findSlider(id)
      if (!current) return
      const next = await writeOtherScenes(current, current.value, 'value')
      if (next === current) return
      // Bases recorded there go into the slider as it is now (it may have moved on meanwhile).
      const now = findSlider(id)
      if (!now) return
      const targets = now.targets.map((t, i) => {
        const done = next.targets[i]
        if (!done || done.on !== t.on || done.field !== t.field || done.base === undefined) return t
        const mine = t.base && typeof t.base === 'object' && !Array.isArray(t.base) ? (t.base as Record<string, unknown>) : {}
        const theirs = done.base && typeof done.base === 'object' && !Array.isArray(done.base) ? (done.base as Record<string, unknown>) : null
        if (!theirs) return t.base === undefined ? { ...t, base: done.base } : t
        const added = Object.fromEntries(Object.entries(theirs).filter(([k]) => !Object.hasOwn(mine, k)))
        return Object.keys(added).length ? { ...t, base: { ...mine, ...added } as typeof t.base } : t
      })
      if (targets.some((t, i) => t !== now.targets[i])) replaceQuietly({ ...now, targets })
    })
  }
}

/** Stores a slider's newly recorded bases without an undo step. */
function replaceQuietly(slider: Slider): void {
  const state = slidersStore.getState()
  const i = state.doc.sliders.findIndex((s) => s.id === slider.id)
  if (i < 0) return
  const sliders = state.doc.sliders.slice()
  sliders[i] = slider
  setDocQuietly({ ...state.doc, sliders })
}

// --- history ------------------------------------------------------------------------------

let saver: ((doc: SlidersDoc) => void) | null = null

function setDocQuietly(doc: SlidersDoc): void {
  slidersStore.setState({ doc, exists: true, error: null })
  saver?.(doc)
}

function bumpHistory(): void {
  slidersStore.setState((s) => ({ historyVersion: s.historyVersion + 1 }))
}

function pushStep(step: Omit<SlidersStep, 'stamp'>): void {
  const state = slidersStore.getState()
  const full: SlidersStep = { ...step, stamp: newEditStamp() }
  slidersStore.setState({ past: [...state.past, full].slice(-MAX_HISTORY), future: [] })
  bumpHistory()
}

/**
 * Replaces the sliders as one undo step and moves what changed. Use for
 * every edit made by a person or the AI (not for drag frames: see
 * `beginDrag`). Returns the stored doc (with recorded bases).
 */
export function commitSliders(label: string, next: SlidersDoc, options: { putBack?: string[]; putBackOnUndo?: string[]; quiet?: string[]; rescoped?: string[] } = {}): SlidersDoc | null {
  const state = slidersStore.getState()
  if (!state.connected || state.loading) return null
  const checked = validateSliders(keepBases(next, state.doc))
  if (!checked.ok) throw new Error(checked.error)
  const before = state.doc
  const sceneBefore = sceneStore.getState().doc
  const after = transition(before, fillScenes(checked.doc), options.putBack ?? [], { quiet: options.quiet, rescoped: options.rescoped })
  // The AI's sliders never move what the user locked in the open scene: put everything back and say why.
  const sceneAfter = sceneStore.getState().doc
  if (isAiEdit() && sceneBefore && sceneAfter && sceneAfter !== sceneBefore) {
    const problems = lockProblems(sceneBefore, sceneAfter)
    if (problems.length) {
      transition(after, before, options.putBackOnUndo ?? [], { live: true, rescoped: options.rescoped })
      if (sceneStore.getState().doc !== sceneBefore) writeSceneDoc(sceneBefore)
      throw new Error(lockRefusal(problems))
    }
  }
  setDocQuietly(after)
  pushStep({ label, before, after, putBackForward: options.putBack ?? [], putBackBackward: options.putBackOnUndo ?? [], ...(options.rescoped?.length ? { rescoped: options.rescoped } : {}) })
  return after
}

/**
 * Undo or redo while a slider is still held: the drag so far becomes its own
 * step first, and the rest of that gesture is ignored. False when a drag was
 * going on but changed nothing (undo then only ends it).
 */
function settleDrag(): boolean {
  if (!dragging) return true
  const id = dragging.id
  const steps = slidersStore.getState().past.length
  endDrag(id)
  cancelled = id
  return slidersStore.getState().past.length > steps
}

/**
 * Bases recorded meanwhile (other scenes patched while a change was being
 * prepared from an older copy of the sliders) are kept: a target of `next`
 * that is the same setting as one now stored gets the stored bases it lacks.
 */
function keepBases(next: SlidersDoc, current: SlidersDoc): SlidersDoc {
  const now = new Map(current.sliders.map((s) => [s.id, s]))
  let changed = false
  const sliders = next.sliders.map((s) => {
    const was = now.get(s.id)
    if (!was || was === s) return s
    let targets = s.targets
    s.targets.forEach((t, i) => {
      const same = was.targets.find((w) => w.on === t.on && w.field === t.field && (w.scene ?? null) === (t.scene ?? null))
      if (!same || same.base === undefined || same.base === t.base) return
      const record = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
      const mine = record(t.base)
      const theirs = record(same.base)
      let base = t.base
      if (t.base === undefined) base = same.base
      else if (mine && theirs) {
        const added = Object.entries(theirs).filter(([k]) => !Object.hasOwn(mine, k))
        if (added.length) base = { ...mine, ...Object.fromEntries(added) } as typeof t.base
      }
      if (base === t.base) return
      if (targets === s.targets) targets = targets.slice()
      targets[i] = { ...t, base }
      changed = true
    })
    return targets === s.targets ? s : { ...s, targets }
  })
  return changed ? { ...next, sliders } : next
}

function undoStep(): void {
  if (!settleDrag()) return
  const { past, future, doc } = slidersStore.getState()
  const step = past[past.length - 1]
  if (!step) return
  dragging = null
  const restored = transition(doc, step.before, step.putBackBackward, { rescoped: step.rescoped })
  setDocQuietly(restored)
  slidersStore.setState({ past: past.slice(0, -1), future: [...future, { ...step, stamp: nextHistoryStamp(step.stamp) }] })
  bumpHistory()
}

function redoStep(): void {
  if (!settleDrag()) return
  const { past, future, doc } = slidersStore.getState()
  const step = future[future.length - 1]
  if (!step) return
  dragging = null
  const after = transition(doc, step.after, step.putBackForward, { rescoped: step.rescoped })
  setDocQuietly(after)
  slidersStore.setState({ past: [...past, { ...step, stamp: nextHistoryStamp(step.stamp) }], future: future.slice(0, -1) })
  bumpHistory()
}

registerWorldHistory({
  // A drag still going on is the newest change: undo takes it first (as its own step).
  lastUndo: () => (dragging ? { label: dragging.label, stamp: Number.MAX_SAFE_INTEGER } : (slidersStore.getState().past.at(-1) ?? null)),
  nextRedo: () => slidersStore.getState().future.at(-1) ?? null,
  undo: undoStep,
  redo: redoStep,
})

// --- gestures -----------------------------------------------------------------------------

let dragging: { id: string; before: SlidersDoc; label: string } | null = null
/** A slider whose drag was ended by undo while still held: its remaining values are ignored until the gesture ends. */
let cancelled: string | null = null
/** Runs once the drag ends (a change of sliders.json from outside waits for it). */
let afterDrag: (() => void) | null = null

function withValue(doc: SlidersDoc, id: string, value: SliderValue): SlidersDoc {
  return { ...doc, sliders: doc.sliders.map((s) => (s.id === id ? { ...s, value } : s)) }
}

export function findSlider(id: string): Slider | undefined {
  return slidersStore.getState().doc.sliders.find((s) => s.id === id)
}

/** Starts a drag: values move live, the drag is one undo step (`endDrag`). */
export function beginDrag(id: string): void {
  const slider = findSlider(id)
  if (!slider) return
  cancelled = null
  forgetGameValue(id)
  dragging = { id, before: slidersStore.getState().doc, label: `Move ${slider.label}` }
  slidersStore.setState({ dragging: id })
  void prepareTargets(slider)
}

/** A value while dragging (or typing): targets follow; heavy ones a few times a second. */
export function dragTo(id: string, value: unknown): void {
  if (cancelled === id) return
  const slider = findSlider(id)
  if (!slider) return
  const v = coerceSliderValue(slider, value)
  if (v === null || v === slider.value) return
  const live = !!dragging && dragging.id === id
  const next = applySlider({ ...slider, value: v }, v, { live })
  const doc = withValue(slidersStore.getState().doc, id, v)
  setDocQuietly(next === slider ? doc : { ...doc, sliders: doc.sliders.map((s) => (s.id === id ? { ...next, value: v } : s)) })
}

export function endDrag(id: string): void {
  if (cancelled === id) cancelled = null
  const drag = dragging
  dragging = null
  if (slidersStore.getState().dragging !== null) slidersStore.setState({ dragging: null })
  const then = afterDrag
  afterDrag = null
  if (then) queueMicrotask(then)
  if (!drag || drag.id !== id) return
  flushThrottles()
  const doc = slidersStore.getState().doc
  const slider = doc.sliders.find((s) => s.id === id)
  if (!slider) return
  // Heavy targets get their final value now; other scenes too.
  const settled = applySlider(slider, slider.value)
  if (settled !== slider) replaceQuietly(settled)
  const after = slidersStore.getState().doc
  if (drag.before.sliders.find((s) => s.id === id)?.value === slider.value) return
  patchOtherScenes(drag.before, after)
  pushStep({ label: drag.label, before: drag.before, after, putBackForward: [], putBackBackward: [] })
}

/** A discrete change (typed, stepped, reset, a switch, a choice): one undo step. */
export function setValue(id: string, value: unknown, label?: string): boolean {
  const slider = findSlider(id)
  if (!slider) return false
  const v = coerceSliderValue(slider, value)
  if (v === null) return false
  forgetGameValue(id)
  if (v === slider.value && !slider.targets.some((t) => t.from)) return true
  void prepareTargets(slider).then(() => {
    const current = findSlider(id)
    if (!current) return
    const doc = withValue(slidersStore.getState().doc, id, v)
    // A mixed slider (hand edits made what it sets differ): a value typed or reset sets them all to it.
    const unmixed = current.targets.some((t) => t.from) ? { ...doc, sliders: doc.sliders.map((s) => (s.id === id ? { ...s, targets: s.targets.map(unmixedTarget) } : s)) } : doc
    commitSliders(label ?? `Set ${current.label}`, unmixed)
  })
  return true
}

// --- file sync ------------------------------------------------------------------------------

export interface SlidersIo {
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** The project's scene files when it opens (every-scene targets patch them all); the file watcher keeps the list after. */
  listScenes?(): Promise<string[]>
}

/** Paths we wrote (materials): their watcher echo is ours. */
const ownWrites = new Set<string>()

export interface SlidersConnection {
  fileChanged(path: string, kind?: 'added' | 'changed' | 'removed'): void
  flush(): Promise<void>
  disconnect(): void
}

let session = 0

export function connectSliders(nextIo: SlidersIo): SlidersConnection {
  const id = ++session
  const live = () => id === session
  io = nextIo
  materials.clear()
  knownScenes.clear()
  void nextIo.listScenes?.().then((paths) => {
    if (id === session) for (const p of paths) knownScenes.add(p)
  }, () => undefined)
  dragging = null
  flushThrottles()
  slidersStore.setState({ ...initial(), loading: true, connected: true })

  let diskText: string | null = null
  const echoes: string[] = []
  let writing: Promise<void> | null = null
  let pending: SlidersDoc | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let reloadAfterWrite = false
  /** A change of the file from outside waits for a drag to end: the editor's own saves wait with it (the file's change is not overwritten). */
  let held = false

  const writeLoop = async () => {
    while (pending && live()) {
      const doc = pending
      pending = null
      let text: string
      try {
        text = serializeSliders(doc)
      } catch (error) {
        slidersStore.setState({ saveError: String(error) })
        continue
      }
      if (text === diskText) continue
      echoes.push(text)
      if (echoes.length > 8) echoes.shift()
      const result = await nextIo.write(SLIDERS_FILE, text).catch((error: unknown) => ({ ok: false as const, error: String(error) }))
      if (!live()) return
      if (result.ok) {
        diskText = text
        if (slidersStore.getState().saveError) slidersStore.setState({ saveError: null })
      } else slidersStore.setState({ saveError: result.error })
    }
  }

  const startWrite = () => {
    writing ??= writeLoop().finally(() => {
      writing = null
      if (reloadAfterWrite && live()) {
        reloadAfterWrite = false
        void load(false)
      }
    })
  }

  saver = (doc) => {
    if (!live()) return
    pending = doc
    if (held) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      startWrite()
    }, SAVE_DELAY_MS)
  }

  const load = async (initialLoad: boolean) => {
    const text = await nextIo.read(SLIDERS_FILE).catch(() => null)
    if (!live()) return
    // A slider is being dragged: the file's change waits for the drag to end (one step each, never
    // mixed), and nothing is saved over it meanwhile.
    if (!initialLoad && dragging) {
      held = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      afterDrag = () => {
        if (live()) void load(false)
      }
      return
    }
    if (held) {
      held = false
      pending = null
    }
    if (!initialLoad && (writing || timer)) {
      reloadAfterWrite = true
      return
    }
    if (!initialLoad && (text === diskText || (text !== null && echoes.includes(text)))) {
      diskText = text
      return
    }
    diskText = text
    if (text === null) {
      if (initialLoad) slidersStore.setState({ loading: false })
      else if (slidersStore.getState().doc.sliders.length) {
        // The file was deleted: the sliders go, the world stays as it is.
        const before = slidersStore.getState().doc
        slidersStore.setState({ doc: EMPTY_SLIDERS, exists: false, error: null })
        pushStep({ label: 'Remove sliders.json', before, after: EMPTY_SLIDERS, putBackForward: [], putBackBackward: [] })
      }
      return
    }
    const parsed = parseSliders(text)
    if (!parsed.ok) {
      slidersStore.setState({ exists: true, error: parsed.error, loading: false })
      return
    }
    if (initialLoad) {
      // What is on disk is already in the files the sliders drive: nothing to apply.
      slidersStore.setState({ doc: parsed.doc, exists: true, error: null, loading: false })
      return
    }
    // Changed from outside (the AI, another tool): move what changed, one undo step, and show it.
    const before = slidersStore.getState().doc
    const was = new Map(before.sliders.map((s) => [s.id, s]))
    const touched = parsed.doc.sliders.filter((s) => !was.has(s.id) || driveKey(was.get(s.id)!) !== driveKey(s) || JSON.stringify({ ...was.get(s.id)!, value: 0, targets: 0 }) !== JSON.stringify({ ...s, value: 0, targets: 0 }))
    await Promise.all(touched.map((s) => prepareTargets(s)))
    if (!live()) return
    // Sliders written into the file from outside are the AI's: game-wide targets apply in every scene.
    const filled = fillScenes(parsed.doc, touched.map((s) => s.id))
    const after = transition(before, filled, [])
    slidersStore.setState({ doc: after, exists: true, error: null })
    // Bases recorded while applying go back into the file.
    if (after !== parsed.doc) saver?.(after)
    // Undo takes sliders the file added away like any made slider: what they drove goes back.
    const added = after.sliders.filter((x) => !was.has(x.id)).map((x) => x.id)
    pushStep({ label: 'Change sliders from file', before, after, putBackForward: [], putBackBackward: added })
    if (touched.length) revealSliders(touched.map((s) => s.id))
  }

  void load(true)

  return {
    fileChanged(path, kind) {
      if (!live()) return
      if (isSceneFile(path)) {
        if (kind === 'removed') knownScenes.delete(path)
        else knownScenes.add(path)
      }
      if (path === SLIDERS_FILE) {
        void load(false)
        return
      }
      if (materials.has(path)) {
        if (ownWrites.delete(path)) return
        materials.delete(path)
        void loadMaterial(path).then(scheduleHandEditCheck)
      }
    },
    async flush() {
      if (timer) {
        clearTimeout(timer)
        timer = null
        startWrite()
      }
      while (writing && live()) await writing
    },
    disconnect() {
      if (!live()) return
      session++
      if (timer) clearTimeout(timer)
      saver = null
      io = null
      dragging = null
      afterDrag = null
      cancelled = null
      flushThrottles()
      materials.clear()
      slidersStore.setState(initial())
      bumpHistory()
    },
  }
}

/** The panel opens (if closed) and these sliders light up once. */
export function revealSliders(ids: string[]): void {
  slidersStore.setState({ reveal: { ids, at: Date.now() } })
}

/** Selectors */
export const selectHasSliders = (s: SlidersState) => s.doc.sliders.length > 0

// --- hand edits of driven settings ------------------------------------------------------------

let checkTimer: ReturnType<typeof setTimeout> | null = null

/** Something a slider may drive changed: look for hand edits a moment later (batched). */
export function scheduleHandEditCheck(): void {
  if (checkTimer || !slidersStore.getState().connected) return
  checkTimer = setTimeout(() => {
    checkTimer = null
    checkHandEdits()
  }, 120)
}

/**
 * A setting a slider drives no longer has the value the slider gave it: it
 * was edited by hand (inspector, gizmo, the AI editing the scene, undo of
 * such an edit). Its target is re-anchored so the slider keeps working from
 * the new value without a jump (see `anchorTarget`). No undo step of its
 * own: undoing the hand edit re-anchors it back.
 */
export function checkHandEdits(): void {
  const state = slidersStore.getState()
  if (!state.connected || state.loading || !state.doc.sliders.length) return
  // Never in the middle of a gesture (a slider drag, a hand drag) or before throttled writes landed.
  if (dragging || sceneStore.getState().gestureBase || [...throttles.values()].some((t) => t.timer)) {
    scheduleHandEditCheck()
    return
  }
  const ctx = context()
  let changed = false
  const inexact: string[] = []
  const sliders = state.doc.sliders.map((s) => {
    let targets = s.targets
    // The hand-set value as the slider's position (a "set" target whose matches all got that value).
    let moved: Pick<Slider, 'value' | 'min' | 'max'> | null = null
    s.targets.forEach((t, i) => {
      const r = resolveTarget(t, i, ctx)
      if (r.error || (r.on && isSceneTarget(r.on) && !r.inOpenScene)) return
      const anchor = anchorTarget(s, s.value, t, r, ctx)
      if (!anchor) return
      if (!anchor.exact) inexact.push(s.id)
      if (anchor.value !== undefined && anchor.value !== s.value) {
        moved = { value: anchor.value, min: anchor.range?.[0] ?? s.min, max: anchor.range?.[1] ?? s.max }
        changed = true
      }
      if (JSON.stringify(anchor.target) === JSON.stringify(t)) return
      if (targets === s.targets) targets = targets.slice()
      targets[i] = anchor.target
      changed = true
    })
    if (moved) return { ...s, ...(moved as Pick<Slider, 'value' | 'min' | 'max'>), targets }
    return targets === s.targets ? s : { ...s, targets }
  })
  if (changed) setDocQuietly({ ...state.doc, sliders })
  const handEdited = [...new Set(inexact)]
  if (JSON.stringify(handEdited) !== JSON.stringify(state.handEdited)) slidersStore.setState({ handEdited })
}

/**
 * A screen filter rewritten as a whole (the AI's `sliders` tool, or its file from outside): the
 * values its controls drive stay the controls' values, so a control keeps "set" and keeps working
 * (a rewrite with another value would otherwise read as a hand edit). `follows`: one phrase per
 * driven setting ("amount follows the CRT control (1)"), for the AI.
 */
export function followControls(id: string, doc: FilterDoc): { doc: FilterDoc; follows: string[] } {
  const state = slidersStore.getState()
  if (!state.connected || state.loading) return { doc, follows: [] }
  const ctx: SliderContext = { ...context(), filter: (other) => (other === id ? doc : filterDoc(other)) }
  let next = doc
  const follows: string[] = []
  for (const s of state.doc.sliders) {
    const mine = s.targets.filter((t) => {
      const parsed = parseOn(t.on)
      return parsed.ok && parsed.on.type === 'filter' && parsed.on.id === id
    })
    if (!mine.length) continue
    const plan = planSlider({ ...s, targets: mine }, s.value, ctx)
    next = applyToFilter(next, id, plan.writes)
    const shown = s.kind === 'number' && s.toggle && !s.toggle.on ? 'off' : JSON.stringify(s.value)
    for (const t of mine) follows.push(`${t.field.replace(/^uniforms\./, '')} follows the ${s.label} control (${shown})`)
  }
  return { doc: next, follows }
}

setFilterFollow((id, doc) => {
  const { doc: next, follows } = followControls(id, doc)
  if (next !== doc) void import('@/play/controller').then((m) => m.logEngine('info', `${filterPathOf(id)} was rewritten: ${follows.join('; ')} in Tuning, so it keeps the control's value. Move the control to change it.`))
  return next
})

/** Whether a slider is being dragged (the running game defers costly rebuilds until it ends). */
export function isDragging(): boolean {
  return dragging !== null
}

sceneStore.subscribe((state, previous) => {
  if (state.doc !== previous.doc || state.gestureBase !== previous.gestureBase) scheduleHandEditCheck()
  // Another scene opened: targets made for every scene take the sliders' values there too.
  if (state.doc && (state.path !== previous.path || !previous.doc)) queueMicrotask(applyEverySceneTargets)
})
terrainStore.subscribe((state, previous) => {
  if (state.docVersion !== previous.docVersion) scheduleHandEditCheck()
})
filtersStore.subscribe((state, previous) => {
  if (state.filters !== previous.filters) scheduleHandEditCheck()
})

/**
 * Every-scene targets in the scene just opened: a scene made after the slider
 * last moved (its file never patched) gets the slider's values now, as the
 * running game would give them. Nothing happens when they are already there.
 */
export function applyEverySceneTargets(): void {
  const state = slidersStore.getState()
  if (!state.connected || state.loading || dragging) return
  const scene = sceneStore.getState()
  if (!scene.doc || !scene.path) return
  for (const s of state.doc.sliders) {
    if (!s.targets.some((t) => isEveryScene(t))) continue
    const only: Slider = { ...s, targets: s.targets.map((t) => (isEveryScene(t) ? t : { ...t, on: '__other__' })) }
    const plan = planSlider(only, s.value, context())
    writeScene(plan.writes.filter((w) => w.kind === 'environment' || w.kind === 'entity' || w.kind === 'layer'))
    if (plan.captures.length) replaceQuietly(withCaptures(s, plan.captures))
  }
}

// --- the running game ---------------------------------------------------------------------------

/** Game code moved a slider this run (`game.sliders.set`): the panel shows it as set by the game. */
export function noteGameValue(id: string, value: SliderValue): void {
  const slider = findSlider(id)
  if (!slider) return
  const v = coerceSliderValue(slider, value)
  if (v === null) return
  const current = slidersStore.getState().gameValues
  if (current[id] === v) return
  slidersStore.setState({ gameValues: { ...current, [id]: v } })
}

function forgetGameValue(id: string): void {
  const current = slidersStore.getState().gameValues
  if (!(id in current)) return
  const next = { ...current }
  delete next[id]
  slidersStore.setState({ gameValues: next })
}

/** Something in the running game keeps changing what a slider sets (physics, code). */
export function noteFight(id: string, target: string, note: string): void {
  const current = slidersStore.getState().fights
  const list = current[id] ?? []
  const line = `${target}: ${note}`
  if (list.includes(line) || list.length >= 6) return
  slidersStore.setState({ fights: { ...current, [id]: [...list, line] } })
}

playStore.subscribe((state, previous) => {
  if (state.status === 'stopped' && previous.status !== 'stopped') {
    const s = slidersStore.getState()
    if (Object.keys(s.gameValues).length || Object.keys(s.fights).length) slidersStore.setState({ gameValues: {}, fights: {} })
  }
})

/** Whether a scene path is a scene file. */
export const isSceneFile = (path: string) => path.toLowerCase().endsWith(SCENE_FILE_SUFFIX)
