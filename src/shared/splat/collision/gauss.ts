/**
 * Small math for splats as Gaussians: a splat's covariance (rotation and
 * scale, optionally seen through a frame matrix), its normal (the axis of its
 * smallest scale) and how flat it is. Plain numbers, no allocation in loops
 * (results go into caller-owned arrays).
 */
import type { SplatCloud } from '../data'

/** Column-major 4x4 (three.js order); identity when absent. */
export type Frame = ArrayLike<number> | null | undefined

export const IDENTITY: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

export function isIdentity(m: Frame): boolean {
  if (!m) return true
  for (let i = 0; i < 16; i++) if (Math.abs((m[i] ?? 0) - IDENTITY[i]!) > 1e-9) return false
  return true
}

/** Position of splat `i` through `frame` into `out` (3 numbers at `o`). */
export function framedPosition(cloud: SplatCloud, i: number, frame: Frame, out: Float64Array | number[], o = 0): void {
  const p = cloud.positions
  const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!
  if (!frame) {
    out[o] = x
    out[o + 1] = y
    out[o + 2] = z
    return
  }
  const e = frame
  out[o] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!
  out[o + 1] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!
  out[o + 2] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!
}

/**
 * The 3x3 matrix M = F * R * S of splat `i` (columns are its scaled axes in
 * the frame), row-major into `m` (9 numbers). Covariance is M * M^T.
 */
export function splatAxes(cloud: SplatCloud, i: number, frame: Frame, m: Float64Array): void {
  const q = cloud.rotations
  let x = q[i * 4]!, y = q[i * 4 + 1]!, z = q[i * 4 + 2]!, w = q[i * 4 + 3]!
  const len = Math.hypot(x, y, z, w) || 1
  x /= len
  y /= len
  z /= len
  w /= len
  const s = cloud.scales
  const sx = s[i * 3]!, sy = s[i * 3 + 1]!, sz = s[i * 3 + 2]!
  // Rotation matrix (row-major) times diag(s).
  const r00 = (1 - 2 * (y * y + z * z)) * sx, r01 = 2 * (x * y - w * z) * sy, r02 = 2 * (x * z + w * y) * sz
  const r10 = 2 * (x * y + w * z) * sx, r11 = (1 - 2 * (x * x + z * z)) * sy, r12 = 2 * (y * z - w * x) * sz
  const r20 = 2 * (x * z - w * y) * sx, r21 = 2 * (y * z + w * x) * sy, r22 = (1 - 2 * (x * x + y * y)) * sz
  if (!frame) {
    m[0] = r00; m[1] = r01; m[2] = r02
    m[3] = r10; m[4] = r11; m[5] = r12
    m[6] = r20; m[7] = r21; m[8] = r22
    return
  }
  const f = frame
  // F's 3x3 (row-major view of a column-major matrix): F[r][c] = f[c * 4 + r].
  for (let r = 0; r < 3; r++) {
    const a = f[r]!, b = f[4 + r]!, c = f[8 + r]!
    m[r * 3] = a * r00 + b * r10 + c * r20
    m[r * 3 + 1] = a * r01 + b * r11 + c * r21
    m[r * 3 + 2] = a * r02 + b * r12 + c * r22
  }
}

/** Covariance (symmetric, 6 numbers xx xy xz yy yz zz) from axes M (row-major). */
export function covarianceOf(m: Float64Array, out: Float64Array): void {
  out[0] = m[0]! * m[0]! + m[1]! * m[1]! + m[2]! * m[2]!
  out[1] = m[0]! * m[3]! + m[1]! * m[4]! + m[2]! * m[5]!
  out[2] = m[0]! * m[6]! + m[1]! * m[7]! + m[2]! * m[8]!
  out[3] = m[3]! * m[3]! + m[4]! * m[4]! + m[5]! * m[5]!
  out[4] = m[3]! * m[6]! + m[4]! * m[7]! + m[5]! * m[8]!
  out[5] = m[6]! * m[6]! + m[7]! * m[7]! + m[8]! * m[8]!
}

/**
 * Normal of splat `i` (unit, the direction of its thinnest axis, seen through
 * the frame) into `out`, and returns its flatness: 1 - thinnest / middle
 * scale (0 for a ball, near 1 for a flat disc). Also writes the disc's area
 * proxy (product of the two larger scales) to `out[3]`.
 */
export function splatNormal(cloud: SplatCloud, i: number, frame: Frame, m: Float64Array, out: Float64Array): number {
  splatAxes(cloud, i, frame, m)
  // Column lengths are the scales seen through the frame.
  const l0 = Math.hypot(m[0]!, m[3]!, m[6]!)
  const l1 = Math.hypot(m[1]!, m[4]!, m[7]!)
  const l2 = Math.hypot(m[2]!, m[5]!, m[8]!)
  let k = 0
  let lo = l0
  if (l1 < lo) {
    lo = l1
    k = 1
  }
  if (l2 < lo) {
    lo = l2
    k = 2
  }
  const others = k === 0 ? [l1, l2] : k === 1 ? [l0, l2] : [l0, l1]
  const mid = Math.min(others[0]!, others[1]!)
  const hi = Math.max(others[0]!, others[1]!)
  // The thinnest axis direction: for a frame with uniform scale it is normal to the disc.
  // (Non-uniform frames bend it slightly; good enough to find floors.)
  const n = Math.hypot(m[k]!, m[3 + k]!, m[6 + k]!) || 1
  out[0] = m[k]! / n
  out[1] = m[3 + k]! / n
  out[2] = m[6 + k]! / n
  out[3] = mid * hi
  return mid > 0 ? 1 - lo / mid : 0
}

/** Largest scale of splat `i` seen through the frame's (uniform) scale factor. */
export function frameScale(frame: Frame): number {
  if (!frame) return 1
  const f = frame
  return Math.cbrt(Math.abs(
    f[0]! * (f[5]! * f[10]! - f[9]! * f[6]!) - f[4]! * (f[1]! * f[10]! - f[9]! * f[2]!) + f[8]! * (f[1]! * f[6]! - f[5]! * f[2]!),
  )) || 1
}

/** sRGB 0..1 to linear. */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}
