/** Who made a change of the open scene: the person, or an AI call or another program. */
import { isAiEdit } from './ai-edits'
import { isAiStamp } from './history-stamp'
import type { SceneState } from './scene'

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
