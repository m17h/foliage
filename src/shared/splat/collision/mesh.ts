/**
 * Surface from a voxel field: naive surface nets. One vertex per cell the
 * surface passes through (the mean of the crossings on the cell's edges),
 * one quad per voxel edge that crosses the surface. Fewer, better-shaped
 * triangles than marching cubes, always closed where the field is, and easy
 * to simplify afterwards. Quads face out of the solid (from inside > iso to
 * outside).
 *
 * Chunks: only edges whose first voxel is inside `core` make quads, so
 * neighbouring chunks (sharing their overlap's field) meet without double
 * faces; vertices of cells on the core's border are marked `locked` so
 * simplification keeps the seam where both chunks put it.
 */

export interface FieldGrid {
  nx: number
  ny: number
  nz: number
  h: number
  origin: [number, number, number]
}

export interface IndexedMesh {
  positions: Float32Array
  indices: Uint32Array
  /** 1 for vertices that must not move (chunk seams). */
  locked?: Uint8Array
}

export interface Core {
  min: [number, number, number]
  max: [number, number, number]
}

const CORNERS = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
  [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
] as const
const EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
] as const

export function surfaceNets(field: Float32Array, g: FieldGrid, iso = 0.5, core?: Core): IndexedMesh {
  const { nx, ny, nz, h } = g
  const [ox, oy, oz] = g.origin
  const c0 = core?.min ?? [0, 0, 0]
  const c1 = core?.max ?? [nx, ny, nz]
  const cx = nx - 1, cy = ny - 1, cz = nz - 1
  const cellVert = new Int32Array(Math.max(0, cx * cy * cz)).fill(-1)
  const pos: number[] = []
  const lock: number[] = []
  const idx: number[] = []
  const sxy = nx * ny
  const val = (x: number, y: number, z: number) => field[x + nx * y + sxy * z]!
  const vertexOf = (x: number, y: number, z: number): number => {
    const ci = x + cx * (y + cy * z)
    const have = cellVert[ci]!
    if (have >= 0) return have
    const v = new Float64Array(8)
    for (let k = 0; k < 8; k++) v[k] = val(x + CORNERS[k]![0], y + CORNERS[k]![1], z + CORNERS[k]![2])
    let sx = 0, sy = 0, sz = 0, n = 0
    for (const [a, b] of EDGES) {
      const va = v[a]!, vb = v[b]!
      if (va > iso === vb > iso) continue
      const t = (iso - va) / (vb - va)
      const A = CORNERS[a]!, B = CORNERS[b]!
      sx += A[0] + (B[0] - A[0]) * t
      sy += A[1] + (B[1] - A[1]) * t
      sz += A[2] + (B[2] - A[2]) * t
      n++
    }
    if (n === 0) {
      sx = sy = sz = 0.5
      n = 1
    }
    const id = pos.length / 3
    pos.push(ox + (x + sx / n) * h, oy + (y + sy / n) * h, oz + (z + sz / n) * h)
    const onSeam = x <= c0[0] - 1 || x >= c1[0] - 1 || y <= c0[1] - 1 || y >= c1[1] - 1 || z <= c0[2] - 1 || z >= c1[2] - 1
    lock.push(core && onSeam ? 1 : 0)
    cellVert[ci] = id
    return id
  }
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (flip) idx.push(a, d, c, a, c, b)
    else idx.push(a, b, c, a, c, d)
  }
  const xs = Math.max(0, c0[0]), xe = Math.min(nx, c1[0])
  const ys = Math.max(0, c0[1]), ye = Math.min(ny, c1[1])
  const zs = Math.max(0, c0[2]), ze = Math.min(nz, c1[2])
  for (let z = zs; z < ze; z++) {
    for (let y = ys; y < ye; y++) {
      for (let x = xs; x < xe; x++) {
        const inside = val(x, y, z) > iso
        // Edge along +x: cells (x, y-1..y, z-1..z), counter-clockwise seen from +x.
        if (x + 1 < nx && y >= 1 && y < cy && z >= 1 && z < cz && inside !== val(x + 1, y, z) > iso) {
          quad(vertexOf(x, y - 1, z - 1), vertexOf(x, y, z - 1), vertexOf(x, y, z), vertexOf(x, y - 1, z), !inside)
        }
        // Edge along +y: cells (x-1..x, y, z-1..z).
        if (y + 1 < ny && x >= 1 && x < cx && z >= 1 && z < cz && inside !== val(x, y + 1, z) > iso) {
          quad(vertexOf(x - 1, y, z - 1), vertexOf(x - 1, y, z), vertexOf(x, y, z), vertexOf(x, y, z - 1), !inside)
        }
        // Edge along +z: cells (x-1..x, y-1..y, z).
        if (z + 1 < nz && x >= 1 && x < cx && y >= 1 && y < cy && inside !== val(x, y, z + 1) > iso) {
          quad(vertexOf(x - 1, y - 1, z), vertexOf(x, y - 1, z), vertexOf(x, y, z), vertexOf(x - 1, y, z), !inside)
        }
      }
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx), locked: core ? new Uint8Array(lock) : undefined }
}
