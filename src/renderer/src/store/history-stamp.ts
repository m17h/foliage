/**
 * One clock for every history that shares the world's Ctrl+Z (the scene,
 * terrain and tilemap strokes, sliders). Each step carries the stamp of the
 * last time it moved (made, undone or redone), so "which came last" is a
 * comparison of stamps, never of history lengths (those stop growing once a
 * history is full).
 *
 * The clock also remembers which steps the AI made, and for which reply and
 * action (`stampOrigin`, from the AI call making it: ai-edits.ts). The AI may
 * undo or redo its own steps, never the user's (engine-rpc/editor-handlers.ts),
 * and "Undo Claude's changes" knows which steps were Claude's (turn-edits.ts).
 */
import type { EditOrigin } from '@shared/agent'
import { currentAiOrigin, isAiEdit } from './ai-edits'

let clock = 0
let lastEdit = 0
/** AI steps by stamp: their reply and action (null: an AI call without an identity). */
const aiStamps = new Map<number, EditOrigin | null>()

/** A stamp for a step that was just undone or redone; `previous` (its stamp so far) carries who made it. */
export function nextHistoryStamp(previous?: number): number {
  const stamp = ++clock
  if (previous !== undefined && aiStamps.has(previous)) {
    aiStamps.set(stamp, aiStamps.get(previous) ?? null)
    aiStamps.delete(previous)
  }
  return stamp
}

/** A stamp for a new step (an edit, not an undo or redo); `byAi`: the AI made it (default: an AI call is changing things now). */
export function newEditStamp(byAi: boolean = isAiEdit()): number {
  lastEdit = ++clock
  if (byAi) aiStamps.set(lastEdit, currentAiOrigin())
  return lastEdit
}

/** The clock now: steps made, undone or redone from here on carry a larger stamp. */
export const currentHistoryStamp = (): number => clock

/** The stamp of the newest edit made in any of these histories. */
export function lastEditStamp(): number {
  return lastEdit
}

/** True when the step with this stamp was made by the AI. */
export function isAiStamp(stamp: number): boolean {
  return aiStamps.has(stamp)
}

/** The reply and action that made the step with this stamp; null for the user's steps (and unidentified AI ones). */
export function stampOrigin(stamp: number): EditOrigin | null {
  return aiStamps.get(stamp) ?? null
}
