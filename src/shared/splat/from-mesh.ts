/**
 * Splats from the project's own content: pictures of it (colour and depth from
 * several cameras, drawn by the engine itself) fused into soft oriented
 * Gaussians that lie on its surfaces.
 *
 * Why pictures and not triangles: everything the engine draws becomes a splat
 * the same way, whatever made it (terrain displaced in its shader, instanced
 * trees and grass, layered materials, skinned characters in their pose), and
 * the colour is exactly the lit look of the scene: the sun, shadows, sky light
 * and the mood's grade are baked in (the way EA's Mesh2Splat uses the
 * rasterizer to sample a mesh's surface; flat "surfel" Gaussians, thin along
 * the surface normal, as in 2D Gaussian splatting and MASS).
 *
 * How:
 * 1. Every covered pixel of every view becomes a surface point (unprojected
 *    from its linear depth) with a colour, a normal (given, or from the depth
 *    of its neighbours), the direction it was seen from and its footprint (the
 *    pixel's size on the surface).
 * 2. Points fall into a voxel grid of the chosen spacing. Each voxel keeps
 *    weighted sums: position and its second moments, normal, colour, and for
 *    view-dependent colour the normal equations of colour = c0 + a · dir.
 *    Views that saw the surface head-on and close count most.
 * 3. One Gaussian per voxel: at the mean position, flat along the mean normal,
 *    its extent along the surface from the spread of the points (PCA in the
 *    tangent plane, so edges and thin parts get long narrow splats), opacity
 *    from how well it was seen, colour from the weighted mean, and optionally
 *    degree-1 spherical harmonics fitted from the views (shine that changes
 *    with the angle).
 *
 * The spacing comes from a splat budget (`spacingForBudget`): a coarse pass
 * measures how much surface there is. Pure code: no three.js, no DOM.
 */
import { createCloud, shCoeffCount, subsetCloud, type SplatBounds, type SplatCloud } from './data'

/** One picture of the content, as the engine drew it. Rows top to bottom. */
export interface CaptureView {
  width: number
  height: number
  /** Display colour (sRGB, after tone mapping, no fog), RGBA 8 bit. Alpha is ignored. */
  color: ArrayLike<number>
  /** Linear depth in metres from the camera plane (along the view's -Z); 0 or non-finite = nothing there. */
  depth: ArrayLike<number>
  /** Optional view-space normals, 3 per pixel (x right, y up, z toward the camera). */
  normal?: ArrayLike<number>
  /** Camera to world (three.js `camera.matrixWorld.elements`, column-major). */
  cameraMatrix: ArrayLike<number>
  /** Inverse projection (three.js `camera.projectionMatrixInverse.elements`, column-major). */
  projectionInverse: ArrayLike<number>
}

export interface FuseOptions {
  /** Voxel size in metres: about the distance between neighbouring splats. */
  spacing: number
  /** Fit view-dependent colour (spherical harmonics degree 1). Default false. */
  viewDependent?: boolean
  /** Only points inside this box (world metres) count. */
  bounds?: SplatBounds
  /** Subtracted from every position of the result (the splat's own origin). Default [0,0,0]. */
  origin?: [number, number, number]
  /** At most this many splats (the least seen are dropped). */
  maxSplats?: number
  /** Called between views with 0..1. */
  onProgress?: (fraction: number) => void
}

export interface FuseStats {
  points: number
  voxels: number
  splats: number
  dropped: number
  spacing: number
}

// ------------------------------------------------------------------ small math

type V3 = [number, number, number]

function mulPoint(m: ArrayLike<number>, x: number, y: number, z: number, out: V3): V3 {
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!
  const iw = w !== 0 ? 1 / w : 1
  out[0] = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) * iw
  out[1] = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) * iw
  out[2] = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) * iw
  return out
}

/** Unprojection of one view: view-space point on the pixel's ray at linear depth `d`. */
interface Ray {
  /** Near point (view space) for ndc (x, y). */
  nx: number
  ny: number
  nz: number
  /** Far minus near. */
  dx: number
  dy: number
  dz: number
}

function rayFor(inv: ArrayLike<number>, ndcX: number, ndcY: number, near: V3, far: V3, out: Ray): Ray {
  mulPoint(inv, ndcX, ndcY, -1, near)
  mulPoint(inv, ndcX, ndcY, 1, far)
  out.nx = near[0]
  out.ny = near[1]
  out.nz = near[2]
  out.dx = far[0] - near[0]
  out.dy = far[1] - near[1]
  out.dz = far[2] - near[2]
  return out
}

/** View-space point at linear depth d (view z = -d) on the ray. */
function onRay(r: Ray, d: number, out: V3): V3 {
  const t = r.dz !== 0 ? (-d - r.nz) / r.dz : 0
  out[0] = r.nx + t * r.dx
  out[1] = r.ny + t * r.dy
  out[2] = -d
  return out
}

/** True for an orthographic projection (inverse projection keeps w = 1). */
export function isOrthographic(inv: ArrayLike<number>): boolean {
  return Math.abs(inv[11]!) < 1e-9 && Math.abs(inv[15]! - 1) < 1e-6
}

/** Eigen-decomposition of a symmetric 2x2 [[a, b], [b, c]]: values (big first) and the first vector. */
function eig2(a: number, b: number, c: number): { l1: number; l2: number; vx: number; vy: number } {
  const tr = a + c
  const det = a * c - b * b
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det))
  const l1 = tr / 2 + disc
  const l2 = tr / 2 - disc
  let vx: number, vy: number
  if (Math.abs(b) > 1e-12) {
    vx = l1 - c
    vy = b
  } else if (a >= c) {
    vx = 1
    vy = 0
  } else {
    vx = 0
    vy = 1
  }
  const len = Math.hypot(vx, vy) || 1
  return { l1: Math.max(0, l1), l2: Math.max(0, l2), vx: vx / len, vy: vy / len }
}

/** Quaternion (x, y, z, w) of the rotation whose columns are a, b, c (orthonormal, right-handed). */
export function quatFromBasis(a: V3, b: V3, c: V3): [number, number, number, number] {
  const m00 = a[0], m10 = a[1], m20 = a[2]
  const m01 = b[0], m11 = b[1], m21 = b[2]
  const m02 = c[0], m12 = c[1], m22 = c[2]
  const tr = m00 + m11 + m22
  let x: number, y: number, z: number, w: number
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1)
    w = 0.25 / s
    x = (m21 - m12) * s
    y = (m02 - m20) * s
    z = (m10 - m01) * s
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22)
    w = (m21 - m12) / s
    x = 0.25 * s
    y = (m01 + m10) / s
    z = (m02 + m20) / s
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22)
    w = (m02 - m20) / s
    x = (m01 + m10) / s
    y = 0.25 * s
    z = (m12 + m21) / s
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11)
    w = (m10 - m01) / s
    x = (m02 + m20) / s
    y = (m12 + m21) / s
    z = 0.25 * s
  }
  const len = Math.hypot(x, y, z, w) || 1
  return [x / len, y / len, z / len, w / len]
}

/** Solves the 4x4 system M x = b in place (Gaussian elimination with pivoting); false when singular. */
function solve4(m: Float64Array, b: Float64Array): boolean {
  for (let col = 0; col < 4; col++) {
    let pivot = col
    for (let r = col + 1; r < 4; r++) if (Math.abs(m[r * 4 + col]!) > Math.abs(m[pivot * 4 + col]!)) pivot = r
    if (Math.abs(m[pivot * 4 + col]!) < 1e-12) return false
    if (pivot !== col) {
      for (let k = 0; k < 4; k++) {
        const t = m[col * 4 + k]!
        m[col * 4 + k] = m[pivot * 4 + k]!
        m[pivot * 4 + k] = t
      }
      const t = b[col]!
      b[col] = b[pivot]!
      b[pivot] = t
    }
    for (let r = 0; r < 4; r++) {
      if (r === col) continue
      const f = m[r * 4 + col]! / m[col * 4 + col]!
      if (f === 0) continue
      for (let k = col; k < 4; k++) m[r * 4 + k] = m[r * 4 + k]! - f * m[col * 4 + k]!
      b[r] = b[r]! - f * b[col]!
    }
  }
  for (let r = 0; r < 4; r++) b[r] = b[r]! / m[r * 4 + r]!
  return true
}

// ------------------------------------------------------------------ points

/** One surface point seen in a view (reused object: copy what you keep). */
export interface SurfacePoint {
  x: number
  y: number
  z: number
  nx: number
  ny: number
  nz: number
  r: number
  g: number
  b: number
  /** Unit direction from the camera to the point. */
  vx: number
  vy: number
  vz: number
  /** Size of the pixel on the surface, metres. */
  footprint: number
  /** Cosine between the normal and the direction back to the camera (0..1). */
  facing: number
}

/** Size in metres of one pixel of `view` on a surface at linear depth `d` (at the view's centre). */
export function pixelFootprint(view: CaptureView, d: number): number {
  const near: V3 = [0, 0, 0], far: V3 = [0, 0, 0], a: V3 = [0, 0, 0], b: V3 = [0, 0, 0]
  const r1: Ray = { nx: 0, ny: 0, nz: 0, dx: 0, dy: 0, dz: 0 }
  const r2: Ray = { ...r1 }
  rayFor(view.projectionInverse, 0, 0, near, far, r1)
  rayFor(view.projectionInverse, 2 / view.width, 0, near, far, r2)
  onRay(r1, d, a)
  onRay(r2, d, b)
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}

/**
 * Calls `fn` for the covered pixels of a view as world-space surface points.
 * `stride` > 1 skips pixels (every stride-th in each direction).
 */
export function forEachViewPoint(view: CaptureView, fn: (p: SurfacePoint) => void, stride = 1): number {
  const { width: w, height: h, depth, color, normal, cameraMatrix: cam, projectionInverse: inv } = view
  const ortho = isOrthographic(inv)
  const near: V3 = [0, 0, 0], far: V3 = [0, 0, 0], tmp: V3 = [0, 0, 0], a: V3 = [0, 0, 0], b: V3 = [0, 0, 0]
  const ray: Ray = { nx: 0, ny: 0, nz: 0, dx: 0, dy: 0, dz: 0 }
  const rayB: Ray = { ...ray }
  // Camera position and axes in the world.
  const cx = cam[12]!, cy = cam[13]!, cz = cam[14]!
  const fx = -cam[8]!, fy = -cam[9]!, fz = -cam[10]!
  // Pixel footprint as a + b * depth (exact for both projections at the centre of the view).
  rayFor(inv, 0, 0, near, far, ray)
  rayFor(inv, 2 / w, 0, near, far, rayB)
  const f1 = Math.hypot(onRay(ray, 1, a)[0] - onRay(rayB, 1, b)[0], a[1] - b[1])
  const f2 = Math.hypot(onRay(ray, 2, a)[0] - onRay(rayB, 2, b)[0], a[1] - b[1])
  const slope = f2 - f1
  const base = f1 - slope
  const p: SurfacePoint = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, r: 0, g: 0, b: 0, vx: 0, vy: 0, vz: 0, footprint: 0, facing: 0 }
  // Precompute the rays of one row (x) and reuse them by row (y): the ray's x terms depend on x only and its
  // y terms on y only for both projections (inverse projection is affine in ndc x, y at fixed ndc z).
  const view3 = (px: number, py: number, d: number, out: V3): V3 => {
    rayFor(inv, ((px + 0.5) / w) * 2 - 1, 1 - ((py + 0.5) / h) * 2, near, far, ray)
    return onRay(ray, d, out)
  }
  const toWorld = (v: V3, out: V3): V3 => mulPoint(cam, v[0], v[1], v[2], out)
  let count = 0
  const world: V3 = [0, 0, 0]
  const nb: V3 = [0, 0, 0]
  const nbW: V3 = [0, 0, 0]
  const depthAt = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return 0
    const d = depth[y * w + x]!
    return d > 0 && Number.isFinite(d) ? d : 0
  }
  for (let y = 0; y < h; y += stride) {
    for (let x = 0; x < w; x += stride) {
      const i = y * w + x
      const d = depth[i]!
      if (!(d > 0) || !Number.isFinite(d)) continue
      toWorld(view3(x, y, d, tmp), world)
      p.x = world[0]
      p.y = world[1]
      p.z = world[2]
      // Direction from the camera to the point.
      if (ortho) {
        p.vx = fx; p.vy = fy; p.vz = fz
      } else {
        const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz
        const len = Math.hypot(dx, dy, dz) || 1
        p.vx = dx / len; p.vy = dy / len; p.vz = dz / len
      }
      // Normal: given (view space), or from neighbouring depths (the closer neighbour on each axis).
      let nx = 0, ny = 0, nz = 0
      if (normal) {
        const vx = normal[i * 3]!, vy = normal[i * 3 + 1]!, vz = normal[i * 3 + 2]!
        nx = cam[0]! * vx + cam[4]! * vy + cam[8]! * vz
        ny = cam[1]! * vx + cam[5]! * vy + cam[9]! * vz
        nz = cam[2]! * vx + cam[6]! * vy + cam[10]! * vz
      } else {
        const dr = depthAt(x + 1, y), dl = depthAt(x - 1, y), du = depthAt(x, y - 1), dd = depthAt(x, y + 1)
        const useR = dr > 0 && (dl <= 0 || Math.abs(dr - d) <= Math.abs(dl - d))
        const useD = dd > 0 && (du <= 0 || Math.abs(dd - d) <= Math.abs(du - d))
        const hx = useR ? dr : dl, hy = useD ? dd : du
        const maxJump = Math.max(0.05, d * 0.05)
        if (hx > 0 && hy > 0 && Math.abs(hx - d) < maxJump && Math.abs(hy - d) < maxJump) {
          const ex = useR ? 1 : -1, ey = useD ? 1 : -1
          toWorld(view3(x + ex, y, hx, nb), a)
          toWorld(view3(x, y + ey, hy, nb), nbW)
          const ax = (a[0] - p.x) * ex, ay = (a[1] - p.y) * ex, az = (a[2] - p.z) * ex
          const bx = (nbW[0] - p.x) * ey, by = (nbW[1] - p.y) * ey, bz = (nbW[2] - p.z) * ey
          // Screen x right, y down: right × down points away from the camera; flip below.
          nx = ay * bz - az * by
          ny = az * bx - ax * bz
          nz = ax * by - ay * bx
        } else {
          nx = -p.vx; ny = -p.vy; nz = -p.vz
        }
      }
      let nl = Math.hypot(nx, ny, nz) || 1
      nx /= nl; ny /= nl; nz /= nl
      // Face the camera.
      let facing = -(nx * p.vx + ny * p.vy + nz * p.vz)
      if (facing < 0) {
        nx = -nx; ny = -ny; nz = -nz
        facing = -facing
      }
      nl = 1
      p.nx = nx; p.ny = ny; p.nz = nz
      p.facing = facing
      p.footprint = Math.max(1e-6, base + slope * d) * stride
      p.r = color[i * 4]! / 255
      p.g = color[i * 4 + 1]! / 255
      p.b = color[i * 4 + 2]! / 255
      fn(p)
      count++
    }
  }
  return count
}

// ------------------------------------------------------------------ voxels

/** Per voxel: weight, count, position sums (3), second moments (6), normal (3), colour (3) = 17. */
const BASE = 17
/** View-dependent colour: direction sums (3), direction second moments (6), direction × colour (9) = 18. */
const SHX = 18

class VoxelGrid {
  readonly index = new Map<number, number>()
  data: Float32Array
  /** Voxel integer coordinates, 3 per voxel. */
  cells: Int32Array
  size = 0
  readonly stride: number

  constructor(readonly spacing: number, readonly sh: boolean, readonly origin: V3, readonly dims: V3, initial = 4096) {
    this.stride = BASE + (sh ? SHX : 0)
    this.data = new Float32Array(initial * this.stride)
    this.cells = new Int32Array(initial * 3)
  }

  slot(ix: number, iy: number, iz: number): number {
    const key = (ix * this.dims[1] + iy) * this.dims[2] + iz
    let s = this.index.get(key)
    if (s === undefined) {
      if (this.size >= 12_000_000) throw new Error('Too many splats for one file: choose a lower quality or a smaller part of the scene.')
      s = this.size++
      if (s * this.stride >= this.data.length) {
        const grown = new Float32Array(this.data.length * 2)
        grown.set(this.data)
        this.data = grown
        const cells = new Int32Array(this.cells.length * 2)
        cells.set(this.cells)
        this.cells = cells
      }
      this.cells[s * 3] = ix
      this.cells[s * 3 + 1] = iy
      this.cells[s * 3 + 2] = iz
      this.index.set(key, s)
    }
    return s
  }

  add(p: SurfacePoint, weight: number): void {
    const s = this.spacing
    const ix = Math.floor((p.x - this.origin[0]) / s), iy = Math.floor((p.y - this.origin[1]) / s), iz = Math.floor((p.z - this.origin[2]) / s)
    if (ix < 0 || iy < 0 || iz < 0 || ix >= this.dims[0] || iy >= this.dims[1] || iz >= this.dims[2]) return
    const o = this.slot(ix, iy, iz) * this.stride
    const d = this.data
    // Positions relative to the voxel's corner keep float32 sums precise.
    const lx = p.x - this.origin[0] - ix * s, ly = p.y - this.origin[1] - iy * s, lz = p.z - this.origin[2] - iz * s
    d[o] = d[o]! + weight
    d[o + 1] = d[o + 1]! + 1
    d[o + 2] = d[o + 2]! + weight * lx
    d[o + 3] = d[o + 3]! + weight * ly
    d[o + 4] = d[o + 4]! + weight * lz
    d[o + 5] = d[o + 5]! + weight * lx * lx
    d[o + 6] = d[o + 6]! + weight * lx * ly
    d[o + 7] = d[o + 7]! + weight * lx * lz
    d[o + 8] = d[o + 8]! + weight * ly * ly
    d[o + 9] = d[o + 9]! + weight * ly * lz
    d[o + 10] = d[o + 10]! + weight * lz * lz
    d[o + 11] = d[o + 11]! + weight * p.nx
    d[o + 12] = d[o + 12]! + weight * p.ny
    d[o + 13] = d[o + 13]! + weight * p.nz
    d[o + 14] = d[o + 14]! + weight * p.r
    d[o + 15] = d[o + 15]! + weight * p.g
    d[o + 16] = d[o + 16]! + weight * p.b
    if (this.sh) {
      const q = o + BASE
      const vx = p.vx, vy = p.vy, vz = p.vz
      d[q] = d[q]! + weight * vx
      d[q + 1] = d[q + 1]! + weight * vy
      d[q + 2] = d[q + 2]! + weight * vz
      d[q + 3] = d[q + 3]! + weight * vx * vx
      d[q + 4] = d[q + 4]! + weight * vx * vy
      d[q + 5] = d[q + 5]! + weight * vx * vz
      d[q + 6] = d[q + 6]! + weight * vy * vy
      d[q + 7] = d[q + 7]! + weight * vy * vz
      d[q + 8] = d[q + 8]! + weight * vz * vz
      d[q + 9] = d[q + 9]! + weight * vx * p.r
      d[q + 10] = d[q + 10]! + weight * vx * p.g
      d[q + 11] = d[q + 11]! + weight * vx * p.b
      d[q + 12] = d[q + 12]! + weight * vy * p.r
      d[q + 13] = d[q + 13]! + weight * vy * p.g
      d[q + 14] = d[q + 14]! + weight * vy * p.b
      d[q + 15] = d[q + 15]! + weight * vz * p.r
      d[q + 16] = d[q + 16]! + weight * vz * p.g
      d[q + 17] = d[q + 17]! + weight * vz * p.b
    }
  }
}

/** How much a point counts: seen head-on and with pixels smaller than the spacing count most. */
export function pointWeight(facing: number, footprint: number, spacing: number): number {
  const f = footprint / spacing
  return Math.max(0.05, facing) / (1 + f * f)
}

/** Degree-1 spherical-harmonic constant. */
export const SH_C1 = 0.4886025119029199

/** Box of everything the views see (centres of covered pixels), sampled. */
export function viewsBounds(views: CaptureView[], stride = 8): SplatBounds | null {
  const min: V3 = [Infinity, Infinity, Infinity]
  const max: V3 = [-Infinity, -Infinity, -Infinity]
  let any = false
  for (const v of views) {
    forEachViewPoint(v, (p) => {
      any = true
      if (p.x < min[0]) min[0] = p.x
      if (p.y < min[1]) min[1] = p.y
      if (p.z < min[2]) min[2] = p.z
      if (p.x > max[0]) max[0] = p.x
      if (p.y > max[1]) max[1] = p.y
      if (p.z > max[2]) max[2] = p.z
    }, stride)
  }
  return any ? { min, max } : null
}

function gridFor(bounds: SplatBounds, spacing: number): { origin: V3; dims: V3 } {
  const pad = spacing
  const origin: V3 = [bounds.min[0] - pad, bounds.min[1] - pad, bounds.min[2] - pad]
  const dims: V3 = [0, 1, 2].map((a) => Math.max(1, Math.ceil((bounds.max[a]! - bounds.min[a]! + 2 * pad) / spacing) + 1)) as V3
  return { origin, dims }
}

/**
 * The spacing that gives about `budget` splats: counts the voxels a coarse
 * pass fills (surface area) and scales, since a surface fills voxels in
 * proportion to 1 / spacing².
 */
export function spacingForBudget(views: CaptureView[], budget: number, bounds?: SplatBounds): number {
  const box = bounds ?? viewsBounds(views)
  if (!box) return 0.1
  const extent = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2], 1e-3)
  // A sample of the points (at most about 3 million), then a few rounds of counting filled voxels.
  const total = views.reduce((n, v) => n + v.width * v.height, 0)
  const stride = Math.max(1, Math.round(Math.sqrt(total / 3e6)))
  const pts: number[] = []
  for (const v of views) {
    forEachViewPoint(v, (p) => {
      if (p.x < box.min[0] || p.y < box.min[1] || p.z < box.min[2] || p.x > box.max[0] || p.y > box.max[1] || p.z > box.max[2]) return
      pts.push(p.x, p.y, p.z)
    }, stride)
  }
  if (!pts.length) return extent / 100
  // Never finer than a pixel of the views (at their centres): voxels would be seen by one pixel each.
  const fps = views.map((v) => { const d = v.depth[Math.floor(v.height / 2) * v.width + Math.floor(v.width / 2)]!; return d > 0 ? pixelFootprint(v, d) : Infinity }).filter(Number.isFinite).sort((a, b) => a - b)
  const floor = fps.length ? fps[Math.floor(fps.length / 2)]! : extent / 20000
  let s = extent / 100
  for (let round = 0; round < 4; round++) {
    const { origin, dims } = gridFor(box, s)
    const seen = new Map<number, number>()
    for (let i = 0; i < pts.length; i += 3) {
      const key = (Math.floor((pts[i]! - origin[0]) / s) * dims[1] + Math.floor((pts[i + 1]! - origin[1]) / s)) * dims[2] + Math.floor((pts[i + 2]! - origin[2]) / s)
      seen.set(key, (seen.get(key) ?? 0) + 1)
    }
    // Every voxel a sampled point falls in (the fusion keeps those seen twice, from all the points).
    const n = seen.size
    const next = Math.max(floor, extent / 20000, s * Math.sqrt(Math.max(1, n) / Math.max(1, budget)))
    if (Math.abs(next - s) / s < 0.03) return next
    s = next
  }
  return s
}

/**
 * Fuses the views into a splat cloud. Positions are world metres minus `origin`.
 */
export function fuseViews(views: CaptureView[], options: FuseOptions): { cloud: SplatCloud; stats: FuseStats } {
  const s = options.spacing
  if (!(s > 0)) throw new Error('The spacing must be more than 0.')
  const box = options.bounds ?? viewsBounds(views)
  const empty = { cloud: createCloud(0), stats: { points: 0, voxels: 0, splats: 0, dropped: 0, spacing: s } }
  if (!box) return empty
  const { origin, dims } = gridFor(box, s)
  const sh = !!options.viewDependent
  const grid = new VoxelGrid(s, sh, origin, dims)
  let points = 0
  for (let k = 0; k < views.length; k++) {
    const v = views[k]!
    // Skip pixels when they are much finer than the spacing (median footprint at the view's centre).
    const centre = v.depth[Math.floor(v.height / 2) * v.width + Math.floor(v.width / 2)]!
    let stride = 1
    if (centre > 0) stride = Math.max(1, Math.min(4, Math.floor(s / (2.5 * Math.max(pixelFootprint(v, centre), 1e-6)))))
    points += forEachViewPoint(v, (p) => {
      if (p.x < box.min[0] || p.y < box.min[1] || p.z < box.min[2] || p.x > box.max[0] || p.y > box.max[1] || p.z > box.max[2]) return
      grid.add(p, pointWeight(p.facing, p.footprint, s))
    }, stride)
    options.onProgress?.((k + 1) / (views.length + 1))
  }
  const result = emitSplats(grid, options.origin ?? [0, 0, 0], options.maxSplats)
  options.onProgress?.(1)
  return { cloud: result.cloud, stats: { points, voxels: grid.size, splats: result.cloud.count, dropped: result.dropped, spacing: s } }
}

function emitSplats(grid: VoxelGrid, shift: V3, maxSplats?: number): { cloud: SplatCloud; dropped: number } {
  const s = grid.spacing
  const d = grid.data
  const st = grid.stride
  // Voxels seen by too little are noise at silhouettes: need some weight and two samples.
  const keep: number[] = []
  for (let v = 0; v < grid.size; v++) if (d[v * st + 1]! >= 2 && d[v * st]! > 0.02) keep.push(v)
  let dropped = grid.size - keep.length
  if (maxSplats !== undefined && keep.length > maxSplats) {
    keep.sort((a, b) => d[b * st]! - d[a * st]!)
    dropped += keep.length - maxSplats
    keep.length = maxSplats
  }
  const cloud = createCloud(keep.length, grid.sh ? 1 : 0)
  const nsh = shCoeffCount(1)
  const M = new Float64Array(16)
  const B = new Float64Array(4)
  for (let j = 0; j < keep.length; j++) {
    const v = keep[j]!
    const o = v * st
    const w = d[o]!
    const n = d[o + 1]!
    const mx = d[o + 2]! / w, my = d[o + 3]! / w, mz = d[o + 4]! / w
    const cxx = Math.max(0, d[o + 5]! / w - mx * mx), cxy = d[o + 6]! / w - mx * my, cxz = d[o + 7]! / w - mx * mz
    const cyy = Math.max(0, d[o + 8]! / w - my * my), cyz = d[o + 9]! / w - my * mz, czz = Math.max(0, d[o + 10]! / w - mz * mz)
    let nx = d[o + 11]!, ny = d[o + 12]!, nz = d[o + 13]!
    const nlen = Math.hypot(nx, ny, nz)
    // Normals that disagree (a corner, a thin twig seen from both sides) average short: rounder splats there.
    const agreement = nlen / w
    if (nlen > 1e-9) { nx /= nlen; ny /= nlen; nz /= nlen } else { nx = 0; ny = 1; nz = 0 }
    // Tangent basis.
    let ux: number, uy: number, uz: number
    if (Math.abs(nx) < 0.9) { ux = 0; uy = nz; uz = -ny } else { ux = -nz; uy = 0; uz = nx }
    let ul = Math.hypot(ux, uy, uz) || 1
    ux /= ul; uy /= ul; uz /= ul
    const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux
    // Covariance in the tangent plane.
    const cuu = ux * (cxx * ux + cxy * uy + cxz * uz) + uy * (cxy * ux + cyy * uy + cyz * uz) + uz * (cxz * ux + cyz * uy + czz * uz)
    const cuv = ux * (cxx * vx + cxy * vy + cxz * vz) + uy * (cxy * vx + cyy * vy + cyz * vz) + uz * (cxz * vx + cyz * vy + czz * vz)
    const cvv = vx * (cxx * vx + cxy * vy + cxz * vz) + vy * (cxy * vx + cyy * vy + cyz * vz) + vz * (cxz * vx + cyz * vy + czz * vz)
    const cnn = nx * (cxx * nx + cxy * ny + cxz * nz) + ny * (cxy * nx + cyy * ny + cyz * nz) + nz * (cxz * nx + cyz * ny + czz * nz)
    const e = eig2(cuu, cuv, cvv)
    // Main tangent axis.
    const ax: V3 = [ux * e.vx + vx * e.vy, uy * e.vx + vy * e.vy, uz * e.vx + vz * e.vy]
    ul = Math.hypot(...ax) || 1
    ax[0] /= ul; ax[1] /= ul; ax[2] /= ul
    const n3: V3 = [nx, ny, nz]
    const bx: V3 = [n3[1] * ax[2] - n3[2] * ax[1], n3[2] * ax[0] - n3[0] * ax[2], n3[0] * ax[1] - n3[1] * ax[0]]
    // Extents: a filled voxel (std 0.29 s) gets about 0.55 s, so neighbours overlap into one surface;
    // a line of points (an edge, a twig) stays narrow across it.
    const k = 1.9
    const s1 = Math.min(0.9 * s, Math.max(0.22 * s, k * Math.sqrt(e.l1)))
    const s2 = Math.min(0.9 * s, Math.max(0.18 * s, k * Math.sqrt(e.l2)))
    const thick = Math.min(s2, 0.35 * s, Math.max(0.1 * s, Math.sqrt(Math.max(0, cnn)) * 1.2, (1 - Math.min(1, agreement)) * 0.5 * s))
    const q = quatFromBasis(ax, bx, n3)
    const i3 = j * 3
    cloud.positions[i3] = grid.origin[0] + grid.cells[v * 3]! * s + mx - shift[0]
    cloud.positions[i3 + 1] = grid.origin[1] + grid.cells[v * 3 + 1]! * s + my - shift[1]
    cloud.positions[i3 + 2] = grid.origin[2] + grid.cells[v * 3 + 2]! * s + mz - shift[2]
    cloud.scales[i3] = s1
    cloud.scales[i3 + 1] = s2
    cloud.scales[i3 + 2] = thick
    cloud.rotations.set(q, j * 4)
    // Seen in few samples (an edge in one view): a little see-through.
    cloud.opacities[j] = Math.min(0.97, 0.55 + 0.14 * n)
    let r = d[o + 14]! / w, g = d[o + 15]! / w, b = d[o + 16]! / w
    if (grid.sh && cloud.sh) {
      const q0 = o + BASE
      // Normal equations of colour = c0 + a · dir, with a ridge on a (few or alike views: no shine).
      const sx = d[q0]!, sy = d[q0 + 1]!, sz = d[q0 + 2]!
      const lam = 0.25 * w
      M.set([w, sx, sy, sz, sx, d[q0 + 3]! + lam, d[q0 + 4]!, d[q0 + 5]!, sy, d[q0 + 4]!, d[q0 + 6]! + lam, d[q0 + 7]!, sz, d[q0 + 5]!, d[q0 + 7]!, d[q0 + 8]! + lam])
      const base = [d[o + 14]!, d[o + 15]!, d[o + 16]!]
      const coef = new Float64Array(9)
      const c0 = [r, g, b]
      for (let c = 0; c < 3; c++) {
        B[0] = base[c]!
        B[1] = d[q0 + 9 + c]!
        B[2] = d[q0 + 12 + c]!
        B[3] = d[q0 + 15 + c]!
        const m = new Float64Array(M)
        if (solve4(m, B)) {
          c0[c] = B[0]!
          coef[c] = B[1]!
          coef[3 + c] = B[2]!
          coef[6 + c] = B[3]!
        }
      }
      // Keep the shine modest: it can only add what views agreed on.
      for (let t = 0; t < 9; t++) coef[t] = Math.max(-0.35, Math.min(0.35, coef[t]!))
      r = c0[0]!; g = c0[1]!; b = c0[2]!
      // colour = c0 + ax*vx + ay*vy + az*vz = c0 + C1 * (-y f1 + z f2 - x f3)  =>  f1 = -ay/C1, f2 = az/C1, f3 = -ax/C1
      const out = cloud.sh.coeffs
      const base3 = j * nsh * 3
      for (let c = 0; c < 3; c++) {
        out[base3 + 0 * 3 + c] = -coef[3 + c]! / SH_C1
        out[base3 + 1 * 3 + c] = coef[6 + c]! / SH_C1
        out[base3 + 2 * 3 + c] = -coef[c]! / SH_C1
      }
    }
    cloud.colors[i3] = Math.min(1, Math.max(0, r))
    cloud.colors[i3 + 1] = Math.min(1, Math.max(0, g))
    cloud.colors[i3 + 2] = Math.min(1, Math.max(0, b))
  }
  return { cloud, dropped }
}

/** Colour of splat `i` seen along unit direction `dir` (camera to splat), as a degree-1 renderer shows it. */
export function splatColorFrom(cloud: SplatCloud, i: number, dir: [number, number, number]): [number, number, number] {
  const out: [number, number, number] = [cloud.colors[i * 3]!, cloud.colors[i * 3 + 1]!, cloud.colors[i * 3 + 2]!]
  if (cloud.sh) {
    const n = shCoeffCount(cloud.sh.degree)
    const f = cloud.sh.coeffs
    const o = i * n * 3
    for (let c = 0; c < 3; c++) out[c] = out[c]! + SH_C1 * (-dir[1] * f[o + c]! + dir[2] * f[o + 3 + c]! - dir[0] * f[o + 6 + c]!)
  }
  return out
}

// ------------------------------------------------------------------ budgets

export type SplatQuality = 'quick' | 'good' | 'best'

/** Splats per quality, and the capture size per view. */
export const SPLAT_QUALITY: Record<SplatQuality, { budget: number; viewSize: number; viewDependent: boolean; label: string }> = {
  quick: { budget: 120_000, viewSize: 1024, viewDependent: false, label: 'Quick' },
  good: { budget: 400_000, viewSize: 1536, viewDependent: true, label: 'Good' },
  best: { budget: 1_000_000, viewSize: 2048, viewDependent: true, label: 'Best' },
}

/** Rough file size of `count` splats as SPZ (about 13 bytes, plus 9 with degree-1 shine) and as PLY. */
export function estimateBytes(count: number, viewDependent: boolean): { spz: number; ply: number } {
  return { spz: Math.round(count * (13 + (viewDependent ? 9 : 0)) * 0.9), ply: count * (62 + (viewDependent ? 36 : 0)) * 4 / 4 }
}

// ------------------------------------------------------------------ after training

export interface PruneStats {
  before: number
  kept: number
  /** Far from every surface the content has (floaters, smears outside a room). */
  offSurface: number
  /** Nearly invisible. */
  faint: number
  /** Long thin needles (the spikes trainers grow at the edge of what was seen). */
  needles: number
  /** Kept, but made no bigger than the content's detail allows. */
  clamped: number
}

/**
 * Cleans a trained splat with what only content made in Foliage has: the true
 * surfaces (the direct result). Trainers grow floaters where pictures show
 * sky or nothing, and long needles at the edge of what was seen; here every
 * splat must lie within two spacings of a surface, be visible, and not be a
 * needle, and none may grow beyond a few spacings.
 */
export function pruneToSurface(trained: SplatCloud, direct: SplatCloud, spacing: number): { cloud: SplatCloud; stats: PruneStats } {
  const cell = spacing * 2
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`
  const occupied = new Set<string>()
  for (let i = 0; i < direct.count; i++) occupied.add(key(direct.positions[i * 3]!, direct.positions[i * 3 + 1]!, direct.positions[i * 3 + 2]!))
  const near = (x: number, y: number, z: number) => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell)
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) if (occupied.has(`${cx + dx},${cy + dy},${cz + dz}`)) return true
    return false
  }
  const stats: PruneStats = { before: trained.count, kept: 0, offSurface: 0, faint: 0, needles: 0, clamped: 0 }
  const keep: number[] = []
  const maxScale = spacing * 3
  for (let i = 0; i < trained.count; i++) {
    const x = trained.positions[i * 3]!, y = trained.positions[i * 3 + 1]!, z = trained.positions[i * 3 + 2]!
    if (!near(x, y, z)) { stats.offSurface++; continue }
    if (trained.opacities[i]! < 0.02) { stats.faint++; continue }
    const s = [trained.scales[i * 3]!, trained.scales[i * 3 + 1]!, trained.scales[i * 3 + 2]!].sort((a, b) => b - a)
    if (s[0]! > 8 * Math.max(s[1]!, spacing * 0.1) && s[0]! > spacing) { stats.needles++; continue }
    keep.push(i)
  }
  const cloud = subsetCloud(trained, keep)
  for (let i = 0; i < cloud.count * 3; i++) {
    if (cloud.scales[i]! > maxScale) {
      cloud.scales[i] = maxScale
      stats.clamped++
    }
  }
  stats.kept = cloud.count
  return { cloud, stats }
}
