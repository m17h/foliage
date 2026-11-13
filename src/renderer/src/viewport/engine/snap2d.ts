/**
 * 2D move snapping (pure, unit tested).
 *
 * While dragging in the flat view the moved selection snaps, per axis:
 *   1. to other objects: one of its edges meets an edge of another object,
 *      or its center meets another object's center, within a few screen
 *      pixels; a thin guide joins it to the nearest object of every
 *      alignment that holds;
 *   2. otherwise to the grid: whichever of its edges is closest to a grid
 *      line lands on it (objects without size snap their position), so
 *      tiles line up cell by cell whatever their pivot.
 * Snapping never changes Z.
 */

export interface Box2 {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** A guide line: `axis: 'x'` is a vertical line at x = value from y = from to y = to; `'y'` is horizontal. */
export interface Guide {
  axis: 'x' | 'y'
  value: number
  from: number
  to: number
}

export interface Snap2DOptions {
  /** Grid cell size in world units; 0 disables grid snapping. */
  grid: number
  /** Snap to other objects' edges and centers. */
  objects: boolean
  /** Object snapping distance, world units (a few screen pixels). */
  threshold: number
}

export interface Snap2DResult {
  dx: number
  dy: number
  guides: Guide[]
  /** Which kind of snap applied per axis. */
  snappedX: 'object' | 'grid' | null
  snappedY: 'object' | 'grid' | null
}

const EPS = 1e-6

/** Sorted snap lines of one axis (edges or centers), with the box each line belongs to. */
class AxisLines {
  readonly values: Float64Array
  readonly owners: Int32Array

  constructor(boxes: readonly Box2[], axis: 'x' | 'y', kind: 'edges' | 'centers') {
    const entries: Array<[number, number]> = []
    boxes.forEach((box, index) => {
      const lo = axis === 'x' ? box.minX : box.minY
      const hi = axis === 'x' ? box.maxX : box.maxY
      if (kind === 'centers') entries.push([(lo + hi) / 2, index])
      else if (hi - lo > EPS) entries.push([lo, index], [hi, index])
      else entries.push([lo, index])
    })
    entries.sort((a, b) => a[0] - b[0])
    this.values = Float64Array.from(entries, (e) => e[0])
    this.owners = Int32Array.from(entries, (e) => e[1])
  }

  /** Index of the first value >= v. */
  lowerBound(v: number): number {
    let lo = 0
    let hi = this.values.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.values[mid]! < v) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  /** Nearest line to v, or null when the list is empty. */
  nearest(v: number): number | null {
    const n = this.values.length
    if (n === 0) return null
    const i = this.lowerBound(v)
    if (i === 0) return this.values[0]!
    if (i === n) return this.values[n - 1]!
    const a = this.values[i - 1]!
    const b = this.values[i]!
    return v - a <= b - v ? a : b
  }
}

/** Precomputed snap lines of the objects that are not being moved. Build once per drag. */
export class SnapIndex {
  private readonly edges: Record<'x' | 'y', AxisLines>
  private readonly centers: Record<'x' | 'y', AxisLines>

  constructor(readonly targets: readonly Box2[]) {
    this.edges = { x: new AxisLines(targets, 'x', 'edges'), y: new AxisLines(targets, 'y', 'edges') }
    this.centers = { x: new AxisLines(targets, 'x', 'centers'), y: new AxisLines(targets, 'y', 'centers') }
  }

  /** Moving lines of a box on an axis: its edges (matched with edges) and its center (matched with centers). */
  private static movingLines(lo: number, hi: number, pivot: number): { edges: number[]; centers: number[] } {
    return hi - lo > EPS ? { edges: [lo, hi], centers: [(lo + hi) / 2] } : { edges: [pivot], centers: [pivot] }
  }

  /** Best object snap delta for an axis, within threshold. */
  private objectDelta(axis: 'x' | 'y', moving: { edges: number[]; centers: number[] }, threshold: number): number | null {
    let best: number | null = null
    const consider = (lines: AxisLines, values: number[]) => {
      for (const c of values) {
        const hit = lines.nearest(c)
        if (hit === null) continue
        const delta = hit - c
        if (Math.abs(delta) <= threshold && (best === null || Math.abs(delta) < Math.abs(best) - EPS)) best = delta
      }
    }
    consider(this.edges[axis], moving.edges)
    consider(this.centers[axis], moving.centers)
    return best
  }

  /** A guide for every moving line that coincides with target lines, joined to the nearest such object. */
  private guides(axis: 'x' | 'y', moved: Box2, out: Guide[]): void {
    const lo = axis === 'x' ? moved.minX : moved.minY
    const hi = axis === 'x' ? moved.maxX : moved.maxY
    const lines = SnapIndex.movingLines(lo, hi, lo)
    // Extent of the moved box across the guide, and its middle.
    const mFrom = axis === 'x' ? moved.minY : moved.minX
    const mTo = axis === 'x' ? moved.maxY : moved.maxX
    const tol = Math.max(EPS, Math.abs(lo) * 1e-9)
    const add = (list: AxisLines, value: number) => {
      let best: Box2 | null = null
      let bestGap = Infinity
      for (let i = list.lowerBound(value - tol); i < list.values.length && list.values[i]! <= value + tol; i++) {
        const box = this.targets[list.owners[i]!]!
        const bFrom = axis === 'x' ? box.minY : box.minX
        const bTo = axis === 'x' ? box.maxY : box.maxX
        const gap = Math.max(0, bFrom - mTo, mFrom - bTo)
        if (gap < bestGap) {
          bestGap = gap
          best = box
        }
      }
      if (!best || out.some((g) => g.axis === axis && Math.abs(g.value - value) <= tol)) return
      const bFrom = axis === 'x' ? best.minY : best.minX
      const bTo = axis === 'x' ? best.maxY : best.maxX
      out.push({ axis, value, from: Math.min(mFrom, bFrom), to: Math.max(mTo, bTo) })
    }
    for (const value of lines.edges) add(this.edges[axis], value)
    for (const value of lines.centers) add(this.centers[axis], value)
  }

  /** Snaps a drag offset of the `moving` box (bounds at drag start; `pivot` = its position at drag start). */
  snap(moving: Box2, pivot: { x: number; y: number }, dx: number, dy: number, options: Snap2DOptions): Snap2DResult {
    const result: Snap2DResult = { dx, dy, guides: [], snappedX: null, snappedY: null }
    for (const axis of ['x', 'y'] as const) {
      const lo = (axis === 'x' ? moving.minX : moving.minY) + (axis === 'x' ? dx : dy)
      const hi = (axis === 'x' ? moving.maxX : moving.maxY) + (axis === 'x' ? dx : dy)
      const p = (axis === 'x' ? pivot.x : pivot.y) + (axis === 'x' ? dx : dy)
      const sized = hi - lo > EPS
      let delta: number | null = null
      let kind: 'object' | 'grid' | null = null
      if (options.objects && options.threshold > 0) {
        delta = this.objectDelta(axis, SnapIndex.movingLines(lo, hi, p), options.threshold)
        if (delta !== null) kind = 'object'
      }
      if (delta === null && options.grid > 0) {
        delta = gridDelta(sized ? [lo, hi] : [p], options.grid)
        kind = 'grid'
      }
      if (delta === null) continue
      if (axis === 'x') {
        result.dx += delta
        result.snappedX = kind
      } else {
        result.dy += delta
        result.snappedY = kind
      }
    }
    if (result.snappedX === 'object' || result.snappedY === 'object') {
      const moved: Box2 = {
        minX: moving.minX + result.dx,
        maxX: moving.maxX + result.dx,
        minY: moving.minY + result.dy,
        maxY: moving.maxY + result.dy,
      }
      if (result.snappedX === 'object') this.guides('x', moved, result.guides)
      if (result.snappedY === 'object') this.guides('y', moved, result.guides)
    }
    return result
  }
}

/** Smallest correction that puts one of `values` on a multiple of `step`. */
export function gridDelta(values: readonly number[], step: number): number {
  let best = Infinity
  for (const v of values) {
    const delta = Math.round(v / step) * step - v
    if (Math.abs(delta) < Math.abs(best) - EPS) best = delta
  }
  return Number.isFinite(best) ? best : 0
}

/** Rounds tiny floating point noise so snapped coordinates are written as tidy numbers. */
export function tidy(value: number, step: number): number {
  if (!(step > 0)) return value
  const n = Math.round(value / step)
  return Math.abs(n * step - value) < step * 1e-6 ? n * step : value
}
