/**
 * Collider derivation: turns a `collider` component (plus the entity's mesh
 * and world scale) into a concrete physics shape. Pure, so it is unit tested.
 *
 * `auto` fits the entity's mesh exactly (`size` is ignored); without a mesh
 * it fits the sprite's drawn body (render/sprites/fit.ts: a 2D kit sprite's
 * declared collision, else the box around its rest pose's non-transparent
 * pixels; the whole frame when neither is known) as a box
 * `SPRITE_COLLIDER_DEPTH` deep (a kit capsule or circle keeps its shape);
 * with neither it is a box of `size`. Mesh shapes:
 *   box       box
 *   sphere    sphere
 *   plane     a 0.1 m thick box whose top face is the plane
 *   cylinder  cylinder
 *   cone      cone
 *   capsule   capsule
 *   torus     the exact triangles for static/kinematic bodies; for dynamic
 *             bodies its convex hull (the hole is filled)
 *
 * A `model` (without a mesh) is fitted from its rest-pose bounds: a capsule
 * standing in its standing pose when it has a skeleton (characters: the idle
 * clip's first frame, or arms down; never a T-pose's arm span), else a box; `mesh`
 * uses its exact triangles (convex hull for dynamic bodies).
 *
 * Shapes scale with the entity. Physics shapes cannot be stretched unevenly,
 * so a sphere, cylinder or cone scaled differently on its round axes becomes
 * the convex hull of the stretched shape; a capsule keeps its height and uses
 * the larger horizontal scale for its radius.
 */
import { ConeGeometry, CylinderGeometry, SphereGeometry, TorusGeometry, type BufferGeometry } from 'three'
import type { BodyKind, ColliderComponent, MeshComponent, MeshShape } from '@shared/scene'
import { CAPSULE_HEIGHT, CAPSULE_RADIUS, TORUS_RING_RADIUS, TORUS_TUBE_RADIUS } from '../render/primitives'
import type { Collider } from '../api'

export type ShapeDesc =
  | { kind: 'cuboid'; hx: number; hy: number; hz: number }
  /** A box with rounded edges: its outside is `h* + radius` from the center. */
  | { kind: 'roundCuboid'; hx: number; hy: number; hz: number; radius: number }
  | { kind: 'ball'; radius: number }
  /** `halfHeight` is half the length of the straight middle part. */
  | { kind: 'capsule'; halfHeight: number; radius: number }
  | { kind: 'cylinder'; halfHeight: number; radius: number }
  | { kind: 'cone'; halfHeight: number; radius: number }
  | { kind: 'hull'; points: Float32Array }
  | { kind: 'trimesh'; vertices: Float32Array; indices: Uint32Array }

export interface ColliderPlan {
  shape: ShapeDesc
  /** Shape center relative to the body origin, already scaled. */
  offset: [number, number, number]
  /** Reported as `entity.collider.shape`. */
  label: Collider['shape']
  /** Something the author should know (the plan still works). */
  warning?: string
}

/** Depth (along Z) of the box fitted to a sprite. In 2D scenes physics ignores depth anyway. */
export const SPRITE_COLLIDER_DEPTH = 0.5

/** A sprite's quad in the entity's local space, before scale (see render/sprites quadLayout). */
export interface SpriteBox {
  width: number
  height: number
  centerX: number
  centerY: number
  /** The drawn body inside the quad, same space (render/sprites/fit.ts), which `auto` fits when known. */
  fit?: SpriteBodyFit | null
}

/** A sprite's drawn body (render/sprites/fit.ts SpriteFit). */
export interface SpriteBodyFit {
  shape: 'box' | 'capsule' | 'sphere'
  width: number
  height: number
  centerX: number
  centerY: number
}

/** A model's rest pose in the entity's local space, before scale (see render/models). */
export interface ModelShape {
  min: [number, number, number]
  max: [number, number, number]
  /** Has a skeleton (a character): `auto` uses a capsule. */
  skinned: boolean
  /** Characters: bounds standing (idle pose, or arms down), which `auto` fits instead of a T-pose's. */
  standing?: { min: [number, number, number]; max: [number, number, number] }
  /** Triangles in the entity's local space before scale (for `mesh` colliders and hulls). */
  triangles(): { vertices: Float32Array; indices: Uint32Array }
}

/** Half thickness of the box used for planes. */
export const PLANE_HALF_THICKNESS = 0.05
const MIN_EXTENT = 1e-3

type Scale = { x: number; y: number; z: number }

/** Low-resolution geometries for convex hulls (the hull only needs the silhouette). */
const hullSources = new Map<string, BufferGeometry>()
function hullSource(kind: 'sphere' | 'cylinder' | 'cone' | 'torus'): BufferGeometry {
  let geometry = hullSources.get(kind)
  if (!geometry) {
    switch (kind) {
      case 'sphere':
        geometry = new SphereGeometry(0.5, 16, 12)
        break
      case 'cylinder':
        geometry = new CylinderGeometry(0.5, 0.5, 1, 24, 1)
        break
      case 'cone':
        geometry = new ConeGeometry(0.5, 1, 24, 1)
        break
      case 'torus':
        geometry = new TorusGeometry(TORUS_RING_RADIUS, TORUS_TUBE_RADIUS, 8, 24).rotateX(Math.PI / 2)
        break
    }
    hullSources.set(kind, geometry)
  }
  return geometry
}

function scaledPoints(geometry: BufferGeometry, sx: number, sy: number, sz: number): Float32Array {
  const position = geometry.getAttribute('position')
  const out = new Float32Array(position.count * 3)
  for (let i = 0; i < position.count; i++) {
    out[i * 3] = position.getX(i) * sx
    out[i * 3 + 1] = position.getY(i) * sy
    out[i * 3 + 2] = position.getZ(i) * sz
  }
  return out
}

function trimeshOf(geometry: BufferGeometry, s: Scale): ShapeDesc {
  const vertices = scaledPoints(geometry, s.x, s.y, s.z)
  const index = geometry.getIndex()
  let indices: Uint32Array
  if (index) indices = Uint32Array.from(index.array as ArrayLike<number>)
  else {
    indices = new Uint32Array(vertices.length / 3)
    for (let i = 0; i < indices.length; i++) indices[i] = i
  }
  return { kind: 'trimesh', vertices, indices }
}

const extent = (v: number) => Math.max(MIN_EXTENT, Math.abs(v))
const nearlyEqual = (a: number, b: number) => Math.abs(a - b) <= 1e-4 * Math.max(Math.abs(a), Math.abs(b), 1e-6)

/** A round shape of unit proportions (diameter `d`, height `h`) under scale `s`. */
function roundShape(kind: 'ball' | 'cylinder' | 'cone', d: number, h: number, s: Scale): { shape: ShapeDesc; label: Collider['shape'] } {
  const sx = extent(s.x)
  const sy = extent(s.y)
  const sz = extent(s.z)
  if (kind === 'ball') {
    if (nearlyEqual(sx, sy) && nearlyEqual(sy, sz)) return { shape: { kind: 'ball', radius: extent((d / 2) * sx) }, label: 'sphere' }
    return { shape: { kind: 'hull', points: scaledPoints(hullSource('sphere'), d * sx, d * sy, d * sz) }, label: 'hull' }
  }
  if (nearlyEqual(sx, sz)) {
    return {
      shape: { kind, halfHeight: extent((h / 2) * sy), radius: extent((d / 2) * sx) },
      label: kind === 'cone' ? 'cone' : 'cylinder',
    }
  }
  return { shape: { kind: 'hull', points: scaledPoints(hullSource(kind), d * sx, h * sy, d * sz) }, label: 'hull' }
}

function capsule(d: number, h: number, s: Scale): ShapeDesc {
  const radius = extent((d / 2) * Math.max(Math.abs(s.x), Math.abs(s.z)))
  const half = Math.max(0, (h * Math.abs(s.y)) / 2 - radius)
  return half <= MIN_EXTENT ? { kind: 'ball', radius } : { kind: 'capsule', halfHeight: half, radius }
}

function box(sizeX: number, sizeY: number, sizeZ: number, s: Scale): ShapeDesc {
  return { kind: 'cuboid', hx: extent((sizeX * s.x) / 2), hy: extent((sizeY * s.y) / 2), hz: extent((sizeZ * s.z) / 2) }
}

/**
 * Plans the collider for an entity.
 *
 * @param scale     the entity's world scale
 * @param geometry  geometry of a mesh shape, used for `mesh` colliders and torus triangles
 * @param sprite    the sprite's quad (the frame shown), used by `auto` when there is no mesh
 * @param model     the model's rest-pose bounds and triangles, used when there is no mesh
 */
export function planCollider(
  collider: ColliderComponent,
  mesh: MeshComponent | undefined,
  scale: Scale,
  bodyKind: BodyKind,
  geometry: (shape: MeshShape) => BufferGeometry,
  sprite?: SpriteBox | null,
  model?: ModelShape | null,
): ColliderPlan {
  const s = scale
  const [ox, oy, oz] = collider.offset
  const offset: [number, number, number] = [ox * s.x, oy * s.y, oz * s.z]
  const [w, h, d] = collider.size
  const dynamic = bodyKind === 'dynamic'

  if (collider.shape === 'auto') {
    if (!mesh && model && !model.skinned && !dynamic) {
      // Static props and buildings: as wide and deep as what stands within reach of a walker (eaves,
      // tree crowns and lantern heads overhead don't stop anyone), as tall as the model.
      const foot = footprint(model, WALK_REACH / Math.max(MIN_EXTENT, Math.abs(s.y)))
      if (foot) {
        const w = Math.max(MIN_EXTENT, foot.max[0] - foot.min[0])
        const h = Math.max(MIN_EXTENT, model.max[1] - model.min[1])
        const d = Math.max(MIN_EXTENT, foot.max[2] - foot.min[2])
        const center: [number, number, number] = [(foot.min[0] + foot.max[0]) / 2, (model.min[1] + model.max[1]) / 2, (foot.min[2] + foot.max[2]) / 2]
        return { shape: box(w, h, d, s), offset: addOffset(offset, center, s), label: 'box' }
      }
    }
    if (!mesh && model) return { ...modelAuto(model, s), offset: addOffset(offset, modelCenter(model), s) }
    if (!mesh && sprite) {
      const fit = sprite.fit ?? null
      const b = fit ?? sprite
      offset[0] += b.centerX * s.x
      offset[1] += b.centerY * s.y
      if (fit?.shape === 'capsule') return { shape: capsule(fit.width, fit.height, s), offset, label: 'capsule' }
      if (fit?.shape === 'sphere') return { ...roundShape('ball', fit.width, fit.width, s), offset }
      return { shape: box(b.width, b.height, SPRITE_COLLIDER_DEPTH / Math.max(MIN_EXTENT, Math.abs(s.z)), s), offset, label: 'box' }
    }
    if (!mesh) return { shape: box(w, h, d, s), offset, label: 'box' }
    switch (mesh.shape) {
      case 'box':
        return { shape: box(1, 1, 1, s), offset, label: 'box' }
      case 'plane':
        offset[1] -= PLANE_HALF_THICKNESS
        return {
          shape: { kind: 'cuboid', hx: extent(s.x / 2), hy: PLANE_HALF_THICKNESS, hz: extent(s.z / 2) },
          offset,
          label: 'box',
        }
      case 'sphere':
        return { ...roundShape('ball', 1, 1, s), offset }
      case 'cylinder':
        return { ...roundShape('cylinder', 1, 1, s), offset }
      case 'cone':
        return { ...roundShape('cone', 1, 1, s), offset }
      case 'capsule':
        return { shape: capsule(CAPSULE_RADIUS * 2, CAPSULE_HEIGHT, s), offset, label: 'capsule' }
      case 'torus':
        if (dynamic) return { shape: { kind: 'hull', points: scaledPoints(hullSource('torus'), s.x, s.y, s.z) }, offset, label: 'hull' }
        return { shape: trimeshOf(geometry('torus'), s), offset, label: 'mesh' }
    }
  }

  switch (collider.shape) {
    case 'box':
      return { shape: box(w, h, d, s), offset, label: 'box' }
    case 'sphere':
      return { ...roundShape('ball', w, w, s), offset }
    case 'cylinder':
      return { ...roundShape('cylinder', w, h, s), offset }
    case 'capsule':
      return { shape: capsule(w, h, s), offset, label: 'capsule' }
    case 'mesh': {
      if (!mesh && model) {
        const tris = model.triangles()
        if (tris.indices.length >= 3) {
          const vertices = scaleArray(tris.vertices, s)
          if (dynamic) {
            return {
              shape: { kind: 'hull', points: vertices },
              offset,
              label: 'hull',
              warning: 'collider shape "mesh" only works on static and kinematic bodies; this dynamic body uses the convex hull of its model. Use "auto" for dynamic bodies.',
            }
          }
          return { shape: { kind: 'trimesh', vertices, indices: tris.indices }, offset, label: 'mesh' }
        }
      }
      if (!mesh) {
        return {
          shape: box(w, h, d, s),
          offset,
          label: 'box',
          warning: 'collider shape "mesh" needs a mesh or a loaded model on the same entity; using a box of the collider size instead.',
        }
      }
      if (dynamic) {
        return {
          shape: { kind: 'hull', points: scaledPoints(geometry(mesh.shape), s.x, s.y, s.z) },
          offset,
          label: 'hull',
          warning: 'collider shape "mesh" only works on static and kinematic bodies; this dynamic body uses the convex hull of its mesh. Use "auto" for dynamic bodies.',
        }
      }
      return { shape: trimeshOf(geometry(mesh.shape), s), offset, label: 'mesh' }
    }
  }
}

/** World meters above a model's base that walkers reach (a character's height and some): what is higher doesn't widen an `auto` box. */
export const WALK_REACH = 2.2

const footprints = new WeakMap<Float32Array, Map<number, { min: [number, number]; max: [number, number] } | null>>()

/**
 * X/Z bounds of a model's triangles up to `reach` (model units) above its base, in its local space; null
 * when that is the whole model (nothing overhangs) or there are no triangles. Cached per model.
 */
function footprint(model: ModelShape, reach: number): { min: [number, number, number]; max: [number, number, number] } | null {
  if (model.max[1] - model.min[1] <= reach) return null
  const vertices = model.triangles().vertices
  if (vertices.length < 9) return null
  let cache = footprints.get(vertices)
  if (!cache) footprints.set(vertices, (cache = new Map()))
  const key = Math.round(reach * 1000)
  let foot = cache.get(key)
  if (foot === undefined) {
    const top = model.min[1] + reach
    const min: [number, number] = [Infinity, Infinity]
    const max: [number, number] = [-Infinity, -Infinity]
    for (let i = 0; i < vertices.length; i += 3) {
      if (vertices[i + 1]! > top) continue
      const x = vertices[i]!
      const z = vertices[i + 2]!
      if (x < min[0]) min[0] = x
      if (x > max[0]) max[0] = x
      if (z < min[1]) min[1] = z
      if (z > max[1]) max[1] = z
    }
    // No vertex that low (a model hanging above its own base): the bounds stand.
    foot = min[0] <= max[0] && min[1] <= max[1] ? { min, max } : null
    cache.set(key, foot)
  }
  if (!foot) return null
  // Nothing (much) overhangs: the bounds as they are.
  const slack = 0.02
  if (foot.min[0] <= model.min[0] + slack && foot.max[0] >= model.max[0] - slack && foot.min[1] <= model.min[2] + slack && foot.max[1] >= model.max[2] - slack) return null
  return { min: [foot.min[0], model.min[1], foot.min[1]], max: [foot.max[0], model.max[1], foot.max[1]] }
}

function modelCenter(model: ModelShape): [number, number, number] {
  const rest = model
  if (model.skinned && model.standing) model = { ...model, ...model.standing }
  const center: [number, number, number] = [(model.min[0] + model.max[0]) / 2, (model.min[1] + model.max[1]) / 2, (model.min[2] + model.max[2]) / 2]
  // A character turns about its origin and its moves play in place on it: its capsule stands on that axis.
  // Off it (a cape, a sword or an idle pose that leans back moves the bounds' middle) the capsule swung
  // around as it turned, into walls, and the body ran into things before the capsule did. Only when the
  // origin is outside the model altogether (a file posed away from its origin) does the middle count.
  if (model.skinned) {
    const inside = (k: 0 | 2) => rest.min[k] <= 0 && rest.max[k] >= 0
    if (inside(0)) center[0] = 0
    if (inside(2)) center[2] = 0
  }
  return center
}

function addOffset(offset: [number, number, number], local: [number, number, number], s: Scale): [number, number, number] {
  return [offset[0] + local[0] * s.x, offset[1] + local[1] * s.y, offset[2] + local[2] * s.z]
}

/** `auto` for a model: a capsule standing in its bounds (characters), else its bounding box. */
function modelAuto(model: ModelShape, s: Scale): { shape: ShapeDesc; label: Collider['shape'] } {
  if (model.skinned && model.standing) model = { ...model, ...model.standing }
  const w = Math.max(MIN_EXTENT, model.max[0] - model.min[0])
  const h = Math.max(MIN_EXTENT, model.max[1] - model.min[1])
  const d = Math.max(MIN_EXTENT, model.max[2] - model.min[2])
  if (model.skinned) {
    // Standing bounds (arms down): the capsule takes the mean of width and depth, at most the height.
    const diameter = Math.min(h, (w + d) / 2)
    return { shape: capsule(diameter, h, s), label: 'capsule' }
  }
  return { shape: box(w, h, d, s), label: 'box' }
}

function scaleArray(points: Float32Array, s: Scale): Float32Array {
  const out = new Float32Array(points.length)
  for (let i = 0; i < points.length; i += 3) {
    out[i] = points[i]! * s.x
    out[i + 1] = points[i + 1]! * s.y
    out[i + 2] = points[i + 2]! * s.z
  }
  return out
}

/**
 * The same shape's bounds as a box with rounded edges (`rounding` meters):
 * 2D platformer characters stand on it instead of a capsule, so a corner
 * under the round bottom can't hold them up mid-air or sink them as they
 * walk off a ledge. Capsules, spheres and boxes convert; other shapes stay
 * as they are (null).
 */
export function roundedBoxOf(shape: ShapeDesc, rounding: number): ShapeDesc | null {
  let hx: number
  let hy: number
  let hz: number
  switch (shape.kind) {
    case 'capsule':
      hx = hz = shape.radius
      hy = shape.halfHeight + shape.radius
      break
    case 'ball':
      hx = hy = hz = shape.radius
      break
    case 'cuboid':
    case 'roundCuboid': {
      const r = shape.kind === 'roundCuboid' ? shape.radius : 0
      hx = shape.hx + r
      hy = shape.hy + r
      hz = shape.hz + r
      break
    }
    default:
      return null
  }
  const radius = Math.max(0, Math.min(rounding, hx * 0.5, hy * 0.5, hz * 0.5))
  return { kind: 'roundCuboid', hx: extent(hx - radius), hy: extent(hy - radius), hz: extent(hz - radius), radius }
}

/** Approximate volume of a planned shape (for tests and sanity checks). */
export function shapeVolume(shape: ShapeDesc): number {
  switch (shape.kind) {
    case 'cuboid':
      return 8 * shape.hx * shape.hy * shape.hz
    case 'roundCuboid':
      return 8 * (shape.hx + shape.radius) * (shape.hy + shape.radius) * (shape.hz + shape.radius)
    case 'ball':
      return (4 / 3) * Math.PI * shape.radius ** 3
    case 'capsule':
      return Math.PI * shape.radius ** 2 * (shape.halfHeight * 2) + (4 / 3) * Math.PI * shape.radius ** 3
    case 'cylinder':
      return Math.PI * shape.radius ** 2 * shape.halfHeight * 2
    case 'cone':
      return (Math.PI * shape.radius ** 2 * shape.halfHeight * 2) / 3
    case 'hull':
    case 'trimesh':
      return NaN
  }
}
