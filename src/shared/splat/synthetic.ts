/**
 * Synthetic splats made from analytic shapes: test and demo content made by
 * our own code (no third-party splats may be added to the repository).
 *
 * Every generator is deterministic (seeded) and works in the engine frame
 * (y up, metres, base centre at the origin), so `fix` stays at its defaults.
 * They are not photographic: surfaces are covered with flat oriented
 * Gaussians (discs) coloured by procedural patterns with some noise, which
 * is how trained splats look up close and what the renderer, sorting,
 * picking and collision need to be exercised.
 *
 *   splatRoom()       a 8 x 3 x 10 m room: plank floor, plaster walls with a
 *                     doorway and a window, ceiling beams, a table, lamps
 *   splatStatue()     a 2 m figure-like statue on a plinth (stone, moss)
 *   splatLandscape()  a 40 x 40 m patch of hills, rocks, grass and bushes
 *   splatField(n)     n splats spread over a large area (speed tests)
 */
import { createCloud, concatClouds, type SplatCloud } from './data'

/** Small, fast, deterministic random numbers (mulberry32). */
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

type V3 = [number, number, number]
type Colour = (p: V3, r: () => number) => V3

/** Quaternion (x,y,z,w) rotating +Z onto unit normal n. */
function quatFromZ(n: V3): [number, number, number, number] {
  const [x, y, z] = n
  if (z < -0.999999) return [1, 0, 0, 0]
  // q = (cross(z, n), 1 + dot(z, n)) normalised
  const qx = -y, qy = x, qz = 0, qw = 1 + z
  const l = Math.hypot(qx, qy, qz, qw)
  return [qx / l, qy / l, qz / l, qw / l]
}

function clamp01(v: number) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/** A builder that appends splats; `build()` makes the cloud. */
class Builder {
  private p: number[] = []
  private s: number[] = []
  private q: number[] = []
  private c: number[] = []
  private a: number[] = []
  constructor(readonly r: () => number) {}

  add(pos: V3, scale: V3, rot: [number, number, number, number], col: V3, alpha: number) {
    this.p.push(...pos)
    this.s.push(...scale)
    this.q.push(...rot)
    this.c.push(clamp01(col[0]), clamp01(col[1]), clamp01(col[2]))
    this.a.push(alpha)
  }

  /**
   * Covers a rectangle (origin `o`, edge vectors `u`, `v`) with discs about
   * `spacing` apart, normal = u x v normalised. `hole(su, sv)` (0..1 coords) skips parts.
   */
  quad(o: V3, u: V3, v: V3, spacing: number, colour: Colour, hole?: (su: number, sv: number) => boolean) {
    const lu = Math.hypot(...u), lv = Math.hypot(...v)
    const nu = Math.max(1, Math.round(lu / spacing)), nv = Math.max(1, Math.round(lv / spacing))
    const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const ln = Math.hypot(...n) || 1
    n[0] /= ln; n[1] /= ln; n[2] /= ln
    // Rotation: local x along u, y along v, z along n.
    const ux: V3 = [u[0] / lu, u[1] / lu, u[2] / lu]
    const rot = quatFromBasis(ux, n)
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const su = (i + this.r()) / nu, sv = (j + this.r()) / nv
        if (hole?.(su, sv)) continue
        const pos: V3 = [o[0] + u[0] * su + v[0] * sv, o[1] + u[1] * su + v[1] * sv, o[2] + u[2] * su + v[2] * sv]
        const k = spacing * (0.62 + this.r() * 0.1)
        this.add(pos, [k, k * (0.9 + this.r() * 0.2), k * 0.06], rot, colour(pos, this.r), 0.92 + this.r() * 0.08)
      }
    }
  }

  /** An axis-aligned box's five or six faces. */
  box(min: V3, max: V3, spacing: number, colour: Colour, faces = 'xXyYzZ') {
    const [x0, y0, z0] = min, [x1, y1, z1] = max
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0
    if (faces.includes('y')) this.quad([x0, y0, z1], [dx, 0, 0], [0, 0, -dz], spacing, colour) // bottom, normal -y
    if (faces.includes('Y')) this.quad([x0, y1, z0], [dx, 0, 0], [0, 0, dz], spacing, colour) // top, normal +y
    if (faces.includes('x')) this.quad([x0, y0, z0], [0, 0, dz], [0, dy, 0], spacing, colour)
    if (faces.includes('X')) this.quad([x1, y0, z1], [0, 0, -dz], [0, dy, 0], spacing, colour)
    if (faces.includes('z')) this.quad([x1, y0, z0], [-dx, 0, 0], [0, dy, 0], spacing, colour)
    if (faces.includes('Z')) this.quad([x0, y0, z1], [dx, 0, 0], [0, dy, 0], spacing, colour)
  }

  /** A sphere or ellipsoid surface. */
  ellipsoid(c: V3, radii: V3, spacing: number, colour: Colour, yMin = -Infinity) {
    const area = 4 * Math.PI * Math.pow((radii[0] * radii[1] + radii[0] * radii[2] + radii[1] * radii[2]) / 3, 1)
    const n = Math.max(8, Math.round(area / (spacing * spacing)))
    for (let i = 0; i < n; i++) {
      const z = 1 - (2 * (i + 0.5)) / n
      const t = i * 2.399963229728653
      const rr = Math.sqrt(1 - z * z)
      const d: V3 = [Math.cos(t) * rr, z, Math.sin(t) * rr]
      const pos: V3 = [c[0] + d[0] * radii[0], c[1] + d[1] * radii[1], c[2] + d[2] * radii[2]]
      if (pos[1] < yMin) continue
      const nrm: V3 = [d[0] / radii[0], d[1] / radii[1], d[2] / radii[2]]
      const l = Math.hypot(...nrm)
      const k = spacing * (0.6 + this.r() * 0.3)
      this.add(pos, [k, k, k * 0.1], quatFromZ([nrm[0] / l, nrm[1] / l, nrm[2] / l]), colour(pos, this.r), 0.9)
    }
  }

  /** A vertical cylinder's side. */
  cylinder(c: V3, radius: number, height: number, spacing: number, colour: Colour) {
    const around = Math.max(6, Math.round((2 * Math.PI * radius) / spacing))
    const up = Math.max(1, Math.round(height / spacing))
    for (let i = 0; i < around; i++) {
      for (let j = 0; j < up; j++) {
        const a = ((i + this.r() * 0.5) / around) * Math.PI * 2
        const n: V3 = [Math.cos(a), 0, Math.sin(a)]
        const pos: V3 = [c[0] + n[0] * radius, c[1] + ((j + this.r()) / up) * height, c[2] + n[2] * radius]
        const k = spacing * 0.7
        this.add(pos, [k, k, k * 0.1], quatFromZ(n), colour(pos, this.r), 0.9)
      }
    }
  }

  /** Soft round blobs filling a volume (foliage, smoke-like clutter). */
  blobs(c: V3, radius: number, count: number, size: number, colour: Colour, alpha = 0.7) {
    for (let i = 0; i < count; i++) {
      let x, y, z
      do {
        x = this.r() * 2 - 1; y = this.r() * 2 - 1; z = this.r() * 2 - 1
      } while (x * x + y * y + z * z > 1)
      const pos: V3 = [c[0] + x * radius, c[1] + y * radius * 0.8, c[2] + z * radius]
      const k = size * (0.6 + this.r() * 0.8)
      const q = randomQuat(this.r)
      this.add(pos, [k, k * (0.5 + this.r()), k * 0.4], q, colour(pos, this.r), alpha)
    }
  }

  build(): SplatCloud {
    const n = this.a.length
    const cloud = createCloud(n)
    cloud.positions.set(this.p)
    cloud.scales.set(this.s)
    cloud.rotations.set(this.q)
    cloud.colors.set(this.c)
    cloud.opacities.set(this.a)
    return cloud
  }
}

function randomQuat(r: () => number): [number, number, number, number] {
  const u1 = r(), u2 = r() * Math.PI * 2, u3 = r() * Math.PI * 2
  const a = Math.sqrt(1 - u1), b = Math.sqrt(u1)
  return [a * Math.sin(u2), a * Math.cos(u2), b * Math.sin(u3), b * Math.cos(u3)]
}

/** Quaternion whose local x is `x` and local z is `z` (both unit, orthogonal). */
function quatFromBasis(x: V3, z: V3): [number, number, number, number] {
  const y: V3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]
  const m00 = x[0], m10 = x[1], m20 = x[2], m01 = y[0], m11 = y[1], m21 = y[2], m02 = z[0], m12 = z[1], m22 = z[2]
  const tr = m00 + m11 + m22
  let q: [number, number, number, number]
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1)
    q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s]
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22)
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22)
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11)
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]
  }
  const l = Math.hypot(...q)
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]
}

// Value noise for patterns.
function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
export function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z)
  const xf = x - xi, yf = y - yi, zf = z - zi
  const s = (t: number) => t * t * (3 - 2 * t)
  const u = s(xf), v = s(yf), w = s(zf)
  let out = 0
  for (let i = 0; i < 8; i++) {
    const dx = i & 1, dy = (i >> 1) & 1, dz = (i >> 2) & 1
    out += hash3(xi + dx, yi + dy, zi + dz) * (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w)
  }
  return out
}
function fbm(x: number, y: number, z: number): number {
  return noise3(x, y, z) * 0.5 + noise3(x * 2.1, y * 2.1, z * 2.1) * 0.3 + noise3(x * 4.3, y * 4.3, z * 4.3) * 0.2
}
const mix = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const jitter = (c: V3, r: () => number, k = 0.06): V3 => {
  k *= 0.3
  const d = (r() - 0.5) * k
  return [c[0] + d, c[1] + d, c[2] + d]
}

export interface SyntheticOptions {
  /** Splat spacing in metres (smaller = more splats). */
  spacing?: number
  seed?: number
}

/** A furnished room, 8 m wide (x), 3 m tall, 10 m deep (z), door in the +z wall, window in -x. */
export function splatRoom(options: SyntheticOptions = {}): SplatCloud {
  const sp = options.spacing ?? 0.035
  const b = new Builder(rng(options.seed ?? 1))
  const W = 4, D = 5, H = 3
  const planks: Colour = (p, r) => {
    const board = Math.floor((p[0] + 10) / 0.22)
    const base: V3 = mix([0.42, 0.27, 0.15], [0.58, 0.39, 0.22], hash3(board, 0, 0))
    const grain = fbm(p[0] * 30, 0, p[2] * 2) * 0.25
    const seam = Math.abs(((p[0] + 10) / 0.22) % 1) < 0.05 ? 0.55 : 1
    return jitter([base[0] * (0.85 + grain) * seam, base[1] * (0.85 + grain) * seam, base[2] * (0.85 + grain) * seam], r)
  }
  const plaster: Colour = (p, r) => {
    const n = fbm(p[0] * 3, p[1] * 3, p[2] * 3)
    const low = p[1] < 0.9 ? 0.82 : 1 // wainscot darker
    const c: V3 = p[1] < 0.9 ? [0.36, 0.42, 0.38] : [0.86, 0.8, 0.7]
    return jitter([c[0] * (0.88 + n * 0.2) * low, c[1] * (0.88 + n * 0.2) * low, c[2] * (0.88 + n * 0.2) * low], r, 0.04)
  }
  const wood: Colour = (p, r) => jitter(mix([0.3, 0.18, 0.1], [0.4, 0.25, 0.14], fbm(p[0] * 8, p[1] * 8, p[2] * 8)), r)
  const light: Colour = (_p, r) => jitter([0.98, 0.84, 0.58], r, 0.02)
  // Warm light falloff baked into everything (pre-lit look): brighter near the lamps.
  const lamps: V3[] = [[-1.6, 2.4, -1.5], [1.8, 2.4, 2]]
  const lit = (c: Colour): Colour => (p, r) => {
    const base = c(p, r)
    let k = 0.45
    for (const l of lamps) {
      const d2 = (p[0] - l[0]) ** 2 + (p[1] - l[1]) ** 2 + (p[2] - l[2]) ** 2
      k += 1.4 / (1 + d2 * 0.6)
    }
    // Daylight from the window on the -x wall.
    k += 0.5 * Math.max(0, 1 - Math.hypot(p[0] + W, p[2] + 1) / 4)
    // Corners and edges are darker: distance to the nearest other surface (the second-nearest plane).
    const planes = [p[1], H - p[1], W - Math.abs(p[0]), D - Math.abs(p[2])].sort((a, b) => a - b)
    const near = planes[1]!
    k *= 0.62 + 0.38 * Math.min(1, near / 0.9) ** 0.7
    // Bright but not past white: a captured room is exposed so its lamps barely clip.
    k = Math.min(1.05, k * 0.8)
    return [base[0] * k, base[1] * k * 0.97, base[2] * k * 0.9]
  }
  b.quad([-W, 0, D], [2 * W, 0, 0], [0, 0, -2 * D], sp, lit(planks)) // floor (normal +y)
  b.quad([-W, H, -D], [2 * W, 0, 0], [0, 0, 2 * D], sp * 1.4, lit(plaster)) // ceiling (normal -y)
  b.quad([-W, 0, -D], [2 * W, 0, 0], [0, H, 0], sp * 1.2, lit(plaster)) // back wall z=-D, normal +z
  b.quad([W, 0, D], [-2 * W, 0, 0], [0, H, 0], sp * 1.2, lit(plaster), (su, sv) => Math.abs(su - 0.5) < 0.07 && sv < 0.72) // front wall with door
  b.quad([-W, 0, D], [0, 0, -2 * D], [0, H, 0], sp * 1.2, lit(plaster), (su, sv) => Math.abs(su - 0.6) < 0.12 && sv > 0.35 && sv < 0.78) // left wall with window
  b.quad([W, 0, -D], [0, 0, 2 * D], [0, H, 0], sp * 1.2, lit(plaster)) // right wall
  for (let z = -D + 1; z < D; z += 2.2) b.box([-W, H - 0.25, z - 0.12], [W, H, z + 0.12], sp * 1.3, lit(wood), 'yzZ')
  // Table and benches.
  b.box([-0.9, 0.72, -1.2], [0.9, 0.78, 0.2], sp, lit(wood))
  for (const [x, z] of [[-0.8, -1.1], [0.8, -1.1], [-0.8, 0.1], [0.8, 0.1]] as const) b.box([x - 0.04, 0, z - 0.04], [x + 0.04, 0.72, z + 0.04], sp * 0.8, lit(wood), 'xXzZ')
  b.box([-0.9, 0.42, 0.45], [0.9, 0.47, 0.75], sp, lit(wood))
  b.box([-0.9, 0.42, -1.75], [0.9, 0.47, -1.45], sp, lit(wood))
  // Lamps: glowing blobs.
  for (const l of lamps) b.blobs(l, 0.12, 120, 0.05, light, 0.9)
  // A rug.
  b.quad([-1.5, 0.012, 1.8], [3, 0, 0], [0, 0, -1.6], sp, (p, r) => {
    const stripe = Math.floor((p[0] + 1.5) * 4) % 2
    return lit((_q, rr) => jitter(stripe ? [0.55, 0.12, 0.1] : [0.75, 0.6, 0.3], rr))(p, r)
  })
  // A shelf with pots on the right wall.
  b.box([W - 0.35, 1.2, -3], [W, 1.25, -1], sp, lit(wood))
  for (let i = 0; i < 4; i++) b.ellipsoid([W - 0.17, 1.38, -2.75 + i * 0.5], [0.12, 0.14, 0.12], sp * 0.6, lit((_p, r) => jitter([0.6, 0.35, 0.22], r)), 1.25)
  return b.build()
}

/** A 2.4 m statue-like figure on a plinth, stone with moss. */
export function splatStatue(options: SyntheticOptions = {}): SplatCloud {
  const sp = options.spacing ?? 0.02
  const b = new Builder(rng(options.seed ?? 2))
  const stone: Colour = (p, r) => {
    const n = fbm(p[0] * 5, p[1] * 5, p[2] * 5)
    const moss = Math.max(0, fbm(p[0] * 2 + 7, p[1] * 2, p[2] * 2) - 0.55) * 3 * (p[1] < 1.2 ? 1 : 0.3)
    const shade = 0.55 + 0.45 * clamp01(p[1] / 2.4 + 0.2) // ambient occlusion-ish
    const c = mix([0.62 + n * 0.2, 0.6 + n * 0.18, 0.55 + n * 0.15], [0.25, 0.38, 0.12], clamp01(moss))
    return jitter([c[0] * shade, c[1] * shade, c[2] * shade], r, 0.05)
  }
  b.box([-0.5, 0, -0.5], [0.5, 0.5, 0.5], sp, stone, 'xXzZY')
  b.ellipsoid([0, 1.05, 0], [0.28, 0.55, 0.2], sp, stone, 0.5) // body
  b.ellipsoid([0, 1.78, 0], [0.16, 0.19, 0.17], sp * 0.8, stone) // head
  b.ellipsoid([-0.36, 1.25, 0], [0.08, 0.38, 0.08], sp * 0.8, stone) // arms
  b.ellipsoid([0.36, 1.35, 0.05], [0.08, 0.36, 0.08], sp * 0.8, stone)
  b.ellipsoid([0, 2.08, 0], [0.26, 0.05, 0.26], sp * 0.8, stone) // a hat brim
  return b.build()
}

/** Height of the landscape patch at (x, z). */
export function landscapeHeight(x: number, z: number): number {
  return (fbm(x * 0.06, 0, z * 0.06) - 0.5) * 6 + Math.sin(x * 0.15) * 0.6
}

/** A 40 x 40 m patch of hills with rocks, grass and bushes (base at y = 0). */
export function splatLandscape(options: SyntheticOptions = {}): SplatCloud {
  const sp = options.spacing ?? 0.12
  const r = rng(options.seed ?? 3)
  const b = new Builder(r)
  const S = 20
  const minH = -3.5
  const ground: Colour = (p, rr) => {
    const g = fbm(p[0] * 0.3, 0, p[2] * 0.3)
    const dirt = clamp01((g - 0.55) * 5)
    const c = mix([0.26, 0.42, 0.14], [0.45, 0.36, 0.24], dirt)
    return jitter([c[0] * (0.8 + g * 0.4), c[1] * (0.8 + g * 0.4), c[2] * (0.8 + g * 0.4)], rr, 0.08)
  }
  for (let x = -S; x < S; x += sp) {
    for (let z = -S; z < S; z += sp) {
      const px = x + r() * sp, pz = z + r() * sp
      const h = landscapeHeight(px, pz) - minH
      const e = 0.05
      const nx = landscapeHeight(px - e, pz) - landscapeHeight(px + e, pz), nz = landscapeHeight(px, pz - e) - landscapeHeight(px, pz + e)
      const n: V3 = [nx, 2 * e, nz]
      const l = Math.hypot(...n)
      const k = sp * (0.6 + r() * 0.3)
      const pos: V3 = [px, h, pz]
      b.add(pos, [k, k, k * 0.1], quatFromZ([n[0] / l, n[1] / l, n[2] / l]), ground(pos, r), 0.95)
      // Grass tufts: thin vertical blobs.
      if (r() < 0.35) {
        const gk = sp * 0.25
        b.add([px, h + 0.08 + r() * 0.08, pz], [gk * 0.3, gk * 2.5, gk * 0.3], randomQuat(r), jitter([0.3, 0.55, 0.15], r, 0.15), 0.7)
      }
    }
  }
  const rock: Colour = (p, rr) => jitter(mix([0.45, 0.43, 0.4], [0.6, 0.58, 0.54], fbm(p[0] * 2, p[1] * 2, p[2] * 2)), rr, 0.06)
  const leaf: Colour = (p, rr) => jitter(mix([0.15, 0.32, 0.1], [0.32, 0.5, 0.16], fbm(p[0], p[1], p[2])), rr, 0.1)
  for (let i = 0; i < 14; i++) {
    const x = (r() * 2 - 1) * (S - 3), z = (r() * 2 - 1) * (S - 3)
    const h = landscapeHeight(x, z) - minH
    const s = 0.5 + r() * 1.3
    b.ellipsoid([x, h + s * 0.25, z], [s, s * 0.6, s * 0.8], sp * 0.6, rock, h - 0.1)
  }
  for (let i = 0; i < 22; i++) {
    const x = (r() * 2 - 1) * (S - 2), z = (r() * 2 - 1) * (S - 2)
    const h = landscapeHeight(x, z) - minH
    const s = 0.6 + r() * 0.9
    b.blobs([x, h + s * 0.7, z], s, Math.round(400 * s), sp * 0.9, leaf, 0.8)
  }
  return b.build()
}

/**
 * `count` splats over a `size` metre square: a rolling ground plus many
 * bushes, for speed tests at 0.5, 2 and 5 million. Built straight into the
 * arrays (fast even at 5 million).
 */
export function splatField(count: number, size = 200, seed = 4): SplatCloud {
  const r = rng(seed)
  const cloud = createCloud(count)
  const half = size / 2
  const groundShare = 0.6
  const spacing = Math.sqrt((size * size) / Math.max(1, count * groundShare))
  for (let i = 0; i < count; i++) {
    const ground = i < count * groundShare
    let x = (r() * 2 - 1) * half, z = (r() * 2 - 1) * half
    let y = (fbm(x * 0.02, 0, z * 0.02) - 0.5) * 12
    let col: V3
    let k: number
    if (ground) {
      const g = fbm(x * 0.2, 0, z * 0.2)
      col = mix([0.25, 0.4, 0.14], [0.45, 0.37, 0.25], clamp01((g - 0.5) * 4))
      k = spacing * 0.9
      cloud.scales[i * 3] = k
      cloud.scales[i * 3 + 1] = k
      cloud.scales[i * 3 + 2] = k * 0.1
      // Flat, facing up (local z -> world y): rotate -90 degrees around x.
      cloud.rotations[i * 4] = -Math.SQRT1_2
      cloud.rotations[i * 4 + 3] = Math.SQRT1_2
    } else {
      // Bushes: cluster around a grid of centres.
      const cell = 6
      const cx = Math.round(x / cell) * cell + (hash3(Math.round(x / cell), 0, Math.round(z / cell)) - 0.5) * 3
      const cz = Math.round(z / cell) * cell + (hash3(0, Math.round(x / cell), Math.round(z / cell)) - 0.5) * 3
      const rad = 1.2
      x = cx + (r() * 2 - 1) * rad
      z = cz + (r() * 2 - 1) * rad
      y = (fbm(cx * 0.02, 0, cz * 0.02) - 0.5) * 12 + r() * rad * 1.6
      col = mix([0.12, 0.3, 0.08], [0.3, 0.48, 0.14], r())
      k = 0.06 + r() * 0.08
      cloud.scales[i * 3] = k
      cloud.scales[i * 3 + 1] = k * 0.6
      cloud.scales[i * 3 + 2] = k * 0.3
      const q = randomQuat(r)
      cloud.rotations.set(q, i * 4)
    }
    cloud.positions[i * 3] = x
    cloud.positions[i * 3 + 1] = y + 6
    cloud.positions[i * 3 + 2] = z
    const j = (r() - 0.5) * 0.08
    cloud.colors[i * 3] = clamp01(col[0] + j)
    cloud.colors[i * 3 + 1] = clamp01(col[1] + j)
    cloud.colors[i * 3 + 2] = clamp01(col[2] + j)
    cloud.opacities[i] = 0.9
  }
  return cloud
}

/** All three scenes side by side (handy for one-file tests). */
export function splatSampler(): SplatCloud {
  return concatClouds([splatRoom({ spacing: 0.08 }), splatStatue({ spacing: 0.05 })])
}
