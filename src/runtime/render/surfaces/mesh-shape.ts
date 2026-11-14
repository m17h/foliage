/**
 * Shape data for "On edges" and "In crevices" on any mesh, computed once
 * per geometry when a layered material needs it: per vertex, how convex
 * (an edge or ridge) and how concave (a crevice or hollow) the surface is
 * around it, from the vertices sharing its position (hard edges included)
 * and its neighbors two rings out. Stored in the `surfCurv` attribute
 * (x edge, y cavity, 0..1).
 *
 * Shapes (box, cylinder, cone) get exact edges in the shader instead, from
 * the `surfShape` attribute (1 box, 2 cylinder, 3 cone).
 */
import { BufferAttribute, type BufferGeometry } from 'three'
import type { MeshShape } from '@shared/scene'

const SHAPE_CODES: Partial<Record<MeshShape, number>> = { box: 1, cylinder: 2, cone: 3 }

/** Marks a built-in Shape's geometry so the shader knows its edges. */
export function markShapeGeometry(geometry: BufferGeometry, shape: MeshShape): void {
  if (geometry.getAttribute('surfShape')) return
  const code = SHAPE_CODES[shape] ?? 0
  const count = geometry.getAttribute('position').count
  geometry.setAttribute('surfShape', new BufferAttribute(new Float32Array(count).fill(code), 1))
}

/**
 * Pure: per-vertex edge and cavity (0..1) from positions, normals and
 * triangles. Vertices at the same position are welded (split normals at
 * hard edges count as a sharp edge).
 */
export function computeCurvature(positions: ArrayLike<number>, normals: ArrayLike<number>, index: ArrayLike<number> | null, scale = 1): Float32Array {
  const count = positions.length / 3
  // Weld by position.
  const keyOf = (i: number) => `${Math.round(positions[i * 3]! * 1e4)},${Math.round(positions[i * 3 + 1]! * 1e4)},${Math.round(positions[i * 3 + 2]! * 1e4)}`
  const groupOf = new Int32Array(count)
  const groups = new Map<string, number>()
  let g = 0
  for (let i = 0; i < count; i++) {
    const k = keyOf(i)
    let id = groups.get(k)
    if (id === undefined) {
      id = g++
      groups.set(k, id)
    }
    groupOf[i] = id
  }
  const gp = new Float32Array(g * 3)
  const gn = new Float32Array(g * 3)
  for (let i = 0; i < count; i++) {
    const id = groupOf[i]!
    gp[id * 3] = positions[i * 3]!
    gp[id * 3 + 1] = positions[i * 3 + 1]!
    gp[id * 3 + 2] = positions[i * 3 + 2]!
    gn[id * 3] = gn[id * 3]! + normals[i * 3]!
    gn[id * 3 + 1] = gn[id * 3 + 1]! + normals[i * 3 + 1]!
    gn[id * 3 + 2] = gn[id * 3 + 2]! + normals[i * 3 + 2]!
  }
  for (let id = 0; id < g; id++) {
    const l = Math.hypot(gn[id * 3]!, gn[id * 3 + 1]!, gn[id * 3 + 2]!) || 1
    gn[id * 3] = gn[id * 3]! / l
    gn[id * 3 + 1] = gn[id * 3 + 1]! / l
    gn[id * 3 + 2] = gn[id * 3 + 2]! / l
  }
  // Neighbors through triangles.
  const neighbors: Set<number>[] = Array.from({ length: g }, () => new Set<number>())
  const tri = index ?? Array.from({ length: count }, (_, i) => i)
  for (let t = 0; t + 2 < tri.length; t += 3) {
    const a = groupOf[tri[t]!]!
    const b = groupOf[tri[t + 1]!]!
    const c = groupOf[tri[t + 2]!]!
    neighbors[a]!.add(b).add(c)
    neighbors[b]!.add(a).add(c)
    neighbors[c]!.add(a).add(b)
  }
  // Mean curvature sign along the (welded) normal: + convex, - concave.
  const curv = new Float32Array(g)
  for (let id = 0; id < g; id++) {
    let sum = 0
    let n = 0
    for (const j of neighbors[id]!) {
      const dx = gp[j * 3]! - gp[id * 3]!
      const dy = gp[j * 3 + 1]! - gp[id * 3 + 1]!
      const dz = gp[j * 3 + 2]! - gp[id * 3 + 2]!
      const len = Math.hypot(dx, dy, dz)
      if (len < 1e-9) continue
      // Neighbors below the tangent plane: convex here; above: concave.
      sum += -(dx * gn[id * 3]! + dy * gn[id * 3 + 1]! + dz * gn[id * 3 + 2]!) / len
      n++
    }
    curv[id] = n ? sum / n : 0
  }
  // Smooth over one more ring so a crease reads a little wider than one vertex.
  const smooth = new Float32Array(g)
  for (let id = 0; id < g; id++) {
    let sum = curv[id]! * 2
    let n = 2
    for (const j of neighbors[id]!) {
      sum += curv[j]!
      n++
    }
    smooth[id] = sum / n
  }
  // Split normals at a vertex: a hard edge (convex unless the faces fold inward).
  const hard = new Float32Array(g)
  for (let i = 0; i < count; i++) {
    const id = groupOf[i]!
    const d = normals[i * 3]! * gn[id * 3]! + normals[i * 3 + 1]! * gn[id * 3 + 1]! + normals[i * 3 + 2]! * gn[id * 3 + 2]!
    hard[id] = Math.max(hard[id]!, 1 - d)
  }
  const out = new Float32Array(count * 2)
  const k = 4 * scale
  for (let i = 0; i < count; i++) {
    const id = groupOf[i]!
    const c = smooth[id]!
    out[i * 2] = Math.min(1, Math.max(0, c * k) + (c >= -0.02 ? hard[id]! * 2 : 0))
    out[i * 2 + 1] = Math.min(1, Math.max(0, -c * k))
  }
  return out
}

const done = new WeakSet<BufferGeometry>()

/** Adds `surfCurv` to a model's geometry (once). Very large meshes are skipped (the shader then sees none). */
export function ensureCurvature(geometry: BufferGeometry): void {
  if (done.has(geometry) || geometry.getAttribute('surfCurv')) return
  done.add(geometry)
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  if (!position || !normal || position.count > 400_000) return
  const index = geometry.getIndex()
  const flat = (a: typeof position) => {
    const out = new Float32Array(a.count * 3)
    for (let i = 0; i < a.count; i++) {
      out[i * 3] = a.getX(i)
      out[i * 3 + 1] = a.getY(i)
      out[i * 3 + 2] = a.getZ(i)
    }
    return out
  }
  const values = computeCurvature(flat(position), flat(normal), index ? (index.array as ArrayLike<number>) : null)
  geometry.setAttribute('surfCurv', new BufferAttribute(values, 2))
}
