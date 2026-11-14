/**
 * Geometries of the built-in mesh shapes, shared by the editor viewport and
 * the game runtime so both draw exactly the same thing. Every shape is 1 unit
 * in size and centered on its origin:
 *
 *   box       1 x 1 x 1
 *   sphere    diameter 1
 *   plane     1 x 1 quad on XZ, facing +Y
 *   cylinder  diameter 1, height 1, axis Y
 *   cone      base diameter 1, height 1, axis Y, apex at +Y (centered: y in [-0.5, 0.5])
 *   capsule   diameter 0.5, total height 1 (radius 0.25 + 0.5 cylinder + radius 0.25), axis Y.
 *             Same 1:2 proportions as the common game-engine capsule, scaled into a 1-unit bound.
 *   torus     outer diameter 1 (ring radius 0.35, tube radius 0.15), lying flat on XZ (axis Y)
 *
 * Geometries are created lazily, shared by all meshes and disposed with their library.
 */
import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  ConeGeometry,
  CylinderGeometry,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
} from 'three'
import type { MeshShape } from '@shared/scene'

/** Capsule proportions of the `capsule` mesh shape. */
export const CAPSULE_RADIUS = 0.25
export const CAPSULE_HEIGHT = 1
/** Torus proportions of the `torus` mesh shape. */
export const TORUS_RING_RADIUS = 0.35
export const TORUS_TUBE_RADIUS = 0.15

/** `low`: fewer segments, for many copies seen from afar (render/crowd.ts); box and plane have no lower detail. */
export function buildPrimitive(shape: MeshShape, low = false): BufferGeometry {
  switch (shape) {
    case 'box':
      return new BoxGeometry(1, 1, 1)
    case 'sphere':
      return low ? new SphereGeometry(0.5, 16, 10) : new SphereGeometry(0.5, 64, 32)
    case 'plane':
      return new PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    case 'cylinder':
      return new CylinderGeometry(0.5, 0.5, 1, low ? 16 : 64)
    case 'cone':
      return new ConeGeometry(0.5, 1, low ? 16 : 64)
    case 'capsule':
      return new CapsuleGeometry(CAPSULE_RADIUS, CAPSULE_HEIGHT - 2 * CAPSULE_RADIUS, low ? 4 : 12, low ? 12 : 48)
    case 'torus':
      return new TorusGeometry(TORUS_RING_RADIUS, TORUS_TUBE_RADIUS, low ? 10 : 32, low ? 24 : 96).rotateX(Math.PI / 2)
  }
}

export class PrimitiveLibrary {
  private readonly cache = new Map<MeshShape, BufferGeometry>()

  get(shape: MeshShape): BufferGeometry {
    let geometry = this.cache.get(shape)
    if (!geometry) {
      geometry = buildPrimitive(shape)
      // Which shape it is (crowd.ts draws far copies with a lower-detail one).
      geometry.userData.primitive = shape
      geometry.computeBoundingBox()
      geometry.computeBoundingSphere()
      this.cache.set(shape, geometry)
    }
    return geometry
  }

  dispose(): void {
    for (const geometry of this.cache.values()) geometry.dispose()
    this.cache.clear()
  }
}
