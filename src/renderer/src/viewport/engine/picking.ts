/**
 * Picking: which entity is under a screen position (icons first, since they
 * draw on top of everything, then meshes by raycast) and which entities fall
 * inside a marquee rectangle. Coordinates are CSS pixels relative to the canvas.
 */
import { Raycaster, Vector3, type Mesh, type Ray } from 'three'
import type { CameraController } from './cameraController'
import type { HelperLayer } from './helpers'
import type { SceneSync } from './sceneSync'

export interface EntityHit {
  id: string
  /** World-space hit point on a mesh (null for icon hits). */
  point: Vector3 | null
}

export interface ScreenRect {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** Vertices tested per mesh for marquee selection (dense meshes are subsampled). */
const MARQUEE_VERTEX_BUDGET = 4000

const _v = new Vector3()
const _p = new Vector3()

export class Picker {
  private readonly raycaster = new Raycaster()
  private readonly meshes: Mesh[] = []
  width = 1
  height = 1

  constructor(
    private readonly sync: SceneSync,
    private readonly helpers: HelperLayer,
    private readonly controller: CameraController,
  ) {}

  setSize(width: number, height: number): void {
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
  }

  /** Pick ray through a CSS-pixel position, matching the rendered camera. Reused between calls. */
  ray(x: number, y: number): Ray {
    const ndcX = (x / this.width) * 2 - 1
    const ndcY = -(y / this.height) * 2 + 1
    return this.controller.rayAt(ndcX, ndcY, this.controller.current, this.raycaster.ray)
  }

  pickEntity(x: number, y: number): EntityHit | null {
    const icon = this.helpers.pick(x, y, this.controller.camera, this.width, this.height)
    if (icon) return { id: icon, point: null }
    this.ray(x, y)
    this.raycaster.near = 0
    this.raycaster.far = Infinity
    this.raycaster.camera = this.controller.camera
    const hits = this.raycaster.intersectObjects(this.sync.visibleMeshes(this.meshes), false)
    const hit = hits[0]
    if (!hit) return null
    const id = hit.object.userData.entityId as string | undefined
    return id ? { id, point: hit.point.clone() } : null
  }

  /**
   * Entities with any visible vertex or icon inside the rectangle. Vertex
   * based, so a marquee inside a big ground plane does not grab the ground.
   */
  pickRect(rect: ScreenRect): Set<string> {
    const camera = this.controller.camera
    const inside = (point: Vector3): boolean => {
      _p.copy(point).project(camera)
      if (_p.z < -1 || _p.z > 1) return false
      const sx = (_p.x * 0.5 + 0.5) * this.width
      const sy = (-_p.y * 0.5 + 0.5) * this.height
      return sx >= rect.minX && sx <= rect.maxX && sy >= rect.minY && sy <= rect.maxY
    }
    const ids = new Set<string>()
    for (const mesh of this.sync.visibleMeshes(this.meshes)) {
      const id = mesh.userData.entityId as string
      if (ids.has(id)) continue
      const positions = mesh.geometry.getAttribute('position')
      const stride = Math.max(1, Math.floor(positions.count / MARQUEE_VERTEX_BUDGET))
      for (let i = 0; i < positions.count; i += stride) {
        _v.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld)
        if (inside(_v)) {
          ids.add(id)
          break
        }
      }
    }
    this.helpers.forEachIcon((id, position) => {
      if (inside(position)) ids.add(id)
    })
    return ids
  }
}
