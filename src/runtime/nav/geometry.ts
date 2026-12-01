/**
 * What the navmesh is baked from: the triangles of Rapier colliders, in world
 * space. Each collider becomes a "piece": its world bounds plus either its
 * triangles (boxes, balls, capsules, cylinders, cones, convex hulls, meshes)
 * or, for terrain heightfields, its heights (only the part a tile needs is
 * turned into triangles, so a big terrain costs nothing up front).
 *
 * Convex shapes are wound so every face points outward (Recast tells floors
 * from walls by the face normal); mesh colliders keep their own winding.
 */
import type RAPIER from '@dimforge/rapier3d-compat'

export interface Box {
  minX: number
  minY: number
  minZ: number
  maxX: number
  maxY: number
  maxZ: number
}

export interface Rect {
  minX: number
  minZ: number
  maxX: number
  maxZ: number
}

/** A heightfield in world space (rows along Z, columns along X, heights column by column, as Rapier keeps them). */
export interface Field {
  x0: number
  z0: number
  y0: number
  rows: number
  cols: number
  dx: number
  dz: number
  sy: number
  heights: Float32Array
}

export interface Piece {
  box: Box
  /** Triangles (world xyz) and their corners, or null for a heightfield. */
  positions: Float32Array | null
  indices: Uint32Array | null
  field: Field | null
}

/** Grows triangle lists for one tile. */
export class TriangleSink {
  positions: number[] = []
  indices: number[] = []
  get triangles(): number {
    return this.indices.length / 3
  }
  clear(): void {
    this.positions.length = 0
    this.indices.length = 0
  }
}

// Shape type numbers (RAPIER.ShapeType), kept here so this file needs no runtime import of Rapier.
const BALL = 0
const CUBOID = 1
const CAPSULE = 2
const TRIANGLE = 5
const TRIMESH = 6
const HEIGHTFIELD = 7
const CONVEX = 9
const CYLINDER = 10
const CONE = 11
const ROUND_CUBOID = 12
const ROUND_CYLINDER = 14
const ROUND_CONE = 15
const ROUND_CONVEX = 16

const SEGMENTS = 10

/** A solid of revolution around Y from a profile of (radius, y) points, bottom to top. */
function lathe(profile: [number, number][]): { p: number[]; i: number[] } {
  const p: number[] = []
  const i: number[] = []
  const ring: number[] = []
  for (const [r, y] of profile) {
    ring.push(p.length / 3)
    if (r <= 1e-6) p.push(0, y, 0)
    else for (let s = 0; s < SEGMENTS; s++) {
      const a = (s / SEGMENTS) * Math.PI * 2
      p.push(Math.cos(a) * r, y, Math.sin(a) * r)
    }
  }
  for (let k = 0; k + 1 < profile.length; k++) {
    const a = ring[k]!
    const b = ring[k + 1]!
    const ra = profile[k]![0] > 1e-6
    const rb = profile[k + 1]![0] > 1e-6
    for (let s = 0; s < SEGMENTS; s++) {
      const n = (s + 1) % SEGMENTS
      if (ra && rb) i.push(a + s, b + s, b + n, a + s, b + n, a + n)
      else if (ra) i.push(a + s, b, a + n)
      else if (rb) i.push(a, b + s, b + n)
    }
  }
  return { p, i }
}

function boxMesh(hx: number, hy: number, hz: number): { p: number[]; i: number[] } {
  const p: number[] = []
  for (const z of [-hz, hz]) for (const y of [-hy, hy]) for (const x of [-hx, hx]) p.push(x, y, z)
  // Corner index = x + 2y + 4z (0 or 1 each).
  const i = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3]
  return { p, i }
}

/** Every face of a convex mesh (centered near the origin) wound outward. */
function outward(p: number[], i: number[]): void {
  let cx = 0
  let cy = 0
  let cz = 0
  const n = p.length / 3
  for (let k = 0; k < n; k++) {
    cx += p[k * 3]!
    cy += p[k * 3 + 1]!
    cz += p[k * 3 + 2]!
  }
  cx /= n || 1
  cy /= n || 1
  cz /= n || 1
  for (let t = 0; t < i.length; t += 3) {
    const a = i[t]! * 3
    const b = i[t + 1]! * 3
    const c = i[t + 2]! * 3
    const ux = p[b]! - p[a]!
    const uy = p[b + 1]! - p[a + 1]!
    const uz = p[b + 2]! - p[a + 2]!
    const vx = p[c]! - p[a]!
    const vy = p[c + 1]! - p[a + 1]!
    const vz = p[c + 2]! - p[a + 2]!
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    const mx = (p[a]! + p[b]! + p[c]!) / 3 - cx
    const my = (p[a + 1]! + p[b + 1]! + p[c + 1]!) / 3 - cy
    const mz = (p[a + 2]! + p[b + 2]! + p[c + 2]!) / 3 - cz
    if (nx * mx + ny * my + nz * mz < 0) {
      i[t + 1] = c / 3
      i[t + 2] = b / 3
    }
  }
}

/** Local mesh of a shape (null: a heightfield or a shape that is not baked). */
function localMesh(shape: RAPIER.Shape): { p: number[]; i: number[]; convex: boolean } | null {
  const s = shape as unknown as Record<string, any>
  const border = typeof s.borderRadius === 'number' ? (s.borderRadius as number) : 0
  switch (shape.type as number) {
    case CUBOID:
    case ROUND_CUBOID: {
      const h = s.halfExtents as { x: number; y: number; z: number }
      return { ...boxMesh(h.x + border, h.y + border, h.z + border), convex: true }
    }
    case BALL: {
      const r = s.radius as number
      const profile: [number, number][] = [[0, -r]]
      for (let k = 1; k < 6; k++) {
        const a = -Math.PI / 2 + (k / 6) * Math.PI
        profile.push([Math.cos(a) * r, Math.sin(a) * r])
      }
      profile.push([0, r])
      return { ...lathe(profile), convex: true }
    }
    case CAPSULE: {
      const r = s.radius as number
      const h = s.halfHeight as number
      const c = Math.SQRT1_2
      return { ...lathe([[0, -h - r], [r * c, -h - r * c], [r, -h], [r, h], [r * c, h + r * c], [0, h + r]]), convex: true }
    }
    case CYLINDER:
    case ROUND_CYLINDER: {
      const r = (s.radius as number) + border
      const h = (s.halfHeight as number) + border
      return { ...lathe([[0, -h], [r, -h], [r, h], [0, h]]), convex: true }
    }
    case CONE:
    case ROUND_CONE: {
      const r = (s.radius as number) + border
      const h = (s.halfHeight as number) + border
      return { ...lathe([[0, -h], [r, -h], [0, h]]), convex: true }
    }
    case CONVEX:
    case ROUND_CONVEX: {
      const v = s.vertices as Float32Array
      const idx = s.indices as Uint32Array | null | undefined
      if (idx && idx.length >= 3) return { p: Array.from(v), i: Array.from(idx), convex: true }
      // No faces given: its bounds.
      let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
      for (let k = 0; k < v.length; k += 3) {
        minX = Math.min(minX, v[k]!); maxX = Math.max(maxX, v[k]!)
        minY = Math.min(minY, v[k + 1]!); maxY = Math.max(maxY, v[k + 1]!)
        minZ = Math.min(minZ, v[k + 2]!); maxZ = Math.max(maxZ, v[k + 2]!)
      }
      if (!Number.isFinite(minX)) return null
      const b = boxMesh((maxX - minX) / 2 + border, (maxY - minY) / 2 + border, (maxZ - minZ) / 2 + border)
      for (let k = 0; k < b.p.length; k += 3) {
        b.p[k] = b.p[k]! + (minX + maxX) / 2
        b.p[k + 1] = b.p[k + 1]! + (minY + maxY) / 2
        b.p[k + 2] = b.p[k + 2]! + (minZ + maxZ) / 2
      }
      return { ...b, convex: true }
    }
    case TRIMESH:
      return { p: Array.from(s.vertices as Float32Array), i: Array.from(s.indices as Uint32Array), convex: false }
    case TRIANGLE: {
      const a = s.a, b = s.b, c = s.c
      return { p: [a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z], i: [0, 1, 2], convex: false }
    }
    default:
      return null
  }
}

function emptyBox(): Box {
  return { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity }
}

/** The collider as a piece to bake (world space), or null when its shape isn't baked. */
export function pieceOf(collider: RAPIER.Collider): Piece | null {
  const shape = collider.shape
  const t = collider.translation()
  const q = collider.rotation()
  if ((shape.type as number) === HEIGHTFIELD) {
    const s = shape as unknown as { nrows: number; ncols: number; heights: Float32Array; scale: { x: number; y: number; z: number } }
    // Terrains keep heightfields axis-aligned (only the position is followed).
    let lo = Infinity
    let hi = -Infinity
    for (const h of s.heights) {
      if (h < lo) lo = h
      if (h > hi) hi = h
    }
    const field: Field = { x0: t.x - s.scale.x / 2, z0: t.z - s.scale.z / 2, y0: t.y, rows: s.nrows, cols: s.ncols, dx: s.scale.x / s.ncols, dz: s.scale.z / s.nrows, sy: s.scale.y, heights: s.heights }
    return { box: { minX: field.x0, maxX: field.x0 + s.scale.x, minZ: field.z0, maxZ: field.z0 + s.scale.z, minY: t.y + lo * s.scale.y, maxY: t.y + hi * s.scale.y }, positions: null, indices: null, field }
  }
  const mesh = localMesh(shape)
  if (!mesh || mesh.i.length < 3) return null
  if (mesh.convex) outward(mesh.p, mesh.i)
  const box = emptyBox()
  const out = new Float32Array(mesh.p.length)
  // Rotate by q, then move by t.
  const { x: qx, y: qy, z: qz, w: qw } = q
  for (let k = 0; k < mesh.p.length; k += 3) {
    const x = mesh.p[k]!
    const y = mesh.p[k + 1]!
    const z = mesh.p[k + 2]!
    const ix = qw * x + qy * z - qz * y
    const iy = qw * y + qz * x - qx * z
    const iz = qw * z + qx * y - qy * x
    const iw = -qx * x - qy * y - qz * z
    const wx = ix * qw + iw * -qx + iy * -qz - iz * -qy + t.x
    const wy = iy * qw + iw * -qy + iz * -qx - ix * -qz + t.y
    const wz = iz * qw + iw * -qz + ix * -qy - iy * -qx + t.z
    out[k] = wx
    out[k + 1] = wy
    out[k + 2] = wz
    if (wx < box.minX) box.minX = wx
    if (wx > box.maxX) box.maxX = wx
    if (wy < box.minY) box.minY = wy
    if (wy > box.maxY) box.maxY = wy
    if (wz < box.minZ) box.minZ = wz
    if (wz > box.maxZ) box.maxZ = wz
  }
  return { box, positions: out, indices: Uint32Array.from(mesh.i), field: null }
}

export function overlaps(box: Box | Rect, rect: Rect): boolean {
  return box.minX <= rect.maxX && box.maxX >= rect.minX && box.minZ <= rect.maxZ && box.maxZ >= rect.minZ
}

/**
 * Adds the piece's triangles that reach into `rect` to `sink`. `drop` leaves
 * out ground triangles (by their center) where nothing may walk (under water).
 */
export function appendPiece(piece: Piece, rect: Rect, sink: TriangleSink, drop?: ((x: number, y: number, z: number) => boolean) | null): void {
  const out = sink.positions
  const idx = sink.indices
  const f = piece.field
  if (f) {
    const j0 = Math.max(0, Math.floor((rect.minX - f.x0) / f.dx))
    const j1 = Math.min(f.cols, Math.ceil((rect.maxX - f.x0) / f.dx))
    const i0 = Math.max(0, Math.floor((rect.minZ - f.z0) / f.dz))
    const i1 = Math.min(f.rows, Math.ceil((rect.maxZ - f.z0) / f.dz))
    if (j1 <= j0 || i1 <= i0) return
    const base = out.length / 3
    const w = j1 - j0 + 1
    const stride = f.rows + 1
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) out.push(f.x0 + j * f.dx, f.y0 + f.heights[i + j * stride]! * f.sy, f.z0 + i * f.dz)
    }
    const at = (i: number, j: number) => base + (i - i0) * w + (j - j0)
    for (let i = i0; i < i1; i++) {
      for (let j = j0; j < j1; j++) {
        const a = at(i, j)
        const b = at(i + 1, j)
        const c = at(i + 1, j + 1)
        const d = at(i, j + 1)
        if (drop) {
          const cy = (out[a * 3 + 1]! + out[b * 3 + 1]! + out[c * 3 + 1]! + out[d * 3 + 1]!) / 4
          if (drop(f.x0 + (j + 0.5) * f.dx, cy, f.z0 + (i + 0.5) * f.dz)) continue
        }
        // Wound so the face points up.
        idx.push(a, b, c, a, c, d)
      }
    }
    return
  }
  const p = piece.positions!
  const tris = piece.indices!
  const base = out.length / 3
  // Small pieces go in whole; big meshes only with the triangles that reach the tile.
  if (tris.length <= 300) {
    for (let k = 0; k < p.length; k++) out.push(p[k]!)
    for (let k = 0; k < tris.length; k++) idx.push(base + tris[k]!)
    return
  }
  const map = new Map<number, number>()
  const vertex = (v: number) => {
    let n = map.get(v)
    if (n === undefined) {
      n = out.length / 3
      out.push(p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!)
      map.set(v, n)
    }
    return n
  }
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t]!
    const b = tris[t + 1]!
    const c = tris[t + 2]!
    const ax = p[a * 3]!, az = p[a * 3 + 2]!
    const bx = p[b * 3]!, bz = p[b * 3 + 2]!
    const cx = p[c * 3]!, cz = p[c * 3 + 2]!
    if (Math.max(ax, bx, cx) < rect.minX || Math.min(ax, bx, cx) > rect.maxX || Math.max(az, bz, cz) < rect.minZ || Math.min(az, bz, cz) > rect.maxZ) continue
    idx.push(vertex(a), vertex(b), vertex(c))
  }
}
