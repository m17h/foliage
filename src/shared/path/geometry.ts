/**
 * Path geometry shared by the editor (drawing, handles) and the runtime
 * (`entity.path`, followers). Pure math on [x, y, z] tuples, no three.js.
 *
 * A `PathCurve` is a dense polyline through the path: the points themselves
 * for straight paths, a centripetal Catmull-Rom curve for smooth ones (it
 * passes through every point and never loops or overshoots at sharp turns).
 * Distances along it are in the same units as the points (after `transform`).
 * Open paths clamp distances to [0, length]; closed paths wrap around.
 */
import type { PathComponent, PathPoint } from './format'

export type P3 = readonly [number, number, number]

export interface PathShapeInput {
  points: readonly P3[]
  closed?: boolean
  curve?: PathComponent['curve']
}

export interface ClosestOnPath {
  /** The nearest point on the path. */
  point: PathPoint
  /** How far along the path it is. */
  distance: number
  /** How far the asked position is from it. */
  offset: number
  /** Index of the polyline segment it lies on. */
  segment: number
}

const EPS = 1e-9

const sub = (a: P3, b: P3): PathPoint => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dist = (a: P3, b: P3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const lerp = (a: P3, b: P3, t: number): PathPoint => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** Consecutive repeats removed (and, for loops, a last point equal to the first). */
function distinct(points: readonly P3[], closed: boolean): P3[] {
  const out: P3[] = []
  for (const p of points) if (!out.length || dist(out[out.length - 1]!, p) > 1e-7) out.push(p)
  if (closed && out.length > 2 && dist(out[0]!, out[out.length - 1]!) <= 1e-7) out.pop()
  return out
}

/** One point of the centripetal Catmull-Rom span p1 -> p2 (Barry-Goldman), u in [0, 1]. */
export function catmullRom(p0: P3, p1: P3, p2: P3, p3: P3, u: number): PathPoint {
  const t0 = 0
  const t1 = t0 + Math.max(EPS, Math.sqrt(dist(p0, p1)))
  const t2 = t1 + Math.max(EPS, Math.sqrt(dist(p1, p2)))
  const t3 = t2 + Math.max(EPS, Math.sqrt(dist(p2, p3)))
  const t = t1 + (t2 - t1) * u
  const a1 = lerp(p0, p1, (t - t0) / (t1 - t0))
  const a2 = lerp(p1, p2, (t - t1) / (t2 - t1))
  const a3 = lerp(p2, p3, (t - t2) / (t3 - t2))
  const b1 = lerp(a1, a2, (t - t0) / (t2 - t0))
  const b2 = lerp(a2, a3, (t - t1) / (t3 - t1))
  return lerp(b1, b2, (t - t1) / (t2 - t1))
}

/** Pieces per smooth span: about one every 10 cm, 6 to 48. */
function piecesFor(chord: number): number {
  return Math.max(6, Math.min(48, Math.ceil(chord / 0.1)))
}

/**
 * The polyline through a path in its own space, and where each of its points
 * lies in that polyline (`stops`). A closed path's polyline ends back at its
 * first point.
 */
export function pathPolyline(input: PathShapeInput): { line: PathPoint[]; stops: number[] } {
  const closed = !!input.closed
  const pts = distinct(input.points, closed)
  const n = pts.length
  if (n === 0) return { line: [], stops: [] }
  if (n === 1) return { line: [[...pts[0]!] as PathPoint], stops: [0] }
  const loop = closed && n > 2
  const spans = loop ? n : n - 1
  const line: PathPoint[] = [[...pts[0]!] as PathPoint]
  const stops: number[] = [0]
  const at = (i: number): P3 => {
    if (loop) return pts[((i % n) + n) % n]!
    if (i < 0) return sub(pts[0]!, sub(pts[1]!, pts[0]!)) // mirrored past the start
    if (i >= n) return sub(pts[n - 1]!, sub(pts[n - 2]!, pts[n - 1]!)) // and past the end
    return pts[i]!
  }
  const smooth = input.curve === 'smooth' && n > 2
  for (let s = 0; s < spans; s++) {
    const p1 = at(s)
    const p2 = at(s + 1)
    if (smooth) {
      const p0 = at(s - 1)
      const p3 = at(s + 2)
      const pieces = piecesFor(dist(p1, p2))
      for (let k = 1; k < pieces; k++) line.push(catmullRom(p0, p1, p2, p3, k / pieces))
    }
    line.push([...p2] as PathPoint)
    if (s + 1 < n) stops.push(line.length - 1)
  }
  return { line, stops }
}

/** A path ready to measure and sample. */
export class PathCurve {
  /** The dense polyline (a closed path's ends at its first point). */
  readonly line: PathPoint[]
  /** Distance along the path at each polyline point. */
  readonly along: Float64Array
  readonly length: number
  readonly closed: boolean
  /** Curved between its points (else straight lines). */
  readonly smooth: boolean
  /** Distance along the path of each of its own points (corners), in order. */
  readonly stops: number[]
  /** The path's own points after `transform` (repeats removed). */
  readonly corners: PathPoint[]

  /** `transform` maps the path's own space to the space to measure in (world, for the runtime). */
  constructor(input: PathShapeInput, transform?: (p: PathPoint) => PathPoint) {
    const { line, stops } = pathPolyline(input)
    this.line = transform ? line.map(transform) : line
    const n = distinct(input.points, !!input.closed).length
    this.closed = !!input.closed && n > 2
    this.smooth = input.curve === 'smooth' && n > 2
    this.along = new Float64Array(this.line.length)
    let total = 0
    for (let i = 1; i < this.line.length; i++) {
      total += dist(this.line[i - 1]!, this.line[i]!)
      this.along[i] = total
    }
    this.length = total
    this.stops = stops.map((i) => this.along[i]!)
    this.corners = stops.map((i) => [...this.line[i]!] as PathPoint)
  }

  /** A distance brought onto the path: wrapped for loops, clamped for open paths. */
  wrap(distance: number): number {
    const L = this.length
    if (!(L > 0) || !Number.isFinite(distance)) return 0
    if (this.closed) return ((distance % L) + L) % L
    return Math.min(L, Math.max(0, distance))
  }

  /** Index of the segment holding a (wrapped) distance. */
  private segmentAt(d: number): number {
    const a = this.along
    let lo = 0
    let hi = a.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (a[mid]! <= d) lo = mid
      else hi = mid
    }
    return lo
  }

  /** The point `distance` along the path. */
  pointAt(distance: number): PathPoint {
    const line = this.line
    if (line.length === 0) return [0, 0, 0]
    if (line.length === 1) return [...line[0]!] as PathPoint
    const d = this.wrap(distance)
    const i = this.segmentAt(d)
    const span = this.along[i + 1]! - this.along[i]!
    return lerp(line[i]!, line[i + 1]!, span > EPS ? (d - this.along[i]!) / span : 0)
  }

  /** The way the path runs `distance` along it (length 1; [1, 0, 0] for a path without length). */
  directionAt(distance: number): PathPoint {
    const line = this.line
    if (line.length < 2 || !(this.length > 0)) return [1, 0, 0]
    const d = this.wrap(distance)
    let i = this.segmentAt(d)
    // Past the end of an open path: its last way.
    if (i >= line.length - 1) i = line.length - 2
    for (let k = 0; k < line.length; k++) {
      const j = Math.min(line.length - 2, i + k)
      const v = sub(line[j + 1]!, line[j]!)
      const l = Math.hypot(v[0], v[1], v[2])
      if (l > EPS) return [v[0] / l, v[1] / l, v[2] / l]
    }
    return [1, 0, 0]
  }

  /** The point a fraction (0..1) of the way along. */
  pointAtFraction(fraction: number): PathPoint {
    return this.pointAt(fraction * this.length)
  }

  /** The nearest point on the path to a position. */
  closest(p: P3): ClosestOnPath {
    const line = this.line
    if (line.length === 0) return { point: [0, 0, 0], distance: 0, offset: Math.hypot(p[0], p[1], p[2]), segment: 0 }
    if (line.length === 1) return { point: [...line[0]!] as PathPoint, distance: 0, offset: dist(p, line[0]!), segment: 0 }
    let best = Infinity
    let bestI = 0
    let bestT = 0
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i]!
      const b = line[i + 1]!
      const abx = b[0] - a[0]
      const aby = b[1] - a[1]
      const abz = b[2] - a[2]
      const len2 = abx * abx + aby * aby + abz * abz
      let t = len2 > EPS ? ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / len2 : 0
      t = t < 0 ? 0 : t > 1 ? 1 : t
      const dx = a[0] + abx * t - p[0]
      const dy = a[1] + aby * t - p[1]
      const dz = a[2] + abz * t - p[2]
      const d2 = dx * dx + dy * dy + dz * dz
      if (d2 < best) {
        best = d2
        bestI = i
        bestT = t
      }
    }
    const point = lerp(line[bestI]!, line[bestI + 1]!, bestT)
    const distance = this.along[bestI]! + (this.along[bestI + 1]! - this.along[bestI]!) * bestT
    return { point, distance: this.closed && distance >= this.length ? 0 : distance, offset: Math.sqrt(best), segment: bestI }
  }

  /**
   * Waypoints for walking the path: its own points for straight paths, points
   * about `spacing` apart along smooth ones. Loops come back to the start;
   * `pingPong` on an open path walks it there and back (the far end once).
   */
  waypoints(spacing = 1, pingPong = false): PathPoint[] {
    if (this.line.length === 0) return []
    let out: PathPoint[]
    if (!this.smooth || !(this.length > 0)) out = this.corners.map((c) => [...c] as PathPoint)
    else {
      out = []
      const steps = Math.max(1, Math.round(this.length / Math.max(0.05, spacing)))
      const last = this.closed ? steps - 1 : steps
      for (let k = 0; k <= last; k++) out.push(this.pointAt((k / steps) * this.length))
    }
    if (pingPong && !this.closed && out.length > 2) out = [...out, ...out.slice(1, -1).reverse()]
    return out
  }
}
