/**
 * A small software splat renderer: front-to-back alpha blending of projected
 * 3D Gaussians (EWA splatting, the 3DGS image formation without the GPU).
 * Slow but exact enough to judge results in tests and verification scripts
 * (image differences against the source), and usable where no GPU is at
 * hand. The editor and games draw splats with the real renderer
 * (src/runtime/render/splats).
 */
import { shCoeffCount, type SplatCloud } from './data'
import { SH_C1 } from './from-mesh'

export interface CpuCamera {
  position: [number, number, number]
  target: [number, number, number]
  /** Vertical field of view, degrees. */
  fov: number
  width: number
  height: number
}

export interface CpuRender {
  width: number
  height: number
  /** RGBA 8 bit, rows top to bottom, over `background`. */
  rgba: Uint8ClampedArray
  /** Accumulated opacity 0..1 per pixel. */
  alpha: Float32Array
}

type V3 = [number, number, number]

function sub(a: V3, b: V3): V3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
function norm(a: V3): V3 { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
function cross(a: V3, b: V3): V3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
function dot(a: V3, b: V3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }

/** Camera basis: right, up, forward (unit). */
export function cameraBasis(cam: CpuCamera): { right: V3; up: V3; forward: V3 } {
  const forward = norm(sub(cam.target, cam.position))
  let right = cross(forward, [0, 1, 0])
  if (Math.hypot(...right) < 1e-6) right = cross(forward, [0, 0, -1])
  right = norm(right)
  const up = cross(right, forward)
  return { right, up, forward }
}

/** Renders the cloud (positions in world metres) as seen by `cam`. */
export function renderCloudCpu(cloud: SplatCloud, cam: CpuCamera, background: V3 = [0, 0, 0]): CpuRender {
  const { width: W, height: H } = cam
  const { right, up, forward } = cameraBasis(cam)
  const f = H / 2 / Math.tan((cam.fov * Math.PI) / 360)
  const n = cloud.count
  const order: number[] = []
  const depth = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const p: V3 = [cloud.positions[i * 3]!, cloud.positions[i * 3 + 1]!, cloud.positions[i * 3 + 2]!]
    const z = dot(sub(p, cam.position), forward)
    depth[i] = z
    if (z > 0.01) order.push(i)
  }
  order.sort((a, b) => depth[a]! - depth[b]!)
  const color = new Float32Array(W * H * 3)
  const T = new Float32Array(W * H).fill(1)
  const nsh = cloud.sh ? shCoeffCount(cloud.sh.degree) : 0
  for (const i of order) {
    const p: V3 = [cloud.positions[i * 3]!, cloud.positions[i * 3 + 1]!, cloud.positions[i * 3 + 2]!]
    const rel = sub(p, cam.position)
    const vx = dot(rel, right), vy = dot(rel, up), vz = depth[i]!
    const sx = W / 2 + (f * vx) / vz
    const sy = H / 2 - (f * vy) / vz
    // World covariance R S S R^T.
    const [qx, qy, qz, qw] = [cloud.rotations[i * 4]!, cloud.rotations[i * 4 + 1]!, cloud.rotations[i * 4 + 2]!, cloud.rotations[i * 4 + 3]!]
    const R = [
      1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qw * qz), 2 * (qx * qz + qw * qy),
      2 * (qx * qy + qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qw * qx),
      2 * (qx * qz - qw * qy), 2 * (qy * qz + qw * qx), 1 - 2 * (qx * qx + qy * qy),
    ]
    const s = [cloud.scales[i * 3]!, cloud.scales[i * 3 + 1]!, cloud.scales[i * 3 + 2]!]
    const M = [0, 1, 2].map((r) => [0, 1, 2].map((c) => R[r * 3 + c]! * s[c]!))
    const Sw = [0, 1, 2].map((r) => [0, 1, 2].map((c) => M[r]![0]! * M[c]![0]! + M[r]![1]! * M[c]![1]! + M[r]![2]! * M[c]![2]!))
    // To camera space (rows: right, up, forward).
    const B = [right, up, forward]
    const Sc = [0, 1, 2].map((r) => [0, 1, 2].map((c) => {
      let acc = 0
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) acc += B[r]![a]! * Sw[a]![b]! * B[c]![b]!
      return acc
    }))
    // Jacobian of the projection (screen y down).
    const J = [[f / vz, 0, (-f * vx) / (vz * vz)], [0, -f / vz, (f * vy) / (vz * vz)]]
    const S2 = [0, 1].map((r) => [0, 1].map((c) => {
      let acc = 0
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) acc += J[r]![a]! * Sc[a]![b]! * J[c]![b]!
      return acc
    }))
    const a = S2[0]![0]! + 0.3, b = S2[0]![1]!, c = S2[1]![1]! + 0.3
    const det = a * c - b * b
    if (det <= 0) continue
    const ia = c / det, ib = -b / det, ic = a / det
    const rad = 3 * Math.sqrt(Math.max(a, c))
    const x0 = Math.max(0, Math.floor(sx - rad)), x1 = Math.min(W - 1, Math.ceil(sx + rad))
    const y0 = Math.max(0, Math.floor(sy - rad)), y1 = Math.min(H - 1, Math.ceil(sy + rad))
    if (x0 > x1 || y0 > y1) continue
    let r = cloud.colors[i * 3]!, g = cloud.colors[i * 3 + 1]!, bl = cloud.colors[i * 3 + 2]!
    if (cloud.sh && nsh > 0) {
      const dir = norm(rel)
      const o = i * nsh * 3, cf = cloud.sh.coeffs
      r += SH_C1 * (-dir[1] * cf[o]! + dir[2] * cf[o + 3]! - dir[0] * cf[o + 6]!)
      g += SH_C1 * (-dir[1] * cf[o + 1]! + dir[2] * cf[o + 4]! - dir[0] * cf[o + 7]!)
      bl += SH_C1 * (-dir[1] * cf[o + 2]! + dir[2] * cf[o + 5]! - dir[0] * cf[o + 8]!)
    }
    const op = cloud.opacities[i]!
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const k = y * W + x
        const t = T[k]!
        if (t < 0.004) continue
        const dx = x + 0.5 - sx, dy = y + 0.5 - sy
        const power = -0.5 * (ia * dx * dx + 2 * ib * dx * dy + ic * dy * dy)
        if (power > 0) continue
        const alpha = Math.min(0.99, op * Math.exp(power))
        if (alpha < 1 / 255) continue
        color[k * 3] = color[k * 3]! + r * alpha * t
        color[k * 3 + 1] = color[k * 3 + 1]! + g * alpha * t
        color[k * 3 + 2] = color[k * 3 + 2]! + bl * alpha * t
        T[k] = t * (1 - alpha)
      }
    }
  }
  const rgba = new Uint8ClampedArray(W * H * 4)
  const alpha = new Float32Array(W * H)
  for (let k = 0; k < W * H; k++) {
    const t = T[k]!
    alpha[k] = 1 - t
    rgba[k * 4] = (color[k * 3]! + background[0] * t) * 255
    rgba[k * 4 + 1] = (color[k * 3 + 1]! + background[1] * t) * 255
    rgba[k * 4 + 2] = (color[k * 3 + 2]! + background[2] * t) * 255
    rgba[k * 4 + 3] = 255
  }
  return { width: W, height: H, rgba, alpha }
}

/**
 * How far apart two pictures are: mean absolute difference per channel (0..1)
 * and PSNR in dB, over pixels `mask` keeps (default all).
 */
export function imageDifference(a: ArrayLike<number>, b: ArrayLike<number>, pixels: number, mask?: (i: number) => boolean): { mae: number; psnr: number; pixels: number } {
  let sum = 0, sq = 0, n = 0
  for (let i = 0; i < pixels; i++) {
    if (mask && !mask(i)) continue
    for (let c = 0; c < 3; c++) {
      const d = (a[i * 4 + c]! - b[i * 4 + c]!) / 255
      sum += Math.abs(d)
      sq += d * d
    }
    n++
  }
  if (!n) return { mae: 0, psnr: Infinity, pixels: 0 }
  const mse = sq / (n * 3)
  return { mae: sum / (n * 3), psnr: mse > 0 ? 10 * Math.log10(1 / mse) : Infinity, pixels: n }
}
