/**
 * The collider that comes with a splat made from the project's own content:
 * the solid geometry it was made from (Shapes and models with Collision, the
 * terrain), simplified and saved as `<name>.collider.glb` next to the splat.
 * Splat worlds' collision uses that file when it is there (see
 * src/shared/splat/collision), so a scene turned into a splat can be walked
 * on at once.
 *
 * Pure: triangle soups in, a small binary glTF out (positions and indices
 * only, one mesh, metres, Y up, in the splat's own frame).
 */

export interface TriangleSoup {
  /** xyz per vertex. */
  positions: Float32Array | number[]
  /** Three per triangle; omitted = every three vertices are a triangle. */
  indices?: Uint32Array | number[]
}

export interface ColliderMesh {
  positions: Float32Array
  indices: Uint32Array
}

/** Joins soups into one mesh. */
export function mergeSoups(soups: TriangleSoup[]): ColliderMesh {
  let nv = 0, ni = 0
  for (const s of soups) {
    nv += s.positions.length / 3
    ni += s.indices ? s.indices.length : s.positions.length / 3
  }
  const positions = new Float32Array(nv * 3)
  const indices = new Uint32Array(ni)
  let v = 0, i = 0
  for (const s of soups) {
    positions.set(s.positions, v * 3)
    const count = s.positions.length / 3
    if (s.indices) for (let k = 0; k < s.indices.length; k++) indices[i++] = s.indices[k]! + v
    else for (let k = 0; k < count; k++) indices[i++] = k + v
    v += count
  }
  return { positions, indices }
}

/**
 * Vertex clustering: every vertex snaps to the mean of its cell (size `cell`
 * metres), triangles that collapse are dropped, duplicates are removed. Keeps
 * walls and floors where they are to within a cell; enough for walking.
 */
export function simplifyMesh(mesh: ColliderMesh, cell: number): ColliderMesh {
  if (!(cell > 0)) return mesh
  const n = mesh.positions.length / 3
  const ids = new Map<string, number>()
  const remap = new Uint32Array(n)
  const sums: number[] = []
  for (let v = 0; v < n; v++) {
    const x = mesh.positions[v * 3]!, y = mesh.positions[v * 3 + 1]!, z = mesh.positions[v * 3 + 2]!
    const key = `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`
    let id = ids.get(key)
    if (id === undefined) {
      id = ids.size
      ids.set(key, id)
      sums.push(0, 0, 0, 0)
    }
    sums[id * 4] = sums[id * 4]! + x
    sums[id * 4 + 1] = sums[id * 4 + 1]! + y
    sums[id * 4 + 2] = sums[id * 4 + 2]! + z
    sums[id * 4 + 3] = sums[id * 4 + 3]! + 1
    remap[v] = id
  }
  const positions = new Float32Array(ids.size * 3)
  for (let id = 0; id < ids.size; id++) {
    const c = sums[id * 4 + 3]!
    positions[id * 3] = sums[id * 4]! / c
    positions[id * 3 + 1] = sums[id * 4 + 1]! / c
    positions[id * 3 + 2] = sums[id * 4 + 2]! / c
  }
  const seen = new Set<string>()
  const out: number[] = []
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = remap[mesh.indices[t]!]!, b = remap[mesh.indices[t + 1]!]!, c = remap[mesh.indices[t + 2]!]!
    if (a === b || b === c || a === c) continue
    const sorted = [a, b, c].sort((p, q) => p - q).join(',')
    if (seen.has(sorted)) continue
    seen.add(sorted)
    out.push(a, b, c)
  }
  return { positions, indices: Uint32Array.from(out) }
}

/** A height field (row-major, `nx` x `nz` samples from `x0, z0`, `step` apart) as triangles. */
export function heightfieldSoup(heights: ArrayLike<number>, nx: number, nz: number, x0: number, z0: number, step: number): TriangleSoup {
  const positions = new Float32Array(nx * nz * 3)
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i
      positions[k * 3] = x0 + i * step
      positions[k * 3 + 1] = heights[k]!
      positions[k * 3 + 2] = z0 + j * step
    }
  }
  const indices: number[] = []
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1
      if (![a, b, c, d].every((v) => Number.isFinite(heights[v]!))) continue
      indices.push(a, c, b, b, c, d)
    }
  }
  return { positions, indices }
}

/** Binary glTF 2.0 with one mesh (positions + indices). */
export function encodeColliderGlb(mesh: ColliderMesh, name = 'collider'): Uint8Array {
  const vcount = mesh.positions.length / 3
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let v = 0; v < vcount; v++) {
    for (let a = 0; a < 3; a++) {
      const x = mesh.positions[v * 3 + a]!
      if (x < min[a]!) min[a] = x
      if (x > max[a]!) max[a] = x
    }
  }
  if (!vcount) { min.fill(0); max.fill(0) }
  const posBytes = mesh.positions.byteLength
  const idxBytes = mesh.indices.byteLength
  const binLength = posBytes + idxBytes
  const json = {
    asset: { version: '2.0', generator: 'Foliage splat collider' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{ name, primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
    buffers: [{ byteLength: binLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes, target: 34962 },
      { buffer: 0, byteOffset: posBytes, byteLength: idxBytes, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vcount, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5125, count: mesh.indices.length, type: 'SCALAR' },
    ],
  }
  let text = JSON.stringify(json)
  while (text.length % 4) text += ' '
  const jsonBytes = new TextEncoder().encode(text)
  const total = 12 + 8 + jsonBytes.length + 8 + binLength
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, total, true)
  view.setUint32(12, jsonBytes.length, true)
  view.setUint32(16, 0x4e4f534a, true)
  out.set(jsonBytes, 20)
  let o = 20 + jsonBytes.length
  view.setUint32(o, binLength, true)
  view.setUint32(o + 4, 0x004e4942, true)
  o += 8
  out.set(new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, posBytes), o)
  out.set(new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, idxBytes), o + posBytes)
  return out
}

/** Reads back what `encodeColliderGlb` wrote (tests, checks). */
export function decodeColliderGlb(bytes: Uint8Array): ColliderMesh {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Not a binary glTF file.')
  const jsonLength = view.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as { accessors: { count: number }[]; bufferViews: { byteOffset: number; byteLength: number }[] }
  const bin = 20 + jsonLength + 8
  const pv = json.bufferViews[0]!, iv = json.bufferViews[1]!
  const positions = new Float32Array(bytes.slice(bin + pv.byteOffset, bin + pv.byteOffset + pv.byteLength).buffer)
  const indices = new Uint32Array(bytes.slice(bin + iv.byteOffset, bin + iv.byteOffset + iv.byteLength).buffer)
  return { positions, indices }
}
