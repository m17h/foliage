/**
 * Snapping of 2D drags on the paused game. There is no grid drawn over the
 * game, so a drag that jumps by whole grid cells feels like the object slips
 * away from the pointer. Here the object stays under the pointer: its edges
 * snap to the grid's lines only when they come close (a few screen pixels),
 * with a guide line drawn where they snapped; in between it moves by whole
 * art pixels (pixel-art scenes), so it always lands crisp.
 *
 * Pure: world units in, world units out.
 */
import { gridDelta, type Box2, type Guide } from '@/viewport/engine/snap2d'

export interface FlatSnapOptions {
  /** The grid's cell (world units; 0: no grid lines to snap to). */
  cell: number
  /** One art pixel (world units; 0: not a pixel-art scene, free in between). */
  pixel: number
  /** How close an edge must come to a grid line to snap to it (world units). */
  threshold: number
  /** Only this axis moves (a drag of one arrow, or Shift). */
  constraint?: 'x' | 'y' | null
}

export interface FlatSnapResult {
  dx: number
  dy: number
  guides: Guide[]
}

const round = (v: number, step: number) => (step > 0 ? Math.round(v / step) * step : v)

/** Where a drag by (dx, dy) puts `box` (and `pivot`, the primary object's position): its snapped offset and the guides to draw. */
export function snapFlatDrag(box: Box2, pivot: { x: number; y: number }, dx: number, dy: number, options: FlatSnapOptions): FlatSnapResult {
  const out: FlatSnapResult = { dx: options.constraint === 'y' ? 0 : dx, dy: options.constraint === 'x' ? 0 : dy, guides: [] }
  const margin = Math.max(options.cell, 0.5) * 2
  for (const axis of ['x', 'y'] as const) {
    if (options.constraint && options.constraint !== axis) continue
    const d = axis === 'x' ? out.dx : out.dy
    const lo = (axis === 'x' ? box.minX : box.minY) + d
    const hi = (axis === 'x' ? box.maxX : box.maxY) + d
    const sized = hi - lo > 1e-6
    let next = d
    let line: number | null = null
    if (options.cell > 0) {
      const delta = gridDelta(sized ? [lo, hi] : [(axis === 'x' ? pivot.x : pivot.y) + d], options.cell)
      if (Math.abs(delta) <= options.threshold) {
        next = d + delta
        // The edge (or the pivot) that met the line.
        const edges = sized ? [lo + delta, hi + delta] : [(axis === 'x' ? pivot.x : pivot.y) + next]
        line = edges.find((v) => Math.abs(round(v, options.cell) - v) < 1e-6) ?? edges[0]!
      }
    }
    if (line === null && options.pixel > 0) {
      // Whole art pixels: the pivot lands on the pixel grid.
      const p = axis === 'x' ? pivot.x : pivot.y
      next = round(p + d, options.pixel) - p
    }
    if (axis === 'x') out.dx = next
    else out.dy = next
    if (line !== null) out.guides.push({ axis, value: line, from: 0, to: 0 })
  }
  // Guides span where the box is now (both axes settled), a little past it.
  for (const g of out.guides) {
    const shift = g.axis === 'x' ? out.dy : out.dx
    const lo = (g.axis === 'x' ? box.minY : box.minX) + shift - margin
    const hi = (g.axis === 'x' ? box.maxY : box.maxX) + shift + margin
    g.from = lo
    g.to = hi
  }
  return out
}
