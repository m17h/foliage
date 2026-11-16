/**
 * Gaussian splats in memory: the one type every splat feature works on.
 *
 * A splat cloud is a list of soft coloured blobs (3D Gaussians). Every file
 * format (PLY, SPZ, .splat, .ksplat, SOG...) is read into a `SplatCloud`
 * (src/shared/splat/io.ts) and written back from one; the renderer
 * (src/runtime/render/splats), collision, the shaping tools and "splat from
 * the project's own content" all take and give this type.
 *
 * Conventions (fixed, every reader converts into them):
 * - Struct of arrays, one entry per splat, tightly packed:
 *   `positions`  xyz         (3 per splat) metres, in the file's own frame
 *   `scales`     sx sy sz    (3 per splat) standard deviation in metres (linear, NOT log)
 *   `rotations`  x y z w     (4 per splat) unit quaternion, three.js order (PLY stores w first)
 *   `colors`     r g b       (3 per splat) 0..1 display colour (sRGB-encoded, as trained),
 *                            i.e. the degree-0 spherical-harmonic term already applied:
 *                            colour = 0.5 + SH_C0 * f_dc
 *   `opacities`  a           (1 per splat) 0..1 (sigmoid already applied)
 * - Optional higher-order colour (view-dependent shine) in `sh`:
 *   `sh.degree` 1..3, `sh.coeffs` holds `shCoeffCount(degree)` RGB triplets per
 *   splat, splat-major then coefficient then channel:
 *   coeffs[(i * n + k) * 3 + c] for splat i, coefficient k (0-based, excluding DC), channel c.
 *   (PLY stores channel-major `f_rest_*`; readers reorder.)
 * - Positions are kept exactly as the file has them. Coordinate fixes
 *   ("stands the wrong way up") are a transform stored in the scene's `splat`
 *   component, applied when drawing; nothing here rewrites the file's frame
 *   unless a caller asks (`transformCloud`).
 */

/** Degree-0 spherical harmonic constant: colour = 0.5 + SH_C0 * f_dc. */
export const SH_C0 = 0.28209479177387814

/** Higher-order colour data: spherical-harmonic coefficients beyond the base colour. */
export interface SplatSH {
  /** 1, 2 or 3. */
  degree: 1 | 2 | 3
  /** `count * shCoeffCount(degree) * 3` floats, splat-major, see file header. */
  coeffs: Float32Array
}

export interface SplatCloud {
  count: number
  positions: Float32Array
  scales: Float32Array
  rotations: Float32Array
  colors: Float32Array
  opacities: Float32Array
  sh?: SplatSH
}

/** Axis-aligned box: min/max xyz. */
export interface SplatBounds {
  min: [number, number, number]
  max: [number, number, number]
}

/** One splat, for code that reads or writes one at a time (slow path; prefer the arrays). */
export interface SplatRecord {
  position: [number, number, number]
  scale: [number, number, number]
  rotation: [number, number, number, number]
  color: [number, number, number]
  opacity: number
}

/** Number of higher-order coefficients per channel for an SH degree: 3, 8, 15 (0 for degree 0). */
export function shCoeffCount(degree: number): number {
  return degree <= 0 ? 0 : (degree + 1) * (degree + 1) - 1
}

/** Degree that has `n` coefficients per channel (3 -> 1, 8 -> 2, 15 -> 3), 0 if none matches. */
export function shDegreeFor(n: number): 0 | 1 | 2 | 3 {
  return n >= 15 ? 3 : n >= 8 ? 2 : n >= 3 ? 1 : 0
}

/** A zeroed cloud of `count` splats (identity rotations), with SH storage when `shDegree > 0`. */
export function createCloud(count: number, shDegree = 0): SplatCloud {
  const rotations = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) rotations[i * 4 + 3] = 1
  const cloud: SplatCloud = {
    count,
    positions: new Float32Array(count * 3),
    scales: new Float32Array(count * 3),
    rotations,
    colors: new Float32Array(count * 3),
    opacities: new Float32Array(count),
  }
  if (shDegree > 0) {
    const degree = Math.min(3, Math.max(1, Math.round(shDegree))) as 1 | 2 | 3
    cloud.sh = { degree, coeffs: new Float32Array(count * shCoeffCount(degree) * 3) }
  }
  return cloud
}

/** Reads splat `i` as a record. */
export function getSplat(cloud: SplatCloud, i: number): SplatRecord {
  const p = cloud.positions, s = cloud.scales, r = cloud.rotations, c = cloud.colors
  return {
    position: [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!],
    scale: [s[i * 3]!, s[i * 3 + 1]!, s[i * 3 + 2]!],
    rotation: [r[i * 4]!, r[i * 4 + 1]!, r[i * 4 + 2]!, r[i * 4 + 3]!],
    color: [c[i * 3]!, c[i * 3 + 1]!, c[i * 3 + 2]!],
    opacity: cloud.opacities[i]!,
  }
}

/** Writes splat `i` from a record (SH untouched). */
export function setSplat(cloud: SplatCloud, i: number, s: SplatRecord): void {
  cloud.positions.set(s.position, i * 3)
  cloud.scales.set(s.scale, i * 3)
  cloud.rotations.set(s.rotation, i * 4)
  cloud.colors.set(s.color, i * 3)
  cloud.opacities[i] = s.opacity
}

/** Calls `fn` for each splat (slow path for small clouds and tests). */
export function forEachSplat(cloud: SplatCloud, fn: (s: SplatRecord, i: number) => void): void {
  for (let i = 0; i < cloud.count; i++) fn(getSplat(cloud, i), i)
}

/** Bounds of the splat centres (empty cloud: zero box). */
export function cloudBounds(cloud: SplatCloud): SplatBounds {
  if (cloud.count === 0) return { min: [0, 0, 0], max: [0, 0, 0] }
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
  const p = cloud.positions
  for (let i = 0; i < cloud.count; i++) {
    const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (z < z0) z0 = z
    if (x > x1) x1 = x
    if (y > y1) y1 = y
    if (z > z1) z1 = z
  }
  return { min: [x0, y0, z0], max: [x1, y1, z1] }
}

/**
 * Bounds that ignore stray far-away splats ("floaters"): the `lo`..`hi`
 * quantile of the centres on each axis. Used for framing, placing and the
 * default size, where one floater 1 km away must not decide the box.
 */
export function robustBounds(cloud: SplatCloud, lo = 0.01, hi = 0.99, sample = 50000): SplatBounds {
  if (cloud.count === 0) return { min: [0, 0, 0], max: [0, 0, 0] }
  const step = Math.max(1, Math.floor(cloud.count / sample))
  const n = Math.ceil(cloud.count / step)
  const axes = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]
  let k = 0
  for (let i = 0; i < cloud.count; i += step, k++) {
    for (let a = 0; a < 3; a++) axes[a]![k] = cloud.positions[i * 3 + a]!
  }
  const min: [number, number, number] = [0, 0, 0]
  const max: [number, number, number] = [0, 0, 0]
  for (let a = 0; a < 3; a++) {
    const v = axes[a]!.subarray(0, k).sort()
    min[a] = v[Math.min(k - 1, Math.floor(lo * (k - 1)))]!
    max[a] = v[Math.min(k - 1, Math.ceil(hi * (k - 1)))]!
  }
  return { min, max }
}

/** A new cloud holding the splats at `indices`, in that order. */
export function subsetCloud(cloud: SplatCloud, indices: ArrayLike<number>): SplatCloud {
  const n = indices.length
  const out = createCloud(n, cloud.sh?.degree ?? 0)
  const nc = cloud.sh ? shCoeffCount(cloud.sh.degree) * 3 : 0
  for (let j = 0; j < n; j++) {
    const i = indices[j]!
    out.positions.set(cloud.positions.subarray(i * 3, i * 3 + 3), j * 3)
    out.scales.set(cloud.scales.subarray(i * 3, i * 3 + 3), j * 3)
    out.rotations.set(cloud.rotations.subarray(i * 4, i * 4 + 4), j * 4)
    out.colors.set(cloud.colors.subarray(i * 3, i * 3 + 3), j * 3)
    out.opacities[j] = cloud.opacities[i]!
    if (cloud.sh && out.sh) out.sh.coeffs.set(cloud.sh.coeffs.subarray(i * nc, i * nc + nc), j * nc)
  }
  return out
}

/** The splats for which `keep(i)` is true. */
export function filterCloud(cloud: SplatCloud, keep: (i: number, cloud: SplatCloud) => boolean): SplatCloud {
  const idx: number[] = []
  for (let i = 0; i < cloud.count; i++) if (keep(i, cloud)) idx.push(i)
  return subsetCloud(cloud, idx)
}

/** The splats whose centres are inside (or, with `invert`, outside) the box. */
export function cropCloud(cloud: SplatCloud, box: SplatBounds, invert = false): SplatCloud {
  const p = cloud.positions
  return filterCloud(cloud, (i) => {
    const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!
    const inside =
      x >= box.min[0] && x <= box.max[0] && y >= box.min[1] && y <= box.max[1] && z >= box.min[2] && z <= box.max[2]
    return inside !== invert
  })
}

/**
 * All clouds in one. SH is kept at the lowest degree all inputs share
 * (a cloud without SH makes the result have none).
 */
export function concatClouds(clouds: SplatCloud[]): SplatCloud {
  const total = clouds.reduce((n, c) => n + c.count, 0)
  const degree = clouds.length === 0 ? 0 : Math.min(...clouds.map((c) => c.sh?.degree ?? 0))
  const out = createCloud(total, degree)
  const nOut = shCoeffCount(degree)
  let o = 0
  for (const c of clouds) {
    out.positions.set(c.positions.subarray(0, c.count * 3), o * 3)
    out.scales.set(c.scales.subarray(0, c.count * 3), o * 3)
    out.rotations.set(c.rotations.subarray(0, c.count * 4), o * 4)
    out.colors.set(c.colors.subarray(0, c.count * 3), o * 3)
    out.opacities.set(c.opacities.subarray(0, c.count), o)
    if (out.sh && c.sh) {
      const nIn = shCoeffCount(c.sh.degree)
      for (let i = 0; i < c.count; i++) {
        out.sh.coeffs.set(c.sh.coeffs.subarray(i * nIn * 3, i * nIn * 3 + nOut * 3), (o + i) * nOut * 3)
      }
    }
    o += c.count
  }
  return out
}

/** Deep copy. */
export function cloneCloud(cloud: SplatCloud): SplatCloud {
  return {
    count: cloud.count,
    positions: cloud.positions.slice(),
    scales: cloud.scales.slice(),
    rotations: cloud.rotations.slice(),
    colors: cloud.colors.slice(),
    opacities: cloud.opacities.slice(),
    ...(cloud.sh ? { sh: { degree: cloud.sh.degree, coeffs: cloud.sh.coeffs.slice() } } : {}),
  }
}

/** Drops higher-order colour (keeps the base colour). */
export function withoutSH(cloud: SplatCloud): SplatCloud {
  const { sh: _sh, ...rest } = cloud
  return rest
}

// ---------------------------------------------------------------- transforms

/** Column-major 4x4 matrix (three.js `Matrix4.elements` order). */
export type Mat4 = ArrayLike<number>

function quatMul(ax: number, ay: number, az: number, aw: number, bx: number, by: number, bz: number, bw: number) {
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ] as const
}

/** Rotation quaternion (x,y,z,w) of a pure rotation 3x3 taken from a column-major 4x4 with unit columns. */
function quatFromRotation(m: number[]): [number, number, number, number] {
  const m11 = m[0]!, m12 = m[4]!, m13 = m[8]!, m21 = m[1]!, m22 = m[5]!, m23 = m[9]!, m31 = m[2]!, m32 = m[6]!, m33 = m[10]!
  const tr = m11 + m22 + m33
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1)
    return [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s]
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33)
    return [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s]
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33)
    return [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s]
  }
  const s = 2 * Math.sqrt(1 + m33 - m11 - m22)
  return [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s]
}

/**
 * Applies a similarity transform (rotation, uniform or per-axis scale,
 * translation; mirror allowed) to a copy of the cloud. Positions, rotations
 * and scales are updated; with a non-uniform scale on a rotated splat the
 * result is approximate (Gaussians are re-fitted along their own axes).
 * SH coefficients are kept as they are (view-dependent colour is not rotated;
 * fine for the small corrections this is used for).
 */
export function transformCloud(cloud: SplatCloud, m: Mat4): SplatCloud {
  const out = cloneCloud(cloud)
  const e = Array.from({ length: 16 }, (_, i) => m[i] ?? 0)
  const sx = Math.hypot(e[0]!, e[1]!, e[2]!), sy = Math.hypot(e[4]!, e[5]!, e[6]!), sz = Math.hypot(e[8]!, e[9]!, e[10]!)
  const det =
    e[0]! * (e[5]! * e[10]! - e[9]! * e[6]!) - e[4]! * (e[1]! * e[10]! - e[9]! * e[2]!) + e[8]! * (e[1]! * e[6]! - e[5]! * e[2]!)
  const flip = det < 0 ? -1 : 1
  // Pure rotation part (a mirror is folded into x).
  const r = [...e]
  for (let i = 0; i < 3; i++) {
    r[i] = (e[i]! / (sx || 1)) * flip
    r[4 + i] = e[4 + i]! / (sy || 1)
    r[8 + i] = e[8 + i]! / (sz || 1)
  }
  const [qx, qy, qz, qw] = quatFromRotation(r)
  const p = out.positions, s = out.scales, q = out.rotations
  for (let i = 0; i < out.count; i++) {
    const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!
    p[i * 3] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!
    p[i * 3 + 1] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!
    p[i * 3 + 2] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!
    let bx = q[i * 4]!, by = q[i * 4 + 1]!, bz = q[i * 4 + 2]!, bw = q[i * 4 + 3]!
    if (flip < 0) {
      // Mirror on x of the local frame: reflect the Gaussian, which is symmetric, so
      // conjugating the rotation by the mirror keeps the same ellipsoid.
      by = -by
      bz = -bz
    }
    const nq = quatMul(qx, qy, qz, qw, bx, by, bz, bw)
    const len = Math.hypot(nq[0], nq[1], nq[2], nq[3]) || 1
    q[i * 4] = nq[0] / len
    q[i * 4 + 1] = nq[1] / len
    q[i * 4 + 2] = nq[2] / len
    q[i * 4 + 3] = nq[3] / len
    if (Math.abs(sx - sy) < 1e-6 && Math.abs(sy - sz) < 1e-6) {
      s[i * 3] = s[i * 3]! * sx
      s[i * 3 + 1] = s[i * 3 + 1]! * sx
      s[i * 3 + 2] = s[i * 3 + 2]! * sx
    } else {
      // Approximate: scale each local axis by the world scale along that axis's direction.
      const lq = [bx, by, bz, bw] as const
      for (let a = 0; a < 3; a++) {
        const ax = rotateAxis(lq, a)
        const k = Math.hypot(ax[0] * sx, ax[1] * sy, ax[2] * sz)
        s[i * 3 + a] = s[i * 3 + a]! * k
      }
    }
  }
  return out
}

function rotateAxis(q: readonly [number, number, number, number], axis: number): [number, number, number] {
  const [x, y, z, w] = q
  if (axis === 0) return [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)]
  if (axis === 1) return [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)]
  return [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)]
}

/** Bytes a cloud takes in memory (CPU arrays). */
export function cloudByteSize(cloud: SplatCloud): number {
  return (
    cloud.positions.byteLength +
    cloud.scales.byteLength +
    cloud.rotations.byteLength +
    cloud.colors.byteLength +
    cloud.opacities.byteLength +
    (cloud.sh?.coeffs.byteLength ?? 0)
  )
}

/** Throws with a clear message when the arrays do not match `count`. */
export function assertCloud(cloud: SplatCloud): void {
  const n = cloud.count
  const bad: string[] = []
  if (!Number.isInteger(n) || n < 0) bad.push(`count ${n} is not a whole number`)
  if (cloud.positions.length !== n * 3) bad.push(`positions has ${cloud.positions.length} values, expected ${n * 3}`)
  if (cloud.scales.length !== n * 3) bad.push(`scales has ${cloud.scales.length} values, expected ${n * 3}`)
  if (cloud.rotations.length !== n * 4) bad.push(`rotations has ${cloud.rotations.length} values, expected ${n * 4}`)
  if (cloud.colors.length !== n * 3) bad.push(`colors has ${cloud.colors.length} values, expected ${n * 3}`)
  if (cloud.opacities.length !== n) bad.push(`opacities has ${cloud.opacities.length} values, expected ${n}`)
  if (cloud.sh && cloud.sh.coeffs.length !== n * shCoeffCount(cloud.sh.degree) * 3) {
    bad.push(`sh.coeffs has ${cloud.sh.coeffs.length} values, expected ${n * shCoeffCount(cloud.sh.degree) * 3}`)
  }
  if (bad.length) throw new Error(`Splat data is inconsistent: ${bad.join('; ')}.`)
}
