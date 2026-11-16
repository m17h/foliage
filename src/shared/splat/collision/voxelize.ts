/**
 * The opacity field of a splat cloud on a voxel grid.
 *
 * Each splat is a Gaussian with peak opacity α. Seen as a solid, a point x
 * is covered with probability 1 - Π(1 - α_i G_i(x)); we keep its log,
 * T(x) = Σ -ln(1 - α_i G_i(x)), so the cover is 1 - exp(-T) and adding
 * splats is a sum. Every Gaussian is widened to at least about half a voxel
 * (its covariance plus (b·h)² I, peak kept), so thin discs between voxel
 * centres are not missed: a trained surface (overlapping, mostly opaque
 * discs) becomes a solid layer about a voxel thick, a floater a small blob
 * and fog (wide, nearly transparent blobs) stays below the threshold. The
 * same pass keeps the opacity-weighted colour per voxel (for light probes).
 */
import type { SplatCloud } from '../data'
import { covarianceOf, framedPosition, splatAxes, type Frame } from './gauss'

export interface Box3 {
  min: [number, number, number]
  max: [number, number, number]
}

export interface VoxelGrid {
  nx: number
  ny: number
  nz: number
  /** Voxel size (m). */
  h: number
  /** World position of voxel (0,0,0)'s centre. */
  origin: [number, number, number]
  /** Σ -ln(1 - αG) per voxel. */
  t: Float32Array
  /** Opacity-weighted colour sums r g b per voxel (when asked for); divide by `w`. */
  rgb?: Float32Array
  /** Opacity weight sums per voxel (with `rgb`). */
  w?: Float32Array
}

export interface SplatFilter {
  /** Splats below this opacity are skipped (default 0.05). */
  minOpacity?: number
  /** Splats whose largest scale is over this (m) are skipped (fog, sky domes). */
  maxScale?: number
  /** Only these splats (a mask over the cloud: 1 = use). */
  mask?: Uint8Array
}

export interface PreparedSplats {
  /** Indices of the splats that pass the filter. */
  index: Uint32Array
  /** Framed centres (3 per prepared splat). */
  pos: Float32Array
  /** Covariances xx xy xz yy yz zz (6 per prepared splat). */
  cov: Float32Array
  /** Bounding radius of each (3 sigma of its largest axis). */
  radius: Float32Array
  count: number
}

/** Centres, covariances and extents of the splats that pass `filter`, through `frame`. */
export function prepareSplats(cloud: SplatCloud, frame: Frame, filter: SplatFilter = {}, onProgress?: (f: number) => void): PreparedSplats {
  const minOp = filter.minOpacity ?? 0.05
  const maxScale = filter.maxScale ?? Infinity
  const n = cloud.count
  const index = new Uint32Array(n)
  const pos = new Float32Array(n * 3)
  const cov = new Float32Array(n * 6)
  const radius = new Float32Array(n)
  const m = new Float64Array(9)
  const c = new Float64Array(6)
  const p = new Float64Array(3)
  let k = 0
  for (let i = 0; i < n; i++) {
    if ((i & 0xffff) === 0 && onProgress) onProgress(i / n)
    if (filter.mask && !filter.mask[i]) continue
    const a = cloud.opacities[i]!
    if (!(a >= minOp)) continue
    splatAxes(cloud, i, frame, m)
    covarianceOf(m, c)
    const big = Math.sqrt(Math.max(c[0]!, c[3]!, c[5]!))
    if (!(big <= maxScale)) continue
    framedPosition(cloud, i, frame, p)
    if (!Number.isFinite(p[0]!) || !Number.isFinite(p[1]!) || !Number.isFinite(p[2]!)) continue
    index[k] = i
    pos[k * 3] = p[0]!
    pos[k * 3 + 1] = p[1]!
    pos[k * 3 + 2] = p[2]!
    for (let j = 0; j < 6; j++) cov[k * 6 + j] = c[j]!
    radius[k] = 3 * big
    k++
  }
  return { index: index.subarray(0, k), pos: pos.subarray(0, k * 3), cov: cov.subarray(0, k * 6), radius: radius.subarray(0, k), count: k }
}

export interface VoxelizeOptions {
  /** Keep colours (for light probes). */
  colors?: boolean
  /** Widening of each Gaussian, in voxels (default 0.5). */
  blur?: number
  /** Only splats with these prepared indices (default: all). */
  subset?: Uint32Array | number[]
}

/**
 * Splats the prepared Gaussians into a grid covering `box` with voxels of
 * size `h` (the box is rounded out to whole voxels).
 */
export function voxelize(cloud: SplatCloud, prepared: PreparedSplats, box: Box3, h: number, options: VoxelizeOptions = {}): VoxelGrid {
  const nx = Math.max(1, Math.ceil((box.max[0] - box.min[0]) / h))
  const ny = Math.max(1, Math.ceil((box.max[1] - box.min[1]) / h))
  const nz = Math.max(1, Math.ceil((box.max[2] - box.min[2]) / h))
  const origin: [number, number, number] = [box.min[0] + h / 2, box.min[1] + h / 2, box.min[2] + h / 2]
  const t = new Float32Array(nx * ny * nz)
  const grid: VoxelGrid = { nx, ny, nz, h, origin, t }
  const rgb = options.colors ? new Float32Array(nx * ny * nz * 3) : null
  const wsum = options.colors ? new Float32Array(nx * ny * nz) : null
  if (rgb && wsum) {
    grid.rgb = rgb
    grid.w = wsum
  }
  const b2 = ((options.blur ?? 0.5) * h) ** 2
  const ox = origin[0], oy = origin[1], oz = origin[2]
  const inv = 1 / h
  const sxy = nx * ny
  const each = (k: number) => {
    const px = prepared.pos[k * 3]!, py = prepared.pos[k * 3 + 1]!, pz = prepared.pos[k * 3 + 2]!
    const r = prepared.radius[k]! + 2 * h
    if (px + r < box.min[0] || px - r > box.max[0] || py + r < box.min[1] || py - r > box.max[1] || pz + r < box.min[2] || pz - r > box.max[2]) return
    const ci = prepared.index[k]!
    const alpha = Math.min(0.995, cloud.opacities[ci]!)
    // Widened covariance and its inverse.
    const a = prepared.cov[k * 6]! + b2, bxy = prepared.cov[k * 6 + 1]!, bxz = prepared.cov[k * 6 + 2]!
    const d = prepared.cov[k * 6 + 3]! + b2, e = prepared.cov[k * 6 + 4]!, f = prepared.cov[k * 6 + 5]! + b2
    const A = d * f - e * e, B = bxz * e - bxy * f, C = bxy * e - bxz * d
    const det = a * A + bxy * B + bxz * C
    if (!(det > 0)) return
    const i00 = A / det, i01 = B / det, i02 = C / det
    const i11 = (a * f - bxz * bxz) / det, i12 = (bxy * bxz - a * e) / det, i22 = (a * d - bxy * bxy) / det
    // Cut where α G < 0.01: q < 2 ln(100 α). Extent per axis = sqrt(q_max * Σ_kk).
    const qmax = 2 * Math.log(alpha * 100)
    if (qmax <= 0) return
    const ex = Math.sqrt(qmax * a), ey = Math.sqrt(qmax * d), ez = Math.sqrt(qmax * f)
    const x0 = Math.max(0, Math.ceil((px - ex - ox) * inv)), x1 = Math.min(nx - 1, Math.floor((px + ex - ox) * inv))
    const y0 = Math.max(0, Math.ceil((py - ey - oy) * inv)), y1 = Math.min(ny - 1, Math.floor((py + ey - oy) * inv))
    const z0 = Math.max(0, Math.ceil((pz - ez - oz) * inv)), z1 = Math.min(nz - 1, Math.floor((pz + ez - oz) * inv))
    if (x0 > x1 || y0 > y1 || z0 > z1) return
    const cr = rgb ? cloud.colors[ci * 3]! : 0, cg = rgb ? cloud.colors[ci * 3 + 1]! : 0, cb = rgb ? cloud.colors[ci * 3 + 2]! : 0
    for (let z = z0; z <= z1; z++) {
      const dz = oz + z * h - pz
      for (let y = y0; y <= y1; y++) {
        const dy = oy + y * h - py
        const qyz = i11 * dy * dy + 2 * i12 * dy * dz + i22 * dz * dz
        const lin = 2 * (i01 * dy + i02 * dz)
        let idx = x0 + nx * y + sxy * z
        for (let x = x0; x <= x1; x++, idx++) {
          const dx = ox + x * h - px
          const q = i00 * dx * dx + lin * dx + qyz
          if (q >= qmax) continue
          const g = alpha * Math.exp(-0.5 * q)
          t[idx]! += -Math.log(1 - g)
          if (rgb) {
            rgb[idx * 3]! += cr * g
            rgb[idx * 3 + 1]! += cg * g
            rgb[idx * 3 + 2]! += cb * g
            wsum![idx]! += g
          }
        }
      }
    }
  }
  if (options.subset) for (const k of options.subset) each(k)
  else for (let k = 0; k < prepared.count; k++) each(k)
  return grid
}

/** Cover (0..1) from the field value T. */
export function cover(t: number): number {
  return 1 - Math.exp(-t)
}

/** T for a cover threshold (0..1). */
export function fieldFor(coverThreshold: number): number {
  return -Math.log(1 - Math.min(0.999, Math.max(0.001, coverThreshold)))
}
