/**
 * Undo history for an editor working on one immutable document (the sprite
 * sheet editor). Discrete edits are one step each; a gesture (dragging a
 * rectangle, scrubbing a number) updates the document live and becomes one
 * step when it ends. Tracks the saved version for "unsaved changes".
 */
export interface HistoryEntry<T> {
  doc: T
  label: string
}

export interface HistoryState<T> {
  present: T
  past: HistoryEntry<T>[]
  future: HistoryEntry<T>[]
  /** Document at the start of the running gesture, null when none runs. */
  gestureBase: T | null
  /** Document as last saved (or loaded); `dirty` compares against it. */
  saved: T
}

export const MAX_HISTORY = 200

export function createHistory<T>(doc: T): HistoryState<T> {
  return { present: doc, past: [], future: [], gestureBase: null, saved: doc }
}

/** Discrete edit: one undo step, unless nothing changed. Ends a running gesture first. */
export function commit<T>(state: HistoryState<T>, next: T, label: string, equal: (a: T, b: T) => boolean = Object.is): HistoryState<T> {
  const settled = state.gestureBase !== null ? endGesture(state, label, equal) : state
  if (equal(settled.present, next)) return settled.present === next ? settled : { ...settled, present: next }
  return {
    ...settled,
    present: next,
    past: [...settled.past, { doc: settled.present, label }].slice(-MAX_HISTORY),
    future: [],
  }
}

export function beginGesture<T>(state: HistoryState<T>): HistoryState<T> {
  return state.gestureBase !== null ? state : { ...state, gestureBase: state.present }
}

/** Live update during a gesture (or a plain replacement without undo when none runs). */
export function updateGesture<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  return next === state.present ? state : { ...state, present: next }
}

/** Ends the gesture; records one step if the document changed since it began. */
export function endGesture<T>(state: HistoryState<T>, label: string, equal: (a: T, b: T) => boolean = Object.is): HistoryState<T> {
  const base = state.gestureBase
  if (base === null) return state
  if (equal(base, state.present)) return { ...state, gestureBase: null, present: base }
  return {
    ...state,
    gestureBase: null,
    past: [...state.past, { doc: base, label }].slice(-MAX_HISTORY),
    future: [],
  }
}

export function cancelGesture<T>(state: HistoryState<T>): HistoryState<T> {
  return state.gestureBase === null ? state : { ...state, present: state.gestureBase, gestureBase: null }
}

export function undo<T>(state: HistoryState<T>): HistoryState<T> {
  const settled = state.gestureBase !== null ? cancelGesture(state) : state
  const entry = settled.past[settled.past.length - 1]
  if (!entry) return settled
  return {
    ...settled,
    present: entry.doc,
    past: settled.past.slice(0, -1),
    future: [...settled.future, { doc: settled.present, label: entry.label }],
  }
}

export function redo<T>(state: HistoryState<T>): HistoryState<T> {
  const entry = state.future[state.future.length - 1]
  if (!entry || state.gestureBase !== null) return state
  return {
    ...state,
    present: entry.doc,
    future: state.future.slice(0, -1),
    past: [...state.past, { doc: state.present, label: entry.label }],
  }
}

export function markSaved<T>(state: HistoryState<T>, doc: T = state.present): HistoryState<T> {
  return { ...state, saved: doc }
}

export function isDirty<T>(state: HistoryState<T>, equal: (a: T, b: T) => boolean = Object.is): boolean {
  return !equal(state.present, state.saved)
}

/** Label of the step Undo would revert, for tooltips ("Undo Resize frame"). */
export function undoLabel<T>(state: HistoryState<T>): string | null {
  return state.past[state.past.length - 1]?.label ?? null
}

export function redoLabel<T>(state: HistoryState<T>): string | null {
  return state.future[state.future.length - 1]?.label ?? null
}
