/**
 * Zoom and pan of the Pixel Studio canvas. Pure functions in document pixels
 * (origin top-left, y down) and CSS pixels of the canvas element.
 *
 * Pixel art must stay crisp: once magnified, zoom only takes whole numbers
 * (every document pixel is the same number of screen pixels), and the
 * renderer rounds the offset to device pixels.
 */

export interface Viewport {
  /** Screen pixels per document pixel. */
  zoom: number
  /** Screen position of the document's top-left corner (CSS pixels, relative to the canvas). */
  x: number
  y: number
}

export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 64

/** Steps of the zoom buttons, keys and mouse wheel: whole numbers when magnified. */
export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64] as const

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

/** Whole zoom levels at or above 100% (pixel art stays square), free below. */
export function snapZoom(zoom: number): number {
  const z = clampZoom(zoom)
  return z >= 1 ? Math.round(z) : z
}

export function nextZoom(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((z) => z > zoom + 1e-6) ?? MAX_ZOOM
  return [...ZOOM_STEPS].reverse().find((z) => z < zoom - 1e-6) ?? MIN_ZOOM
}

/**
 * Mouse wheels send ~100 per notch, trackpads many small deltas: deltas add
 * up until they are worth one zoom step. Returns the steps to take (positive
 * zooms in) and what is left over.
 */
export function wheelSteps(accumulated: number, deltaY: number, perStep = 60): { steps: number; rest: number } {
  const total = accumulated - deltaY
  const steps = Math.trunc(total / perStep) + 0
  return { steps, rest: total - steps * perStep }
}

/** Fits the document inside the canvas with `padding` CSS pixels around it, on a whole zoom when magnified. */
export function fitViewport(docWidth: number, docHeight: number, viewWidth: number, viewHeight: number, padding = 40): Viewport {
  if (docWidth <= 0 || docHeight <= 0 || viewWidth <= 0 || viewHeight <= 0) return { zoom: 1, x: 0, y: 0 }
  const raw = Math.min((viewWidth - padding * 2) / docWidth, (viewHeight - padding * 2) / docHeight)
  const zoom = clampZoom(raw >= 1 ? Math.floor(raw) : [...ZOOM_STEPS].reverse().find((z) => z <= raw) ?? MIN_ZOOM)
  return { zoom, x: Math.round((viewWidth - docWidth * zoom) / 2), y: Math.round((viewHeight - docHeight * zoom) / 2) }
}

/** Zooms keeping the document point under the screen point (sx, sy) where it is. */
export function zoomAt(view: Viewport, zoom: number, sx: number, sy: number): Viewport {
  const next = clampZoom(zoom)
  const dx = (sx - view.x) / view.zoom
  const dy = (sy - view.y) / view.zoom
  return { zoom: next, x: Math.round(sx - dx * next), y: Math.round(sy - dy * next) }
}

export function panBy(view: Viewport, dx: number, dy: number): Viewport {
  return { zoom: view.zoom, x: view.x + dx, y: view.y + dy }
}

/** Keeps at least `margin` CSS pixels of the document inside the canvas so it can't be lost off screen. */
export function clampPan(view: Viewport, docWidth: number, docHeight: number, viewWidth: number, viewHeight: number, margin = 48): Viewport {
  const w = docWidth * view.zoom
  const h = docHeight * view.zoom
  const m = Math.min(margin, w, h)
  const x = Math.min(viewWidth - m, Math.max(m - w, view.x))
  const y = Math.min(viewHeight - m, Math.max(m - h, view.y))
  return x === view.x && y === view.y ? view : { zoom: view.zoom, x, y }
}

/** Document coordinates (fractional) of a screen point. */
export function screenToDoc(view: Viewport, sx: number, sy: number): { x: number; y: number } {
  return { x: (sx - view.x) / view.zoom, y: (sy - view.y) / view.zoom }
}

/** The document pixel under a screen point (may be outside the document). */
export function pixelAt(view: Viewport, sx: number, sy: number): [number, number] {
  const p = screenToDoc(view, sx, sy)
  return [Math.floor(p.x), Math.floor(p.y)]
}

export function docToScreen(view: Viewport, x: number, y: number): { x: number; y: number } {
  return { x: view.x + x * view.zoom, y: view.y + y * view.zoom }
}

/** Human zoom label: "800%", "33%". */
export function zoomLabel(zoom: number): string {
  return `${Math.round(zoom * 100)}%`
}
