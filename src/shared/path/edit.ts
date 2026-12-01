/**
 * Editing a path's points (the editor's handles, the inspector and tests).
 * Pure: each returns a new component; points are in the object's own space.
 */
import { PATH_MAX_POINTS, type PathComponent, type PathPoint } from './format'
import { catmullRom, type P3 } from './geometry'

/** Fewest points a path keeps (a line). */
export const PATH_MIN_POINTS = 2

const copy = (p: P3): PathPoint => [p[0], p[1], p[2]]

function withPoints(path: PathComponent, points: PathPoint[]): PathComponent {
  return { ...path, points }
}

/** Moves point `index` to `to`. */
export function movePathPoint(path: PathComponent, index: number, to: P3): PathComponent {
  if (index < 0 || index >= path.points.length) return path
  const points = path.points.map(copy)
  points[index] = copy(to)
  return withPoints(path, points)
}

/** Puts a new point at `index` (0: before the first; `points.length`: after the last). */
export function insertPathPoint(path: PathComponent, index: number, at: P3): PathComponent {
  if (path.points.length >= PATH_MAX_POINTS) return path
  const i = Math.max(0, Math.min(path.points.length, Math.round(index)))
  const points = path.points.map(copy)
  points.splice(i, 0, copy(at))
  return withPoints(path, points)
}

/** Removes point `index`; a path keeps at least two points. */
export function removePathPoint(path: PathComponent, index: number): PathComponent {
  if (path.points.length <= PATH_MIN_POINTS || index < 0 || index >= path.points.length) return path
  const points = path.points.map(copy)
  points.splice(index, 1)
  return withPoints(path, points)
}

/** The point of span `i` (point i to the next) halfway along it, as drawn (curved for smooth paths). */
export function spanMiddle(path: PathComponent, i: number): PathPoint {
  const pts = path.points
  const n = pts.length
  const closed = path.closed && n > 2
  const at = (k: number): P3 => {
    if (closed) return pts[((k % n) + n) % n]!
    if (k < 0) return [2 * pts[0]![0] - pts[1]![0], 2 * pts[0]![1] - pts[1]![1], 2 * pts[0]![2] - pts[1]![2]]
    if (k >= n) return [2 * pts[n - 1]![0] - pts[n - 2]![0], 2 * pts[n - 1]![1] - pts[n - 2]![1], 2 * pts[n - 1]![2] - pts[n - 2]![2]]
    return pts[k]!
  }
  const a = at(i)
  const b = at(i + 1)
  if (path.curve === 'smooth' && n > 2) return catmullRom(at(i - 1), a, b, at(i + 2), 0.5)
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
}

/** Number of spans (lines between points) the path draws. */
export function spanCount(path: PathComponent): number {
  const n = path.points.length
  if (n < 2) return 0
  return path.closed && n > 2 ? n : n - 1
}

/**
 * Where a new point past an end of an open path goes: one step on in the
 * direction of its last line (`end` 'start' or 'end'), `step` meters at least.
 */
export function extendPoint(path: PathComponent, end: 'start' | 'end', step = 1): PathPoint | null {
  const pts = path.points
  const n = pts.length
  if (n === 0 || (path.closed && n > 2)) return null
  const tip = end === 'end' ? pts[n - 1]! : pts[0]!
  const before: P3 = n > 1 ? (end === 'end' ? pts[n - 2]! : pts[1]!) : [tip[0] - 1, tip[1], tip[2]]
  const dx = tip[0] - before[0]
  const dy = tip[1] - before[1]
  const dz = tip[2] - before[2]
  const len = Math.hypot(dx, dy, dz)
  if (len < 1e-6) return [tip[0] + step, tip[1], tip[2]]
  const k = Math.max(step, Math.min(len, step * 4)) / len
  return [tip[0] + dx * k, tip[1] + dy * k, tip[2] + dz * k]
}
