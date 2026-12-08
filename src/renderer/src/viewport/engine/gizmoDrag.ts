/**
 * Gizmo drag math. A drag captures the start state of every affected entity
 * and recomputes their transforms from that start state on every pointer
 * move, so there is no accumulation error and no feedback loop with the
 * store: the document is the output, never the input.
 *
 * Results are local-space transforms (position, XYZ Euler degrees, scale)
 * rounded to tidy numbers. Only the fields a gesture actually changes are
 * written (moving never rewrites rotation or scale).
 */
import { Matrix4, MathUtils, Plane, Quaternion, Ray, Vector2, Vector3 } from 'three'
import type { SceneDoc, Transform, Vec3 } from '@shared/scene'
import { findEntity, updateEntity } from '@shared/scene-ops'
import type { TransformSpace } from '@/store/editor'
import type { CameraController } from './cameraController'

/**
 * The camera a drag measures with: the viewport's controller, or the paused game's camera as the game
 * reports it (play/edit/view-camera.ts). `current.distance` bounds how far one drag can move.
 */
export type DragCamera = Pick<CameraController, 'camera' | 'projection' | 'rayAt'> & { current: { distance: number } }
import { GIZMO_SIZE_PX, RING_RADIUS, type GizmoMode, type HandleId } from './gizmo'
import { cleanVec3, eulerDegreesToQuaternion, quaternionToEulerDegrees, snapTo, vec3Equal } from './math'

export interface DragEntity {
  id: string
  /** World matrix of the parent (identity for roots). */
  parentWorld: Matrix4
  start: Transform
  startWorldPosition: Vector3
}

export interface DragSetup {
  mode: GizmoMode
  handle: HandleId
  space: TransformSpace
  pivot: Vector3
  /** Gizmo axes at drag start. */
  orientation: Quaternion
  /** World units per gizmo unit at drag start. */
  gizmoScale: number
  /** Pointer position at drag start (CSS px). */
  startX: number
  startY: number
  viewWidth: number
  viewHeight: number
  /** Flat 2D view: uniform scale only scales X and Y (depth stays as it is). */
  flat?: boolean
}

export interface SnapSettings {
  enabled: boolean
  move: number
  rotate: number
  scale: number
}

export interface DragResult {
  transforms: Map<string, Partial<Transform>>
  label: string
  arc: { axis: Vector3; from: Vector3; angle: number } | null
  stretch: [number, number, number] | null
}

const AXES = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)] as const
const AXIS_INDEX: Partial<Record<HandleId, number>> = { x: 0, y: 1, z: 2 }
const PLANE_AXES: Partial<Record<HandleId, [number, number, number]>> = {
  // [first axis, second axis, normal axis]
  xy: [0, 1, 2],
  yz: [1, 2, 0],
  xz: [0, 2, 1],
}

const _ray = new Ray()
const _plane = new Plane()
const _v = new Vector3()
const _v2 = new Vector3()
const _q = new Quaternion()
const _q2 = new Quaternion()
const _m = new Matrix4()

function fmt(n: number, digits = 2): string {
  const v = Number(n.toFixed(digits))
  return (v === 0 ? 0 : v).toFixed(digits)
}

export class GizmoDrag {
  private readonly axes: Vector3[]
  private readonly toCamera = new Vector3()
  private readonly forward = new Vector3()

  // Translation
  private axisParam0 = 0
  private readonly planeHit0 = new Vector3()
  private hasPlaneHit0 = false

  // Rotation
  private readonly rotationAxis = new Vector3()
  private useTangent = false
  private readonly tangentPx = new Vector2()
  private readonly arcFrom = new Vector3()
  private angle = 0
  private lastRaw = 0
  private readonly centerPx = new Vector2()
  private readonly lastRotation = new Map<string, Vec3>()

  // Scale
  private readonly axisPx = new Vector2()
  private axisLengthPx = GIZMO_SIZE_PX

  constructor(
    readonly setup: DragSetup,
    readonly entities: DragEntity[],
    private readonly controller: DragCamera,
    grabPoint: Vector3 | null,
  ) {
    this.axes = AXES.map((a) => a.clone().applyQuaternion(setup.orientation))
    const camera = controller.camera
    camera.getWorldDirection(this.forward)
    if (controller.projection === 'perspective') this.toCamera.copy(camera.position).sub(setup.pivot).normalize()
    else this.toCamera.copy(this.forward).negate()
    for (const e of entities) this.lastRotation.set(e.id, e.start.rotation)

    const ray = this.rayAt(setup.startX, setup.startY)
    const { mode, handle } = setup

    if (mode === 'move') {
      const axis = AXIS_INDEX[handle]
      if (axis !== undefined) this.axisParam0 = this.axisParam(ray, this.axes[axis]!) ?? 0
      else this.hasPlaneHit0 = this.planeHit(ray, this.planeNormal(), this.planeHit0)
    } else if (mode === 'rotate') {
      const axis = AXIS_INDEX[handle]
      if (axis !== undefined) this.rotationAxis.copy(this.axes[axis]!)
      else this.rotationAxis.copy(this.toCamera)
      this.projectToScreen(setup.pivot, this.centerPx)

      if (handle === 'view') {
        this.lastRaw = this.screenAngle(setup.startX, setup.startY)
        // Sector starts at the grabbed point on the ring.
        const grab = grabPoint ?? _v.copy(setup.pivot).add(this.axes[0]!)
        this.arcFrom.copy(grab).sub(setup.pivot)
        this.arcFrom.addScaledVector(this.rotationAxis, -this.arcFrom.dot(this.rotationAxis))
      } else {
        const facing = Math.abs(this.rotationAxis.dot(this.toCamera))
        this.useTangent = facing < 0.25
        const grab = grabPoint ? grabPoint.clone() : this.fallbackGrab()
        const radial = grab.sub(setup.pivot)
        radial.addScaledVector(this.rotationAxis, -radial.dot(this.rotationAxis))
        if (radial.lengthSq() < 1e-10) radial.copy(this.fallbackGrab().sub(setup.pivot))
        this.arcFrom.copy(radial)
        if (this.useTangent) {
          // Edge-on ring: rotate by dragging along the ring's tangent on screen.
          const tangent = new Vector3().crossVectors(this.rotationAxis, radial).normalize()
          const onRing = new Vector3().copy(setup.pivot).add(radial)
          const p0 = this.projectToScreen(onRing, new Vector2())
          const p1 = this.projectToScreen(onRing.addScaledVector(tangent, setup.gizmoScale * 0.25), new Vector2())
          this.tangentPx.copy(p1).sub(p0)
          if (this.tangentPx.lengthSq() < 1e-6) this.tangentPx.set(1, 0)
          this.tangentPx.normalize()
        } else {
          const hit = new Vector3()
          if (this.planeHit(ray, this.rotationAxis, hit)) {
            this.arcFrom.copy(hit).sub(setup.pivot)
            this.arcFrom.addScaledVector(this.rotationAxis, -this.arcFrom.dot(this.rotationAxis))
          }
        }
      }
    } else {
      const axis = AXIS_INDEX[handle]
      if (axis !== undefined) {
        const p0 = this.projectToScreen(setup.pivot, new Vector2())
        const p1 = this.projectToScreen(_v.copy(setup.pivot).addScaledVector(this.axes[axis]!, setup.gizmoScale), new Vector2())
        this.axisPx.copy(p1).sub(p0)
        this.axisLengthPx = this.axisPx.length()
        if (this.axisLengthPx < 8) {
          this.axisPx.set(1, 0)
          this.axisLengthPx = GIZMO_SIZE_PX
        } else {
          this.axisPx.divideScalar(this.axisLengthPx)
        }
      }
    }
  }

  // --- geometry helpers -----------------------------------------------------

  private rayAt(x: number, y: number): Ray {
    const ndcX = (x / this.setup.viewWidth) * 2 - 1
    const ndcY = -(y / this.setup.viewHeight) * 2 + 1
    return this.controller.rayAt(ndcX, ndcY, undefined, _ray)
  }

  private projectToScreen(point: Vector3, out: Vector2): Vector2 {
    _v2.copy(point).project(this.controller.camera)
    return out.set((_v2.x * 0.5 + 0.5) * this.setup.viewWidth, (-_v2.y * 0.5 + 0.5) * this.setup.viewHeight)
  }

  /** Parameter along the axis line through the pivot closest to the ray. */
  private axisParam(ray: Ray, axis: Vector3): number | null {
    const w0 = _v.copy(this.setup.pivot).sub(ray.origin)
    const b = axis.dot(ray.direction)
    const denom = 1 - b * b
    if (denom < 1e-5) return null
    const d = axis.dot(w0)
    const e = ray.direction.dot(w0)
    return (b * e - d) / denom
  }

  private planeNormal(): Vector3 {
    const plane = PLANE_AXES[this.setup.handle]
    return plane ? this.axes[plane[2]]! : this.forward
  }

  private planeHit(ray: Ray, normal: Vector3, out: Vector3): boolean {
    _plane.setFromNormalAndCoplanarPoint(normal, this.setup.pivot)
    const denom = normal.dot(ray.direction)
    if (Math.abs(denom) < 1e-5) return false
    return ray.intersectPlane(_plane, out) !== null
  }

  private fallbackGrab(): Vector3 {
    // Any direction perpendicular to the rotation axis, at ring radius.
    const ref = Math.abs(this.rotationAxis.y) < 0.9 ? AXES[1] : AXES[0]
    return new Vector3()
      .crossVectors(this.rotationAxis, ref)
      .normalize()
      .multiplyScalar(RING_RADIUS * this.setup.gizmoScale)
      .add(this.setup.pivot)
  }

  private screenAngle(x: number, y: number): number {
    return Math.atan2(-(y - this.centerPx.y), x - this.centerPx.x)
  }

  // --- update ---------------------------------------------------------------

  update(x: number, y: number, snap: SnapSettings): DragResult | null {
    switch (this.setup.mode) {
      case 'move':
        return this.updateMove(x, y, snap)
      case 'rotate':
        return this.updateRotate(x, y, snap)
      case 'scale':
        return this.updateScale(x, y, snap)
    }
  }

  private updateMove(x: number, y: number, snap: SnapSettings): DragResult | null {
    const ray = this.rayAt(x, y)
    const { handle, pivot, space } = this.setup
    const offset = new Vector3()
    const step = snap.enabled ? snap.move : 0
    const axis = AXIS_INDEX[handle]
    let label: string

    if (axis !== undefined) {
      const t = this.axisParam(ray, this.axes[axis]!)
      if (t === null) return null
      const limit = Math.max(1, this.controller.current.distance) * 200
      let delta = MathUtils.clamp(t - this.axisParam0, -limit, limit)
      if (step > 0) {
        if (space === 'world') {
          const start = pivot.getComponent(axis)
          delta = snapTo(start + delta, step) - start
        } else {
          delta = snapTo(delta, step)
        }
      }
      offset.copy(this.axes[axis]!).multiplyScalar(delta)
      label = `${'XYZ'[axis]} ${delta >= 0 ? '+' : ''}${fmt(delta)} m`
    } else {
      if (!this.hasPlaneHit0) {
        this.hasPlaneHit0 = this.planeHit(ray, this.planeNormal(), this.planeHit0)
        return null
      }
      const hit = new Vector3()
      if (!this.planeHit(ray, this.planeNormal(), hit)) return null
      offset.copy(hit).sub(this.planeHit0)
      const limit = Math.max(1, this.controller.current.distance) * 200
      if (offset.length() > limit) offset.setLength(limit)
      const plane = PLANE_AXES[handle]
      if (step > 0) {
        if (space === 'world' || !plane) {
          // Snap the resulting world position to the grid on the affected axes.
          const comps = plane ? [plane[0], plane[1]] : [0, 1, 2]
          for (const c of comps) {
            const start = pivot.getComponent(c)
            offset.setComponent(c, snapTo(start + offset.getComponent(c), step) - start)
          }
        } else {
          const a = this.axes[plane[0]]!
          const b = this.axes[plane[1]]!
          const da = snapTo(offset.dot(a), step)
          const db = snapTo(offset.dot(b), step)
          offset.copy(a).multiplyScalar(da).addScaledVector(b, db)
        }
      }
      label = `${fmt(offset.x)}, ${fmt(offset.y)}, ${fmt(offset.z)} m`
    }

    const transforms = new Map<string, Partial<Transform>>()
    for (const entity of this.entities) {
      _v.copy(entity.startWorldPosition).add(offset)
      _m.copy(entity.parentWorld).invert()
      _v.applyMatrix4(_m)
      transforms.set(entity.id, { position: cleanVec3(_v.x, _v.y, _v.z) })
    }
    return { transforms, label, arc: null, stretch: null }
  }

  private updateRotate(x: number, y: number, snap: SnapSettings): DragResult | null {
    const { handle, pivot } = this.setup
    if (handle === 'view') {
      const raw = this.screenAngle(x, y)
      let delta = raw - this.lastRaw
      if (delta > Math.PI) delta -= Math.PI * 2
      else if (delta < -Math.PI) delta += Math.PI * 2
      this.lastRaw = raw
      this.angle += delta
    } else if (this.useTangent) {
      const dx = x - this.setup.startX
      const dy = y - this.setup.startY
      const along = dx * this.tangentPx.x + dy * this.tangentPx.y
      this.angle = along / (RING_RADIUS * GIZMO_SIZE_PX)
    } else {
      const hit = new Vector3()
      if (!this.planeHit(this.rayAt(x, y), this.rotationAxis, hit)) return null
      const v = hit.sub(pivot)
      v.addScaledVector(this.rotationAxis, -v.dot(this.rotationAxis))
      if (v.lengthSq() < 1e-12) return null
      const raw = Math.atan2(_v.crossVectors(this.arcFrom, v).dot(this.rotationAxis), this.arcFrom.dot(v))
      let delta = raw - this.lastRaw
      if (delta > Math.PI) delta -= Math.PI * 2
      else if (delta < -Math.PI) delta += Math.PI * 2
      this.lastRaw = raw
      this.angle += delta
    }

    let angle = this.angle
    if (snap.enabled && snap.rotate > 0) angle = MathUtils.degToRad(snapTo(MathUtils.radToDeg(angle), snap.rotate))
    const rotation = _q.setFromAxisAngle(this.rotationAxis, angle)

    const transforms = new Map<string, Partial<Transform>>()
    for (const entity of this.entities) {
      // Local rotation: (P^-1 * R * P) * startLocal, where P is the parent's world rotation.
      const parentQ = new Quaternion()
      entity.parentWorld.decompose(_v2, parentQ, new Vector3())
      const local = new Quaternion()
        .copy(parentQ)
        .invert()
        .multiply(rotation)
        .multiply(parentQ)
        .multiply(eulerDegreesToQuaternion(entity.start.rotation, _q2))
      const reference = this.lastRotation.get(entity.id) ?? entity.start.rotation
      const euler = quaternionToEulerDegrees(local, reference)
      this.lastRotation.set(entity.id, euler)
      const patch: Partial<Transform> = { rotation: euler }

      // Entities away from the pivot orbit around it.
      const offset = _v.copy(entity.startWorldPosition).sub(pivot)
      if (offset.lengthSq() > 1e-12) {
        offset.applyQuaternion(rotation).add(pivot)
        _m.copy(entity.parentWorld).invert()
        offset.applyMatrix4(_m)
        patch.position = cleanVec3(offset.x, offset.y, offset.z)
      }
      transforms.set(entity.id, patch)
    }

    const degrees = MathUtils.radToDeg(angle)
    return {
      transforms,
      label: `${degrees >= 0 ? '' : '−'}${fmt(Math.abs(degrees), 1)}°`,
      arc: { axis: this.rotationAxis.clone(), from: this.arcFrom.clone(), angle },
      stretch: null,
    }
  }

  private updateScale(x: number, y: number, snap: SnapSettings): DragResult | null {
    const { handle } = this.setup
    const dx = x - this.setup.startX
    const dy = y - this.setup.startY
    const step = snap.enabled ? snap.scale : 0
    const axis = AXIS_INDEX[handle]
    const transforms = new Map<string, Partial<Transform>>()
    const minMagnitude = 0.001
    const keep = (v: number) => (Math.abs(v) < minMagnitude ? (v < 0 ? -minMagnitude : minMagnitude) : v)

    if (axis !== undefined) {
      const along = dx * this.axisPx.x + dy * this.axisPx.y
      const factor = Math.max(0.001, 1 + along / this.axisLengthPx)
      let shown = factor
      this.entities.forEach((entity, index) => {
        const scale = [...entity.start.scale] as Vec3
        let value = scale[axis]! * factor
        // Snapped, it never reaches zero: the smallest step is the least it gets (flipped ones keep their side).
        if (step > 0) value = (value < 0 ? -1 : 1) * Math.max(step, snapTo(Math.abs(value), step))
        scale[axis] = keep(value)
        transforms.set(entity.id, { scale: cleanVec3(scale[0], scale[1], scale[2]) })
        if (index === 0 && entity.start.scale[axis] !== 0) shown = scale[axis]! / entity.start.scale[axis]!
      })
      const stretch: [number, number, number] = [1, 1, 1]
      stretch[axis] = shown
      const primary = this.entities[0]
      const value = primary ? (transforms.get(primary.id)?.scale?.[axis] ?? 1) : 1
      return { transforms, label: `${'XYZ'[axis]} ${fmt(value, 3)}`, arc: null, stretch }
    }

    // Uniform
    const factor = Math.max(0.01, 1 + (dx - dy) / GIZMO_SIZE_PX)
    let shown = factor
    this.entities.forEach((entity, index) => {
      const start = entity.start.scale
      let f = factor
      if (step > 0) {
        const largest = this.setup.flat
          ? Math.max(Math.abs(start[0]), Math.abs(start[1]))
          : Math.max(Math.abs(start[0]), Math.abs(start[1]), Math.abs(start[2]))
        if (largest > 0) f = Math.max(step, snapTo(largest * factor, step)) / largest
      }
      if (index === 0) shown = f
      const fz = this.setup.flat ? 1 : f
      transforms.set(entity.id, {
        scale: cleanVec3(keep(start[0] * f), keep(start[1] * f), keep(start[2] * fz)),
      })
    })
    return { transforms, label: `× ${fmt(shown, 3)}`, arc: null, stretch: [shown, shown, shown] }
  }
}

/** Builds a drag entity from the synced scene objects. */
export function dragEntity(id: string, start: Transform, parentWorld: Matrix4 | null, worldPosition: Vector3): DragEntity {
  return {
    id,
    start: {
      position: [...start.position] as Vec3,
      rotation: [...start.rotation] as Vec3,
      scale: [...start.scale] as Vec3,
    },
    parentWorld: parentWorld ? parentWorld.clone() : new Matrix4(),
    startWorldPosition: worldPosition.clone(),
  }
}

/** A drag's result written into a document: only the channels that differ (the viewport and the paused game share it). */
export function applyTransforms(doc: SceneDoc, transforms: Map<string, Partial<Transform>>): SceneDoc {
  let next = doc
  for (const [id, patch] of transforms) {
    const entity = findEntity(next, id)
    if (!entity) continue
    const changed: Partial<Transform> = {}
    let any = false
    for (const key of ['position', 'rotation', 'scale'] as const) {
      const value = patch[key]
      if (value && !vec3Equal(value, entity.transform[key])) {
        changed[key] = value
        any = true
      }
    }
    if (any) next = updateEntity(next, id, { transform: changed })
  }
  return next
}

/** The color of a handle's axis (the rotation arc is drawn in it). */
export function axisColor(handle: HandleId): string {
  if (handle === 'x' || handle === 'yz') return '#f25468'
  if (handle === 'y' || handle === 'xz') return '#7fd04a'
  if (handle === 'z' || handle === 'xy') return '#4c8dff'
  return '#ffffff'
}
