/**
 * Level of detail for splats: a spatial tree whose leaves hold the original
 * splats and whose inner nodes hold fewer, larger splats that stand for
 * everything below them (merged by moment matching: same mean position,
 * colour and spread). The renderer picks a "cut" through the tree each time
 * the camera moves: near things from the leaves, far things from coarse
 * nodes, within the Quality level's splat budget (runtime/render/splats).
 *
 * The tree is 8-ary (three median splits along the longest axis), so the
 * extra splats cost about 1/7 of the originals. Clouds of at most `leafSize`
 * splats are a single leaf (no extra data).
 *
 * Output layout: one cloud where every node's splats are one contiguous run
 * (`start`, `count`); originals come first, leaf by leaf, then the merged
 * splats of inner nodes. Pure code: runs in a worker or in tests.
 */
import { createCloud, type SplatCloud } from './data'

export const LOD_LEAF_SIZE = 8192
/** Floats per node in `SplatLod.nodes`. */
export const LOD_NODE_STRIDE = 12

/**
 * Node table, `LOD_NODE_STRIDE` floats per node, root first:
 *   0 start, 1 count, 2 first child, 3 child count (0 = leaf),
 *   4..6 bounds min, 7..9 bounds max (centres, grown by 2 sigma of the node's splats),
 *   10 typical splat radius at this node (metres), 11 level (0 = leaf).
 */
export interface SplatLod {
  cloud: SplatCloud
  nodes: Float32Array
  nodeCount: number
  /** Splats in the original cloud (the first `originalCount` of `cloud`). */
  originalCount: number
  /** For each of the first `originalCount` splats, its index in the input cloud (to carry other per-splat data, like higher-order colour). */
  order: Uint32Array
}

interface BuildNode {
  start: number
  count: number
  children: BuildNode[]
  min: [number, number, number]
  max: [number, number, number]
  size: number
  level: number
}

/** Typical splat radius of a run: median-ish of the largest axes, sampled. */
function typicalSize(cloud: SplatCloud, start: number, count: number): number {
  const step = Math.max(1, Math.floor(count / 256))
  const values: number[] = []
  for (let i = start; i < start + count; i += step) {
    const s = cloud.scales
    values.push(Math.max(s[i * 3]!, s[i * 3 + 1]!, s[i * 3 + 2]!))
  }
  values.sort((a, b) => a - b)
  return values[Math.floor(values.length * 0.6)] ?? 0
}

function runBounds(cloud: SplatCloud, start: number, count: number): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  const p = cloud.positions, s = cloud.scales
  for (let i = start; i < start + count; i++) {
    const r = 2 * Math.max(s[i * 3]!, s[i * 3 + 1]!, s[i * 3 + 2]!)
    for (let a = 0; a < 3; a++) {
      const v = p[i * 3 + a]!
      if (v - r < min[a]!) min[a] = v - r
      if (v + r > max[a]!) max[a] = v + r
    }
  }
  return { min, max }
}

/** In-place quickselect on `idx[lo..hi)` by coordinate `axis` so the k-th is in place. */
function select(idx: Uint32Array, lo: number, hi: number, k: number, pos: Float32Array, axis: number): void {
  let l = lo, h = hi - 1
  while (l < h) {
    const pivot = pos[idx[(l + h) >> 1]! * 3 + axis]!
    let i = l, j = h
    while (i <= j) {
      while (pos[idx[i]! * 3 + axis]! < pivot) i++
      while (pos[idx[j]! * 3 + axis]! > pivot) j--
      if (i <= j) {
        const t = idx[i]!
        idx[i] = idx[j]!
        idx[j] = t
        i++
        j--
      }
    }
    if (k <= j) h = j
    else if (k >= i) l = i
    else return
  }
}

function longestAxis(pos: Float32Array, idx: Uint32Array, lo: number, hi: number): number {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
  const step = Math.max(1, Math.floor((hi - lo) / 2048))
  for (let i = lo; i < hi; i += step) {
    const j = idx[i]! * 3
    const x = pos[j]!, y = pos[j + 1]!, z = pos[j + 2]!
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
    if (z < z0) z0 = z
    if (z > z1) z1 = z
  }
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0
  return dx >= dy && dx >= dz ? 0 : dy >= dz ? 1 : 2
}

/** Splits idx[lo..hi) into up to 8 spatial groups (three levels of median splits). */
function split8(pos: Float32Array, idx: Uint32Array, lo: number, hi: number): [number, number][] {
  let groups: [number, number][] = [[lo, hi]]
  for (let level = 0; level < 3; level++) {
    const next: [number, number][] = []
    for (const [a, b] of groups) {
      if (b - a < 2) {
        next.push([a, b])
        continue
      }
      const mid = (a + b) >> 1
      select(idx, a, b, mid, pos, longestAxis(pos, idx, a, b))
      next.push([a, mid], [mid, b])
    }
    groups = next
  }
  return groups.filter(([a, b]) => b > a)
}

// -------------------------------------------------------------- merging

/** Symmetric 3x3 eigen decomposition (Jacobi). Returns eigenvalues and column eigenvectors (row-major 3x3). */
export function eigenSym3(a: number[]): { values: [number, number, number]; vectors: number[] } {
  const m = a.slice()
  const v = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  for (let sweep = 0; sweep < 12; sweep++) {
    const off = Math.abs(m[1]!) + Math.abs(m[2]!) + Math.abs(m[5]!)
    if (off < 1e-14) break
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      const apq = m[p * 3 + q]!
      if (Math.abs(apq) < 1e-18) continue
      const app = m[p * 3 + p]!, aqq = m[q * 3 + q]!
      const theta = (aqq - app) / (2 * apq)
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
      const c = 1 / Math.sqrt(t * t + 1), s = t * c
      for (let k = 0; k < 3; k++) {
        const mkp = m[k * 3 + p]!, mkq = m[k * 3 + q]!
        m[k * 3 + p] = c * mkp - s * mkq
        m[k * 3 + q] = s * mkp + c * mkq
      }
      for (let k = 0; k < 3; k++) {
        const mpk = m[p * 3 + k]!, mqk = m[q * 3 + k]!
        m[p * 3 + k] = c * mpk - s * mqk
        m[q * 3 + k] = s * mpk + c * mqk
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k * 3 + p]!, vkq = v[k * 3 + q]!
        v[k * 3 + p] = c * vkp - s * vkq
        v[k * 3 + q] = s * vkp + c * vkq
      }
    }
  }
  return { values: [m[0]!, m[4]!, m[8]!], vectors: v }
}

/** Rotation matrix (row-major 3x3, columns = local axes) to quaternion x,y,z,w. */
function matToQuat(r: number[]): [number, number, number, number] {
  const m00 = r[0]!, m01 = r[1]!, m02 = r[2]!, m10 = r[3]!, m11 = r[4]!, m12 = r[5]!, m20 = r[6]!, m21 = r[7]!, m22 = r[8]!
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
  const l = Math.hypot(...q) || 1
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]
}

/** Covariance (xx xy xz yy yz zz) of splat i. */
export function splatCovariance(cloud: SplatCloud, i: number, out: number[] = [0, 0, 0, 0, 0, 0]): number[] {
  const x = cloud.rotations[i * 4]!, y = cloud.rotations[i * 4 + 1]!, z = cloud.rotations[i * 4 + 2]!, w = cloud.rotations[i * 4 + 3]!
  const sx = cloud.scales[i * 3]!, sy = cloud.scales[i * 3 + 1]!, sz = cloud.scales[i * 3 + 2]!
  // R columns scaled.
  const r00 = (1 - 2 * (y * y + z * z)) * sx, r01 = 2 * (x * y - w * z) * sy, r02 = 2 * (x * z + w * y) * sz
  const r10 = 2 * (x * y + w * z) * sx, r11 = (1 - 2 * (x * x + z * z)) * sy, r12 = 2 * (y * z - w * x) * sz
  const r20 = 2 * (x * z - w * y) * sx, r21 = 2 * (y * z + w * x) * sy, r22 = (1 - 2 * (x * x + y * y)) * sz
  out[0] = r00 * r00 + r01 * r01 + r02 * r02
  out[1] = r00 * r10 + r01 * r11 + r02 * r12
  out[2] = r00 * r20 + r01 * r21 + r02 * r22
  out[3] = r10 * r10 + r11 * r11 + r12 * r12
  out[4] = r10 * r20 + r11 * r21 + r12 * r22
  out[5] = r20 * r20 + r21 * r21 + r22 * r22
  return out
}

/** Sets splat `o` of `dst` from a covariance (xx xy xz yy yz zz). */
function setFromCovariance(dst: SplatCloud, o: number, cov: number[]): void {
  const { values, vectors } = eigenSym3([cov[0]!, cov[1]!, cov[2]!, cov[1]!, cov[3]!, cov[4]!, cov[2]!, cov[4]!, cov[5]!])
  const v = vectors.slice()
  // Right-handed: flip the third column if needed.
  const det =
    v[0]! * (v[4]! * v[8]! - v[5]! * v[7]!) - v[1]! * (v[3]! * v[8]! - v[5]! * v[6]!) + v[2]! * (v[3]! * v[7]! - v[4]! * v[6]!)
  if (det < 0) {
    v[2] = -v[2]!
    v[5] = -v[5]!
    v[8] = -v[8]!
  }
  const q = matToQuat(v)
  dst.rotations.set(q, o * 4)
  for (let a = 0; a < 3; a++) dst.scales[o * 3 + a] = Math.sqrt(Math.max(1e-12, values[a]!))
}

/**
 * Merges `src` splats (given as runs) into about `target` splats by voxel
 * clustering, appending them to `dst` at `at`. Returns how many were written.
 */
function mergeInto(src: SplatCloud, runs: [number, number][], target: number, dst: SplatCloud, at: number): number {
  let total = 0
  for (const [, n] of runs) total += n
  if (total <= target) {
    let o = at
    for (const [s, n] of runs) {
      for (let i = s; i < s + n; i++, o++) copySplat(src, i, dst, o)
    }
    return total
  }
  // Bounds of centres.
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
  const p = src.positions
  for (const [s, n] of runs) {
    for (let i = s; i < s + n; i++) {
      const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      if (z < z0) z0 = z
      if (z > z1) z1 = z
    }
  }
  const ext = Math.max(x1 - x0, y1 - y0, z1 - z0, 1e-6)
  // Cell size: binary search so occupied cells are near the target.
  const count = (cell: number) => {
    const seen = new Set<number>()
    const inv = 1 / cell
    for (const [s, n] of runs) {
      const step = Math.max(1, Math.floor(n / 4096))
      for (let i = s; i < s + n; i += step) {
        const cx = Math.floor((p[i * 3]! - x0) * inv), cy = Math.floor((p[i * 3 + 1]! - y0) * inv), cz = Math.floor((p[i * 3 + 2]! - z0) * inv)
        seen.add((cx * 73856093) ^ (cy * 19349663) ^ (cz * 83492791))
      }
    }
    // Sampled: scale up the estimate (cells are found by any sample, so this is a lower bound).
    return seen.size
  }
  let lo = ext / 4096, hi = ext
  for (let it = 0; it < 14; it++) {
    const mid = Math.sqrt(lo * hi)
    if (count(mid) > target) lo = mid
    else hi = mid
  }
  const cell = hi
  const inv = 1 / cell
  const cells = new Map<number, number>()
  const acc: number[] = [] // per cell: w, px py pz, r g b, alphaArea, area, second moments xx xy xz yy yz, maxAlpha, zz
  const K = 16
  const cov = [0, 0, 0, 0, 0, 0]
  for (const [s, n] of runs) {
    for (let i = s; i < s + n; i++) {
      const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!
      const key = (Math.floor((x - x0) * inv) * 73856093) ^ (Math.floor((y - y0) * inv) * 19349663) ^ (Math.floor((z - z0) * inv) * 83492791)
      let c = cells.get(key)
      if (c === undefined) {
        c = acc.length / K
        cells.set(key, c)
        for (let k = 0; k < K; k++) acc.push(0)
      }
      const sx = src.scales[i * 3]!, sy = src.scales[i * 3 + 1]!, sz = src.scales[i * 3 + 2]!
      const area = sx * sy + sy * sz + sx * sz + 1e-12
      const a = src.opacities[i]!
      const w = a * area
      const b = c * K
      acc[b] = acc[b]! + w
      acc[b + 1] = acc[b + 1]! + w * x
      acc[b + 2] = acc[b + 2]! + w * y
      acc[b + 3] = acc[b + 3]! + w * z
      acc[b + 4] = acc[b + 4]! + w * src.colors[i * 3]!
      acc[b + 5] = acc[b + 5]! + w * src.colors[i * 3 + 1]!
      acc[b + 6] = acc[b + 6]! + w * src.colors[i * 3 + 2]!
      acc[b + 7] = acc[b + 7]! + a * area
      acc[b + 8] = acc[b + 8]! + area
      splatCovariance(src, i, cov)
      // Second moments: cov + p p^T (weighted).
      acc[b + 9] = acc[b + 9]! + w * (cov[0]! + x * x)
      acc[b + 10] = acc[b + 10]! + w * (cov[1]! + x * y)
      acc[b + 11] = acc[b + 11]! + w * (cov[2]! + x * z)
      acc[b + 12] = acc[b + 12]! + w * (cov[3]! + y * y)
      acc[b + 13] = acc[b + 13]! + w * (cov[4]! + y * z)
      acc[b + 14] = Math.max(acc[b + 14]!, a)
      acc[b + 15] = acc[b + 15]! + w * (cov[5]! + z * z)
    }
  }
  let o = at
  for (let c = 0; c < acc.length / K; c++, o++) {
    const b = c * K
    const w = Math.max(acc[b]!, 1e-20)
    const mx = acc[b + 1]! / w, my = acc[b + 2]! / w, mz = acc[b + 3]! / w
    dst.positions[o * 3] = mx
    dst.positions[o * 3 + 1] = my
    dst.positions[o * 3 + 2] = mz
    dst.colors[o * 3] = acc[b + 4]! / w
    dst.colors[o * 3 + 1] = acc[b + 5]! / w
    dst.colors[o * 3 + 2] = acc[b + 6]! / w
    const m = [
      acc[b + 9]! / w - mx * mx,
      acc[b + 10]! / w - mx * my,
      acc[b + 11]! / w - mx * mz,
      acc[b + 12]! / w - my * my,
      acc[b + 13]! / w - my * mz,
      acc[b + 15]! / w - mz * mz,
    ]
    setFromCovariance(dst, o, m)
    // Opacity: the cell's covered area over the merged splat's area, at least the most opaque member's share.
    const sx = dst.scales[o * 3]!, sy = dst.scales[o * 3 + 1]!, sz = dst.scales[o * 3 + 2]!
    const mergedArea = sx * sy + sy * sz + sx * sz + 1e-12
    const coverage = acc[b + 7]! / mergedArea
    dst.opacities[o] = Math.min(0.99, Math.max(acc[b + 14]! * 0.6, coverage * 0.9))
  }
  return o - at
}

function copySplat(src: SplatCloud, i: number, dst: SplatCloud, o: number): void {
  dst.positions[o * 3] = src.positions[i * 3]!
  dst.positions[o * 3 + 1] = src.positions[i * 3 + 1]!
  dst.positions[o * 3 + 2] = src.positions[i * 3 + 2]!
  dst.scales[o * 3] = src.scales[i * 3]!
  dst.scales[o * 3 + 1] = src.scales[i * 3 + 1]!
  dst.scales[o * 3 + 2] = src.scales[i * 3 + 2]!
  dst.rotations[o * 4] = src.rotations[i * 4]!
  dst.rotations[o * 4 + 1] = src.rotations[i * 4 + 1]!
  dst.rotations[o * 4 + 2] = src.rotations[i * 4 + 2]!
  dst.rotations[o * 4 + 3] = src.rotations[i * 4 + 3]!
  dst.colors[o * 3] = src.colors[i * 3]!
  dst.colors[o * 3 + 1] = src.colors[i * 3 + 1]!
  dst.colors[o * 3 + 2] = src.colors[i * 3 + 2]!
  dst.opacities[o] = src.opacities[i]!
}

// ---------------------------------------------------------------- build

export interface BuildLodOptions {
  leafSize?: number
  onProgress?: (fraction: number) => void
}

/** Builds the tree. Higher-order colour is not carried (the renderer draws base colour only for now). */
export function buildLod(cloud: SplatCloud, options: BuildLodOptions = {}): SplatLod {
  const leaf = Math.max(256, options.leafSize ?? LOD_LEAF_SIZE)
  const n = cloud.count
  const idx = new Uint32Array(n)
  for (let i = 0; i < n; i++) idx[i] = i
  if (n <= leaf) {
    const out = createCloud(n)
    for (let i = 0; i < n; i++) copySplat(cloud, i, out, i)
    const b = runBounds(out, 0, n)
    const nodes = new Float32Array(LOD_NODE_STRIDE)
    nodes.set([0, n, 0, 0, ...b.min, ...b.max, typicalSize(out, 0, n), 0])
    if (n === 0) nodes.fill(0)
    return { cloud: out, nodes, nodeCount: 1, originalCount: n, order: idx }
  }
  // Pass 1: order the originals leaf by leaf; remember the tree shape.
  interface Shape { lo: number; hi: number; children: Shape[] }
  const buildShape = (lo: number, hi: number): Shape => {
    if (hi - lo <= leaf) return { lo, hi, children: [] }
    return { lo, hi, children: split8(cloud.positions, idx, lo, hi).map(([a, b]) => buildShape(a, b)) }
  }
  const shape = buildShape(0, n)
  // Count inner nodes for the output size: each inner node gets at most `leaf` merged splats.
  let inner = 0
  const countInner = (s: Shape) => {
    if (s.children.length) {
      inner++
      s.children.forEach(countInner)
    }
  }
  countInner(shape)
  const out = createCloud(n + inner * leaf)
  for (let i = 0; i < n; i++) copySplat(cloud, idx[i]!, out, i)
  let used = n
  let done = 0
  const totalInner = Math.max(1, inner)
  // Pass 2: merge bottom-up.
  const toNode = (s: Shape, level: number): BuildNode => {
    if (!s.children.length) {
      const b = runBounds(out, s.lo, s.hi - s.lo)
      return { start: s.lo, count: s.hi - s.lo, children: [], min: b.min, max: b.max, size: typicalSize(out, s.lo, s.hi - s.lo), level: 0 }
    }
    const children = s.children.map((c) => toNode(c, level + 1))
    const runs: [number, number][] = children.map((c) => [c.start, c.count])
    const start = used
    // About a sixth of what is below (at most a leaf's worth): coarse levels cost ~20% more memory.
    const below = runs.reduce((n, r) => n + r[1], 0)
    const count = mergeInto(out, runs, Math.min(leaf, Math.ceil(below / 6)), out, start)
    used += count
    done++
    options.onProgress?.(done / totalInner)
    const min: [number, number, number] = [Infinity, Infinity, Infinity]
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
    for (const c of children) {
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a]!, c.min[a]!)
        max[a] = Math.max(max[a]!, c.max[a]!)
      }
    }
    const lvl = 1 + Math.max(...children.map((c) => c.level))
    return { start, count, children, min, max, size: typicalSize(out, start, count), level: lvl }
  }
  const root = toNode(shape, 0)
  // Flatten breadth-first so children are contiguous.
  const flat: BuildNode[] = [root]
  const firstChild: number[] = []
  for (let i = 0; i < flat.length; i++) {
    firstChild[i] = flat.length
    flat.push(...flat[i]!.children)
  }
  const nodes = new Float32Array(flat.length * LOD_NODE_STRIDE)
  flat.forEach((node, i) => {
    nodes.set(
      [node.start, node.count, node.children.length ? firstChild[i]! : 0, node.children.length, ...node.min, ...node.max, node.size, node.level],
      i * LOD_NODE_STRIDE,
    )
  })
  // Trim the unused tail (cells merged to fewer than `leaf`).
  const trimmed: SplatCloud = {
    count: used,
    positions: out.positions.slice(0, used * 3),
    scales: out.scales.slice(0, used * 3),
    rotations: out.rotations.slice(0, used * 4),
    colors: out.colors.slice(0, used * 3),
    opacities: out.opacities.slice(0, used),
  }
  return { cloud: trimmed, nodes, nodeCount: flat.length, originalCount: n, order: idx }
}

/** Reads node `i` of a node table. */
export function lodNode(nodes: Float32Array, i: number) {
  const b = i * LOD_NODE_STRIDE
  return {
    start: nodes[b]!,
    count: nodes[b + 1]!,
    firstChild: nodes[b + 2]!,
    childCount: nodes[b + 3]!,
    min: [nodes[b + 4]!, nodes[b + 5]!, nodes[b + 6]!] as [number, number, number],
    max: [nodes[b + 7]!, nodes[b + 8]!, nodes[b + 9]!] as [number, number, number],
    size: nodes[b + 10]!,
    level: nodes[b + 11]!,
  }
}
