/**
 * Procedural 3D models for the 2D kit, written in TypeScript: a model is a
 * list of convex shapes (balls, boxes, cylinders and cones, roofs, any
 * convex hull, each optionally cut by planes), each with a material from
 * the kit's looks, a part name (inner lines are drawn where parts overlap)
 * and an optional surface pattern (planks, bricks, shingles, bark, leaves)
 * that shades the surface by changing its light or its material.
 *
 * Model space: meters, x right, y up, z toward the viewer (the front). The
 * model's feet (its pivot) are at the origin: the bottom-center of the
 * FRONT edge of its footprint, so a house 4 m deep spans z from -4 to 0.
 *
 * Ray intersection is analytic per shape (exact ellipsoids, plane-bounded
 * hulls; cylinders and cones are 32-sided prisms for coverage with smooth
 * normals), fast enough to draw every kit item on first use.
 */

export type Vec3 = [number, number, number]

/** What a pattern does to a surface point: darken/lighten it (light delta) and/or change its material. */
export interface PatternHit {
  light?: number
  mat?: string
  /** Bend the normal (organic surfaces): added before renormalizing. */
  bend?: Vec3
}

/**
 * A surface pattern. `p` is the hit point in the shape's own frame (its
 * origin at the shape's anchor), `n` the local normal, `w` the world point.
 */
export type Pattern = (p: Vec3, n: Vec3, w: Vec3) => PatternHit | number | null

export interface ShapeOptions {
  mat: string
  part?: string
  /** Rotation in degrees (x, y, z; applied z, then x, then y). */
  rot?: Vec3
  pattern?: Pattern
  /** Extra cuts in the shape's local frame: keep where n·p <= d. */
  cut?: { n: Vec3; d: number }[]
  /** Thin parts stay visible however small (blades, poles, ropes). */
  thin?: boolean
  /** Not lit by the sun's shadow test as an occluder (glows, small accents). */
  noShadow?: boolean
}

export const enum ShapeKind {
  Ellipsoid = 0,
  Hull = 1,
  Frustum = 2,
}

export interface Shape {
  kind: ShapeKind
  mat: string
  part: string
  thin: boolean
  castsShadow: boolean
  /** World position of the local origin. */
  p: Vec3
  /** Rotation local -> world, row-major 3x3. */
  R: Float64Array
  /** Ellipsoid radii. */
  r: Vec3
  /** Planes (local): nx, ny, nz, d; inside where n·x <= d. */
  planes: Float64Array
  /** Frustum: height, bottom and top radius. */
  h: number
  r0: number
  r1: number
  pattern: Pattern | null
  /** Bounding sphere (world). */
  bc: Vec3
  br: number
}

const SIDES = 32

function rotation(rot: Vec3 | undefined): Float64Array {
  const R = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1])
  if (!rot || (rot[0] === 0 && rot[1] === 0 && rot[2] === 0)) return R
  const [ax, ay, az] = rot.map((d) => (d * Math.PI) / 180) as Vec3
  const cx = Math.cos(ax), sx = Math.sin(ax)
  const cy = Math.cos(ay), sy = Math.sin(ay)
  const cz = Math.cos(az), sz = Math.sin(az)
  // Ry * Rx * Rz
  const Rz = [cz, -sz, 0, sz, cz, 0, 0, 0, 1]
  const Rx = [1, 0, 0, 0, cx, -sx, 0, sx, cx]
  const Ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy]
  const m = mul3(Ry, mul3(Rx, Rz))
  R.set(m)
  return R
}

function mul3(a: number[], b: number[]): number[] {
  const o = new Array<number>(9)
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!
  return o
}

/** Composes a parent rotation (degrees) with a child's: used by rigs to rotate limbs about joints. */
export function rotateVec(v: Vec3, rot: Vec3): Vec3 {
  const R = rotation(rot)
  return [R[0]! * v[0] + R[1]! * v[1] + R[2]! * v[2], R[3]! * v[0] + R[4]! * v[1] + R[5]! * v[2], R[6]! * v[0] + R[7]! * v[1] + R[8]! * v[2]]
}

const planesOf = (list: { n: Vec3; d: number }[]): Float64Array => {
  const out = new Float64Array(list.length * 4)
  list.forEach((pl, i) => {
    const l = Math.hypot(pl.n[0], pl.n[1], pl.n[2]) || 1
    out[i * 4] = pl.n[0] / l
    out[i * 4 + 1] = pl.n[1] / l
    out[i * 4 + 2] = pl.n[2] / l
    out[i * 4 + 3] = pl.d / l
  })
  return out
}

function finish(kind: ShapeKind, at: Vec3, o: ShapeOptions, extra: Partial<Shape>, localBound: { c: Vec3; r: number }): Shape {
  const R = rotation(o.rot)
  const c = localBound.c
  const bc: Vec3 = [at[0] + R[0]! * c[0] + R[1]! * c[1] + R[2]! * c[2], at[1] + R[3]! * c[0] + R[4]! * c[1] + R[5]! * c[2], at[2] + R[6]! * c[0] + R[7]! * c[1] + R[8]! * c[2]]
  const cutPlanes = o.cut ?? []
  return {
    kind,
    mat: o.mat,
    part: o.part ?? 'body',
    thin: !!o.thin,
    castsShadow: !o.noShadow,
    p: at,
    R,
    r: [1, 1, 1],
    h: 0,
    r0: 0,
    r1: 0,
    pattern: o.pattern ?? null,
    bc,
    br: localBound.r,
    ...extra,
    planes: concatPlanes(extra.planes ?? new Float64Array(0), planesOf(cutPlanes)),
  }
}

function concatPlanes(a: Float64Array, b: Float64Array): Float64Array {
  if (!b.length) return a
  const out = new Float64Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

/** A ball or ellipsoid around `at`. */
export function ball(at: Vec3, r: number | Vec3, o: ShapeOptions): Shape {
  const radii: Vec3 = typeof r === 'number' ? [r, r, r] : r
  return finish(ShapeKind.Ellipsoid, at, o, { r: radii }, { c: [0, 0, 0], r: Math.max(...radii) })
}

/** A box standing on `at` (bottom center), `size` = width, height, depth. */
export function box(at: Vec3, size: Vec3, o: ShapeOptions): Shape {
  const [w, h, d] = size
  const planes = planesOf([
    { n: [1, 0, 0], d: w / 2 },
    { n: [-1, 0, 0], d: w / 2 },
    { n: [0, 1, 0], d: h },
    { n: [0, -1, 0], d: 0 },
    { n: [0, 0, 1], d: d / 2 },
    { n: [0, 0, -1], d: d / 2 },
  ])
  return finish(ShapeKind.Hull, at, o, { planes }, { c: [0, h / 2, 0], r: Math.hypot(w, h, d) / 2 })
}

/** A cylinder (or cone or frustum, `r1` the top radius) standing on `at`, axis up. */
export function cyl(at: Vec3, r0: number, height: number, o: ShapeOptions & { r1?: number }): Shape {
  const r1 = o.r1 ?? r0
  const k = (r0 - r1) / height
  const list: { n: Vec3; d: number }[] = [
    { n: [0, 1, 0], d: height },
    { n: [0, -1, 0], d: 0 },
  ]
  // Circumscribed polygon: each side plane touches the round shape.
  const scale = 1 / Math.cos(Math.PI / SIDES)
  for (let i = 0; i < SIDES; i++) {
    const a = ((i + 0.5) / SIDES) * Math.PI * 2
    list.push({ n: [Math.cos(a), k, Math.sin(a)], d: r0 * scale })
  }
  const R = Math.max(r0, r1)
  return finish(ShapeKind.Frustum, at, o, { planes: planesOf(list), h: height, r0, r1 }, { c: [0, height / 2, 0], r: Math.hypot(R, height / 2) * 1.02 })
}

/** A cone standing on `at`. */
export function cone(at: Vec3, r: number, height: number, o: ShapeOptions): Shape {
  return cyl(at, r, height, { ...o, r1: 0 })
}

/**
 * A gable roof (triangular prism) standing on `at` (bottom center): `size`
 * = width along the ridge (x), height of the ridge, depth (z). With
 * `ridge: 'z'` the ridge runs front to back.
 */
export function roof(at: Vec3, size: Vec3, o: ShapeOptions & { ridge?: 'x' | 'z' }): Shape {
  const [w, h, d] = size
  const alongX = (o.ridge ?? 'x') === 'x'
  const half = alongX ? d / 2 : w / 2
  const len = alongX ? w / 2 : d / 2
  // Slopes: n = (0, half, h) normalized for the front slope (z axis across).
  const slope = (s: number): { n: Vec3; d: number } => (alongX ? { n: [0, half, s * h], d: half * h } : { n: [s * h, half, 0], d: half * h })
  const planes = planesOf([
    slope(1),
    slope(-1),
    { n: [0, -1, 0], d: 0 },
    alongX ? { n: [1, 0, 0], d: len } : { n: [0, 0, 1], d: len },
    alongX ? { n: [-1, 0, 0], d: len } : { n: [0, 0, -1], d: len },
  ])
  return finish(ShapeKind.Hull, at, o, { planes }, { c: [0, h / 2, 0], r: Math.hypot(w, h, d) / 2 })
}

/** A wedge (ramp) on `at`: full height at the back (-z), zero at the front. */
export function wedge(at: Vec3, size: Vec3, o: ShapeOptions): Shape {
  const [w, h, d] = size
  const planes = planesOf([
    { n: [1, 0, 0], d: w / 2 },
    { n: [-1, 0, 0], d: w / 2 },
    { n: [0, -1, 0], d: 0 },
    { n: [0, 0, -1], d: d / 2 },
    { n: [0, d, h], d: (h * d) / 2 },
  ])
  return finish(ShapeKind.Hull, at, o, { planes }, { c: [0, h / 2, 0], r: Math.hypot(w, h, d) / 2 })
}

/** Any convex hull given by planes (local, around `at`), with a bounding radius. */
export function hull(at: Vec3, planes: { n: Vec3; d: number }[], radius: number, o: ShapeOptions): Shape {
  return finish(ShapeKind.Hull, at, o, { planes: planesOf(planes) }, { c: [0, 0, 0], r: radius })
}

/** A pole between two points (thin cylinder), e.g. a fence rail or a staff. */
export function pole(a: Vec3, b: Vec3, r: number, o: ShapeOptions & { r1?: number }): Shape {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const len = Math.hypot(d[0], d[1], d[2]) || 1e-6
  // Rotation taking +y to d: yaw around y then pitch around x.
  const yaw = (Math.atan2(d[0], d[2]) * 180) / Math.PI
  const pitch = (Math.acos(Math.max(-1, Math.min(1, d[1] / len))) * 180) / Math.PI
  return cyl(a, r, len, { ...o, rot: [pitch, yaw, 0] })
}

// --- intersection -----------------------------------------------------------------------

export interface Hit {
  t: number
  /** World normal. */
  n: Vec3
  shape: Shape
  /** Local point and normal (for patterns). */
  lp: Vec3
  ln: Vec3
}

/**
 * Nearest hit of a ray (world origin `o`, unit direction `d`) with a shape,
 * beyond `tMin`; null when it misses. Writes into `out` when given.
 */
export function intersect(s: Shape, o: Readonly<Vec3>, d: Readonly<Vec3>, tMin: number, tMax: number): Hit | null {
  // Bounding sphere reject.
  const ocx = o[0] - s.bc[0], ocy = o[1] - s.bc[1], ocz = o[2] - s.bc[2]
  const bproj = ocx * d[0] + ocy * d[1] + ocz * d[2]
  const cdist = ocx * ocx + ocy * ocy + ocz * ocz - s.br * s.br
  if (bproj * bproj - cdist < 0) return null
  // To local.
  const R = s.R
  const px = o[0] - s.p[0], py = o[1] - s.p[1], pz = o[2] - s.p[2]
  const lo: Vec3 = [R[0]! * px + R[3]! * py + R[6]! * pz, R[1]! * px + R[4]! * py + R[7]! * pz, R[2]! * px + R[5]! * py + R[8]! * pz]
  const ld: Vec3 = [R[0]! * d[0] + R[3]! * d[1] + R[6]! * d[2], R[1]! * d[0] + R[4]! * d[1] + R[7]! * d[2], R[2]! * d[0] + R[5]! * d[1] + R[8]! * d[2]]
  let t0 = -Infinity
  let t1 = Infinity
  let n0: Vec3 = [0, 0, 1]
  let fromQuadric = false
  if (s.kind === ShapeKind.Ellipsoid) {
    const [rx, ry, rz] = s.r
    const ox = lo[0] / rx, oy = lo[1] / ry, oz = lo[2] / rz
    const dx = ld[0] / rx, dy = ld[1] / ry, dz = ld[2] / rz
    const a = dx * dx + dy * dy + dz * dz
    const b = ox * dx + oy * dy + oz * dz
    const c = ox * ox + oy * oy + oz * oz - 1
    const disc = b * b - a * c
    if (disc < 0) return null
    const sq = Math.sqrt(disc)
    t0 = (-b - sq) / a
    t1 = (-b + sq) / a
    fromQuadric = true
  }
  const P = s.planes
  for (let i = 0; i < P.length; i += 4) {
    const nx = P[i]!, ny = P[i + 1]!, nz = P[i + 2]!
    const denom = nx * ld[0] + ny * ld[1] + nz * ld[2]
    const dist = P[i + 3]! - (nx * lo[0] + ny * lo[1] + nz * lo[2])
    if (Math.abs(denom) < 1e-12) {
      if (dist < 0) return null
      continue
    }
    const t = dist / denom
    if (denom < 0) {
      if (t > t0) {
        t0 = t
        n0 = [nx, ny, nz]
        fromQuadric = false
      }
    } else if (t < t1) t1 = t
    if (t0 > t1) return null
  }
  if (t0 > t1 || t1 < tMin) return null
  let t = t0
  let entering = true
  if (t < tMin) {
    // Inside the shape (rays start outside in practice): use the exit.
    t = t1
    entering = false
  }
  if (t > tMax) return null
  const lp: Vec3 = [lo[0] + ld[0] * t, lo[1] + ld[1] * t, lo[2] + ld[2] * t]
  let ln: Vec3
  if (s.kind === ShapeKind.Ellipsoid && fromQuadric) {
    ln = norm([lp[0] / (s.r[0] * s.r[0]), lp[1] / (s.r[1] * s.r[1]), lp[2] / (s.r[2] * s.r[2])])
  } else if (s.kind === ShapeKind.Frustum && entering && Math.abs(n0[1]) < 0.999 && lp[1] > 1e-4 && lp[1] < s.h - 1e-4 && sideHit(n0, s)) {
    // A side of the polygon: the round shape's own normal.
    const rl = Math.hypot(lp[0], lp[2]) || 1
    const k = (s.r0 - s.r1) / s.h
    ln = norm([lp[0] / rl, k, lp[2] / rl])
  } else ln = entering ? n0 : ([-n0[0], -n0[1], -n0[2]] as Vec3)
  const n: Vec3 = [R[0]! * ln[0] + R[1]! * ln[1] + R[2]! * ln[2], R[3]! * ln[0] + R[4]! * ln[1] + R[5]! * ln[2], R[6]! * ln[0] + R[7]! * ln[1] + R[8]! * ln[2]]
  return { t, n, shape: s, lp, ln }
}

function sideHit(n: Vec3, s: Shape): boolean {
  // The two cap planes come first in a frustum's list; side planes have a horizontal part.
  void s
  return Math.hypot(n[0], n[2]) > 0.3
}

/** True when anything blocks the ray before `tMax`. */
export function occluded(shapes: readonly Shape[], o: Vec3, d: Readonly<Vec3>, tMax: number, skip?: Shape): boolean {
  for (const s of shapes) {
    if (!s.castsShadow || s === skip) continue
    if (intersect(s, o, d, 1e-4, tMax)) return true
  }
  return false
}

export function norm(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

// --- noise and patterns ------------------------------------------------------------------

/** Deterministic hash of integer lattice coordinates to 0..1. */
export function hash3(x: number, y: number, z: number, seed = 0): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647) ^ Math.imul(seed | 0, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** Smooth value noise in 3D, about -1..1. */
export function noise3(x: number, y: number, z: number, seed = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z)
  const xf = x - xi, yf = y - yi, zf = z - zi
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf)
  const l = (a: number, b: number, t: number) => a + (b - a) * t
  const h = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz, seed)
  const x00 = l(h(0, 0, 0), h(1, 0, 0), u), x10 = l(h(0, 1, 0), h(1, 1, 0), u)
  const x01 = l(h(0, 0, 1), h(1, 0, 1), u), x11 = l(h(0, 1, 1), h(1, 1, 1), u)
  return l(l(x00, x10, v), l(x01, x11, v), w) * 2 - 1
}

/** A deterministic random generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
