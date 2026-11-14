/**
 * Selection math for the Pixel Studio: masks (width * height, 1 = selected)
 * from a rectangle, a lasso or the magic wand; combining them (Shift adds,
 * Alt subtracts); moving selected pixels; and the outline the canvas draws
 * as marching ants. Masks live in the pixel store's view state
 * (`pixelView(path).selection`), so the AI hand-off can describe them.
 */
import { combineMasks, floodRegion, maskBounds, maskFromRect, type Point, type Rect } from '@shared/pixel/raster'

export type SelectMode = 'replace' | 'add' | 'subtract' | 'intersect'

export function rectSelection(width: number, height: number, a: Point, b: Point): Uint8Array {
  const x = Math.min(a[0], b[0])
  const y = Math.min(a[1], b[1])
  return maskFromRect(width, height, { x, y, w: Math.abs(b[0] - a[0]) + 1, h: Math.abs(b[1] - a[1]) + 1 })
}

/** Pixels whose centers are inside the polygon (even-odd), plus the pixels on its edges so thin lassos still select. */
export function lassoSelection(width: number, height: number, points: readonly Point[]): Uint8Array {
  const mask = new Uint8Array(width * height)
  if (!points.length) return mask
  const n = points.length
  if (n >= 3) {
    let minY = Infinity
    let maxY = -Infinity
    for (const [, y] of points) {
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
    for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(height - 1, Math.ceil(maxY)); y++) {
      const cy = y + 0.5
      const xs: number[] = []
      for (let i = 0; i < n; i++) {
        const [x0, y0] = points[i]!
        const [x1, y1] = points[(i + 1) % n]!
        const ay = y0 + 0.5
        const by = y1 + 0.5
        if ((ay <= cy && by > cy) || (by <= cy && ay > cy)) xs.push(x0 + 0.5 + ((cy - ay) / (by - ay)) * (x1 - x0))
      }
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(0, Math.ceil(xs[k]! - 0.5))
        const to = Math.min(width - 1, Math.floor(xs[k + 1]! - 0.5))
        for (let x = from; x <= to; x++) mask[y * width + x] = 1
      }
    }
  }
  // The outline itself.
  for (let i = 0; i < n; i++) {
    const [x0, y0] = points[i]!
    const [x1, y1] = points[(i + 1) % n]!
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1)
    for (let s = 0; s <= steps; s++) {
      const x = Math.round(x0 + ((x1 - x0) * s) / steps)
      const y = Math.round(y0 + ((y1 - y0) * s) / steps)
      if (x >= 0 && y >= 0 && x < width && y < height) mask[y * width + x] = 1
    }
  }
  return mask
}

/** Magic wand: the connected area of the clicked color (or every pixel of it with `contiguous` off). */
export function wandSelection(values: Uint8Array, width: number, height: number, x: number, y: number, contiguous = true): Uint8Array {
  if (x < 0 || y < 0 || x >= width || y >= height) return new Uint8Array(width * height)
  if (contiguous) return floodRegion({ width, height, data: values }, x, y, false)
  const v = values[y * width + x]!
  return values.map((p) => (p === v ? 1 : 0))
}

/** Combines a new selection with the current one. Returns null when nothing ends up selected. */
export function combineSelection(current: Uint8Array | null, next: Uint8Array, mode: SelectMode): Uint8Array | null {
  let out: Uint8Array
  if (mode === 'replace' || !current) out = mode === 'subtract' ? new Uint8Array(next.length) : next
  else out = combineMasks(current, next, mode)
  return out.some((v) => v) ? out : null
}

export function selectionBounds(mask: Uint8Array | null, width: number): Rect | null {
  return mask ? maskBounds(mask, width) : null
}

/** True when the mask covers exactly its bounding rectangle. */
export function isRectangular(mask: Uint8Array, width: number): boolean {
  const b = maskBounds(mask, width)
  if (!b) return false
  let count = 0
  for (const v of mask) if (v) count++
  return count === b.w * b.h
}

/** The mask moved by whole pixels (what leaves the canvas is dropped). */
export function shiftMask(mask: Uint8Array, width: number, height: number, dx: number, dy: number): Uint8Array {
  const out = new Uint8Array(mask.length)
  for (let y = 0; y < height; y++) {
    const ty = y + dy
    if (ty < 0 || ty >= height) continue
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue
      const tx = x + dx
      if (tx >= 0 && tx < width) out[ty * width + tx] = 1
    }
  }
  return out
}

/**
 * Selected pixels of `base` moved by (dx, dy). The area they leave becomes
 * transparent unless `copy`; transparent selected pixels don't cover what
 * they land on.
 */
export function moveSelected(base: Uint8Array, mask: Uint8Array, width: number, height: number, dx: number, dy: number, copy: boolean): Uint8Array {
  const out = base.slice()
  if (!copy) for (let i = 0; i < mask.length; i++) if (mask[i]) out[i] = 0
  for (let y = 0; y < height; y++) {
    const ty = y + dy
    if (ty < 0 || ty >= height) continue
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!mask[i] || !base[i]) continue
      const tx = x + dx
      if (tx >= 0 && tx < width) out[ty * width + tx] = base[i]!
    }
  }
  return out
}

/** Clears the selected pixels (Delete). Returns `base` when nothing changes. */
export function clearSelected(base: Uint8Array, mask: Uint8Array): Uint8Array {
  let out: Uint8Array | null = null
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || !base[i]) continue
    out ??= base.slice()
    out[i] = 0
  }
  return out ?? base
}

/** The selected pixels as a small piece (for copy / paste), transparent outside the mask. */
export function extractSelected(base: Uint8Array | null, mask: Uint8Array, width: number): { rect: Rect; data: Uint8Array } | null {
  const rect = maskBounds(mask, width)
  if (!rect) return null
  const data = new Uint8Array(rect.w * rect.h)
  if (base) {
    for (let y = 0; y < rect.h; y++) for (let x = 0; x < rect.w; x++) {
      const i = (rect.y + y) * width + rect.x + x
      if (mask[i]) data[y * rect.w + x] = base[i]!
    }
  }
  return { rect, data }
}

/** Pastes a piece into a cel at (x, y); transparent piece pixels keep what is below. Returns the new cel and the mask of the pasted area. */
export function pastePiece(base: Uint8Array | null, width: number, height: number, piece: { w: number; h: number; data: Uint8Array }, x: number, y: number): { data: Uint8Array; mask: Uint8Array } {
  const data = base ? base.slice() : new Uint8Array(width * height)
  const mask = new Uint8Array(width * height)
  for (let py = 0; py < piece.h; py++) {
    const ty = y + py
    if (ty < 0 || ty >= height) continue
    for (let px = 0; px < piece.w; px++) {
      const tx = x + px
      if (tx < 0 || tx >= width) continue
      const v = piece.data[py * piece.w + px]!
      mask[ty * width + tx] = 1
      if (v) data[ty * width + tx] = v
    }
  }
  return { data, mask }
}

/**
 * Edges between selected and unselected pixels, as line segments in
 * document coordinates, merged into runs (for the marching-ants outline).
 */
export function selectionOutline(mask: Uint8Array, width: number, height: number): [number, number, number, number][] {
  const segs: [number, number, number, number][] = []
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] === 1
  // Horizontal edges: between rows y-1 and y.
  for (let y = 0; y <= height; y++) {
    let start = -1
    for (let x = 0; x <= width; x++) {
      const edge = x < width && at(x, y) !== at(x, y - 1)
      if (edge && start < 0) start = x
      if (!edge && start >= 0) {
        segs.push([start, y, x, y])
        start = -1
      }
    }
  }
  for (let x = 0; x <= width; x++) {
    let start = -1
    for (let y = 0; y <= height; y++) {
      const edge = y < height && at(x, y) !== at(x - 1, y)
      if (edge && start < 0) start = y
      if (!edge && start >= 0) {
        segs.push([x, start, x, y])
        start = -1
      }
    }
  }
  return segs
}
