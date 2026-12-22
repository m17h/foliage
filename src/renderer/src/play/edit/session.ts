/**
 * The editor side of changing the paused game (BUILD-PLAN 4g; design in
 * docs/design/2026-12-08-pause-edit.md §1). The play controller binds it to
 * the running game's frame; it starts and ends editing with Pause and
 * Continue, keeps the game told what is selected and locked, asks it what is
 * under a point and where objects are, and holds the bridge that turns scene
 * changes into live messages (bridge.ts).
 *
 * Every edit still goes through `sceneStore` (undo, autosave); nothing here
 * writes the scene. Messages from the game arrive through `editFromGame`.
 */
import { Matrix4 } from 'three'
import type { EditCamera, EntityPose, GameMessage, HostMessage, PickHit, UiHit, UiRect, UiRef } from '@shared/play'
import { EDIT_POSES_MAX, UI_NODE_BOXES_MAX } from '@shared/play'
import type { SceneDoc } from '@shared/scene'
import { findEntity } from '@shared/scene-ops'
import { onHistoryMove, sceneStore, type SceneState } from '@/store/scene'
import { worldMatrix } from '@/world/transforms'
import type { SetTransform } from '../entity-changes'
import { LiveBridge } from './bridge'
import { startFromGame, withChannels } from './start-pose'
import { endEditState, noteSaved, pauseEditStore, resetPauseEdit, startKey } from './store'
import { UndoMemory, type LocalPose } from './undo-memory'

export interface EditLink {
  /** Posts to the running game; false when none runs. */
  post(message: HostMessage): boolean
}

/** A pick unanswered for this long means the game is not answering (hung, or stopped by an error). */
export const PICK_TIMEOUT_MS = 500

let link: EditLink | null = null
let requestId = 0
const picks = new Map<number, { resolve: (answer: PickAnswer | null) => void; timer: ReturnType<typeof setTimeout> }>()
const poseRequests = new Map<number, { resolve: (poses: Record<string, EntityPose | null> | null) => void; timer: ReturnType<typeof setTimeout> }>()
const boxRequests = new Map<number, { resolve: (boxes: Record<string, UiRect | null> | null) => void; timer: ReturnType<typeof setTimeout> }>()
let hoverInFlight = false
let hoverNext: { x: number; y: number } | null | undefined
/** The pointer is over the game (the latest `hover` had a point). */
let hoverWanted = false
let unsubscribers: Array<() => void> = []
let posesTimer: ReturnType<typeof setTimeout> | undefined

export interface PickAnswer {
  ui: UiHit | null
  hits: PickHit[]
}

/** The steps made on the paused game and where things were in the game before each (undo-memory.ts). */
export const undoMemory = new UndoMemory()

const post = (message: HostMessage): boolean => link?.post(message) ?? false

/** The scene file's world matrix of an object's parent (when the game has no such parent). */
function docParentWorld(id: string): Matrix4 | null {
  const doc = sceneStore.getState().doc
  const entity = doc ? findEntity(doc, id) : undefined
  return doc && entity?.parent ? worldMatrix(doc, entity.parent) : null
}

/** Moves sent to the game: the known pose follows at once, so the handles never wait for an answer. */
function moved(change: SetTransform): void {
  const poses = pauseEditStore.getState().poses
  const pose = poses[change.entityId]
  if (!pose) return
  pauseEditStore.setState({ poses: { ...poses, [change.entityId]: withChannels(pose, change, docParentWorld(change.entityId)) } })
}

export const bridge = new LiveBridge({ post: (message) => void post(message), moved })

/** Connects the session to the play controller (once). */
export function bindEditSession(next: EditLink | null): void {
  link = next
  if (!next) stopSession()
}

/** The scene the game is in (`started`): the bridge sends only while that scene is open. */
export function setGameScene(scene: string): void {
  if (pauseEditStore.getState().gameScene !== scene) pauseEditStore.setState({ gameScene: scene, later: {}, poses: {}, spawned: null, ui: null, uiRect: null })
}

/** Whether edits of the open scene reach the game (it plays that scene). */
export function sceneIsLive(path: string | null): boolean {
  const game = pauseEditStore.getState().gameScene
  return !!path && path === game
}

// --- editing on and off ---------------------------------------------------------------------------

/** Ids of objects locked in the editor (the game never picks or hovers them, nor what hangs from them). */
export function lockedIds(doc: SceneDoc | null): string[] {
  if (!doc) return []
  return doc.entities.filter((e) => (e.components as Record<string, unknown>).locked === true).map((e) => e.id)
}

let lastLocked = ''

function sendLocked(force = false): void {
  const locked = lockedIds(sceneStore.getState().doc)
  const key = locked.join('\n')
  if (!force && key === lastLocked) return
  lastLocked = key
  post({ type: 'edit', on: true, locked })
}

/** What the game outlines: the selected objects of the scene (when it plays it), the spawned one, the UI piece. */
function sendHighlight(): void {
  const state = pauseEditStore.getState()
  if (!state.editing) return
  const scene = sceneStore.getState()
  const selected = sceneIsLive(scene.path) ? [...scene.selection] : []
  if (state.spawned) selected.push(state.spawned.id)
  post({ type: 'edit-highlight', selected, ui: state.ui ? uiRefOf(state.ui) : null })
}

export function uiRefOf(hit: UiHit): UiRef {
  const { kind: _kind, label: _label, rect: _rect, text: _text, outer: _outer, ...ref } = hit
  return ref
}

/** Pause: the game starts answering picks and drawing outlines. */
export function startEditing(): void {
  if (!link) return
  pauseEditStore.setState({ editing: true, unresponsive: false })
  lastLocked = ''
  sendLocked(true)
  sendHighlight()
  refreshPoses()
  stopWatching()
  unsubscribers.push(sceneStore.subscribe(onScene))
  unsubscribers.push(pauseEditStore.subscribe((state, previous) => {
    if (state.spawned !== previous.spawned || state.ui !== previous.ui) sendHighlight()
  }))
}

/** Objects whose start just changed: the next place the game reports for them is where it stands them (`settled`). */
const settling = new Set<string>()

function onScene(state: SceneState, previous: SceneState): void {
  if (!pauseEditStore.getState().editing) return
  // A start changed (typed, Start here, a drag let go, undo): where the game then puts it is "at its start".
  if (!state.gestureBase && state.doc && previous.doc && (state.doc !== previous.doc || previous.gestureBase)) {
    for (const id of state.selection) {
      const now = findEntity(state.doc, id)
      const was = previous.gestureBase ? findEntity(previous.gestureBase, id) : findEntity(previous.doc, id)
      if (now && (!was || was.transform !== now.transform)) settling.add(id)
    }
    if (settling.size && previous.gestureBase) schedulePoses()
  }
  if (state.selection !== previous.selection || state.path !== previous.path) {
    // Picking an object of the scene lets go of a spawned one and of a UI piece (and the other way round).
    if (state.selection.length && state.selection !== previous.selection) pauseEditStore.setState({ spawned: null, ui: null, uiRect: null })
    sendHighlight()
    refreshPoses()
  }
  // A new step made while paused: a short "Saved" note (the scene autosaves; Stop keeps it).
  const step = state.past.at(-1)
  if (step && step !== previous.past.at(-1) && step.id !== previous.past.at(-1)?.id && state.future.length === 0 && sceneIsLive(state.path)) noteStep(step.label)
  if (state.doc !== previous.doc) {
    sendLocked()
    // Committed moves (not drags): where the selection is now in the game, children included.
    if (!state.gestureBase && previous.doc && state.doc && state.doc.entities !== previous.doc.entities) schedulePoses()
  }
}

/** "Crate starts here now", "Saved: Use stone on Crate" (the AI's own steps and reloads are not the person's). */
export function savedText(label: string): { text: string; undo: boolean } | null {
  if (/^Agent:/.test(label) || label === 'External change') return null
  // The game's UI placed, sized or retyped by hand (ui-docs/ui-edit.ts).
  const ui = /^(Place|Size|Widen|Retype|Reorder) (.+)$/.exec(label)
  if (ui) {
    const [, verb, what] = ui
    const many = / and |s$/.test(what!)
    const stay = many ? 'stay' : 'stays'
    const text = verb === 'Place' || verb === 'Reorder' ? `${what} ${stay} here now` : verb === 'Size' ? `${what} ${stay} this size now` : verb === 'Widen' ? `${what} ${stay} this wide now` : `${what} ${many ? 'say' : 'says'} this now`
    return { text, undo: true }
  }
  const transform = /^(Move|Rotate|Scale|Nudge) (.+)$/.exec(label)
  // "Move object" is a move in the Objects panel (another parent), not a new place.
  if (transform && transform[2] !== 'object') {
    const [, verb, what] = transform
    // "Move 3 entities" (older labels) reads "3 objects".
    const name = what!.replace(/^(\d+) entities$/, '$1 objects')
    const starts = /^\d+ objects$/.test(name) ? 'start' : 'starts'
    if (verb === 'Rotate') return { text: `${name} ${starts} turned like this now`, undo: true }
    if (verb === 'Scale') return { text: `${name} ${starts} this size now`, undo: true }
    return { text: `${name} ${starts} here now`, undo: true }
  }
  return { text: `Saved: ${label}`, undo: true }
}

/** Shows the short "Saved" note for a new undo step with this label. */
export function noteStep(label: string): void {
  const saved = savedText(label)
  if (saved) noteSaved(saved.text, { undo: saved.undo })
}

function stopWatching(): void {
  for (const off of unsubscribers) off()
  unsubscribers = []
}

/** Continue: drags end and are kept, the game drops outlines and the Look around camera. */
export function endEditing(): void {
  const scene = sceneStore.getState()
  if (scene.gestureBase) scene.endGesture('Edit')
  bridge.flush()
  stopWatching()
  clearTimeout(posesTimer)
  if (pauseEditStore.getState().editing) post({ type: 'edit', on: false })
  hoverInFlight = false
  hoverNext = undefined
  endEditState()
  settleAll()
}

/** Stop: everything goes (the scene keeps every change). */
export function stopSession(): void {
  const scene = sceneStore.getState()
  if (scene.gestureBase) scene.endGesture('Edit')
  stopWatching()
  clearTimeout(posesTimer)
  bridge.reset()
  undoMemory.clear()
  hoverInFlight = false
  hoverNext = undefined
  settleAll()
  resetPauseEdit()
}

function settleAll(): void {
  for (const [id, waiting] of picks) {
    clearTimeout(waiting.timer)
    waiting.resolve(null)
    picks.delete(id)
  }
  for (const [id, waiting] of poseRequests) {
    clearTimeout(waiting.timer)
    waiting.resolve(null)
    poseRequests.delete(id)
  }
  for (const [id, waiting] of boxRequests) {
    clearTimeout(waiting.timer)
    waiting.resolve(null)
    boxRequests.delete(id)
  }
}

// --- asking the game --------------------------------------------------------------------------

/** What is under a point of the game view (CSS px), front to back; null when the game did not answer. */
export function pick(x: number, y: number, options: { max?: number; ui?: boolean } = {}): Promise<PickAnswer | null> {
  const id = ++requestId
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      picks.delete(id)
      if (pauseEditStore.getState().editing) pauseEditStore.setState({ unresponsive: true })
      resolve(null)
    }, PICK_TIMEOUT_MS)
    picks.set(id, { resolve, timer })
    if (!post({ type: 'pick', requestId: id, x, y, ...(options.max ? { max: options.max } : {}), ...(options.ui === false ? { ui: false } : {}) })) {
      clearTimeout(timer)
      picks.delete(id)
      resolve(null)
    }
  })
}

/** The pointer is over a point of the game (null: it left). One question in flight; the latest wins. */
export function hover(at: { x: number; y: number } | null): void {
  if (!pauseEditStore.getState().editing) return
  hoverWanted = at !== null
  // Gone at once (a drag or a drop began, the pointer left): an answer still on its way never brings it back.
  if (!at && pauseEditStore.getState().hover) pauseEditStore.setState({ hover: null })
  if (hoverInFlight) {
    hoverNext = at
    return
  }
  hoverInFlight = true
  hoverNext = undefined
  if (!post({ type: 'edit-hover', at })) hoverInFlight = false
  if (!at) pauseEditStore.setState({ hover: null })
}

/** Where these objects are in the game now. */
export function poses(ids: readonly string[]): Promise<Record<string, EntityPose | null> | null> {
  const list = [...new Set(ids)].slice(0, EDIT_POSES_MAX)
  if (!list.length) return Promise.resolve({})
  const id = ++requestId
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      poseRequests.delete(id)
      resolve(null)
    }, 2000)
    poseRequests.set(id, { resolve, timer })
    if (!post({ type: 'edit-poses', requestId: id, ids: list })) {
      clearTimeout(timer)
      poseRequests.delete(id)
      resolve(null)
    }
  })
}

/** Where these nodes of a UI document are drawn in the game now (view px; null: the game did not answer). */
export function uiBoxes(doc: string, nodes: readonly string[]): Promise<Record<string, UiRect | null> | null> {
  const list = [...new Set(nodes)].slice(0, UI_NODE_BOXES_MAX)
  if (!list.length) return Promise.resolve({})
  const id = ++requestId
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      boxRequests.delete(id)
      resolve(null)
    }, 1000)
    boxRequests.set(id, { resolve, timer })
    if (!post({ type: 'edit-ui-boxes', requestId: id, doc, nodes: list })) {
      clearTimeout(timer)
      boxRequests.delete(id)
      resolve(null)
    }
  })
}

/** Asks where the selected objects are (the handles and the inspector's "Moved during play"). */
export function refreshPoses(): void {
  const scene = sceneStore.getState()
  if (!sceneIsLive(scene.path)) return
  void poses(scene.selection)
}

function schedulePoses(): void {
  clearTimeout(posesTimer)
  posesTimer = setTimeout(refreshPoses, 80)
}

/** Look around: the game draws from this camera (null: its own again). */
export function setEditCamera(camera: EditCamera | null): void {
  post({ type: 'edit-camera', camera })
}

// --- answers --------------------------------------------------------------------------------------

type EditAnswer = Extract<GameMessage, { type: 'pick' | 'edit-hovered' | 'edit-view' | 'poses' | 'edit-applied' | 'edit-ui-rect' | 'ui-node-boxes' }>

/** A message of the game about editing (the controller checked it). */
export function editFromGame(message: EditAnswer): void {
  const state = pauseEditStore.getState()
  if (state.unresponsive) pauseEditStore.setState({ unresponsive: false })
  switch (message.type) {
    case 'pick': {
      const waiting = picks.get(message.requestId)
      if (!waiting) return
      picks.delete(message.requestId)
      clearTimeout(waiting.timer)
      // What was hit is where it is now (the handles start from it).
      const known: Record<string, EntityPose | null> = {}
      const backdrops: Record<string, boolean> = {}
      for (const hit of message.hits) {
        known[hit.id] = hit.pose
        if (!!hit.backdrop !== !!state.backdrops[hit.id]) backdrops[hit.id] = !!hit.backdrop
      }
      if (message.hits.length) {
        const now = pauseEditStore.getState()
        pauseEditStore.setState({ poses: { ...now.poses, ...known }, ...(Object.keys(backdrops).length ? { backdrops: { ...now.backdrops, ...backdrops } } : {}) })
      }
      waiting.resolve({ ui: message.ui, hits: message.hits })
      return
    }
    case 'edit-hovered': {
      hoverInFlight = false
      if (state.editing) pauseEditStore.setState({ hover: message.at && hoverWanted ? { at: message.at, hit: message.hit, ui: message.ui } : null })
      if (hoverNext !== undefined) {
        const next = hoverNext
        hoverNext = undefined
        hover(next)
      }
      return
    }
    case 'edit-view':
      if (state.editing) pauseEditStore.setState({ view: { camera: message.camera, size: message.size, flat: message.flat, free: message.free } })
      return
    case 'poses': {
      const next = { ...state.poses }
      for (const { id, pose } of message.poses) next[id] = pose
      let settled = state.settled
      if (message.requestId !== null && settling.size) {
        const doc = sceneStore.getState().doc
        for (const { id, pose } of message.poses) {
          const entity = doc && settling.has(id) ? findEntity(doc, id) : undefined
          if (!entity || !pose) continue
          settling.delete(id)
          settled = { ...settled, [id]: { start: startKey(entity.transform), live: startFromGame(pose, docParentWorld(id)) } }
        }
      }
      pauseEditStore.setState(settled === state.settled ? { poses: next } : { poses: next, settled })
      if (message.requestId !== null) {
        const waiting = poseRequests.get(message.requestId)
        if (waiting) {
          poseRequests.delete(message.requestId)
          clearTimeout(waiting.timer)
          waiting.resolve(Object.fromEntries(message.poses.map((p) => [p.id, p.pose])))
        }
      }
      return
    }
    case 'edit-applied': {
      const was = state.later[message.entityId] ?? []
      const merged = [...new Set([...was, ...message.later])]
      if (merged.length !== was.length) pauseEditStore.setState({ later: { ...state.later, [message.entityId]: merged } })
      if (state.editing && message.later.length) noteSaved('Saved · shows the next time you play')
      return
    }
    case 'edit-ui-rect':
      if (state.ui) pauseEditStore.setState({ uiRect: state.ui.spot ? (message.rect ? state.ui.spot : null) : message.rect })
      return
    case 'ui-node-boxes': {
      const waiting = boxRequests.get(message.requestId)
      if (!waiting) return
      boxRequests.delete(message.requestId)
      clearTimeout(waiting.timer)
      waiting.resolve(Object.fromEntries(message.boxes.map((b) => [b.node, b.rect])))
      return
    }
  }
}

// --- undo while paused ------------------------------------------------------------------------------

/** Records where the dragged objects were in the game before the step just made (the newest undo step). */
export function rememberStep(before: ReadonlyMap<string, LocalPose>, stepIdBefore: number | null): void {
  const step = sceneStore.getState().past.at(-1)
  if (!step || step.id === stepIdBefore) return
  undoMemory.record(step.id, before)
}

/** Where the objects moved by these steps (oldest first) were in the game before the first of them. */
export function rememberedPosesSince(steps: readonly number[]): Map<string, LocalPose> {
  const out = new Map<string, LocalPose>()
  for (const id of steps) for (const [entity, pose] of undoMemory.before(id) ?? []) out.set(entity, { ...pose, ...out.get(entity) })
  return out
}

let historyHooked = false

/** Undo of a step made on the paused game puts objects back where they were in the game (once, at startup). */
export function watchHistory(): () => void {
  if (historyHooked) return () => undefined
  historyHooked = true
  const off = onHistoryMove((entry, direction) => {
    if (direction === 'undo' && sceneIsLive(sceneStore.getState().path)) bridge.undoing(undoMemory.before(entry.id))
  })
  return () => {
    historyHooked = false
    off()
  }
}
