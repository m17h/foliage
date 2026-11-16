/**
 * One clock for every history that shares the world's Ctrl+Z (the scene,
 * terrain and tilemap strokes, sliders). Each step carries the stamp of the
 * last time it moved (made, undone or redone), so "which came last" is a
 * comparison of stamps, never of history lengths (those stop growing once a
 * history is full).
 */
let clock = 0
let lastEdit = 0

/** A stamp for a step that was just undone or redone. */
export function nextHistoryStamp(): number {
  return ++clock
}

/** A stamp for a new step (an edit, not an undo or redo). */
export function newEditStamp(): number {
  lastEdit = ++clock
  return lastEdit
}

/** The stamp of the newest edit made in any of these histories. */
export function lastEditStamp(): number {
  return lastEdit
}
