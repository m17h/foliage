/**
 * The camera the paused game draws with, rebuilt in the editor from the
 * game's `edit-view` report, so handles drawn over the game's frame sit
 * exactly on what the game shows. It is also what a handle drag measures
 * with (`DragCamera` of viewport/engine/gizmoDrag.ts).
 */
import { MathUtils, OrthographicCamera, PerspectiveCamera, Ray, Raycaster, Vector2, Vector3 } from 'three'
import type { EditCamera } from '@shared/play'
import { EditCameras } from '@runtime/edit/camera'
import type { DragCamera } from '@/viewport/engine/gizmoDrag'

const _ndc = new Vector2()
const _v = new Vector3()
const _fwd = new Vector3()
const raycaster = new Raycaster()

export class ViewCamera implements DragCamera {
  private readonly cameras = new EditCameras()
  camera: PerspectiveCamera | OrthographicCamera = new PerspectiveCamera()
  projection: 'perspective' | 'orthographic' = 'perspective'
  /** How far the camera is from what it looks at (bounds how far one drag can move). */
  readonly current = { distance: 10 }
  width = 1
  height = 1
  state: EditCamera | null = null

  /** Takes the game's camera and the view's size (CSS px). */
  set(state: EditCamera, width: number, height: number): void {
    this.state = state
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
    this.camera = this.cameras.build(state, this.width / this.height) as PerspectiveCamera | OrthographicCamera
    this.projection = state.projection
  }

  /** The pick ray through normalized device coordinates (-1..1, y up). */
  rayAt(ndcX: number, ndcY: number, _pose?: unknown, out: Ray = new Ray()): Ray {
    raycaster.setFromCamera(_ndc.set(ndcX, ndcY), this.camera)
    return out.copy(raycaster.ray)
  }

  /** The ray under a point of the view (CSS px). */
  rayAtPoint(x: number, y: number, out?: Ray): Ray {
    return this.rayAt((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1, undefined, out)
  }

  /** World units per CSS pixel at a world point (handles keep their size on screen). */
  worldPerPixelAt(point: Vector3): number {
    const camera = this.camera
    if (camera instanceof OrthographicCamera) return (camera.top - camera.bottom) / Math.max(1e-6, camera.zoom) / this.height
    camera.getWorldDirection(_fwd)
    const depth = Math.max(_v.copy(point).sub(camera.position).dot(_fwd), camera.near)
    return (2 * Math.tan(MathUtils.degToRad(camera.fov / 2)) * depth) / Math.max(1e-6, camera.zoom) / this.height
  }

  /** A world point on the view (CSS px); `behind`: it is behind the camera. */
  project(point: Vector3): { x: number; y: number; behind: boolean } {
    const camera = this.camera
    camera.getWorldDirection(_fwd)
    const behind = camera instanceof PerspectiveCamera && _v.copy(point).sub(camera.position).dot(_fwd) <= 0
    _v.copy(point).project(camera)
    return { x: (_v.x * 0.5 + 0.5) * this.width, y: (-_v.y * 0.5 + 0.5) * this.height, behind }
  }

  /** Direction from a point to the camera (the gizmo turns its rings and arrows by it). */
  toCamera(point: Vector3, out: Vector3): Vector3 {
    if (this.camera instanceof PerspectiveCamera) return out.copy(this.camera.position).sub(point).normalize()
    this.camera.getWorldDirection(out)
    return out.negate()
  }
}
