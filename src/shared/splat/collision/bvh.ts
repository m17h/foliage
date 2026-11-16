/**
 * A bounding volume hierarchy over a triangle mesh: fast rays (the editor's
 * placing, Drop to ground, the place brush, height and normal queries in
 * game code) without physics. Built once per collision mesh by median
 * splits; nodes in flat typed arrays.
 */

export interface RayHit {
  distance: number
  point: [number, number, number]
  /** Unit face normal, turned to face the ray's origin. */
  normal: [number, number, number]
  triangle: number
}

const LEAF = 6

export class TriangleBVH {
  readonly positions: Float32Array
  readonly indices: Uint32Array
  /** Per node: min xyz, max xyz. */
  private box: Float32Array
  /** Per node: left child (or -1 - first triangle for leaves), right child (or triangle count). */
  private link: Int32Array
  private order: Uint32Array
  private nodes = 0

  constructor(positions: Float32Array, indices: Uint32Array) {
    this.positions = positions
    this.indices = indices
    const T = indices.length / 3
    this.order = new Uint32Array(T)
    for (let i = 0; i < T; i++) this.order[i] = i
    const maxNodes = Math.max(1, 2 * Math.ceil(T / LEAF) + 1) * 2
    this.box = new Float32Array(maxNodes * 6)
    this.link = new Int32Array(maxNodes * 2)
    const cent = new Float32Array(T * 3)
    for (let t = 0; t < T; t++) {
      for (let k = 0; k < 3; k++) {
        cent[t * 3 + k] = (positions[indices[t * 3]! * 3 + k]! + positions[indices[t * 3 + 1]! * 3 + k]! + positions[indices[t * 3 + 2]! * 3 + k]!) / 3
      }
    }
    if (T > 0) this.build(0, T, cent)
  }

  get triangleCount(): number {
    return this.indices.length / 3
  }

  /** World bounds of the whole mesh. */
  bounds(): { min: [number, number, number]; max: [number, number, number] } {
    const b = this.box
    return { min: [b[0]!, b[1]!, b[2]!], max: [b[3]!, b[4]!, b[5]!] }
  }

  private build(start: number, end: number, cent: Float32Array): number {
    const node = this.nodes++
    const p = this.positions
    const idx = this.indices
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
    for (let i = start; i < end; i++) {
      const t = this.order[i]!
      for (let k = 0; k < 3; k++) {
        const v = idx[t * 3 + k]! * 3
        const x = p[v]!, y = p[v + 1]!, z = p[v + 2]!
        if (x < x0) x0 = x
        if (y < y0) y0 = y
        if (z < z0) z0 = z
        if (x > x1) x1 = x
        if (y > y1) y1 = y
        if (z > z1) z1 = z
      }
    }
    this.box.set([x0, y0, z0, x1, y1, z1], node * 6)
    if (end - start <= LEAF) {
      this.link[node * 2] = -1 - start
      this.link[node * 2 + 1] = end - start
      return node
    }
    const ex = x1 - x0, ey = y1 - y0, ez = z1 - z0
    const axis = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2
    // Partial sort around the median (nth element).
    const mid = (start + end) >> 1
    let lo = start, hi = end - 1
    const ord = this.order
    while (lo < hi) {
      const pivot = cent[ord[(lo + hi) >> 1]! * 3 + axis]!
      let i = lo, j = hi
      while (i <= j) {
        while (cent[ord[i]! * 3 + axis]! < pivot) i++
        while (cent[ord[j]! * 3 + axis]! > pivot) j--
        if (i <= j) {
          const t = ord[i]!
          ord[i] = ord[j]!
          ord[j] = t
          i++
          j--
        }
      }
      if (mid <= j) hi = j
      else if (mid >= i) lo = i
      else break
    }
    const left = this.build(start, mid, cent)
    const right = this.build(mid, end, cent)
    this.link[node * 2] = left
    this.link[node * 2 + 1] = right
    return node
  }

  /** Nearest hit of the ray origin + t·dir (dir need not be unit; distance is in dir lengths when not), t in [0, maxDistance]. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDistance = Infinity, twoSided = true): RayHit | null {
    if (this.nodes === 0) return null
    const l = Math.hypot(dx, dy, dz) || 1
    dx /= l
    dy /= l
    dz /= l
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz
    const stack = new Int32Array(64)
    let top = 0
    stack[top++] = 0
    let bestT = maxDistance
    let bestTri = -1
    let bu = 0, bv = 0
    const p = this.positions
    const idx = this.indices
    const b = this.box
    while (top) {
      const n = stack[--top]!
      // Slab test.
      let t0 = 0, t1 = bestT
      const ax = (b[n * 6]! - ox) * ix, bx = (b[n * 6 + 3]! - ox) * ix
      t0 = Math.max(t0, Math.min(ax, bx))
      t1 = Math.min(t1, Math.max(ax, bx))
      const ay = (b[n * 6 + 1]! - oy) * iy, by = (b[n * 6 + 4]! - oy) * iy
      t0 = Math.max(t0, Math.min(ay, by))
      t1 = Math.min(t1, Math.max(ay, by))
      const az = (b[n * 6 + 2]! - oz) * iz, bz = (b[n * 6 + 5]! - oz) * iz
      t0 = Math.max(t0, Math.min(az, bz))
      t1 = Math.min(t1, Math.max(az, bz))
      if (!(t0 <= t1)) continue
      const left = this.link[n * 2]!
      if (left < 0) {
        const start = -1 - left
        const count = this.link[n * 2 + 1]!
        for (let i = start; i < start + count; i++) {
          const t = this.order[i]!
          const a = idx[t * 3]! * 3, c1 = idx[t * 3 + 1]! * 3, c2 = idx[t * 3 + 2]! * 3
          const e1x = p[c1]! - p[a]!, e1y = p[c1 + 1]! - p[a + 1]!, e1z = p[c1 + 2]! - p[a + 2]!
          const e2x = p[c2]! - p[a]!, e2y = p[c2 + 1]! - p[a + 1]!, e2z = p[c2 + 2]! - p[a + 2]!
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x
          const det = e1x * px + e1y * py + e1z * pz
          if (twoSided ? Math.abs(det) < 1e-12 : det < 1e-12) continue
          const inv = 1 / det
          const sx = ox - p[a]!, sy = oy - p[a + 1]!, sz = oz - p[a + 2]!
          const u = (sx * px + sy * py + sz * pz) * inv
          if (u < 0 || u > 1) continue
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x
          const v = (dx * qx + dy * qy + dz * qz) * inv
          if (v < 0 || u + v > 1) continue
          const tt = (e2x * qx + e2y * qy + e2z * qz) * inv
          if (tt >= 0 && tt < bestT) {
            bestT = tt
            bestTri = t
            bu = u
            bv = v
          }
        }
      } else if (top < 62) {
        stack[top++] = left
        stack[top++] = this.link[n * 2 + 1]!
      }
    }
    if (bestTri < 0) return null
    void bu
    void bv
    const a = idx[bestTri * 3]! * 3, c1 = idx[bestTri * 3 + 1]! * 3, c2 = idx[bestTri * 3 + 2]! * 3
    const e1x = p[c1]! - p[a]!, e1y = p[c1 + 1]! - p[a + 1]!, e1z = p[c1 + 2]! - p[a + 2]!
    const e2x = p[c2]! - p[a]!, e2y = p[c2 + 1]! - p[a + 1]!, e2z = p[c2 + 2]! - p[a + 2]!
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x
    const nl = Math.hypot(nx, ny, nz) || 1
    nx /= nl
    ny /= nl
    nz /= nl
    if (nx * dx + ny * dy + nz * dz > 0) {
      nx = -nx
      ny = -ny
      nz = -nz
    }
    return { distance: bestT, point: [ox + dx * bestT, oy + dy * bestT, oz + dz * bestT], normal: [nx, ny, nz], triangle: bestTri }
  }

  /** The surface straight below (x, from, z) within `depth`: the first thing a falling object meets. */
  groundBelow(x: number, from: number, z: number, depth = 100): RayHit | null {
    return this.raycast(x, from, z, 0, -1, 0, depth)
  }
}
