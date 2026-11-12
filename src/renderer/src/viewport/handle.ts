/**
 * Imperative access to the live viewport for code outside the React tree
 * (keyboard shortcuts, menus, Engine RPC). The Viewport component registers
 * itself here while mounted.
 */
export interface ViewportCapture {
  mimeType: 'image/png' | 'image/jpeg'
  base64: string
  width: number
  height: number
}

export interface ViewportHandle {
  /** Renders the current view to an image, scaled so its longest side is <= maxSize. */
  capture(maxSize?: number): Promise<ViewportCapture>
  /** Frames the current selection (or the whole scene when nothing is selected). */
  focusSelection(): void
  /** Returns the camera to the default overview of the scene. */
  resetView(): void
}

let current: ViewportHandle | null = null

export function registerViewportHandle(handle: ViewportHandle): () => void {
  current = handle
  return () => {
    if (current === handle) current = null
  }
}

export function getViewportHandle(): ViewportHandle | null {
  return current
}
