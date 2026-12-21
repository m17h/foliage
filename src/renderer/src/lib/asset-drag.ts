/**
 * Dragging a project file from the Assets panel onto other parts of the
 * editor (the viewport, inspector fields). The drag source writes the
 * payload; drop targets read it.
 *
 *   setAssetDrag(dt, payload)  drag source, on `dragstart`: writes the payload into the
 *                              DataTransfer and remembers it as the drag in flight
 *   getAssetDrag(dt)           drop target, on `drop`: reads the payload from the DataTransfer
 *   hasAssetDrag(dt)           drop targets, during `dragenter` / `dragover`: whether the drag
 *                              carries an asset (browsers hide the data itself until the drop)
 *   peekAssetDrag()            drop targets, during `dragenter` / `dragover`: the payload of the
 *                              drag in flight (for live previews), or null
 *   clearAssetDrag()           drag source on `dragend` and drop targets on `drop`: forgets the
 *                              drag in flight. Also done automatically by window-level `dragend`
 *                              and `drop` listeners, so a stale payload never outlives its drag.
 */
export const ASSET_DRAG_TYPE = 'application/x-foliage-asset'
/** Rows dragged from the Objects panel: a JSON list of object ids. */
export const ENTITY_DRAG_TYPE = 'application/x-foliage-entities'

export interface AssetDragPayload {
  /** Project-relative path. */
  path: string
}

/** The drag in flight (same renderer process as every drop target). */
let active: AssetDragPayload | null = null
let listening = false

function listen(): void {
  if (listening || typeof window === 'undefined') return
  listening = true
  // Capture phase: runs even when a target stops propagation. On drop, clearing waits a
  // task so the drop target's own handler (which runs after this one) can still peek.
  const clear = () => {
    active = null
  }
  window.addEventListener('dragend', clear, true)
  window.addEventListener('drop', () => window.setTimeout(clear, 0), true)
}

export function setAssetDrag(dataTransfer: DataTransfer, payload: AssetDragPayload): void {
  dataTransfer.setData(ASSET_DRAG_TYPE, JSON.stringify(payload))
  dataTransfer.effectAllowed = 'copy'
  active = { path: payload.path }
  listen()
}

/** True while a drag carries a project asset (payload contents are only readable on drop). */
export function hasAssetDrag(dataTransfer: DataTransfer | null): boolean {
  return !!dataTransfer && Array.from(dataTransfer.types).includes(ASSET_DRAG_TYPE)
}

export function getAssetDrag(dataTransfer: DataTransfer | null): AssetDragPayload | null {
  if (!dataTransfer) return null
  try {
    const value = JSON.parse(dataTransfer.getData(ASSET_DRAG_TYPE)) as { path?: unknown }
    return typeof value.path === 'string' && value.path ? { path: value.path } : null
  } catch {
    return null
  }
}

/** Payload of the asset drag in flight, readable during `dragover` (unlike the DataTransfer). */
export function peekAssetDrag(): AssetDragPayload | null {
  return active
}

/** Forgets the drag in flight. */
export function clearAssetDrag(): void {
  active = null
}
