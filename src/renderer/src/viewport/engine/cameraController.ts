/**
 * Editor camera: an orbit camera (target, yaw, pitch, distance) with smooth
 * damping, zoom toward the cursor, panning that keeps the grabbed point under
 * the cursor, a fly mode, framing, and a perspective/orthographic switch that
 * preserves framing (the orthographic view height matches the perspective
 * view at the target distance).
 *
 * Input code changes the *goal* state; `update(dt)` eases the *current* state
 * toward it and returns whether more frames are needed.
 */
import {
  Euler,
  MathUtils,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Ray,
  Sphere,
  Vector3,
} from 'three'
import type { ViewProjection } from '@/store/editor'
import { damp } from './math'

export interface CameraPose {
  target: Vector3
  yaw: number
  pitch: number
  distance: number
}

const FOV = 50
const MIN_DISTANCE = 0.02
const MAX_DISTANCE = 2e5
const HALF_PI = Math.PI / 2

/** Damping rates (1/s): interactive input should feel immediate, transitions should glide. */
const RATE_INTERACTIVE = 24
const RATE_TRANSITION = 9

const _euler = new Euler(0, 0, 0, 'YXZ')
const _q = new Quaternion()
const _fwd = new Vector3()
const _right = new Vector3()
const _up = new Vector3()
const _v = new Vector3()
const _v2 = new Vector3()

function clonePose(p: CameraPose): CameraPose {
  return { target: p.target.clone(), yaw: p.yaw, pitch: p.pitch, distance: p.distance }
}

export class CameraController {
  readonly perspective = new PerspectiveCamera(FOV, 1, 0.01, 1000)
  readonly orthographic = new OrthographicCamera(-1, 1, 1, -1, -1000, 1000)
  projection: ViewProjection = 'perspective'

  readonly current: CameraPose = { target: new Vector3(), yaw: Math.PI / 4, pitch: -0.5, distance: 10 }
  readonly goal: CameraPose = clonePose(this.current)
  private rate = RATE_INTERACTIVE

  /** Scene extent hint used for clip planes: center and radius of everything. */
  readonly sceneSphere = new Sphere(new Vector3(), 10)

  // Fly mode
  flySpeed = 4
  private readonly flyVelocity = new Vector3()
  readonly flyInput = new Vector3()
  flyBoost = false

  private aspect = 1

  get camera(): PerspectiveCamera | OrthographicCamera {
    return this.projection === 'perspective' ? this.perspective : this.orthographic
  }

  setAspect(width: number, height: number): void {
    this.aspect = width / Math.max(1, height)
    this.apply()
  }

  setProjection(projection: ViewProjection): void {
    if (projection === this.projection) return
    this.projection = projection
    this.apply()
  }

  // --- goal manipulation ----------------------------------------------------

  private interactive(): void {
    this.rate = RATE_INTERACTIVE
  }

  /** Orbit around the target by a screen-space delta in pixels. */
  orbit(dx: number, dy: number): void {
    this.interactive()
    const speed = 0.0055
    this.goal.yaw -= dx * speed
    this.goal.pitch = MathUtils.clamp(this.goal.pitch - dy * speed, -HALF_PI, HALF_PI)
  }

  /** Rotates the camera in place (fly look); the target moves with it. Applied immediately. */
  look(dx: number, dy: number): void {
    const speed = 0.0035
    const pos = this.positionOf(this.goal, _v)
    this.goal.yaw -= dx * speed
    this.goal.pitch = MathUtils.clamp(this.goal.pitch - dy * speed, -HALF_PI + 1e-4, HALF_PI - 1e-4)
    this.forwardOf(this.goal, _fwd)
    this.goal.target.copy(pos).addScaledVector(_fwd, this.goal.distance)
    this.snapCurrentToGoal()
  }

  /** Pans so the point under the cursor follows it. `viewHeightPx` is the viewport height in CSS pixels. */
  pan(dx: number, dy: number, viewHeightPx: number): void {
    this.interactive()
    const wpp = this.worldPerPixelAtTarget(this.goal, viewHeightPx)
    this.basisOf(this.goal, _right, _up, _fwd)
    this.goal.target.addScaledVector(_right, -dx * wpp).addScaledVector(_up, dy * wpp)
  }

  /**
   * Zooms by `factor` (< 1 zooms in) keeping `anchor` fixed on screen. When no
   * anchor is given the target is used (plain dolly).
   */
  zoom(factor: number, anchor: Vector3 | null): void {
    this.interactive()
    const g = this.goal
    const next = MathUtils.clamp(g.distance * factor, MIN_DISTANCE, MAX_DISTANCE)
    const s = next / g.distance
    if (anchor) {
      // Homothety about the anchor: the anchor keeps its screen position.
      g.target.sub(anchor).multiplyScalar(s).add(anchor)
    }
    g.distance = next
  }

  /** Point under normalized device coordinates on the plane through the goal target facing the camera. */
  focalPointAt(ndcX: number, ndcY: number, out: Vector3): Vector3 {
    const ray = this.rayAt(ndcX, ndcY, this.goal, new Ray())
    this.forwardOf(this.goal, _fwd)
    const denom = ray.direction.dot(_fwd)
    if (Math.abs(denom) < 1e-6) return out.copy(this.goal.target)
    const t = _v2.copy(this.goal.target).sub(ray.origin).dot(_fwd) / denom
    return ray.at(t, out)
  }

  /** Builds a pick ray for the given pose (defaults to the current, rendered pose). */
  rayAt(ndcX: number, ndcY: number, pose: CameraPose = this.current, out: Ray = new Ray()): Ray {
    this.basisOf(pose, _right, _up, _fwd)
    const pos = this.positionOf(pose, _v)
    const halfH = Math.tan(MathUtils.degToRad(FOV / 2))
    if (this.projection === 'perspective') {
      out.origin.copy(pos)
      out.direction
        .copy(_fwd)
        .addScaledVector(_right, ndcX * halfH * this.aspect)
        .addScaledVector(_up, ndcY * halfH)
        .normalize()
    } else {
      const h = halfH * pose.distance
      out.origin
        .copy(pose.target)
        .addScaledVector(_right, ndcX * h * this.aspect)
        .addScaledVector(_up, ndcY * h)
        .addScaledVector(_fwd, -this.orthoBackoff())
      out.direction.copy(_fwd)
    }
    return out
  }

  /** Smoothly frames a bounding sphere, keeping the current orientation. */
  frame(sphere: Sphere, animate = true): void {
    const radius = Math.max(sphere.radius, 0.05)
    const halfV = MathUtils.degToRad(FOV / 2)
    const halfH = Math.atan(Math.tan(halfV) * this.aspect)
    const half = Math.min(halfV, halfH)
    const distance = MathUtils.clamp((radius / Math.sin(half)) * 1.08, MIN_DISTANCE * 4, MAX_DISTANCE)
    this.goal.target.copy(sphere.center)
    this.goal.distance = distance
    this.transition(animate)
  }

  /** Animates to an orientation (radians), choosing the shortest way around. */
  setOrientation(yaw: number, pitch: number, animate = true): void {
    const current = this.goal.yaw
    const twoPi = Math.PI * 2
    this.goal.yaw = yaw + Math.round((current - yaw) / twoPi) * twoPi
    this.goal.pitch = MathUtils.clamp(pitch, -HALF_PI, HALF_PI)
    this.transition(animate)
  }

  setPose(pose: CameraPose, animate: boolean): void {
    this.goal.target.copy(pose.target)
    this.goal.distance = pose.distance
    this.setOrientation(pose.yaw, pose.pitch, animate)
  }

  getPose(): CameraPose {
    return clonePose(this.goal)
  }

  private transition(animate: boolean): void {
    this.rate = RATE_TRANSITION
    this.flyVelocity.set(0, 0, 0)
    if (!animate) this.snapCurrentToGoal()
  }

  private snapCurrentToGoal(): void {
    this.current.target.copy(this.goal.target)
    this.current.yaw = this.goal.yaw
    this.current.pitch = this.goal.pitch
    this.current.distance = this.goal.distance
  }

  // --- per frame ------------------------------------------------------------

  /** Advances damping and fly motion. Returns true while still moving. */
  update(dt: number): boolean {
    let moving = false
    // Fly motion (velocity is smoothed for a gentle start/stop).
    if (this.flyInput.lengthSq() > 0 || this.flyVelocity.lengthSq() > 1e-8) {
      this.basisOf(this.goal, _right, _up, _fwd)
      const speed = this.flySpeed * (this.flyBoost ? 4 : 1)
      const wish = _v
        .set(0, 0, 0)
        .addScaledVector(_right, this.flyInput.x)
        .addScaledVector(_fwd, this.flyInput.z)
        .add(_v2.set(0, this.flyInput.y, 0))
      if (wish.lengthSq() > 1) wish.normalize()
      wish.multiplyScalar(speed)
      this.flyVelocity.lerp(wish, damp(14, dt))
      if (this.flyInput.lengthSq() === 0 && this.flyVelocity.lengthSq() < 1e-6) this.flyVelocity.set(0, 0, 0)
      this.goal.target.addScaledVector(this.flyVelocity, dt)
      this.current.target.addScaledVector(this.flyVelocity, dt)
      moving = true
    }

    const c = this.current
    const g = this.goal
    const k = damp(this.rate, dt)
    const dYaw = g.yaw - c.yaw
    const dPitch = g.pitch - c.pitch
    const dDist = Math.log(g.distance / c.distance)
    const dTarget = c.target.distanceTo(g.target)
    const scale = Math.max(c.distance, 1e-3)
    const settled =
      Math.abs(dYaw) < 1e-5 && Math.abs(dPitch) < 1e-5 && Math.abs(dDist) < 1e-5 && dTarget < scale * 1e-5
    if (settled) {
      this.snapCurrentToGoal()
    } else {
      c.yaw += dYaw * k
      c.pitch += dPitch * k
      c.distance *= Math.exp(dDist * k)
      c.target.lerp(g.target, k)
      moving = true
    }
    this.apply()
    return moving
  }

  /** Writes the current pose into the three cameras. */
  apply(): void {
    const c = this.current
    this.forwardOf(c, _fwd)
    const quaternion = this.quaternionOf(c, _q)
    const position = this.positionOf(c, _v)

    const d = c.distance
    const sphere = this.sceneSphere
    const toScene = position.distanceTo(sphere.center) + sphere.radius

    const p = this.perspective
    p.position.copy(position)
    p.quaternion.copy(quaternion)
    p.aspect = this.aspect
    p.near = MathUtils.clamp(d * 0.004, 0.001, 5)
    p.far = Math.max(MathUtils.clamp(d * 1200, 500, 4e6), toScene * 1.5, p.near * 1000)
    p.updateProjectionMatrix()
    p.updateMatrixWorld(true)

    const o = this.orthographic
    const halfH = Math.tan(MathUtils.degToRad(FOV / 2)) * d
    o.left = -halfH * this.aspect
    o.right = halfH * this.aspect
    o.top = halfH
    o.bottom = -halfH
    const back = this.orthoBackoff()
    o.position.copy(c.target).addScaledVector(_fwd, -back)
    o.quaternion.copy(quaternion)
    o.near = 0
    o.far = back * 2
    o.updateProjectionMatrix()
    o.updateMatrixWorld(true)
  }

  /** How far the orthographic camera sits behind the target plane so the whole scene is in front of it. */
  private orthoBackoff(): number {
    const c = this.current
    const sphere = this.sceneSphere
    const reach = c.target.distanceTo(sphere.center) + sphere.radius
    return Math.max(c.distance, reach * 1.5, 100)
  }

  // --- pose math ------------------------------------------------------------

  quaternionOf(pose: CameraPose, out: Quaternion): Quaternion {
    _euler.set(pose.pitch, pose.yaw, 0, 'YXZ')
    return out.setFromEuler(_euler)
  }

  forwardOf(pose: CameraPose, out: Vector3): Vector3 {
    return out.set(0, 0, -1).applyQuaternion(this.quaternionOf(pose, _q))
  }

  basisOf(pose: CameraPose, right: Vector3, up: Vector3, forward: Vector3): void {
    const q = this.quaternionOf(pose, _q)
    right.set(1, 0, 0).applyQuaternion(q)
    up.set(0, 1, 0).applyQuaternion(q)
    forward.set(0, 0, -1).applyQuaternion(q)
  }

  /** Eye position of a pose (perspective). */
  positionOf(pose: CameraPose, out: Vector3): Vector3 {
    this.forwardOf(pose, _fwd)
    return out.copy(pose.target).addScaledVector(_fwd, -pose.distance)
  }

  /** World units per CSS pixel at the target plane. */
  worldPerPixelAtTarget(pose: CameraPose, viewHeightPx: number): number {
    return (2 * Math.tan(MathUtils.degToRad(FOV / 2)) * pose.distance) / Math.max(1, viewHeightPx)
  }

  /** World units per CSS pixel at a world point, for constant screen-size helpers. */
  worldPerPixelAt(point: Vector3, viewHeightPx: number): number {
    const camera = this.camera
    if (this.projection === 'orthographic') {
      return (this.orthographic.top - this.orthographic.bottom) / Math.max(1, viewHeightPx)
    }
    camera.getWorldDirection(_fwd)
    const depth = Math.max(_v2.copy(point).sub(camera.position).dot(_fwd), this.perspective.near)
    return (2 * Math.tan(MathUtils.degToRad(FOV / 2)) * depth) / Math.max(1, viewHeightPx)
  }
}
