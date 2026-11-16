/**
 * Light for meshes standing in a splat: probes of the light around a point,
 * taken from the splat's own colours (its lighting is baked into them).
 *
 * Probes sit on a grid over the capture at standing heights. From each, rays
 * go out in 64 directions through the coarse opacity field; the first solid
 * voxel a ray meets gives the colour seen that way (its opacity-weighted
 * splat colour, made linear); a ray that meets nothing sees the background
 * (the sky blobs, or the capture's average). The colours are projected onto
 * spherical harmonics (9 coefficients per channel, three.js's order and
 * normalisation: radiance, which `LightProbe` turns into irradiance), so a
 * white mesh under a probe looks as bright as the splat's surfaces around it.
 * The dominant light (where most light comes from, its colour) is read from
 * the first band.
 */
import type { FloorInfo } from './floor'
import { srgbToLinear } from './gauss'
import type { VoxelGrid } from './voxelize'

export interface ProbeGrid {
  /** World (framed) position of probe (0, 0, 0). */
  origin: [number, number, number]
  /** Distance between probes per axis (m). */
  spacing: [number, number, number]
  /** Probes per axis. */
  counts: [number, number, number]
  /** 27 floats per probe (9 RGB coefficients), x-fastest. */
  sh: Float32Array
}

/** Unit directions on a sphere (Fibonacci). */
export function sphereDirections(n: number): Float32Array {
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n
    const r = Math.sqrt(1 - y * y)
    const t = i * Math.PI * (3 - Math.sqrt(5))
    out[i * 3] = Math.cos(t) * r
    out[i * 3 + 1] = y
    out[i * 3 + 2] = Math.sin(t) * r
  }
  return out
}

/** three.js SphericalHarmonics3 basis at unit direction (x, y, z) into b[9]. */
export function shBasis(x: number, y: number, z: number, b: Float64Array | number[]): void {
  b[0] = 0.282095
  b[1] = 0.488603 * y
  b[2] = 0.488603 * z
  b[3] = 0.488603 * x
  b[4] = 1.092548 * x * y
  b[5] = 1.092548 * y * z
  b[6] = 0.315392 * (3 * z * z - 1)
  b[7] = 1.092548 * x * z
  b[8] = 0.546274 * (x * x - y * y)
}

/** Radiance an SH (27 floats at `o`) gives toward direction d (rgb into out). */
export function shEval(sh: ArrayLike<number>, o: number, x: number, y: number, z: number, out: number[]): void {
  const b = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  shBasis(x, y, z, b)
  for (let c = 0; c < 3; c++) {
    let s = 0
    for (let k = 0; k < 9; k++) s += sh[o + k * 3 + c]! * b[k]!
    out[c] = s
  }
}

/**
 * The strongest light of an SH (27 floats): unit direction it comes FROM
 * (toward the light), its colour (linear) and how directional it is
 * (0 even light all around .. 1 one bright side).
 */
export function dominantLight(sh: ArrayLike<number>, o = 0): { direction: [number, number, number]; color: [number, number, number]; directional: number } {
  // Luminance-weighted first band: y, z, x order.
  const lum = (k: number) => 0.2126 * sh[o + k * 3]! + 0.7152 * sh[o + k * 3 + 1]! + 0.0722 * sh[o + k * 3 + 2]!
  let x = lum(3), y = lum(1), z = lum(2)
  const l = Math.hypot(x, y, z)
  const l0 = Math.max(1e-6, lum(0))
  if (l < 1e-9) return { direction: [0, 1, 0], color: [0, 0, 0], directional: 0 }
  x /= l
  y /= l
  z /= l
  // For a single far light the ratio |L1| / L0 is 0.488/0.282 * 2/3... ~1.15 at most; normalise to 0..1.
  const directional = Math.min(1, l / l0 / 1.15)
  const rgb: [number, number, number] = [0, 0, 0]
  shEval(sh, o, x, y, z, rgb)
  const avg: [number, number, number] = [sh[o]! * 0.282095, sh[o + 1]! * 0.282095, sh[o + 2]! * 0.282095]
  // The light's colour: what the bright side has over the average.
  const color: [number, number, number] = [Math.max(0, rgb[0] - avg[0] * 0.5), Math.max(0, rgb[1] - avg[1] * 0.5), Math.max(0, rgb[2] - avg[2] * 0.5)]
  return { direction: [x, y, z], color, directional }
}

/** Mean linear colour of the coarse grid's solid voxels (a fallback background). */
function meanColor(grid: VoxelGrid): [number, number, number] {
  const rgb = grid.rgb!, w = grid.w!
  let r = 0, g = 0, b = 0, W = 0
  for (let i = 0; i < w.length; i++) {
    const wi = w[i]!
    if (wi < 0.3) continue
    r += srgbToLinear(rgb[i * 3]! / wi)
    g += srgbToLinear(rgb[i * 3 + 1]! / wi)
    b += srgbToLinear(rgb[i * 3 + 2]! / wi)
    W++
  }
  return W ? [r / W, g / W, b / W] : [0.5, 0.5, 0.5]
}

/** Probes over the coarse grid's area at standing heights above the floor. */
export function makeProbes(grid: VoxelGrid, floor: FloorInfo | null, solid: Uint8Array, background?: [number, number, number]): ProbeGrid | null {
  if (!grid.rgb || !grid.w) return null
  const { nx, ny, nz, h, origin } = grid
  const ex = nx * h, ez = nz * h
  const up = floor?.up ?? [0, 1, 0]
  const level = Math.abs(up[1]) > 0.9
  const spacingXZ = Math.max(1.5, Math.max(ex, ez) / 16)
  const cx = Math.max(1, Math.round(ex / spacingXZ) + 1)
  const cz = Math.max(1, Math.round(ez / spacingXZ) + 1)
  const fy = floor ? floor.height * Math.sign(up[1] || 1) : origin[1]
  const heights = level ? [1.0, 2.6].map((d) => fy + d * Math.sign(up[1])) : [origin[1] + (ny * h) / 2]
  const cy = heights.length
  const sx = cx > 1 ? (ex - h) / (cx - 1) : 0
  const sz = cz > 1 ? (ez - h) / (cz - 1) : 0
  const sy = cy > 1 ? heights[1]! - heights[0]! : 1
  const probes: ProbeGrid = {
    origin: [origin[0], heights[0]!, origin[2]],
    spacing: [sx || 1, sy, sz || 1],
    counts: [cx, cy, cz],
    sh: new Float32Array(cx * cy * cz * 27),
  }
  void background
  void meanColor
  const N = 64
  const dirs = sphereDirections(N)
  const basis = new Float64Array(9)
  const maxDist = Math.min(30, Math.max(ex, ez, ny * h))
  const step = h * 0.5
  const sxy = nx * ny
  const colorAt = (i: number, out: number[]) => {
    const wi = grid.w![i]! || 1
    out[0] = srgbToLinear(grid.rgb![i * 3]! / wi)
    out[1] = srgbToLinear(grid.rgb![i * 3 + 1]! / wi)
    out[2] = srgbToLinear(grid.rgb![i * 3 + 2]! / wi)
  }
  const c = [0, 0, 0]
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    const px = probes.origin[0] + i * probes.spacing[0], py = heights[j]!, pz = probes.origin[2] + k * probes.spacing[2]
    const o = (i + cx * (j + cy * k)) * 27
    for (let d = 0; d < N; d++) {
      const dx = dirs[d * 3]!, dy = dirs[d * 3 + 1]!, dz = dirs[d * 3 + 2]!
      let hit = false
      // Start a little out so a probe inside a wall still sees the room.
      for (let t = step * 2; t < maxDist; t += step) {
        const x = Math.round((px + dx * t - origin[0]) / h)
        const y = Math.round((py + dy * t - origin[1]) / h)
        const z = Math.round((pz + dz * t - origin[2]) / h)
        if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) break
        const v = x + nx * y + sxy * z
        if (solid[v] && grid.w![v]! > 0.05) {
          colorAt(v, c)
          hit = true
          break
        }
      }
      // Out to the open sky: no light from the splat that way (the scene's own sky lights it).
      if (!hit) continue
      shBasis(dx, dy, dz, basis)
      const wgt = (4 * Math.PI) / N
      for (let b = 0; b < 9; b++) {
        probes.sh[o + b * 3]! += c[0]! * basis[b]! * wgt
        probes.sh[o + b * 3 + 1]! += c[1]! * basis[b]! * wgt
        probes.sh[o + b * 3 + 2]! += c[2]! * basis[b]! * wgt
      }
    }
  }
  return probes
}

/** Trilinear SH at a point (framed space) into out (27 floats). Clamped to the grid. */
export function probeAt(grid: ProbeGrid, x: number, y: number, z: number, out: Float32Array | number[]): void {
  const [cx, cy, cz] = grid.counts
  const f = [
    (x - grid.origin[0]) / grid.spacing[0],
    (y - grid.origin[1]) / grid.spacing[1],
    (z - grid.origin[2]) / grid.spacing[2],
  ]
  const n = [cx, cy, cz]
  const i0 = [0, 0, 0], t = [0, 0, 0]
  for (let a = 0; a < 3; a++) {
    const v = Math.max(0, Math.min(n[a]! - 1, f[a]!))
    i0[a] = Math.min(n[a]! - 2, Math.floor(v))
    if (n[a]! < 2) {
      i0[a] = 0
      t[a] = 0
    } else t[a] = v - i0[a]!
  }
  for (let k = 0; k < 27; k++) out[k] = 0
  for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
    const w = (dx ? t[0]! : 1 - t[0]!) * (dy ? t[1]! : 1 - t[1]!) * (dz ? t[2]! : 1 - t[2]!)
    if (w === 0) continue
    const xi = Math.min(cx - 1, i0[0]! + dx), yi = Math.min(cy - 1, i0[1]! + dy), zi = Math.min(cz - 1, i0[2]! + dz)
    const o = (xi + cx * (yi + cy * zi)) * 27
    for (let k = 0; k < 27; k++) out[k] = out[k]! + grid.sh[o + k]! * w
  }
}
