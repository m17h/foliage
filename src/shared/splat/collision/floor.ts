/**
 * Which way is up in a splat, and where the floor is.
 *
 * Trained splats lie flat on the surfaces they show, so the direction of a
 * splat's thinnest axis is the surface normal there. Floors, ceilings, table
 * tops and outdoor ground all share one normal (up); walls share others.
 * We gather the normals of flat splats, weighted by opacity and area, find
 * the strongest directions, and for each candidate ask: is there a big flat
 * layer at one end with things standing on it (a floor), rather than a
 * layer with nothing beyond it (a ceiling seen from below)? The frame's own
 * +Y (after the coordinate fix on the scene's splat component) is preferred
 * when the evidence is close, since most files and fixes already stand up.
 * The winning plane is refined with RANSAC and a weighted fit, so a capture
 * tilted by a few degrees is measured exactly ("Straighten" uses it).
 */
import type { SplatCloud } from '../data'
import { framedPosition, splatNormal, type Frame } from './gauss'

export interface FloorInfo {
  /** Unit up direction in the (framed) splat space. */
  up: [number, number, number]
  /** A point on the floor plane. */
  point: [number, number, number]
  /** up · point: the floor's height along `up`. */
  height: number
  /** Angle between `up` and +Y (degrees): how much Straighten turns. */
  tilt: number
  /** 0..1: how sure (margin over the next candidate, and fit quality). */
  confidence: number
  /** Other big flat levels above the floor (table tops, landings, upper floors), as heights above the floor (m) with their area (m²). */
  levels: { height: number; area: number }[]
  /** Extent above the floor that holds most of the splats (m): the ceiling or the tallest things. */
  top: number
  /** The floor is one plane (not a hillside): its splats lie within `thickness` of it. */
  planar?: boolean
  /** Typical distance of the floor's splats from its plane (m): how fuzzy the trained floor is. */
  thickness?: number
}

type V3 = [number, number, number]

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!

/** Octahedral cell of a direction folded onto the upper hemisphere (n and -n are one direction). */
function octCell(x: number, y: number, z: number, res: number): number {
  if (y < 0 || (y === 0 && (x < 0 || (x === 0 && z < 0)))) {
    x = -x
    y = -y
    z = -z
  }
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1
  const u = (x / l + 1) / 2
  const v = (z / l + 1) / 2
  const i = Math.min(res - 1, Math.floor(u * res))
  const j = Math.min(res - 1, Math.floor(v * res))
  return j * res + i
}

function octDir(cell: number, res: number): V3 {
  const i = cell % res
  const j = Math.floor(cell / res)
  const x = ((i + 0.5) / res) * 2 - 1
  const z = ((j + 0.5) / res) * 2 - 1
  const y = 1 - Math.abs(x) - Math.abs(z)
  const l = Math.hypot(x, y, z) || 1
  return [x / l, Math.max(0, y) / l, z / l]
}

interface Sample {
  n: number
  pos: Float64Array
  nrm: Float64Array
  /** Planar weight (0 when the splat is not flat). */
  wp: Float64Array
  /** Plain weight (opacity), every splat. */
  w: Float64Array
}

function sampleCloud(cloud: SplatCloud, frame: Frame, max: number): Sample {
  const step = Math.max(1, Math.floor(cloud.count / max))
  const n = Math.ceil(cloud.count / step)
  const s: Sample = { n, pos: new Float64Array(n * 3), nrm: new Float64Array(n * 3), wp: new Float64Array(n), w: new Float64Array(n) }
  const m = new Float64Array(9)
  const out = new Float64Array(4)
  let k = 0
  for (let i = 0; i < cloud.count && k < n; i += step, k++) {
    framedPosition(cloud, i, frame, s.pos, k * 3)
    const flat = splatNormal(cloud, i, frame, m, out)
    s.nrm[k * 3] = out[0]!
    s.nrm[k * 3 + 1] = out[1]!
    s.nrm[k * 3 + 2] = out[2]!
    const a = cloud.opacities[i]!
    s.w[k] = a
    // Flat, fairly opaque, not huge (big blobs are fog or sky).
    s.wp[k] = flat > 0.55 && a > 0.2 && out[3]! < 1 ? a * Math.min(out[3]!, 0.05) * flat : 0
  }
  s.n = k
  return s
}

/** The strongest normal directions (unit, upper hemisphere), strongest first. */
function peakDirections(s: Sample, count: number): V3[] {
  const res = 48
  const hist = new Float64Array(res * res)
  for (let k = 0; k < s.n; k++) {
    const w = s.wp[k]!
    if (w > 0) hist[octCell(s.nrm[k * 3]!, s.nrm[k * 3 + 1]!, s.nrm[k * 3 + 2]!, res)]! += w
  }
  const out: V3[] = []
  const used = new Uint8Array(res * res)
  for (let p = 0; p < count; p++) {
    let best = -1
    let bestW = 0
    for (let c = 0; c < hist.length; c++) {
      if (used[c] || hist[c]! <= bestW) continue
      best = c
      bestW = hist[c]!
    }
    if (best < 0) break
    // Refine: weighted mean of the normals within 12 degrees (sign-aligned).
    let d = octDir(best, res)
    for (let it = 0; it < 3; it++) {
      let mx = 0, my = 0, mz = 0
      for (let k = 0; k < s.n; k++) {
        const w = s.wp[k]!
        if (!w) continue
        const nx = s.nrm[k * 3]!, ny = s.nrm[k * 3 + 1]!, nz = s.nrm[k * 3 + 2]!
        const c = nx * d[0] + ny * d[1] + nz * d[2]
        if (Math.abs(c) < 0.978) continue
        const sg = c < 0 ? -1 : 1
        mx += nx * w * sg
        my += ny * w * sg
        mz += nz * w * sg
      }
      const l = Math.hypot(mx, my, mz)
      if (l > 0) d = [mx / l, my / l, mz / l]
    }
    if (!out.some((o) => Math.abs(dot(o, d)) > 0.85)) out.push(d)
    // Suppress cells near this direction (within ~30 degrees).
    for (let c = 0; c < hist.length; c++) if (Math.abs(dot(octDir(c, res), d)) > 0.86) used[c] = 1
  }
  return out
}

interface Candidate {
  up: V3
  floor: number
  score: number
  planar: number
}

/** For axis `a` (both signs), the floor height and how floor-like it is. */
function judgeAxis(s: Sample, a: V3): Candidate[] {
  // Heights of every splat along a; robust range.
  const t = new Float64Array(s.n)
  for (let k = 0; k < s.n; k++) t[k] = s.pos[k * 3]! * a[0] + s.pos[k * 3 + 1]! * a[1] + s.pos[k * 3 + 2]! * a[2]
  const sorted = Float64Array.from(t).sort()
  const lo = sorted[Math.floor(sorted.length * 0.002)] ?? 0
  const hi = sorted[Math.floor(sorted.length * 0.998)] ?? 0
  const bin = Math.max(0.02, (hi - lo) / 600)
  const nb = Math.max(1, Math.ceil((hi - lo) / bin) + 1)
  const planar = new Float64Array(nb)
  const mass = new Float64Array(nb)
  let planarTotal = 0
  let massTotal = 0
  for (let k = 0; k < s.n; k++) {
    const b = Math.floor((t[k]! - lo) / bin)
    if (b < 0 || b >= nb) continue
    mass[b]! += s.w[k]!
    massTotal += s.w[k]!
    const wp = s.wp[k]!
    if (!wp) continue
    const c = Math.abs(s.nrm[k * 3]! * a[0] + s.nrm[k * 3 + 1]! * a[1] + s.nrm[k * 3 + 2]! * a[2])
    if (c > 0.97) {
      planar[b]! += wp
      planarTotal += wp
    }
  }
  // Smooth the planar histogram over 3 bins (a floor that is not quite flat).
  const sm = new Float64Array(nb)
  for (let b = 0; b < nb; b++) sm[b] = (planar[b - 1] ?? 0) * 0.5 + planar[b]! + (planar[b + 1] ?? 0) * 0.5
  let peak = 0
  for (let b = 0; b < nb; b++) peak = Math.max(peak, sm[b]!)
  // Which side is down: things rest on floors and ground lies under the sky, so the bulk of the opaque
  // splats sits in the lower part of the range (median height as a share of it).
  const opaque: number[] = []
  for (let k = 0; k < s.n; k++) if (s.w[k]! > 0.3) opaque.push(t[k]!)
  opaque.sort((x, y) => x - y)
  const o0 = opaque[Math.floor(opaque.length * 0.02)] ?? lo, o1 = opaque[Math.floor(opaque.length * 0.98)] ?? hi
  const med = opaque[opaque.length >> 1] ?? (lo + hi) / 2
  const frac = o1 > o0 ? (med - o0) / (o1 - o0) : 0.5
  const out: Candidate[] = []
  for (const sign of [1, -1] as const) {
    // The first significant flat layer from this end.
    let fb = -1
    for (let i = 0; i < nb; i++) {
      const b = sign > 0 ? i : nb - 1 - i
      if (sm[b]! >= peak * 0.3) {
        // Walk to the local maximum.
        let m = b
        for (let j = 1; j < 4; j++) {
          const c = b + sign * j
          if (c >= 0 && c < nb && sm[c]! > sm[m]!) m = c
        }
        fb = m
        break
      }
    }
    if (fb < 0) continue
    const band = Math.max(1, Math.round(1.5 / bin))
    let above = 0
    let below = 0
    for (let j = 2; j <= band; j++) {
      above += mass[fb + sign * j] ?? 0
      below += mass[fb - sign * j] ?? 0
    }
    above /= massTotal || 1
    below /= massTotal || 1
    const layer = sm[fb]! / (planarTotal || 1)
    // A floor: a big flat layer at the end, with things standing on it and little beyond.
    const score = layer * (0.3 + above) * Math.max(0.25, 1 - below * 3) * Math.exp(4 * sign * (0.5 - frac))
    const up: V3 = sign > 0 ? [a[0], a[1], a[2]] : [-a[0], -a[1], -a[2]]
    out.push({ up, floor: sign * (lo + (fb + 0.5) * bin), score, planar: planarTotal })
  }
  return out
}

/** RANSAC + weighted fit of the floor plane near height `h` along `up`. Returns the refined up and height. */
function refinePlane(s: Sample, up: V3, h: number): { up: V3; height: number; inlier: number } {
  const idx: number[] = []
  for (let k = 0; k < s.n; k++) {
    if (!s.wp[k]) continue
    const t = s.pos[k * 3]! * up[0] + s.pos[k * 3 + 1]! * up[1] + s.pos[k * 3 + 2]! * up[2]
    if (Math.abs(t - h) > 0.25) continue
    const c = Math.abs(s.nrm[k * 3]! * up[0] + s.nrm[k * 3 + 1]! * up[1] + s.nrm[k * 3 + 2]! * up[2])
    if (c > 0.94) idx.push(k)
  }
  if (idx.length < 10) return { up, height: h, inlier: 0 }
  let seed = 12345
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296)
  let bestN: V3 = up
  let bestD = h
  let bestW = -1
  const p = s.pos
  for (let it = 0; it < 150; it++) {
    const a = idx[Math.floor(rand() * idx.length)]!, b = idx[Math.floor(rand() * idx.length)]!, c = idx[Math.floor(rand() * idx.length)]!
    const ux = p[b * 3]! - p[a * 3]!, uy = p[b * 3 + 1]! - p[a * 3 + 1]!, uz = p[b * 3 + 2]! - p[a * 3 + 2]!
    const vx = p[c * 3]! - p[a * 3]!, vy = p[c * 3 + 1]! - p[a * 3 + 1]!, vz = p[c * 3 + 2]! - p[a * 3 + 2]!
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz)
    if (l < 1e-6) continue
    nx /= l
    ny /= l
    nz /= l
    if (nx * up[0] + ny * up[1] + nz * up[2] < 0) {
      nx = -nx
      ny = -ny
      nz = -nz
    }
    if (nx * up[0] + ny * up[1] + nz * up[2] < 0.94) continue
    const d = nx * p[a * 3]! + ny * p[a * 3 + 1]! + nz * p[a * 3 + 2]!
    let w = 0
    for (const k of idx) if (Math.abs(nx * p[k * 3]! + ny * p[k * 3 + 1]! + nz * p[k * 3 + 2]! - d) < 0.025) w += s.wp[k]!
    if (w > bestW) {
      bestW = w
      bestN = [nx, ny, nz]
      bestD = d
    }
  }
  // Weighted least squares on the inliers: the smallest-variance direction.
  let cx = 0, cy = 0, cz = 0, W = 0
  const inl: number[] = []
  for (const k of idx) {
    if (Math.abs(bestN[0] * p[k * 3]! + bestN[1] * p[k * 3 + 1]! + bestN[2] * p[k * 3 + 2]! - bestD) >= 0.03) continue
    inl.push(k)
    const w = s.wp[k]!
    cx += p[k * 3]! * w
    cy += p[k * 3 + 1]! * w
    cz += p[k * 3 + 2]! * w
    W += w
  }
  if (W <= 0 || inl.length < 10) return { up: bestN, height: bestD, inlier: 0 }
  cx /= W
  cy /= W
  cz /= W
  const C = [0, 0, 0, 0, 0, 0]
  for (const k of inl) {
    const w = s.wp[k]!
    const x = p[k * 3]! - cx, y = p[k * 3 + 1]! - cy, z = p[k * 3 + 2]! - cz
    C[0]! += x * x * w; C[1]! += x * y * w; C[2]! += x * z * w
    C[3]! += y * y * w; C[4]! += y * z * w; C[5]! += z * z * w
  }
  const n = smallestEigenvector(C, bestN)
  if (dot(n, up) < 0) for (let i = 0; i < 3; i++) n[i] = -n[i]!
  return { up: n, height: n[0] * cx + n[1] * cy + n[2] * cz, inlier: inl.length / idx.length }
}

/**
 * The ground plane by a robust fit of positions (trained captures have
 * noisy normals and a fuzzy ground layer tens of centimetres thick, so a
 * plane through three splats or the mean normal is off by degrees): the
 * densest flat layer along `up`, then iteratively reweighted least squares
 * with Tukey weights over every opaque splat near it (not walls), the band
 * narrowing as the plane settles. Returns the plane, how many splats it
 * stands on and how thick the layer is (median absolute residual, m).
 */
function robustPlane(s: Sample, up: V3, near?: number): { up: V3; height: number; inlier: number; mad: number; count: number } | null {
  const p = s.pos
  const dense = (u: V3): number => {
    // Densest flat layer (0.1 m bins, smoothed), or the one nearest `near`.
    const t: number[] = []
    let lo = Infinity, hi = -Infinity
    for (let k = 0; k < s.n; k++) {
      if (!s.wp[k]) continue
      const c = Math.abs(s.nrm[k * 3]! * u[0] + s.nrm[k * 3 + 1]! * u[1] + s.nrm[k * 3 + 2]! * u[2])
      if (c < 0.9) continue
      const v = p[k * 3]! * u[0] + p[k * 3 + 1]! * u[1] + p[k * 3 + 2]! * u[2]
      t.push(v, s.wp[k]!)
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    if (!t.length) return near ?? 0
    const nb = Math.min(4000, Math.max(1, Math.ceil((hi - lo) / 0.1) + 1))
    const h = new Float64Array(nb)
    for (let i = 0; i < t.length; i += 2) h[Math.min(nb - 1, Math.floor((t[i]! - lo) / 0.1))]! += t[i + 1]!
    let best = 0, bv = -1
    for (let b = 0; b < nb; b++) {
      let v = (h[b - 1] ?? 0) * 0.5 + h[b]! + (h[b + 1] ?? 0) * 0.5
      if (near !== undefined) v *= Math.exp(-Math.abs(lo + (b + 0.5) * 0.1 - near) / 0.3)
      if (v > bv) {
        bv = v
        best = b
      }
    }
    return lo + (best + 0.5) * 0.1
  }
  let n: V3 = [...up]
  let d = dense(n)
  let mad = 1
  let count = 0
  let inl = 0
  const idx: number[] = []
  const r = new Float64Array(s.n)
  for (const band of [0.6, 0.35, 0.2, 0.12, 0.12, 0.12]) {
    idx.length = 0
    for (let k = 0; k < s.n; k++) {
      const a = s.w[k]!
      if (a < 0.15) continue
      const nc = Math.abs(s.nrm[k * 3]! * n[0] + s.nrm[k * 3 + 1]! * n[1] + s.nrm[k * 3 + 2]! * n[2])
      // Walls and clearly vertical splats are not ground.
      if (s.wp[k] && nc < 0.6) continue
      const v = p[k * 3]! * n[0] + p[k * 3 + 1]! * n[1] + p[k * 3 + 2]! * n[2] - d
      if (Math.abs(v) > band) continue
      idx.push(k)
      r[k] = v
    }
    if (idx.length < 30) return null
    const abs = idx.map((k) => Math.abs(r[k]!)).sort((a, b) => a - b)
    mad = abs[abs.length >> 1]!
    const c = 4.685 * Math.max(0.01, 1.4826 * mad)
    let W = 0, cx = 0, cy = 0, cz = 0
    const wt = new Float64Array(idx.length)
    idx.forEach((k, i) => {
      const u = r[k]! / c
      const w = Math.abs(u) < 1 ? (1 - u * u) ** 2 * s.w[k]! : 0
      wt[i] = w
      W += w
      cx += p[k * 3]! * w
      cy += p[k * 3 + 1]! * w
      cz += p[k * 3 + 2]! * w
    })
    if (W <= 0) return null
    cx /= W
    cy /= W
    cz /= W
    const C = [0, 0, 0, 0, 0, 0]
    idx.forEach((k, i) => {
      const w = wt[i]!
      if (!w) return
      const x = p[k * 3]! - cx, y = p[k * 3 + 1]! - cy, z = p[k * 3 + 2]! - cz
      C[0]! += x * x * w; C[1]! += x * y * w; C[2]! += x * z * w
      C[3]! += y * y * w; C[4]! += y * z * w; C[5]! += z * z * w
    })
    const m = smallestEigenvector(C, n)
    if (dot(m, up) < 0) for (let i = 0; i < 3; i++) m[i] = -m[i]!
    n = m
    d = n[0] * cx + n[1] * cy + n[2] * cz
    count = idx.length
    inl = wt.filter((w) => w > 0).length / idx.length
  }
  // Height: the weighted median of the layer (its middle, where the true surface is).
  const hs: [number, number][] = []
  for (const k of idx) {
    const v = p[k * 3]! * n[0] + p[k * 3 + 1]! * n[1] + p[k * 3 + 2]! * n[2]
    if (Math.abs(v - d) < 3 * Math.max(0.01, 1.4826 * mad)) hs.push([v, s.w[k]!])
  }
  hs.sort((a, b) => a[0] - b[0])
  let half = hs.reduce((a, b) => a + b[1], 0) / 2
  let height = d
  for (const [v, w] of hs) {
    half -= w
    if (half <= 0) {
      height = v
      break
    }
  }
  // One plane holds the ground only if a good share of every up-facing splat lies on it (a hillside's patch does not).
  const band = Math.max(0.1, 3 * 1.4826 * mad)
  let all = 0, on = 0
  for (let k = 0; k < s.n; k++) {
    if (!s.wp[k]) continue
    if (Math.abs(s.nrm[k * 3]! * n[0] + s.nrm[k * 3 + 1]! * n[1] + s.nrm[k * 3 + 2]! * n[2]) < 0.9) continue
    all += s.wp[k]!
    if (Math.abs(p[k * 3]! * n[0] + p[k * 3 + 1]! * n[1] + p[k * 3 + 2]! * n[2] - d) < band) on += s.wp[k]!
  }
  const share = all > 0 ? on / all : 0
  return { up: n, height, inlier: inl, mad: share >= 0.25 ? mad : Math.max(mad, 1), count }
}

/**
 * Ground that is not one plane (a hillside): up is the mean normal of the
 * flat splats facing roughly up, the floor the low end of their heights.
 */
function meanGround(s: Sample, up: V3, fallback: { up: V3; height: number; inlier: number }): { up: V3; height: number; inlier: number } {
  let mx = 0, my = 0, mz = 0, n = 0
  for (let k = 0; k < s.n; k++) {
    const w = s.wp[k]!
    if (!w) continue
    const nx = s.nrm[k * 3]!, ny = s.nrm[k * 3 + 1]!, nz = s.nrm[k * 3 + 2]!
    const c = nx * up[0] + ny * up[1] + nz * up[2]
    if (Math.abs(c) < 0.75) continue
    const sg = c < 0 ? -1 : 1
    mx += nx * w * sg
    my += ny * w * sg
    mz += nz * w * sg
    n++
  }
  const l = Math.hypot(mx, my, mz)
  if (n < 50 || l <= 0) return fallback
  const u: V3 = [mx / l, my / l, mz / l]
  const hs: number[] = []
  for (let k = 0; k < s.n; k++) {
    if (!s.wp[k]) continue
    const c = Math.abs(s.nrm[k * 3]! * u[0] + s.nrm[k * 3 + 1]! * u[1] + s.nrm[k * 3 + 2]! * u[2])
    if (c > 0.75) hs.push(s.pos[k * 3]! * u[0] + s.pos[k * 3 + 1]! * u[1] + s.pos[k * 3 + 2]! * u[2])
  }
  hs.sort((a, b) => a - b)
  return { up: u, height: hs[Math.floor(hs.length * 0.1)] ?? fallback.height, inlier: 0.3 }
}

/** Smallest-eigenvalue eigenvector of a symmetric 3x3 (xx xy xz yy yz zz), by inverse iteration from `guess`. */
export function smallestEigenvector(C: number[], guess: V3): V3 {
  const [a, b, c, d, e, f] = C as [number, number, number, number, number, number]
  // Shift slightly below zero so (C - mu I) is invertible and the smallest eigenvalue dominates its inverse.
  const tr = a + d + f
  const mu = -1e-9 * (tr || 1)
  const m00 = a - mu, m11 = d - mu, m22 = f - mu
  const det = m00 * (m11 * m22 - e * e) - b * (b * m22 - e * c) + c * (b * e - m11 * c)
  if (Math.abs(det) < 1e-30) return [...guess]
  const i00 = (m11 * m22 - e * e) / det, i01 = (c * e - b * m22) / det, i02 = (b * e - c * m11) / det
  const i11 = (m00 * m22 - c * c) / det, i12 = (b * c - m00 * e) / det, i22 = (m00 * m11 - b * b) / det
  let v: V3 = [...guess]
  for (let it = 0; it < 30; it++) {
    const x = i00 * v[0] + i01 * v[1] + i02 * v[2]
    const y = i01 * v[0] + i11 * v[1] + i12 * v[2]
    const z = i02 * v[0] + i12 * v[1] + i22 * v[2]
    const l = Math.hypot(x, y, z) || 1
    v = [x / l, y / l, z / l]
  }
  return v
}

export interface FindFloorOptions {
  /** Splats looked at at most (a sample of the cloud). Default 150 000. */
  sample?: number
  /** Force this up direction (the user said "this way is up"); only the floor is searched. */
  up?: [number, number, number]
  /** Receives every candidate considered (for tests and tuning). */
  debug?: { up: number[]; floor: number; score: number; planar: number }[]
}

/** Finds up and the floor of a cloud seen through `frame` (the scene's coordinate fix). Null for an empty cloud. */
export function findFloor(cloud: SplatCloud, frame: Frame = null, options: FindFloorOptions = {}): FloorInfo | null {
  if (cloud.count === 0) return null
  const s = sampleCloud(cloud, frame, options.sample ?? 150000)
  const candidates: Candidate[] = []
  if (options.up) {
    const l = Math.hypot(...options.up) || 1
    const u: V3 = [options.up[0] / l, options.up[1] / l, options.up[2] / l]
    const both = judgeAxis(s, u)
    const same = both.find((c) => dot(c.up, u) > 0)
    if (same) candidates.push({ ...same, score: 1 })
  } else {
    const dirs = peakDirections(s, 4)
    if (!dirs.some((d) => Math.abs(d[1]) > 0.97)) dirs.push([0, 1, 0])
    for (const d0 of dirs) {
      // Noisy trained normals put a direction off by several degrees: let the positions settle it first.
      const fit = robustPlane(s, d0)
      const d: V3 = fit && fit.mad < 0.2 && dot(fit.up, d0) > 0.9 ? fit.up : d0
      // Prefer the frame's +Y: most files (and the scene's coordinate fix) already stand up.
      const prior = Math.abs(d[1]) > 0.9 ? 1 : 0.4
      for (const c of judgeAxis(s, d)) candidates.push({ ...c, score: c.score * prior * (c.up[1] > 0.9 ? 1.15 : 1) * Math.sqrt(c.planar) })
    }
  }
  if (!candidates.length) return null
  candidates.sort((a, b) => b.score - a.score)
  options.debug?.push(...candidates)
  const best = candidates[0]!
  const second = candidates[1]?.score ?? 0
  // Positions decide the exact up and height: a robust plane through the ground layer, then (with that up)
  // the floor layer again: the lowest big flat layer, which a room's floor is.
  let refined: { up: V3; height: number; inlier: number; mad?: number } = refinePlane(s, best.up, best.floor)
  const coarse = robustPlane(s, options.up ? best.up : best.up)
  if (coarse && coarse.mad < 0.12) {
    const again = judgeAxis(s, coarse.up).find((c) => dot(c.up, coarse.up) > 0)
    const fine = again && Math.abs(again.floor - coarse.height) > 0.3 ? robustPlane(s, coarse.up, again.floor) : coarse
    refined = fine && fine.mad < 0.12 ? fine : coarse
    if (options.up) refined = { ...refined, up: best.up, height: refined.height }
  } else if (refined.inlier < 0.6) refined = meanGround(s, best.up, refined)
  const up = refined.up
  const height = refined.height
  // Levels: other flat layers above the floor, and the top of the bulk.
  const levels: { height: number; area: number }[] = []
  const bin = 0.05
  const nb = 200
  const hist = new Float64Array(nb)
  const heights: number[] = []
  const area = new Float64Array(nb)
  for (let k = 0; k < s.n; k++) {
    const t = s.pos[k * 3]! * up[0] + s.pos[k * 3 + 1]! * up[1] + s.pos[k * 3 + 2]! * up[2] - height
    heights.push(t)
    if (!s.wp[k]) continue
    const c = Math.abs(s.nrm[k * 3]! * up[0] + s.nrm[k * 3 + 1]! * up[1] + s.nrm[k * 3 + 2]! * up[2])
    if (c < 0.95) continue
    const b = Math.floor(t / bin)
    if (b >= 0 && b < nb) {
      hist[b]! += s.wp[k]!
      area[b]! += 1
    }
  }
  const floorW = hist[0]! + hist[1]!
  for (let b = 4; b < nb - 1; b++) {
    if (hist[b]! > hist[b - 1]! && hist[b]! >= hist[b + 1]! && hist[b]! > Math.max(floorW * 0.02, 1e-9)) {
      levels.push({ height: Math.round((b + 0.5) * bin * 100) / 100, area: 0 })
    }
  }
  heights.sort((a, b) => a - b)
  const top = heights[Math.floor(heights.length * 0.98)] ?? 0
  // Area estimates: the share of planar samples times the cloud's footprint is too rough; report relative sizes instead.
  const totalArea = area.reduce((x, y) => x + y, 0) || 1
  for (const l of levels) l.area = Math.round((area[Math.floor(l.height / bin)]! / totalArea) * 1000) / 1000
  const tilt = (Math.acos(Math.max(-1, Math.min(1, up[1]))) * 180) / Math.PI
  const margin = best.score > 0 ? 1 - second / best.score : 0
  const confidence = Math.max(0, Math.min(1, 0.4 * margin + 0.6 * refined.inlier))
  return {
    up: [up[0], up[1], up[2]],
    point: [up[0] * height, up[1] * height, up[2] * height],
    height,
    tilt,
    confidence,
    levels: levels.slice(0, 6),
    top: Math.max(0, top),
    ...(refined.mad !== undefined ? { planar: true, thickness: Math.round(refined.mad * 1.4826 * 1000) / 1000 } : {}),
  }
}

/**
 * The column-major 4x4 that makes `floor` level: turns `up` onto +Y about
 * the floor point under `pivot` (default: the origin's projection), puts the
 * floor at y = 0 and keeps the rest where it was horizontally.
 */
export function levelingMatrix(floor: Pick<FloorInfo, 'up' | 'height'>, pivot: [number, number, number] = [0, 0, 0]): number[] {
  const [ux, uy, uz] = floor.up
  // Rotation taking u onto +Y (Rodrigues, axis u x Y).
  const ax = -uz, az = ux
  const s = Math.hypot(ax, az)
  const c = uy
  let R: number[]
  if (s < 1e-9) R = c > 0 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : [1, 0, 0, 0, -1, 0, 0, 0, -1]
  else {
    const kx = ax / s, kz = az / s
    const t = 1 - c
    // Row-major rotation about (kx, 0, kz) by angle with cos c, sin s.
    R = [
      c + kx * kx * t, -kz * s, kx * kz * t,
      kz * s, c, -kx * s,
      kz * kx * t, kx * s, c + kz * kz * t,
    ]
  }
  // Pivot on the floor below `pivot`.
  const d = ux * pivot[0] + uy * pivot[1] + uz * pivot[2] - floor.height
  const px = pivot[0] - ux * d, py = pivot[1] - uy * d, pz = pivot[2] - uz * d
  // x' = R (x - p) + (p.x, 0, p.z)
  const rx = R[0]! * px + R[1]! * py + R[2]! * pz
  const ry = R[3]! * px + R[4]! * py + R[5]! * pz
  const rz = R[6]! * px + R[7]! * py + R[8]! * pz
  const tx = px - rx, ty = -ry, tz = pz - rz
  return [R[0]!, R[3]!, R[6]!, 0, R[1]!, R[4]!, R[7]!, 0, R[2]!, R[5]!, R[8]!, 0, tx, ty, tz, 1]
}
