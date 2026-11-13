/**
 * Geometry for the sprite sheet editor and previews: the zoom/pan view,
 * frame hit-testing, editing hand-placed frame rectangles, pivots and
 * thumbnail sizing. Pure functions in image pixels (origin top-left, y down).
 */
import type { Rect } from './sheet-analysis'

// --- view --------------------------------------------------------------------------

export interface View {
  /** Screen pixels per image pixel. */
  zoom: number
  /** Screen position of the image's top-left corner (CSS pixels, relative to the canvas). */
  x: number
  y: number
}

export const MIN_ZOOM = 0.05
export const MAX_ZOOM = 64

/** Zoom steps used by the + / - buttons and keys: whole numbers when magnified so pixels stay square. */
const ZOOM_STEPS = [0.05, 0.1, 0.125, 0.2, 0.25, 0.33, 0.5, 0.67, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64]

export function nextZoom(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((z) => z > zoom + 1e-6) ?? MAX_ZOOM
  return [...ZOOM_STEPS].reverse().find((z) => z < zoom - 1e-6) ?? MIN_ZOOM
}

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

/** Fits the image inside the viewport with `padding` CSS pixels around it. Pixel art lands on a whole zoom. */
export function fitView(imageWidth: number, imageHeight: number, viewWidth: number, viewHeight: number, padding = 32): View {
  if (imageWidth <= 0 || imageHeight <= 0 || viewWidth <= 0 || viewHeight <= 0) return { zoom: 1, x: 0, y: 0 }
  const raw = Math.min((viewWidth - padding * 2) / imageWidth, (viewHeight - padding * 2) / imageHeight)
  const zoom = clampZoom(raw >= 1 ? Math.floor(raw) : raw)
  return { zoom, x: Math.round((viewWidth - imageWidth * zoom) / 2), y: Math.round((viewHeight - imageHeight * zoom) / 2) }
}

/** Zooms keeping the image point under the screen point (sx, sy) in place. */
export function zoomAt(view: View, zoom: number, sx: number, sy: number): View {
  const next = clampZoom(zoom)
  const ix = (sx - view.x) / view.zoom
  const iy = (sy - view.y) / view.zoom
  return { zoom: next, x: sx - ix * next, y: sy - iy * next }
}

export function screenToImage(view: View, sx: number, sy: number): { x: number; y: number } {
  return { x: (sx - view.x) / view.zoom, y: (sy - view.y) / view.zoom }
}

export function imageToScreen(view: View, ix: number, iy: number): { x: number; y: number } {
  return { x: view.x + ix * view.zoom, y: view.y + iy * view.zoom }
}

// --- hit testing ---------------------------------------------------------------------

export function containsPoint(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height
}

/**
 * Index of the frame under an image point, or -1. Where frames overlap the
 * smallest one wins (a small frame drawn inside a bigger one stays reachable).
 */
export function hitFrame(frames: readonly Rect[], x: number, y: number): number {
  let best = -1
  let bestArea = Infinity
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]!
    if (!containsPoint(f, x, y)) continue
    const area = f.width * f.height
    if (area < bestArea) {
      best = i
      bestArea = area
    }
  }
  return best
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/** Indices of frames touched by a selection rectangle, in frame order. */
export function framesInRect(frames: readonly Rect[], area: Rect): number[] {
  const out: number[] = []
  frames.forEach((f, i) => {
    if (intersects(f, area)) out.push(i)
  })
  return out
}

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

/** Image position of a resize handle of a rectangle. */
export function handlePoint(rect: Rect, handle: Handle): { x: number; y: number } {
  const x = handle.includes('w') ? rect.x : handle.includes('e') ? rect.x + rect.width : rect.x + rect.width / 2
  const y = handle.startsWith('n') ? rect.y : handle.startsWith('s') ? rect.y + rect.height : rect.y + rect.height / 2
  return { x, y }
}

/**
 * Handle of `rect` under the screen point, `move` when inside the rectangle,
 * null otherwise. `radius` is in screen pixels so handles stay grabbable at
 * any zoom.
 */
export function hitHandle(view: View, rect: Rect, sx: number, sy: number, radius = 6): Handle | 'move' | null {
  for (const handle of HANDLES) {
    const h = handlePoint(rect, handle)
    const p = imageToScreen(view, h.x, h.y)
    if (Math.abs(p.x - sx) <= radius && Math.abs(p.y - sy) <= radius) return handle
  }
  const p = screenToImage(view, sx, sy)
  return containsPoint(rect, p.x, p.y) ? 'move' : null
}

export const HANDLE_CURSORS: Record<Handle | 'move', string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
  move: 'move',
}

// --- rectangle editing --------------------------------------------------------------

export interface Bounds {
  width: number
  height: number
}

/** Whole-pixel rectangle between two image points (any drag direction), clamped to the image. */
export function rectFromPoints(ax: number, ay: number, bx: number, by: number, bounds: Bounds): Rect {
  const x0 = Math.max(0, Math.min(bounds.width, Math.floor(Math.min(ax, bx))))
  const y0 = Math.max(0, Math.min(bounds.height, Math.floor(Math.min(ay, by))))
  const x1 = Math.max(0, Math.min(bounds.width, Math.ceil(Math.max(ax, bx))))
  const y1 = Math.max(0, Math.min(bounds.height, Math.ceil(Math.max(ay, by))))
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/** Moves by whole pixels, keeping the rectangle inside the image. */
export function moveRect(rect: Rect, dx: number, dy: number, bounds: Bounds): Rect {
  const x = Math.max(0, Math.min(bounds.width - rect.width, Math.round(rect.x + dx)))
  const y = Math.max(0, Math.min(bounds.height - rect.height, Math.round(rect.y + dy)))
  return { ...rect, x, y }
}

/**
 * Drags one handle by (dx, dy) image pixels. Edges snap to whole pixels, stay
 * inside the image and never get closer than `minSize`; dragging an edge past
 * the opposite one stops there instead of flipping the rectangle.
 */
export function resizeRect(rect: Rect, handle: Handle, dx: number, dy: number, bounds: Bounds, minSize = 1): Rect {
  let left = rect.x
  let top = rect.y
  let right = rect.x + rect.width
  let bottom = rect.y + rect.height
  if (handle.includes('w')) left = Math.max(0, Math.min(right - minSize, Math.round(left + dx)))
  if (handle.includes('e')) right = Math.min(bounds.width, Math.max(left + minSize, Math.round(right + dx)))
  if (handle.startsWith('n')) top = Math.max(0, Math.min(bottom - minSize, Math.round(top + dy)))
  if (handle.startsWith('s')) bottom = Math.min(bounds.height, Math.max(top + minSize, Math.round(bottom + dy)))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** Keeps a rectangle inside the image with at least 1 px of size; null if nothing of it is inside. */
export function clampRect(rect: Rect, bounds: Bounds): Rect | null {
  const x0 = Math.max(0, Math.round(rect.x))
  const y0 = Math.max(0, Math.round(rect.y))
  const x1 = Math.min(bounds.width, Math.round(rect.x + rect.width))
  const y1 = Math.min(bounds.height, Math.round(rect.y + rect.height))
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null
}

// --- pivots ----------------------------------------------------------------------------

/**
 * Pivot (anchor) as stored in sheets: [0,0] bottom-left, [1,1] top-right of
 * the frame. Converts an image point inside a frame, rounded to 1/1000 and
 * snapped to the nearest preset within `snap`.
 */
export function pivotFromPoint(frame: Rect, x: number, y: number, snap = 0.04): [number, number] {
  const px = Math.min(1, Math.max(0, (x - frame.x) / frame.width))
  const py = Math.min(1, Math.max(0, 1 - (y - frame.y) / frame.height))
  const snapTo = (v: number) => {
    for (const t of [0, 0.5, 1]) if (Math.abs(v - t) <= snap) return t
    return Math.round(v * 1000) / 1000
  }
  return [snapTo(px), snapTo(py)]
}

export function pivotPoint(frame: Rect, pivot: readonly [number, number]): { x: number; y: number } {
  return { x: frame.x + pivot[0] * frame.width, y: frame.y + (1 - pivot[1]) * frame.height }
}

export interface PivotPreset {
  value: [number, number]
  label: string
}

/** 3 × 3 presets in reading order (top-left first). */
export const PIVOT_PRESETS: readonly PivotPreset[] = [
  { value: [0, 1], label: 'Top left' },
  { value: [0.5, 1], label: 'Top center' },
  { value: [1, 1], label: 'Top right' },
  { value: [0, 0.5], label: 'Middle left' },
  { value: [0.5, 0.5], label: 'Center' },
  { value: [1, 0.5], label: 'Middle right' },
  { value: [0, 0], label: 'Bottom left' },
  { value: [0.5, 0], label: 'Bottom center (feet)' },
  { value: [1, 0], label: 'Bottom right' },
]

export function pivotPresetLabel(pivot: readonly [number, number]): string | null {
  return PIVOT_PRESETS.find((p) => p.value[0] === pivot[0] && p.value[1] === pivot[1])?.label ?? null
}

// --- thumbnails ------------------------------------------------------------------------

export interface FitResult {
  width: number
  height: number
  /** True when the image is shown larger than its pixels: draw without smoothing. */
  magnified: boolean
}

/**
 * Size of an image shown inside a box, keeping its aspect ratio. Images
 * smaller than the box are enlarged by a whole factor when `pixelArt` (so
 * every pixel becomes an equal square), never beyond `maxUpscale`.
 */
export function fitInBox(
  imageWidth: number,
  imageHeight: number,
  boxWidth: number,
  boxHeight: number,
  options: { pixelArt?: boolean; maxUpscale?: number } = {},
): FitResult {
  if (imageWidth <= 0 || imageHeight <= 0 || boxWidth <= 0 || boxHeight <= 0) return { width: 0, height: 0, magnified: false }
  const maxUpscale = options.maxUpscale ?? 8
  let scale = Math.min(boxWidth / imageWidth, boxHeight / imageHeight)
  if (scale > 1) {
    scale = Math.min(scale, maxUpscale)
    if (options.pixelArt ?? true) scale = Math.max(1, Math.floor(scale))
  }
  return {
    width: Math.max(1, Math.round(imageWidth * scale)),
    height: Math.max(1, Math.round(imageHeight * scale)),
    magnified: scale > 1,
  }
}

/**
 * Pixel size to decode a thumbnail at for a box of `box` CSS pixels on a
 * screen with `dpr`: big images are downscaled while decoding; small ones are
 * kept as they are (null) and enlarged when drawn.
 */
export function thumbnailDecodeSize(imageWidth: number, imageHeight: number, box: number, dpr = 1): { width: number; height: number } | null {
  const target = Math.ceil(box * dpr)
  if (imageWidth <= target && imageHeight <= target) return null
  const scale = target / Math.max(imageWidth, imageHeight)
  return { width: Math.max(1, Math.round(imageWidth * scale)), height: Math.max(1, Math.round(imageHeight * scale)) }
}

/** "1.25 m" style readout of a pixel length at a pixels-per-unit value. */
export function metersLabel(pixels: number, pixelsPerUnit: number): string {
  if (!(pixelsPerUnit > 0)) return '—'
  const m = pixels / pixelsPerUnit
  const text = m >= 100 ? m.toFixed(0) : m >= 10 ? m.toFixed(1) : m >= 1 ? m.toFixed(2) : m.toFixed(3)
  return `${text.replace(/\.?0+$/, '')} m`
}
