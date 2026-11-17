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
  SLIDERS_FILE,
  coerceSliderValue,
  parseSliders,
  serializeSliders,
  validateSliders,
  type Slider,
  type SliderValue,
  type SlidersDoc,
} from '@shared/sliders/format'
import { anchorTarget, applyToMaterial, applyToScene, applyToTerrain, planSlider, resolveTarget, withCaptures, type SliderContext, type TargetWrite } from '@shared/sliders/apply'
import { isSceneTarget, parseOn, sceneTerrainPath } from '@shared/sliders/address'
import { materialFileText, parseMaterialFile, type MaterialFields } from '@shared/material'
import { parseScene, serializeScene, type SceneDoc } from '@shared/scene'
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

/** Scene targets in scenes that are not open: their files are patched (when a gesture ends). */
async function writeOtherScenes(slider: Slider, value: SliderValue, mode: 'value' | 'putBack'): Promise<Slider> {
  const open = sceneStore.getState().path
  const scenes = new Set<string>()
  for (const t of slider.targets) {
    const parsed = parseOn(t.on)
    if (parsed.ok && isSceneTarget(parsed.on) && t.scene && t.scene !== open) scenes.add(t.scene)
  }
  let result = slider
  for (const path of scenes) {
    const text = await io?.read(path)
    const parsed = text ? parseScene(text) : null
    if (!parsed?.ok) continue
    const only: Slider = { ...result, targets: result.targets.map((t) => (t.scene === path ? { ...t, scene: undefined } : { ...t, on: '__other__' })) }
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
 */
export function fillScenes(doc: SlidersDoc): SlidersDoc {
  const open = sceneStore.getState().path
  if (!open) return doc
  let changed = false
  const sliders = doc.sliders.map((s) => {
    if (!s.targets.some((t) => !t.scene)) return s
    const targets = s.targets.map((t) => {
      if (t.scene) return t
      const parsed = parseOn(t.on)
      if (!parsed.ok || !isSceneTarget(parsed.on)) return t
      changed = true
      return { ...t, scene: open }
    })
    return { ...s, targets }
  })
  return changed ? { ...doc, sliders } : doc
}

/** Fingerprint of what decides a slider's targets' values (not its label or group). */
function driveKey(slider: Slider): string {
  return JSON.stringify([slider.kind, slider.min, slider.max, slider.options, slider.value, slider.targets.map((t) => ({ ...t, base: undefined, origin: undefined }))])
}

/**
 * Moves the world from one set of sliders to another: sliders whose value or
 * targets changed are applied; `putBack` ids (sliders gone in `to`) restore
 * their targets' bases. Returns `to` with any newly recorded bases.
 */
function transition(from: SlidersDoc, to: SlidersDoc, putBack: readonly string[], options: { live?: boolean; quiet?: readonly string[] } = {}): SlidersDoc {
  const before = new Map(from.sliders.map((s) => [s.id, s]))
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
    if (gone && !to.sliders.some((s) => s.id === id)) applySlider(gone, gone.value, { mode: 'putBack' })
  }
  if (!options.live) void patchOtherScenes(from, to)
  return changed ? { ...to, sliders } : to
}

async function patchOtherScenes(from: SlidersDoc, to: SlidersDoc): Promise<void> {
  const open = sceneStore.getState().path
  const before = new Map(from.sliders.map((s) => [s.id, s]))
  for (const s of to.sliders) {
    const was = before.get(s.id)
    if (was && driveKey(was) === driveKey(s)) continue
    if (!s.targets.some((t) => t.scene && t.scene !== open)) continue
    const next = await writeOtherScenes(s, s.value, 'value')
    if (next !== s) replaceQuietly(next)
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
export function commitSliders(label: string, next: SlidersDoc, options: { putBack?: string[]; putBackOnUndo?: string[]; quiet?: string[] } = {}): SlidersDoc | null {
  const state = slidersStore.getState()
  if (!state.connected || state.loading) return null
  const checked = validateSliders(next)
  if (!checked.ok) throw new Error(checked.error)
  const before = state.doc
  const sceneBefore = sceneStore.getState().doc
  const after = transition(before, fillScenes(checked.doc), options.putBack ?? [], { quiet: options.quiet })
  // The AI's sliders never move what the user locked in the open scene: put everything back and say why.
  const sceneAfter = sceneStore.getState().doc
  if (isAiEdit() && sceneBefore && sceneAfter && sceneAfter !== sceneBefore) {
    const problems = lockProblems(sceneBefore, sceneAfter)
    if (problems.length) {
      transition(after, before, options.putBackOnUndo ?? [], { live: true })
      if (sceneStore.getState().doc !== sceneBefore) writeSceneDoc(sceneBefore)
      throw new Error(lockRefusal(problems))
    }
  }
  setDocQuietly(after)
  pushStep({ label, before, after, putBackForward: options.putBack ?? [], putBackBackward: options.putBackOnUndo ?? [] })
  return after
}

function undoStep(): void {
  const { past, future, doc } = slidersStore.getState()
  const step = past[past.length - 1]
  if (!step) return
  dragging = null
  const restored = transition(doc, step.before, step.putBackBackward)
  setDocQuietly(restored)
  slidersStore.setState({ past: past.slice(0, -1), future: [...future, { ...step, stamp: nextHistoryStamp(step.stamp) }] })
  bumpHistory()
}

function redoStep(): void {
  const { past, future, doc } = slidersStore.getState()
  const step = future[future.length - 1]
  if (!step) return
  dragging = null
  const after = transition(doc, step.after, step.putBackForward)
  setDocQuietly(after)
  slidersStore.setState({ past: [...past, { ...step, stamp: nextHistoryStamp(step.stamp) }], future: future.slice(0, -1) })
  bumpHistory()
}

registerWorldHistory({
  lastUndo: () => slidersStore.getState().past.at(-1) ?? null,
  nextRedo: () => slidersStore.getState().future.at(-1) ?? null,
  undo: undoStep,
  redo: redoStep,
})

// --- gestures -----------------------------------------------------------------------------

let dragging: { id: string; before: SlidersDoc; label: string } | null = null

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
  dragging = { id, before: slidersStore.getState().doc, label: `Move ${slider.label}` }
  slidersStore.setState({ dragging: id })
  void prepareTargets(slider)
}

/** A value while dragging (or typing): targets follow; heavy ones a few times a second. */
export function dragTo(id: string, value: unknown): void {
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
  const drag = dragging
  dragging = null
  if (slidersStore.getState().dragging !== null) slidersStore.setState({ dragging: null })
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
  void patchOtherScenes(drag.before, after)
  pushStep({ label: drag.label, before: drag.before, after, putBackForward: [], putBackBackward: [] })
}

/** A discrete change (typed, stepped, reset, a switch, a choice): one undo step. */
export function setValue(id: string, value: unknown, label?: string): boolean {
  const slider = findSlider(id)
  if (!slider) return false
  const v = coerceSliderValue(slider, value)
  if (v === null) return false
  if (v === slider.value) return true
  void prepareTargets(slider).then(() => {
    const current = findSlider(id)
    if (!current) return
    commitSliders(label ?? `Set ${current.label}`, withValue(slidersStore.getState().doc, id, v))
  })
  return true
}

// --- file sync ------------------------------------------------------------------------------

export interface SlidersIo {
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>
}

/** Paths we wrote (materials): their watcher echo is ours. */
const ownWrites = new Set<string>()

export interface SlidersConnection {
  fileChanged(path: string): void
  flush(): Promise<void>
  disconnect(): void
}

let session = 0

export function connectSliders(nextIo: SlidersIo): SlidersConnection {
  const id = ++session
  const live = () => id === session
  io = nextIo
  materials.clear()
  dragging = null
  flushThrottles()
  slidersStore.setState({ ...initial(), loading: true, connected: true })

  let diskText: string | null = null
  const echoes: string[] = []
  let writing: Promise<void> | null = null
  let pending: SlidersDoc | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let reloadAfterWrite = false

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
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      startWrite()
    }, SAVE_DELAY_MS)
  }

  const load = async (initialLoad: boolean) => {
    const text = await nextIo.read(SLIDERS_FILE).catch(() => null)
    if (!live()) return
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
    const filled = fillScenes(parsed.doc)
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
    fileChanged(path) {
      if (!live()) return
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
    s.targets.forEach((t, i) => {
      const r = resolveTarget(t, i, ctx)
      if (r.error || (r.on && isSceneTarget(r.on) && !r.inOpenScene)) return
      const anchor = anchorTarget(s, s.value, t, r, ctx)
      if (!anchor) return
      if (!anchor.exact) inexact.push(s.id)
      if (JSON.stringify(anchor.target) === JSON.stringify(t)) return
      if (targets === s.targets) targets = targets.slice()
      targets[i] = anchor.target
      changed = true
    })
    return targets === s.targets ? s : { ...s, targets }
  })
  if (changed) setDocQuietly({ ...state.doc, sliders })
  const handEdited = [...new Set(inexact)]
  if (JSON.stringify(handEdited) !== JSON.stringify(state.handEdited)) slidersStore.setState({ handEdited })
}

/** Whether a slider is being dragged (the running game defers costly rebuilds until it ends). */
export function isDragging(): boolean {
  return dragging !== null
}

sceneStore.subscribe((state, previous) => {
  if (state.doc !== previous.doc || state.gestureBase !== previous.gestureBase) scheduleHandEditCheck()
})
terrainStore.subscribe((state, previous) => {
  if (state.docVersion !== previous.docVersion) scheduleHandEditCheck()
})
