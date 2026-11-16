/**
 * GPU layout of a splat cloud: two RGBA32UI texels per splat in a texture
 * `PACK_WIDTH` texels wide.
 *
 *   texel 0: x, y, z (float bits), colour RGBA8 (display colour, opacity)
 *   texel 1: scale x|y, scale z (half floats), rotation x y z w (snorm8), spare
 *
 * 32 bytes per splat, in the file's frame; the shader builds the covariance and
 * applies the object's (world * fix) matrix, so moving, turning and scaling
 * an object never touches this data.
 */
import type { SplatCloud } from '@shared/splat/data'

export const PACK_WIDTH = 4096
export const TEXELS_PER_SPLAT = 2

const _f = new Float32Array(1)
const _u = new Uint32Array(_f.buffer)

/** Float to IEEE half bits (round to nearest). */
export function toHalf(value: number): number {
  _f[0] = value
  const x = _u[0]!
  const sign = (x >>> 16) & 0x8000
  let exp = ((x >>> 23) & 0xff) - 127 + 15
  let mant = x & 0x7fffff
  if (exp <= 0) {
    if (exp < -10) return sign
    mant = (mant | 0x800000) >>> (1 - exp)
    return sign | ((mant + 0x1000) >>> 13)
  }
  if (exp >= 31) return sign | 0x7c00
  const rounded = mant + 0x1000
  if (rounded & 0x800000) {
    mant = 0
    exp += 1
    if (exp >= 31) return sign | 0x7c00
  } else mant = rounded
  return sign | (exp << 10) | (mant >>> 13)
}

/** Rows a cloud of `count` splats needs. */
export function packRows(count: number): number {
  return Math.max(1, Math.ceil((count * TEXELS_PER_SPLAT) / PACK_WIDTH))
}

/** Packs a cloud (or its first `count` splats) into texel data. */
export function packCloud(cloud: SplatCloud, out?: Uint32Array): Uint32Array {
  const n = cloud.count
  const rows = packRows(n)
  const data = out && out.length >= rows * PACK_WIDTH * 4 ? out : new Uint32Array(rows * PACK_WIDTH * 4)
  const f = new Float32Array(data.buffer, data.byteOffset, data.length)
  const p = cloud.positions, s = cloud.scales, q = cloud.rotations, c = cloud.colors, a = cloud.opacities
  const byte = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255))
  for (let i = 0; i < n; i++) {
    const o = i * 8
    f[o] = p[i * 3]!
    f[o + 1] = p[i * 3 + 1]!
    f[o + 2] = p[i * 3 + 2]!
    data[o + 3] = (byte(c[i * 3]!) | (byte(c[i * 3 + 1]!) << 8) | (byte(c[i * 3 + 2]!) << 16) | (byte(a[i]!) << 24)) >>> 0
    // Scale (half floats) and rotation (4 x snorm8); the shader builds the covariance.
    data[o + 4] = (toHalf(s[i * 3]!) | (toHalf(s[i * 3 + 1]!) << 16)) >>> 0
    data[o + 5] = toHalf(s[i * 3 + 2]!) >>> 0
    let x = q[i * 4]!, y = q[i * 4 + 1]!, z = q[i * 4 + 2]!, w = q[i * 4 + 3]!
    if (w < 0) {
      x = -x
      y = -y
      z = -z
      w = -w
    }
    const sn = (v: number) => Math.max(0, Math.min(255, Math.round(v * 127.5 + 127.5)))
    data[o + 6] = (sn(x) | (sn(y) << 8) | (sn(z) << 16) | (sn(w) << 24)) >>> 0
    data[o + 7] = 0
  }
  return data
}

/** Texels (RGBA32UI) per splat for higher-order colour of a degree: 1, 2 or 3 (9, 24 or 45 signed bytes). */
export function shTexels(degree: number): number {
  return degree <= 0 ? 0 : Math.ceil((((degree + 1) * (degree + 1) - 1) * 3) / 16)
}

/**
 * Higher-order colour for the GPU: signed bytes (value / scale * 127) in
 * `shTexels(degree)` texels per splat, coefficient-major then channel,
 * for the first `originalCount` splats in level-of-detail order (`order`:
 * index into the source cloud); level-of-detail splats get none (they are
 * small on screen, where shine does not show). Returns the texel data and
 * the scale. `degree` may be lower than the cloud's (Medium draws band 1).
 */
export function packSH(
  coeffs: Float32Array,
  sourceDegree: number,
  degree: number,
  order: ArrayLike<number> | null,
  originalCount: number,
  totalCount: number,
): { data: Uint32Array; scale: number; rows: number } {
  const nSrc = ((sourceDegree + 1) * (sourceDegree + 1) - 1) * 3
  const n = ((degree + 1) * (degree + 1) - 1) * 3
  const T = shTexels(degree)
  // Scale from a high percentile of the magnitudes (a few outliers must not crush the rest).
  const sample: number[] = []
  const step = Math.max(1, Math.floor(coeffs.length / 200000))
  for (let i = 0; i < coeffs.length; i += step) sample.push(Math.abs(coeffs[i]!))
  sample.sort((a, b) => a - b)
  const scale = Math.max(1e-4, sample[Math.floor(sample.length * 0.999)] ?? 1)
  const rows = Math.max(1, Math.ceil((totalCount * T) / PACK_WIDTH))
  const data = new Uint32Array(rows * PACK_WIDTH * 4)
  const bytes = new Int8Array(data.buffer)
  const k = 127 / scale
  for (let i = 0; i < originalCount; i++) {
    const src = (order ? order[i]! : i) * nSrc
    const dst = i * T * 16
    for (let j = 0; j < n; j++) {
      const v = Math.round(coeffs[src + j]! * k)
      bytes[dst + j] = v > 127 ? 127 : v < -127 ? -127 : v
    }
  }
  return { data, scale, rows }
}
