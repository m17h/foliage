/**
 * `entity.path`: a Path object's route in world space (shared/path). The
 * points live in the object's own space, so the route follows the object
 * when it moves, turns or scales; the world-space shape is rebuilt only when
 * the object's world matrix or the points change.
 */
import { Vector3, type Object3D } from 'three'
import { PathCurve } from '@shared/path/geometry'
import type { PathComponent, PathPoint } from '@shared/path/format'
import type { PathApi, PathClosest } from './api'

const toVec = (p: readonly number[], out = new Vector3()) => out.set(p[0]!, p[1]!, p[2]!)
const _v = new Vector3()

export class PathImpl implements PathApi {
  private component: PathComponent
  private curve: PathCurve | null = null
  private readonly matrix = new Float64Array(16).fill(NaN)
  private worldPoints: Vector3[] = []

  constructor(
    private readonly object: Object3D,
    component: PathComponent,
  ) {
    this.component = component
  }

  /** New points or settings (the editor's live edits during Play). */
  set(component: PathComponent): void {
    this.component = component
    this.curve = null
  }

  /** The route in world space, rebuilt when the object moved or the points changed. */
  private shape(): PathCurve {
    this.object.updateWorldMatrix(true, false)
    const e = this.object.matrixWorld.elements
    let same = !!this.curve
    if (same) {
      for (let i = 0; i < 16; i++) {
        if (this.matrix[i] !== e[i]) {
          same = false
          break
        }
      }
    }
    if (same) return this.curve!
    for (let i = 0; i < 16; i++) this.matrix[i] = e[i]!
    const m = this.object.matrixWorld
    this.curve = new PathCurve(this.component, (p): PathPoint => {
      _v.set(p[0], p[1], p[2]).applyMatrix4(m)
      return [_v.x, _v.y, _v.z]
    })
    this.worldPoints = this.curve.corners.map((c) => toVec(c))
    return this.curve
  }

  get length(): number {
    return this.shape().length
  }
  get closed(): boolean {
    return this.shape().closed
  }
  get smooth(): boolean {
    return this.shape().smooth
  }
  get points(): readonly Vector3[] {
    this.shape()
    return this.worldPoints.map((p) => p.clone())
  }
  get pointDistances(): readonly number[] {
    return this.shape().stops.slice()
  }

  pointAt(distance: number, target = new Vector3()): Vector3 {
    return toVec(this.shape().pointAt(distance), target)
  }

  directionAt(distance: number, target = new Vector3()): Vector3 {
    return toVec(this.shape().directionAt(distance), target)
  }

  pointAtFraction(fraction: number, target = new Vector3()): Vector3 {
    const shape = this.shape()
    return toVec(shape.pointAt(fraction * shape.length), target)
  }

  wrap(distance: number): number {
    return this.shape().wrap(distance)
  }

  closest(position: Vector3): PathClosest {
    const hit = this.shape().closest([position.x, position.y, position.z])
    return { point: toVec(hit.point), distance: hit.distance, offset: hit.offset }
  }

  waypoints(spacing = 1, pingPong = false): Vector3[] {
    return this.shape().waypoints(spacing, pingPong).map((p) => toVec(p))
  }
}
