/**
 * Placing math shared by the editor's tools and the AI's `place_objects`:
 * repeats (line, grid, circle), scatter points with a minimum spacing,
 * random turn and size, aligning, distributing and snapping boxes side to
 * side. Pure functions over plain numbers.
 */

export type Vec3 = [number, number, number]

export interface Box {
  min: Vec3
  max: Vec3
}

/** Deterministic random numbers in [0, 1) (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type RepeatKind = 'line' | 'grid' | 'circle'

export interface RepeatOptions {
  kind: RepeatKind
  /** Copies to make (not counting the original). Grid: total copies, laid out about square. */
  count: number
  /** Distance between neighbors in meters (circle: around the ring). */
  spacing: number
  /** Line and grid direction, in degrees around the vertical (0 = +X). */
  heading?: number
  /** Grid: columns (default about the square root). */
  columns?: number
}

/** Offsets (world XZ, Y 0) of each copy from the original, and the turn each copy gets (circle: facing outward). */
export function repeatOffsets(options: RepeatOptions): { offset: Vec3; turn: number }[] {
  const count = Math.max(0, Math.min(5000, Math.floor(options.count)))
  const spacing = Math.max(0.01, options.spacing)
  const heading = ((options.heading ?? 0) * Math.PI) / 180
  const ax: [number, number] = [Math.cos(heading), -Math.sin(heading)]
  const az: [number, number] = [Math.sin(heading), Math.cos(heading)]
  const out: { offset: Vec3; turn: number }[] = []
  if (options.kind === 'line') {
    for (let i = 1; i <= count; i++) out.push({ offset: [ax[0] * spacing * i, 0, ax[1] * spacing * i], turn: 0 })
  } else if (options.kind === 'grid') {
    const total = count + 1
    const columns = Math.max(1, options.columns ?? Math.ceil(Math.sqrt(total)))
    for (let i = 1; i < total; i++) {
      const c = i % columns
      const r = Math.floor(i / columns)
      out.push({ offset: [ax[0] * spacing * c + az[0] * spacing * r, 0, ax[1] * spacing * c + az[1] * spacing * r], turn: 0 })
    }
  } else {
    // A ring through the original, centered beside it; neighbors `spacing` apart along the ring.
    const n = count + 1
    const radius = Math.max(spacing / (2 * Math.sin(Math.PI / n)), spacing / 2)
    for (let i = 1; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      out.push({ offset: [Math.sin(a) * radius, 0, radius - Math.cos(a) * radius], turn: -(i / n) * 360 })
    }
  }
  return out
}

/** Points in a disc at least `spacing` apart and from `existing` (dart throwing). */
export function scatterPoints(center: [number, number], radius: number, spacing: number, count: number, existing: readonly [number, number][], rng: () => number): [number, number][] {
  const out: [number, number][] = []
  const minSq = spacing * spacing
  const far = (x: number, z: number) => existing.every(([ex, ez]) => (ex - x) ** 2 + (ez - z) ** 2 >= minSq) && out.every(([ox, oz]) => (ox - x) ** 2 + (oz - z) ** 2 >= minSq)
  for (let attempt = 0; attempt < count * 30 && out.length < count; attempt++) {
    const r = Math.sqrt(rng()) * radius
    const a = rng() * Math.PI * 2
    const x = center[0] + Math.cos(a) * r
    const z = center[1] + Math.sin(a) * r
    if (far(x, z)) out.push([x, z])
  }
  return out
}

/** A random turn around the vertical in degrees, within ±`range`/2 (360: any). */
export function randomTurn(range: number, rng: () => number): number {
  return Math.round((rng() - 0.5) * Math.min(360, Math.max(0, range)) * 10) / 10
}

/** A random uniform size factor between `min` and `max`. */
export function randomSize(min: number, max: number, rng: () => number): number {
  const lo = Math.min(min, max)
  const hi = Math.max(min, max)
  return Math.round((lo + (hi - lo) * rng()) * 1000) / 1000
}

export type AlignEdge = 'min' | 'center' | 'max'

/** World offsets that line up boxes on one axis (0 x, 1 y, 2 z) at the first box's edge or center. */
export function alignOffsets(boxes: readonly Box[], axis: 0 | 1 | 2, edge: AlignEdge, to: 'first' | 'all' = 'first'): number[] {
  if (!boxes.length) return []
  const value = (b: Box) => (edge === 'min' ? b.min[axis] : edge === 'max' ? b.max[axis] : (b.min[axis] + b.max[axis]) / 2)
  const target =
    to === 'first'
      ? value(boxes[0]!)
      : edge === 'min'
        ? Math.min(...boxes.map(value))
        : edge === 'max'
          ? Math.max(...boxes.map(value))
          : boxes.reduce((s, b) => s + value(b), 0) / boxes.length
  return boxes.map((b) => target - value(b))
}

/** World offsets that space boxes evenly on one axis between the two outermost (equal gaps). */
export function distributeOffsets(boxes: readonly Box[], axis: 0 | 1 | 2): number[] {
  if (boxes.length < 3) return boxes.map(() => 0)
  const order = boxes.map((b, i) => ({ b, i })).sort((p, q) => p.b.min[axis] + p.b.max[axis] - (q.b.min[axis] + q.b.max[axis]))
  const first = order[0]!.b
  const last = order[order.length - 1]!.b
  const total = order.reduce((s, { b }) => s + (b.max[axis] - b.min[axis]), 0)
  const gap = (last.max[axis] - first.min[axis] - total) / (order.length - 1)
  const out = boxes.map(() => 0)
  let cursor = first.min[axis]
  for (const { b, i } of order) {
    out[i] = cursor - b.min[axis]
    cursor += b.max[axis] - b.min[axis] + gap
  }
  return out
}

export interface SideSnap {
  /** World offset to add to the moving box. */
  offset: Vec3
  /** Index of the box it snapped to, per axis (-1: none). */
  target: [number, number, number]
  /** Gap left along each axis to the nearest box it lines up with (null: none in reach). */
}

/**
 * Snaps a moving box to other boxes: sides touching (walls click
 * together) or edges flush, per axis, when within `reach`. Only boxes that
 * overlap the moving one on the other two axes (with some slack) count.
 */
export function snapBoxToBoxes(moving: Box, others: readonly Box[], reach: number, axes: readonly (0 | 1 | 2)[] = [0, 1, 2]): SideSnap {
  const offset: Vec3 = [0, 0, 0]
  const target: [number, number, number] = [-1, -1, -1]
  for (const axis of axes) {
    let best = reach
    for (let i = 0; i < others.length; i++) {
      const o = others[i]!
      const near = ([0, 1, 2] as const).filter((a) => a !== axis).every((a) => moving.min[a] < o.max[a] + reach && moving.max[a] > o.min[a] - reach)
      if (!near) continue
      for (const d of [o.max[axis] - moving.min[axis], o.min[axis] - moving.max[axis], o.min[axis] - moving.min[axis], o.max[axis] - moving.max[axis]]) {
        if (Math.abs(d) < Math.abs(best)) {
          best = d
          target[axis] = i
        }
      }
    }
    if (target[axis] >= 0) offset[axis] = best
  }
  return { offset, target }
}

/** Bounds of a built-in Shape of size 1 (see runtime/render/primitives.ts). */
export function shapeBounds(shape: string): Box {
  switch (shape) {
    case 'plane':
      return { min: [-0.5, 0, -0.5], max: [0.5, 0, 0.5] }
    case 'capsule':
      return { min: [-0.25, -0.5, -0.25], max: [0.25, 0.5, 0.25] }
    case 'torus':
      return { min: [-0.5, -0.15, -0.5], max: [0.5, 0.15, 0.5] }
    default:
      return { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }
  }
}
