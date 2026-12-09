/**
 * Scene store: the open scene document, the selection and undo history.
 *
 * Documents are immutable (see `@shared/scene-ops`), so history is a stack of
 * document references. All edits — from panels, the viewport, or agents via
 * Engine RPC — go through `commit` (one undo step) or a gesture (many live
 * updates collapsed into one undo step, e.g. dragging a gizmo).
 *
 * The AI's edits (see `ai-edits.ts`) are held to two rules: they never change
 * what the user locked (`@shared/scene-locks`; the edit is refused with a
 * message the AI can act on), and they never cut off a drag the user is in
 * the middle of (Engine RPC waits for the drag to end, see
 * `waitForGestureEnd`; one that still arrives mid-drag lands as its own undo
 * step and the drag carries on).
 *
 * Use `useSceneStore(selector)` in components and `sceneStore.getState()`
 * elsewhere.
 */
import { create } from 'zustand'
import { intoActiveLayer } from '@/layers2d/placement'
import type { Entity, SceneDoc, Vec3 } from '@shared/scene'
import { lockProblems, lockRefusal } from '@shared/scene-locks'
import { checkAiCalls, isAiEdit } from './ai-edits'
import { newEditStamp, nextHistoryStamp } from './history-stamp'
import {
  addEntity,
  createEntity,
  duplicateEntities,
  findEntity,
  removeEntities,
  reparentEntity,
  topLevelOnly,
  updateEntity,
  type EntityPatch,
  type EntityPreset,
} from '@shared/scene-ops'

const MAX_HISTORY = 200

export interface HistoryEntry {
  label: string
  doc: SceneDoc
  selection: string[]
  /** The step's identity: the same while it is undone and redone. */
  id: number
  /** When the step last moved (made, undone or redone): orders it against other histories (`history-stamp.ts`). */
  stamp: number
}

export type SelectMode = 'replace' | 'add' | 'toggle'
type DocUpdater = (doc: SceneDoc) => SceneDoc

export interface SceneState {
  /** The open scene, or null when none is loaded. */
  doc: SceneDoc | null
  /** Project-relative path of the open scene file. */
  path: string | null
  /** Selected entity ids, in selection order. The last one is the "primary". */
  selection: string[]
  /** Document that matches what is on disk; `doc !== savedDoc` means unsaved changes. */
  savedDoc: SceneDoc | null
  /** Exact text last read from or written to disk. */
  savedText: string | null
  /** Set when the scene file on disk is invalid (e.g. a bad external edit). */
  fileError: string | null
  past: HistoryEntry[]
  future: HistoryEntry[]
  /** Document at the start of the active gesture, if any. */
  gestureBase: SceneDoc | null

  // --- lifecycle
  load(doc: SceneDoc, path: string, text: string): void
  unload(): void
  /** Replaces the document with one read from disk (external edit). Undoable. */
  replaceFromDisk(doc: SceneDoc, text: string): void
  markSaved(doc: SceneDoc, text: string): void
  setFileError(error: string | null): void

  // --- editing
  /** Applies a change as a single undo step. No-op if the updater returns the same doc. */
  commit(label: string, update: DocUpdater): void
  /** Starts a gesture: subsequent `updateGesture` calls are live but not individually undoable. */
  beginGesture(): void
  updateGesture(update: DocUpdater): void
  /** Ends the gesture, recording one undo step if anything changed. */
  endGesture(label: string): void
  /** Ends the gesture and restores the document from before it started. */
  cancelGesture(): void
  undo(): void
  redo(): void

  // --- selection
  select(ids: string | readonly string[], mode?: SelectMode): void
  clearSelection(): void

  // --- convenience commands (each is one undo step)
  /** `components` adds parts to the preset's own (the manual Add menus give shapes Collision, for one). `position` places it. */
  createFromPreset(preset: EntityPreset, options?: { parent?: string | null; select?: boolean; components?: Partial<Entity['components']>; position?: Vec3; name?: string }): string | null
  deleteEntities(ids: readonly string[]): void
  deleteSelection(): void
  duplicateSelection(): void
  renameEntity(id: string, name: string): void
  patchEntity(id: string, patch: EntityPatch, label?: string): void
  moveEntity(id: string, parent: string | null, beforeId?: string | null): void
}

/** Throws (nothing changes) when an AI edit would change something the user locked. */
function guardLocks(before: SceneDoc, after: SceneDoc): void {
  const problems = lockProblems(before, after)
  if (problems.length) throw new Error(lockRefusal(problems))
}

type HistoryMoveListener = (entry: HistoryEntry, direction: 'undo' | 'redo') => void
const historyListeners = new Set<HistoryMoveListener>()

/**
 * Hears every undo and redo of the scene just before the document changes, with the step that
 * moves (its `id` stays the same while it is undone and redone). The paused game's bridge uses it
 * to put a moved object back where it was in the game, not where the file had it (play/edit).
 */
export function onHistoryMove(listener: HistoryMoveListener): () => void {
  historyListeners.add(listener)
  return () => historyListeners.delete(listener)
}

function historyMoved(entry: HistoryEntry, direction: 'undo' | 'redo'): void {
  for (const listener of historyListeners) {
    try {
      listener(entry, direction)
    } catch {
      // A listener never stops an undo.
    }
  }
}

function pruneSelection(doc: SceneDoc | null, selection: string[]): string[] {
  if (!doc) return []
  const next = selection.filter((id) => findEntity(doc, id))
  return next.length === selection.length ? selection : next
}

export const useSceneStore = create<SceneState>((set, get) => {
  let gestureSelection: string[] | null = null
  /** Pushes the current state onto the undo stack and installs `doc`. `byAi`: the AI made this step (default: an AI call is changing things now). */
  const pushHistory = (label: string, base: SceneDoc, doc: SceneDoc, selection?: string[], byAi?: boolean) => {
    const state = get()
    const stamp = newEditStamp(byAi)
    const entry: HistoryEntry = { label, doc: base, selection: gestureSelection ?? state.selection, id: stamp, stamp }
    gestureSelection = null
    set({
      doc,
      past: [...state.past, entry].slice(-MAX_HISTORY),
      future: [],
      selection: pruneSelection(doc, selection ?? state.selection),
    })
  }

  return {
    doc: null,
    path: null,
    selection: [],
    savedDoc: null,
    savedText: null,
    fileError: null,
    past: [],
    future: [],
    gestureBase: null,

    load(doc, path, text) {
      gestureSelection = null
      set({
        doc,
        path,
        selection: [],
        savedDoc: doc,
        savedText: text,
        fileError: null,
        past: [],
        future: [],
        gestureBase: null,
      })
    },

    unload() {
      gestureSelection = null
      set({
        doc: null,
        path: null,
        selection: [],
        savedDoc: null,
        savedText: null,
        fileError: null,
        past: [],
        future: [],
        gestureBase: null,
      })
    },

    replaceFromDisk(doc, text) {
      const state = get()
      if (!state.doc) return
      // Install the disk baseline atomically; subscribers must never autosave a reload.
      const base = state.gestureBase ?? state.doc
      const selection = gestureSelection ?? state.selection
      gestureSelection = null
      // A file changed on disk: never counted as the AI's step (its undo stays the user's).
      const stamp = newEditStamp(false)
      set({
        doc, savedDoc: doc, savedText: text, fileError: null, gestureBase: null,
        selection: pruneSelection(doc, state.selection),
        past: [...state.past, { label: 'External change', doc: base, selection, id: stamp, stamp }].slice(-MAX_HISTORY),
        future: [],
      })
    },

    markSaved(doc, text) {
      if (!get().doc) return
      set({ savedDoc: doc, savedText: text, fileError: null })
    },

    setFileError(error) {
      set({ fileError: error })
    },

    commit(label, update) {
      const state = get()
      if (!state.doc) return
      const ai = isAiEdit()
      // A stopped or stale AI call (its turn ended, another scene is open now) changes nothing.
      if (ai) checkAiCalls()
      if (state.gestureBase && ai) {
        // The user is mid-drag: the AI's change becomes its own step between the drag's
        // part so far and the rest of it, and the drag carries on from the changed scene.
        const current = state.doc
        const next = update(current)
        if (next === current) return
        guardLocks(current, next)
        get().endGesture('Edit')
        pushHistory(label, current, next)
        gestureSelection = get().selection
        set({ gestureBase: next })
        return
      }
      if (state.gestureBase) get().endGesture('Edit')
      const base = get().doc!
      const next = update(base)
      if (next === base) return
      if (ai) guardLocks(base, next)
      pushHistory(label, base, next)
    },

    beginGesture() {
      const state = get()
      if (!state.doc || state.gestureBase) return
      gestureSelection = state.selection
      set({ gestureBase: state.doc })
    },

    updateGesture(update) {
      const state = get()
      if (!state.doc || !state.gestureBase) return
      const next = update(state.doc)
      if (next !== state.doc) set({ doc: next, selection: pruneSelection(next, state.selection) })
    },

    endGesture(label) {
      const state = get()
      const base = state.gestureBase
      if (!base || !state.doc) return
      set({ gestureBase: null })
      // Drags are the user's, even when an AI edit ends one (commit, mid-drag).
      if (state.doc !== base) pushHistory(label, base, state.doc, undefined, false)
      else gestureSelection = null
    },

    cancelGesture() {
      const base = get().gestureBase
      if (base) set({ doc: base, gestureBase: null, selection: pruneSelection(base, gestureSelection ?? get().selection) })
      gestureSelection = null
    },

    undo() {
      const state = get()
      const ai = isAiEdit()
      if (ai) checkAiCalls()
      if (state.gestureBase && ai) throw new Error('Not done: the user is dragging something right now. Try again in a moment.')
      if (state.gestureBase) get().cancelGesture()
      const { doc, past, future, selection } = get()
      const entry = past[past.length - 1]
      if (!doc || !entry) return
      // The AI's undo is a change like any other: it cannot unlock or change what the user locked.
      if (ai) guardLocks(doc, entry.doc)
      historyMoved(entry, 'undo')
      set({
        doc: entry.doc,
        selection: pruneSelection(entry.doc, entry.selection),
        past: past.slice(0, -1),
        future: [...future, { label: entry.label, doc, selection, id: entry.id, stamp: nextHistoryStamp(entry.stamp) }],
      })
    },

    redo() {
      const { doc, past, future, selection, gestureBase } = get()
      const entry = future[future.length - 1]
      if (!doc || !entry || gestureBase) return
      if (isAiEdit()) {
        checkAiCalls()
        guardLocks(doc, entry.doc)
      }
      historyMoved(entry, 'redo')
      set({
        doc: entry.doc,
        selection: pruneSelection(entry.doc, entry.selection),
        past: [...past, { label: entry.label, doc, selection, id: entry.id, stamp: nextHistoryStamp(entry.stamp) }],
        future: future.slice(0, -1),
      })
    },

    select(ids, mode = 'replace') {
      const { doc, selection } = get()
      if (!doc) return
      const incoming = [...new Set(typeof ids === 'string' ? [ids] : ids)].filter((id) => findEntity(doc, id))
      let next: string[]
      if (mode === 'replace') next = incoming
      else if (mode === 'add') next = [...selection.filter((id) => !incoming.includes(id)), ...incoming]
      else {
        const removing = new Set(incoming.filter((id) => selection.includes(id)))
        next = [
          ...selection.filter((id) => !removing.has(id)),
          ...incoming.filter((id) => !selection.includes(id)),
        ]
      }
      const same = next.length === selection.length && next.every((id, i) => id === selection[i])
      if (!same) set({ selection: next })
    },

    clearSelection() {
      if (get().selection.length) set({ selection: [] })
    },

    createFromPreset(preset, options = {}) {
      if (!get().doc) return null
      const base: Entity = createEntity(preset, { parent: options.parent ?? null })
      const entity: Entity = {
        ...base,
        ...(options.name ? { name: options.name } : {}),
        transform: options.position ? { ...base.transform, position: [...options.position] as Vec3 } : base.transform,
        components: options.components ? { ...base.components, ...options.components } : base.components,
      }
      // 2D layers: a new object goes into the active layer (layers2d/placement.ts).
      get().commit(`Create ${entity.name}`, (doc) => intoActiveLayer(addEntity(doc, entity), [entity.id]))
      if (options.select !== false) get().select(entity.id)
      return entity.id
    },

    deleteEntities(ids) {
      const { doc } = get()
      if (!doc) return
      const targets = ids.filter((id) => findEntity(doc, id))
      if (!targets.length) return
      const label = targets.length === 1 ? `Delete ${findEntity(doc, targets[0]!)!.name}` : `Delete ${targets.length} objects`
      get().commit(label, (d) => removeEntities(d, targets))
    },

    deleteSelection() {
      get().deleteEntities(get().selection)
    },

    duplicateSelection() {
      const { doc, selection } = get()
      if (!doc || !selection.length) return
      const result = duplicateEntities(doc, topLevelOnly(doc, selection))
      if (!result.newIds.length) return
      get().commit(result.newIds.length === 1 ? 'Duplicate object' : 'Duplicate objects', () => result.doc)
      get().select(result.newIds)
    },

    renameEntity(id, name) {
      const trimmed = name.trim()
      const current = get().doc && findEntity(get().doc!, id)
      if (!current || !trimmed || trimmed === current.name) return
      get().commit('Rename object', (doc) => updateEntity(doc, id, { name: trimmed }))
    },

    patchEntity(id, patch, label = 'Edit object') {
      get().commit(label, (doc) => updateEntity(doc, id, patch))
    },

    moveEntity(id, parent, beforeId) {
      get().commit('Move object', (doc) => reparentEntity(doc, id, parent, beforeId))
    },
  }
})

/** Non-React access to the scene store. */
export const sceneStore = useSceneStore

/**
 * How long an AI call waits for the user to finish a drag before it goes ahead
 * (its edit then lands mid-drag as its own step, and the drag carries on). Well
 * under the main process's usual 15 s limit for a call, so a call that waited
 * still answers in time.
 */
export const AI_GESTURE_WAIT_MS = 5_000

/**
 * Resolves once no gesture (drag) is in progress, or after `maxMs`. Waiters
 * resume in the order they started waiting.
 */
export function waitForGestureEnd(maxMs = AI_GESTURE_WAIT_MS): Promise<void> {
  if (!useSceneStore.getState().gestureBase) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      unsubscribe()
      resolve()
    }
    const unsubscribe = useSceneStore.subscribe((state) => {
      if (!state.gestureBase) done()
    })
    const timer = setTimeout(done, maxMs)
  })
}

// --- selectors --------------------------------------------------------------

/** The scene differs from what is on disk. A gesture still going (a drag, a live preview) is not a change yet: until it ends, its starting point counts. */
export const selectIsDirty = (state: SceneState) => (state.gestureBase ?? state.doc) !== state.savedDoc
export const selectCanUndo = (state: SceneState) => state.past.length > 0
export const selectCanRedo = (state: SceneState) => state.future.length > 0
export const selectPrimaryId = (state: SceneState) => state.selection[state.selection.length - 1] ?? null
