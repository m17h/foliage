/**
 * The running game's colliders as line segments, read from Rapier (what
 * physics really has, tile solids and ramps included) and drawn with the same
 * outlines as the editor's picture (shape-outline.ts), sorted into solid,
 * trigger and one-way so the picture can color them apart. Rapier's own
 * debug drawing is not used: it adds every body's axes, a cross at each
 * origin that reads as more colliders. Terrain heightfields are left out: a
 * wireframe over a whole landscape hides it.
 */
import RAPIER from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import type { OutlineKind } from '../render/outline-overlay'
import type { ShapeDesc } from './colliders'
import { shapeSegments } from './shape-outline'
import type { BodyImpl, PhysicsWorld } from './world'

export interface DebugLineOptions {
  /** Include the tilemaps' collision (default true). */
  tiles?: boolean
}

const isTiles = (body: BodyImpl) => !!(body.entity as { tilemap?: unknown }).tilemap || body.entity.api.tags.includes('tilemap-part')

/** A Rapier collider's shape as a planned shape (null: not outlined). */
function shapeOf(collider: RAPIER.Collider): ShapeDesc | null {
  const T = RAPIER.ShapeType
  switch (collider.shapeType()) {
    case T.Cuboid:
    case T.RoundCuboid: {
      const h = collider.halfExtents()
      if (!h) return null
      return collider.shapeType() === T.RoundCuboid ? { kind: 'roundCuboid', hx: h.x, hy: h.y, hz: h.z, radius: collider.roundRadius() } : { kind: 'cuboid', hx: h.x, hy: h.y, hz: h.z }
    }
    case T.Ball:
      return { kind: 'ball', radius: collider.radius() }
    case T.Capsule:
      return { kind: 'capsule', halfHeight: collider.halfHeight(), radius: collider.radius() }
    case T.Cylinder:
    case T.RoundCylinder:
      return { kind: 'cylinder', halfHeight: collider.halfHeight(), radius: collider.radius() }
    case T.Cone:
    case T.RoundCone:
      return { kind: 'cone', halfHeight: collider.halfHeight(), radius: collider.radius() }
    case T.ConvexPolyhedron:
    case T.RoundConvexPolyhedron:
      return { kind: 'hull', points: collider.vertices() }
    case T.TriMesh: {
      const indices = collider.indices()
      return indices ? { kind: 'trimesh', vertices: collider.vertices(), indices } : null
    }
    default:
      return null
  }
}

const _p = new Vector3()
const _q = new Quaternion()
const _t = new Vector3()

/** Line segments per kind (world space, x y z per point; planar scenes at z = 0). */
export function colliderLines(physics: PhysicsWorld, options: DebugLineOptions = {}): Record<OutlineKind, Float32Array> {
  const tiles = options.tiles !== false
  const planar = physics.planar
  const out: Record<OutlineKind, number[]> = { solid: [], trigger: [], oneWay: [] }
  physics.world.forEachCollider((collider) => {
    if (!collider.isEnabled()) return
    const body = physics.bodyOfCollider(collider)
    if (!body || body.entity.destroyed || !body.entity.active) return
    if (!tiles && isTiles(body)) return
    const shape = shapeOf(collider)
    if (!shape) return
    const kind: OutlineKind = collider.isSensor() ? 'trigger' : body.entity.api.behaviors.includes('OneWayPlatform') ? 'oneWay' : 'solid'
    const t = collider.translation()
    const r = collider.rotation()
    _t.set(t.x, t.y, t.z)
    _q.set(r.x, r.y, r.z, r.w)
    const local = shapeSegments(shape, planar)
    const target = out[kind]
    for (let i = 0; i + 2 < local.length; i += 3) {
      _p.set(local[i]!, local[i + 1]!, local[i + 2]!).applyQuaternion(_q).add(_t)
      target.push(_p.x, _p.y, planar ? 0 : _p.z)
    }
  })
  return { solid: Float32Array.from(out.solid), trigger: Float32Array.from(out.trigger), oneWay: Float32Array.from(out.oneWay) }
}
