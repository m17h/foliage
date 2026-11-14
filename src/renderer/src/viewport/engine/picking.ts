/**
 * Picking: which entity is under a screen position (icons first, since they
 * draw on top of everything, then meshes by raycast) and which entities fall
 * inside a marquee rectangle. Coordinates are CSS pixels relative to the canvas.
 *
 * Sprites are hit only where their image is visible (transparent texels are
 * clicked through), and among things at the same depth the one drawn on top
 * (higher `order`, then later) wins, matching the sprite draw order.
 */
import { Raycaster, Vector3, type Intersection, type Material, type Mesh, type Object3D, type Ray, type Texture } from 'three'
import { alphaAt } from './alphaMask'
import type { CameraController } from './cameraController'
import type { HelperLayer } from './helpers'
import type { SceneSync } from './sceneSync'
import { isTerrainPart } from '@/terrain/terrain-views'
import { shiftToDrawn } from '@/layers2d/picking'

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

/** Alpha below which a sprite texel does not count as a hit. */
export const PICK_ALPHA = 0.02
/** Hits closer than this (relative) count as the same depth. */
const SAME_DEPTH = 1e-7

/** Front-most first; equal depths go to the higher render order (sprite `order`), then the later-created object. */
export function compareHits(a: Pick<Intersection, 'distance' | 'object'>, b: Pick<Intersection, 'distance' | 'object'>): number {
  const d = a.distance - b.distance
  if (Math.abs(d) > SAME_DEPTH * Math.max(1, Math.abs(a.distance))) return d
  if (a.object.renderOrder !== b.object.renderOrder) return b.object.renderOrder - a.object.renderOrder
  return b.object.id - a.object.id
}

/** Whether a ray hit lands on a visible part of the object (always true for meshes). */
function visibleHit(hit: Intersection): boolean {
  const object: Object3D = hit.object
  if (!object.userData.sprite || !hit.uv) return true
  const map = ((object as Mesh).material as Material & { map?: Texture | null }).map
  if (!map) return true
  return alphaAt(map, hit.uv.x, hit.uv.y) >= PICK_ALPHA
}

export class Picker {
  private readonly raycaster = new Raycaster()
  private readonly meshes: Mesh[] = []
  width = 1
  height = 1
  /** Entities that cannot be picked (locked in the editor); null: none. */
  ignore: ((id: string) => boolean) | null = null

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
    // 2D layers: hits where objects are drawn (Depth preview moves them by their layer's parallax).
    const unshift = shiftToDrawn(this.sync.root, this.controller.camera)
    let hits: ReturnType<Raycaster['intersectObjects']>
    try {
      hits = this.raycaster.intersectObjects(this.sync.visibleMeshes(this.meshes), false)
    } finally {
      unshift()
    }
    hits.sort(compareHits)
    const ignore = this.ignore
    const hit = hits.find((h) => visibleHit(h) && !(ignore && typeof h.object.userData.entityId === 'string' && ignore(h.object.userData.entityId)))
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
    const unshift = shiftToDrawn(this.sync.root, camera)
    try {
      for (const mesh of this.sync.visibleMeshes(this.meshes)) {
        const id = mesh.userData.entityId as string
        // A box drawn over the ground never grabs the terrain (a plain click on it does).
        if (ids.has(id) || isTerrainPart(mesh) || this.ignore?.(id)) continue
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
    } finally {
      unshift()
    }
    this.helpers.forEachIcon((id, position) => {
      if (inside(position)) ids.add(id)
    })
    return ids
  }
}
