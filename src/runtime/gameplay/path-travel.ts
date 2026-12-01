/**
 * Travelling along a Path (`entity.path`) at a speed: back and forth along
 * it, or round and round, optionally stopping at its points, easing in and
 * out of every stop and waiting there. MovingPlatform uses it; game code may
 * too (a train, a cart, a camera on rails):
 *
 *   const travel = new PathTravel({ travel: 'loop' })
 *   travel.start(route.path!, entity.getWorldPosition(new THREE.Vector3()))
 *   // fixedUpdate(dt):
 *   travel.step(route.path!, dt, 3)
 *   travel.position(route.path!, spot)
 *
 * Distances adapt when the path is edited while playing.
 */
import { Vector3 } from 'three'
import type { PathApi } from '../api'

export type PathTravelMode = 'auto' | 'pingpong' | 'loop'

export interface PathTravelOptions {
  /** `auto`: round and round a loop, back and forth along an open path. `loop` on an open path goes straight back to its start. */
  travel?: PathTravelMode
  /** Stop (ease in, wait, ease out) at every point of the path, not only at the ends. */
  stopAtPoints?: boolean
}

const EPS = 1e-4
const smooth = (t: number) => t * t * (3 - 2 * t)
const _a = new Vector3()
const _b = new Vector3()

export class PathTravel {
  /** How far along it is: 0..length, or past the end on the straight way back of an open path going round. */
  distance = 0
  /** +1 forward along the path, -1 back. */
  direction: 1 | -1 = 1
  /** Seconds left to wait at the stop it is at. */
  waiting = 0
  travel: PathTravelMode
  stopAtPoints: boolean
  private from = 0
  private to = 0
  private t = 1
  private eased = false
  private lap = -1

  constructor(options: PathTravelOptions = {}) {
    this.travel = options.travel ?? 'auto'
    this.stopAtPoints = options.stopAtPoints ?? false
  }

  private loops(path: PathApi): boolean {
    return this.travel === 'loop' || (this.travel === 'auto' && path.closed)
  }

  /** One trip round (a loop), or the path's length (back and forth). */
  private lapLength(path: PathApi): number {
    if (!this.loops(path) || path.closed) return path.length
    const points = path.points
    return path.length + (points.length > 1 ? points[0]!.distanceTo(points[points.length - 1]!) : 0)
  }

  /** Puts it on the path where it is nearest to `from` (world space). */
  start(path: PathApi, from: Vector3): void {
    this.distance = path.closest(from).distance
    this.direction = 1
    this.waiting = 0
    this.t = 1
    this.lap = this.lapLength(path)
  }

  private stops(path: PathApi): number[] {
    const length = path.length
    if (this.stopAtPoints) {
      const stops = [...path.pointDistances]
      if (this.loops(path) && !path.closed) return stops // its last point is a stop; the way back joins the first
      return stops
    }
    return this.loops(path) ? [] : [0, length]
  }

  private plan(path: PathApi, lap: number): void {
    const stops = this.stops(path)
    const d = this.distance
    this.from = d
    this.t = 0
    if (this.loops(path)) {
      if (!stops.length) {
        this.to = d + lap
        this.eased = false
        return
      }
      const next = stops.find((s) => s > d + EPS)
      this.to = next ?? stops[0]! + lap
      this.eased = true
      return
    }
    let next = this.direction > 0 ? stops.find((s) => s > d + EPS) : [...stops].reverse().find((s) => s < d - EPS)
    if (next === undefined) {
      this.direction = this.direction > 0 ? -1 : 1
      next = this.direction > 0 ? stops.find((s) => s > d + EPS) : [...stops].reverse().find((s) => s < d - EPS)
    }
    this.to = next ?? d
    this.eased = true
  }

  /** Moves on by `speed` m/s for `dt` seconds; `wait`: seconds it waits at each stop. */
  step(path: PathApi, dt: number, speed: number, wait = 0): void {
    const lap = this.lapLength(path)
    if (!(lap > EPS)) return
    if (Math.abs(lap - this.lap) > 1e-6) {
      // The path changed: carry on from where it is now.
      this.distance = this.loops(path) ? ((this.distance % lap) + lap) % lap : Math.min(path.length, Math.max(0, this.distance))
      this.lap = lap
      this.t = 1
    }
    if (this.waiting > 0) {
      this.waiting -= dt
      return
    }
    if (this.t >= 1) this.plan(path, lap)
    const span = Math.abs(this.to - this.from)
    if (span < EPS) {
      this.t = 1
      return
    }
    this.t = Math.min(1, this.t + (Math.max(0, speed) * dt) / span)
    const k = this.eased ? smooth(this.t) : this.t
    this.distance = this.from + (this.to - this.from) * k
    if (this.t >= 1) {
      this.distance = this.to
      if (this.eased) this.waiting = wait
    }
    if (this.loops(path) && this.distance >= lap) {
      this.distance -= lap
      this.from -= lap
      this.to -= lap
    }
  }

  /** Where it is now, in world space. */
  position(path: PathApi, target = new Vector3()): Vector3 {
    const length = path.length
    if (this.distance <= length || path.closed) return path.pointAt(this.distance, target)
    // Going round an open path: the straight way from its end back to its start.
    const points = path.points
    const gap = this.lapLength(path) - length
    _a.copy(points[points.length - 1]!)
    _b.copy(points[0]!)
    return target.copy(_a).lerp(_b, gap > EPS ? (this.distance - length) / gap : 1)
  }

  /** The way it is heading (length 1). */
  heading(path: PathApi, target = new Vector3()): Vector3 {
    const length = path.length
    if (this.distance > length && !path.closed) {
      const points = path.points
      return target.copy(points[0]!).sub(points[points.length - 1]!).normalize()
    }
    path.directionAt(this.distance, target)
    if (!this.loops(path) && this.direction < 0) target.negate()
    return target
  }
}
