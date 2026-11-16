/**
 * Mesh simplification by quadric error (Garland & Heckbert): edges are
 * collapsed cheapest first, each vertex remembering the planes of the faces
 * it stood on, so flat floors and walls fold into a handful of big
 * triangles while steps, edges and table tops keep their shape. A collapse
 * is refused when it would flip a face, make a sliver or tear the surface
 * (the link condition), and locked vertices (chunk seams) never move.
 * Open borders are kept by planes standing on them.
 */
import type { IndexedMesh } from './mesh'

export interface SimplifyOptions {
  /** Stop when this many triangles remain (default 0: only the error limit). */
  targetTriangles?: number
  /** Largest distance (m) a collapse may move the surface (default 0.03). */
  maxError?: number
}

class MinHeap {
  private cost = new Float64Array(1024)
  private data = new Int32Array(1024 * 4)
  size = 0
  push(cost: number, a: number, b: number, sa: number, sb: number): void {
    if (this.size === this.cost.length) {
      const c = new Float64Array(this.size * 2)
      c.set(this.cost)
      this.cost = c
      const d = new Int32Array(this.size * 8)
      d.set(this.data)
      this.data = d
    }
    let i = this.size++
    const c = this.cost
    const d = this.data
    while (i > 0) {
      const p = (i - 1) >> 1
      if (c[p]! <= cost) break
      c[i] = c[p]!
      d[i * 4] = d[p * 4]!
      d[i * 4 + 1] = d[p * 4 + 1]!
      d[i * 4 + 2] = d[p * 4 + 2]!
      d[i * 4 + 3] = d[p * 4 + 3]!
      i = p
    }
    c[i] = cost
    d[i * 4] = a
    d[i * 4 + 1] = b
    d[i * 4 + 2] = sa
    d[i * 4 + 3] = sb
  }
  /** Pops the cheapest into `out` [cost, a, b, sa, sb]. */
  pop(out: number[]): void {
    const c = this.cost
    const d = this.data
    out[0] = c[0]!
    out[1] = d[0]!
    out[2] = d[1]!
    out[3] = d[2]!
    out[4] = d[3]!
    const n = --this.size
    if (n === 0) return
    const lc = c[n]!
    const l0 = d[n * 4]!, l1 = d[n * 4 + 1]!, l2 = d[n * 4 + 2]!, l3 = d[n * 4 + 3]!
    let i = 0
    for (;;) {
      const l = 2 * i + 1
      if (l >= n) break
      const r = l + 1
      const m = r < n && c[r]! < c[l]! ? r : l
      if (c[m]! >= lc) break
      c[i] = c[m]!
      d[i * 4] = d[m * 4]!
      d[i * 4 + 1] = d[m * 4 + 1]!
      d[i * 4 + 2] = d[m * 4 + 2]!
      d[i * 4 + 3] = d[m * 4 + 3]!
      i = m
    }
    c[i] = lc
    d[i * 4] = l0
    d[i * 4 + 1] = l1
    d[i * 4 + 2] = l2
    d[i * 4 + 3] = l3
  }
}

/** Plane quadric of (n, d) with weight w added to q at offset o (10 numbers: aa ab ac ad bb bc bd cc cd dd). */
function addPlane(q: Float64Array, o: number, a: number, b: number, c: number, d: number, w: number): void {
  q[o]! += a * a * w
  q[o + 1]! += a * b * w
  q[o + 2]! += a * c * w
  q[o + 3]! += a * d * w
  q[o + 4]! += b * b * w
  q[o + 5]! += b * c * w
  q[o + 6]! += b * d * w
  q[o + 7]! += c * c * w
  q[o + 8]! += c * d * w
  q[o + 9]! += d * d * w
}

function evalQ(q: Float64Array, x: number, y: number, z: number): number {
  return (
    q[0]! * x * x + 2 * q[1]! * x * y + 2 * q[2]! * x * z + 2 * q[3]! * x +
    q[4]! * y * y + 2 * q[5]! * y * z + 2 * q[6]! * y +
    q[7]! * z * z + 2 * q[8]! * z + q[9]!
  )
}

export function simplifyMesh(mesh: IndexedMesh, options: SimplifyOptions = {}): IndexedMesh {
  const V = mesh.positions.length / 3
  const F = mesh.indices.length / 3
  if (F === 0) return { positions: new Float32Array(0), indices: new Uint32Array(0) }
  const maxCost = (options.maxError ?? 0.03) ** 2
  const target = options.targetTriangles ?? 0
  const P = new Float64Array(mesh.positions)
  const tri = new Int32Array(mesh.indices)
  const faceAlive = new Uint8Array(F).fill(1)
  const locked = mesh.locked ? new Uint8Array(mesh.locked) : new Uint8Array(V)
  const vAlive = new Uint8Array(V).fill(1)
  const stamp = new Int32Array(V)
  const vf: number[][] = Array.from({ length: V }, () => [])
  for (let f = 0; f < F; f++) for (let k = 0; k < 3; k++) vf[tri[f * 3 + k]!]!.push(f)
  const Q = new Float64Array(V * 10)
  const normal = (f: number, out: Float64Array): number => {
    const a = tri[f * 3]!, b = tri[f * 3 + 1]!, c = tri[f * 3 + 2]!
    const ux = P[b * 3]! - P[a * 3]!, uy = P[b * 3 + 1]! - P[a * 3 + 1]!, uz = P[b * 3 + 2]! - P[a * 3 + 2]!
    const vx = P[c * 3]! - P[a * 3]!, vy = P[c * 3 + 1]! - P[a * 3 + 1]!, vz = P[c * 3 + 2]! - P[a * 3 + 2]!
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz)
    out[0] = l > 0 ? nx / l : 0
    out[1] = l > 0 ? ny / l : 0
    out[2] = l > 0 ? nz / l : 0
    return l / 2
  }
  const n3 = new Float64Array(3)
  for (let f = 0; f < F; f++) {
    const area = normal(f, n3)
    if (area <= 0) continue
    const a = tri[f * 3]!
    const d = -(n3[0]! * P[a * 3]! + n3[1]! * P[a * 3 + 1]! + n3[2]! * P[a * 3 + 2]!)
    for (let k = 0; k < 3; k++) addPlane(Q, tri[f * 3 + k]! * 10, n3[0]!, n3[1]!, n3[2]!, d, 1)
  }
  // Open borders: a plane through each border edge, standing on its face, weighted strongly.
  const edgeFaces = new Map<number, number>()
  const ekey = (a: number, b: number) => (a < b ? a * V + b : b * V + a)
  for (let f = 0; f < F; f++) for (let k = 0; k < 3; k++) {
    const key = ekey(tri[f * 3 + k]!, tri[f * 3 + ((k + 1) % 3)]!)
    edgeFaces.set(key, (edgeFaces.get(key) ?? 0) + 1)
  }
  for (let f = 0; f < F; f++) {
    for (let k = 0; k < 3; k++) {
      const a = tri[f * 3 + k]!, b = tri[f * 3 + ((k + 1) % 3)]!
      if (edgeFaces.get(ekey(a, b)) !== 1) continue
      normal(f, n3)
      const ex = P[b * 3]! - P[a * 3]!, ey = P[b * 3 + 1]! - P[a * 3 + 1]!, ez = P[b * 3 + 2]! - P[a * 3 + 2]!
      let px = ey * n3[2]! - ez * n3[1]!, py = ez * n3[0]! - ex * n3[2]!, pz = ex * n3[1]! - ey * n3[0]!
      const l = Math.hypot(px, py, pz)
      if (l <= 0) continue
      px /= l
      py /= l
      pz /= l
      const d = -(px * P[a * 3]! + py * P[a * 3 + 1]! + pz * P[a * 3 + 2]!)
      addPlane(Q, a * 10, px, py, pz, d, 10)
      addPlane(Q, b * 10, px, py, pz, d, 10)
    }
  }
  const q = new Float64Array(10)
  const best = new Float64Array(4)
  /** Cost and position of collapsing edge (a, b) into `best` [x, y, z, cost]; Infinity when not allowed. */
  const plan = (a: number, b: number): number => {
    if (locked[a] && locked[b]) return Infinity
    for (let i = 0; i < 10; i++) q[i] = Q[a * 10 + i]! + Q[b * 10 + i]!
    if (locked[a] || locked[b]) {
      const k = locked[a] ? a : b
      best[0] = P[k * 3]!
      best[1] = P[k * 3 + 1]!
      best[2] = P[k * 3 + 2]!
      return (best[3] = evalQ(q, best[0]!, best[1]!, best[2]!))
    }
    // Solve the 3x3 system for the optimal point.
    const a00 = q[0]!, a01 = q[1]!, a02 = q[2]!, a11 = q[4]!, a12 = q[5]!, a22 = q[7]!
    const det = a00 * (a11 * a22 - a12 * a12) - a01 * (a01 * a22 - a12 * a02) + a02 * (a01 * a12 - a11 * a02)
    let bx = 0, by = 0, bz = 0, bc = Infinity
    const mx = (P[a * 3]! + P[b * 3]!) / 2, my = (P[a * 3 + 1]! + P[b * 3 + 1]!) / 2, mz = (P[a * 3 + 2]! + P[b * 3 + 2]!) / 2
    if (Math.abs(det) > 1e-10) {
      const r0 = -q[3]!, r1 = -q[6]!, r2 = -q[8]!
      const x = (r0 * (a11 * a22 - a12 * a12) - a01 * (r1 * a22 - a12 * r2) + a02 * (r1 * a12 - a11 * r2)) / det
      const y = (a00 * (r1 * a22 - a12 * r2) - r0 * (a01 * a22 - a12 * a02) + a02 * (a01 * r2 - r1 * a02)) / det
      const z = (a00 * (a11 * r2 - r1 * a12) - a01 * (a01 * r2 - r1 * a02) + r0 * (a01 * a12 - a11 * a02)) / det
      // Only trust it near the edge (ill-conditioned flats can throw it far).
      const len = Math.hypot(P[a * 3]! - P[b * 3]!, P[a * 3 + 1]! - P[b * 3 + 1]!, P[a * 3 + 2]! - P[b * 3 + 2]!)
      if (Math.hypot(x - mx, y - my, z - mz) < len * 2) {
        bx = x; by = y; bz = z
        bc = evalQ(q, x, y, z)
      }
    }
    for (let k = 0; k < 3; k++) {
      const x = k === 0 ? P[a * 3]! : k === 1 ? P[b * 3]! : mx
      const y = k === 0 ? P[a * 3 + 1]! : k === 1 ? P[b * 3 + 1]! : my
      const z = k === 0 ? P[a * 3 + 2]! : k === 1 ? P[b * 3 + 2]! : mz
      const c = evalQ(q, x, y, z)
      if (c < bc) {
        bc = c
        bx = x; by = y; bz = z
      }
    }
    best[0] = bx
    best[1] = by
    best[2] = bz
    return (best[3] = Math.max(0, bc))
  }
  const heap = new MinHeap()
  for (const key of edgeFaces.keys()) {
    const a = Math.floor(key / V), b = key % V
    const c = plan(a, b)
    if (c <= maxCost) heap.push(c, a, b, 0, 0)
  }
  let faces = 0
  for (let f = 0; f < F; f++) if (faceAlive[f]) faces++
  const out = [0, 0, 0, 0, 0]
  const mark = new Int32Array(V)
  let markId = 0
  while (heap.size && faces > target) {
    heap.pop(out)
    const cost = out[0]!
    let a = out[1]!, b = out[2]!
    if (cost > maxCost) break
    if (!vAlive[a] || !vAlive[b] || stamp[a] !== out[3] || stamp[b] !== out[4]) continue
    const c = plan(a, b)
    if (!(c <= maxCost)) continue
    // Keep the locked one (it does not move).
    if (locked[b]) [a, b] = [b, a]
    const nx = best[0]!, ny = best[1]!, nz = best[2]!
    // Link condition: shared neighbours = faces on the edge.
    markId++
    let shared = 0
    let edgeTris = 0
    const fa = vf[a]!, fb = vf[b]!
    for (let i = 0; i < fa.length; i++) {
      const f = fa[i]!
      if (!faceAlive[f]) continue
      mark[tri[f * 3]!] = markId
      mark[tri[f * 3 + 1]!] = markId
      mark[tri[f * 3 + 2]!] = markId
    }
    const seenId = ++markId
    for (let i = 0; i < fb.length; i++) {
      const f = fb[i]!
      if (!faceAlive[f]) continue
      const t0 = tri[f * 3]!, t1 = tri[f * 3 + 1]!, t2 = tri[f * 3 + 2]!
      if (t0 === a || t1 === a || t2 === a) edgeTris++
      for (let k = 0; k < 3; k++) {
        const w = k === 0 ? t0 : k === 1 ? t1 : t2
        if (w !== a && w !== b && mark[w] === seenId - 1) {
          mark[w] = seenId
          shared++
        }
      }
    }
    if (shared !== edgeTris || edgeTris === 0) continue
    // Faces must not flip or collapse into slivers.
    let ok = true
    for (let side = 0; side < 2 && ok; side++) {
      const list = side === 0 ? fa : fb
      for (let i = 0; i < list.length; i++) {
        const f = list[i]!
        if (!faceAlive[f]) continue
        const i0 = tri[f * 3]!, i1 = tri[f * 3 + 1]!, i2 = tri[f * 3 + 2]!
        const m0 = i0 === a || i0 === b, m1 = i1 === a || i1 === b, m2 = i2 === a || i2 === b
        if ((m0 ? 1 : 0) + (m1 ? 1 : 0) + (m2 ? 1 : 0) >= 2) continue
        const ax = P[i0 * 3]!, ay = P[i0 * 3 + 1]!, az = P[i0 * 3 + 2]!
        const bx = P[i1 * 3]!, by = P[i1 * 3 + 1]!, bz = P[i1 * 3 + 2]!
        const cx = P[i2 * 3]!, cy = P[i2 * 3 + 1]!, cz = P[i2 * 3 + 2]!
        // Old normal.
        let ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az
        const ox = uy * vz - uz * vy, oy = uz * vx - ux * vz, oz = ux * vy - uy * vx
        // New corners.
        const Ax = m0 ? nx : ax, Ay = m0 ? ny : ay, Az = m0 ? nz : az
        const Bx = m1 ? nx : bx, By = m1 ? ny : by, Bz = m1 ? nz : bz
        const Cx = m2 ? nx : cx, Cy = m2 ? ny : cy, Cz = m2 ? nz : cz
        ux = Bx - Ax; uy = By - Ay; uz = Bz - Az; vx = Cx - Ax; vy = Cy - Ay; vz = Cz - Az
        const qx = uy * vz - uz * vy, qy = uz * vx - ux * vz, qz = ux * vy - uy * vx
        const lo = Math.sqrt(ox * ox + oy * oy + oz * oz), ln = Math.sqrt(qx * qx + qy * qy + qz * qz)
        if (ln < 2e-9 || (ox * qx + oy * qy + oz * qz) < 0.3 * lo * ln) {
          ok = false
          break
        }
        // Sliver: twice the area against the longest edge squared.
        const e0 = ux * ux + uy * uy + uz * uz, e1 = vx * vx + vy * vy + vz * vz
        const wx = Cx - Bx, wy = Cy - By, wz = Cz - Bz
        const e2 = wx * wx + wy * wy + wz * wz
        if (ln / Math.max(e0, e1, e2) < 0.02) {
          ok = false
          break
        }
      }
    }
    if (!ok) continue
    // Collapse b into a.
    P[a * 3] = nx
    P[a * 3 + 1] = ny
    P[a * 3 + 2] = nz
    for (let i = 0; i < 10; i++) Q[a * 10 + i]! += Q[b * 10 + i]!
    vAlive[b] = 0
    for (let i = 0; i < fb.length; i++) {
      const f = fb[i]!
      if (!faceAlive[f]) continue
      if (tri[f * 3] === a || tri[f * 3 + 1] === a || tri[f * 3 + 2] === a) {
        faceAlive[f] = 0
        faces--
        continue
      }
      for (let k = 0; k < 3; k++) if (tri[f * 3 + k] === b) tri[f * 3 + k] = a
      fa.push(f)
    }
    vf[b] = []
    // Drop dead faces from a's list now and then.
    if (fa.length > 24) {
      let w = 0
      for (let i = 0; i < fa.length; i++) if (faceAlive[fa[i]!]) fa[w++] = fa[i]!
      fa.length = w
    }
    stamp[a]!++
    // New costs for a's edges.
    const nbId = ++markId
    for (let i = 0; i < fa.length; i++) {
      const f = fa[i]!
      if (!faceAlive[f]) continue
      for (let k = 0; k < 3; k++) {
        const w = tri[f * 3 + k]!
        if (w === a || mark[w] === nbId) continue
        mark[w] = nbId
        const c2 = plan(a, w)
        if (c2 <= maxCost) heap.push(c2, a, w, stamp[a]!, stamp[w]!)
      }
    }
  }
  // Compact.
  const remap = new Int32Array(V).fill(-1)
  const pos: number[] = []
  const lock: number[] = []
  const idx: number[] = []
  for (let f = 0; f < F; f++) {
    if (!faceAlive[f]) continue
    for (let k = 0; k < 3; k++) {
      const v = tri[f * 3 + k]!
      if (remap[v] === -1) {
        remap[v] = pos.length / 3
        pos.push(P[v * 3]!, P[v * 3 + 1]!, P[v * 3 + 2]!)
        lock.push(locked[v]!)
      }
      idx.push(remap[v]!)
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx), locked: mesh.locked ? new Uint8Array(lock) : undefined }
}
