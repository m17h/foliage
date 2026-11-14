/**
 * Level of detail for terrains (CDLOD, after Filip Strugar's "Continuous
 * Distance-Dependent Level of Detail for Rendering Heightmaps"): a quadtree
 * of square chunks over the terrain, each drawn with the same grid of
 * GRID x GRID quads. Near the camera small chunks (one quad per sample),
 * farther away chunks twice, four times... as large. Every chunk lies within
 * the distance range of its level, and the vertex shader morphs vertices
 * towards the next coarser grid as they approach the end of that range, so
 * neighboring chunks of different levels meet exactly (no cracks) and
 * detail fades in smoothly (no popping).
 *
 * Pure math (no three.js): selection and the min/max height tree are unit
 * tested.
 */

/** Quads per chunk side. */
export const GRID = 32

export interface LodChunk {
  /** Terrain-local corner (meters). */
  x: number
  z: number
  size: number
  /** 0 = finest. Morph ranges are per level. */
  level: number
}

export interface LodSettings {
  /** Detail multiplier (1 default): ranges scale with it. */
  detail: number
}

/**
 * Min/max heights per chunk at every level (level 0 = finest chunks of GRID
 * cells), for bounding boxes in selection. Rebuilt for dirty regions only.
 */
export class HeightTree {
  readonly levels: number
  /** Per level: chunks per side and [min, max] pairs. */
  readonly sides: number[] = []
  readonly minmax: Float32Array[] = []

  constructor(
    readonly n: number,
    readonly resolution: number,
  ) {
    const leaves = Math.max(1, Math.ceil(resolution / GRID))
    let side = leaves
    let levels = 1
    while (side > 1) {
      side = Math.ceil(side / 2)
      levels++
    }
    this.levels = levels
    side = leaves
    for (let l = 0; l < levels; l++) {
      this.sides.push(side)
      this.minmax.push(new Float32Array(side * side * 2))
      side = Math.ceil(side / 2)
    }
  }

  /** Recomputes the leaves covering samples [x0, x1) x [z0, z1) and their ancestors. */
  update(heights: Float32Array, x0 = 0, z0 = 0, x1 = this.n, z1 = this.n): void {
    const n = this.n
    const side0 = this.sides[0]!
    const cx0 = Math.max(0, Math.floor((x0 - 1) / GRID))
    const cz0 = Math.max(0, Math.floor((z0 - 1) / GRID))
    const cx1 = Math.min(side0 - 1, Math.floor(x1 / GRID))
    const cz1 = Math.min(side0 - 1, Math.floor(z1 / GRID))
    const leaf = this.minmax[0]!
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        let min = Infinity
        let max = -Infinity
        const sx1 = Math.min(n - 1, (cx + 1) * GRID)
        const sz1 = Math.min(n - 1, (cz + 1) * GRID)
        for (let z = cz * GRID; z <= sz1; z++) {
          for (let x = cx * GRID; x <= sx1; x++) {
            const h = heights[z * n + x]!
            if (h < min) min = h
            if (h > max) max = h
          }
        }
        leaf[(cz * side0 + cx) * 2] = min
        leaf[(cz * side0 + cx) * 2 + 1] = max
      }
    }
    let lx0 = cx0
    let lz0 = cz0
    let lx1 = cx1
    let lz1 = cz1
    for (let l = 1; l < this.levels; l++) {
      lx0 >>= 1
      lz0 >>= 1
      lx1 >>= 1
      lz1 >>= 1
      const side = this.sides[l]!
      const childSide = this.sides[l - 1]!
      const child = this.minmax[l - 1]!
      const own = this.minmax[l]!
      for (let cz = lz0; cz <= lz1; cz++) {
        for (let cx = lx0; cx <= lx1; cx++) {
          let min = Infinity
          let max = -Infinity
          for (let k = 0; k < 4; k++) {
            const x = cx * 2 + (k & 1)
            const z = cz * 2 + (k >> 1)
            if (x >= childSide || z >= childSide) continue
            const j = (z * childSide + x) * 2
            if (child[j]! < min) min = child[j]!
            if (child[j + 1]! > max) max = child[j + 1]!
          }
          own[(cz * side + cx) * 2] = min
          own[(cz * side + cx) * 2 + 1] = max
        }
      }
    }
  }

  bounds(level: number, cx: number, cz: number): [number, number] {
    const side = this.sides[level]!
    if (cx >= side || cz >= side) return [Infinity, -Infinity]
    const j = (cz * side + cx) * 2
    return [this.minmax[level]![j]!, this.minmax[level]![j + 1]!]
  }
}

/** Distance (meters) each level's chunks are drawn up to. */
export function lodRanges(cell: number, levels: number, detail = 1): number[] {
  const out: number[] = []
  // Level 0 chunks are GRID cells wide; full detail is kept to ~2.5 chunk widths (more with `detail`).
  let range = GRID * cell * 2.5 * detail
  for (let l = 0; l < levels; l++) {
    out.push(range)
    range *= 2
  }
  return out
}

/** Morph start/end of each level: vertices morph during the last 30% of their range. */
export function morphRanges(ranges: readonly number[]): [number, number][] {
  return ranges.map((r, l) => {
    const prev = l === 0 ? 0 : ranges[l - 1]!
    const end = r * 0.95
    const start = Math.max(prev, end - (end - prev) * 0.35)
    return [start, end]
  })
}

/** A frustum test: true when the box may be visible. */
export type BoxVisible = (minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number) => boolean

function distanceToBox(px: number, py: number, pz: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
  const dx = Math.max(x0 - px, 0, px - x1)
  const dy = Math.max(y0 - py, 0, py - y1)
  const dz = Math.max(z0 - pz, 0, pz - z1)
  return Math.hypot(dx, dy, dz)
}

/**
 * Chunks to draw for a camera at (cx, cy, cz) (terrain-local). `visible`
 * culls chunks outside the view (keep chunks near the camera regardless:
 * they cast the shadows nearby).
 */
export function selectChunks(tree: HeightTree, cell: number, ranges: readonly number[], camera: readonly [number, number, number], visible: BoxVisible | null, out: LodChunk[] = []): LodChunk[] {
  out.length = 0
  const top = tree.levels - 1
  const half = (tree.resolution * cell) / 2
  const extent = tree.resolution * cell
  const [px, py, pz] = camera
  const leafSize = GRID * cell
  const visit = (level: number, cx: number, cz: number): boolean => {
    const size = leafSize * 2 ** level
    const x0 = cx * size - half
    const z0 = cz * size - half
    if (x0 >= half || z0 >= half) return true
    const x1 = Math.min(x0 + size, -half + extent)
    const z1 = Math.min(z0 + size, -half + extent)
    const [y0, y1] = tree.bounds(level, cx, cz)
    if (!(y1 >= y0)) return true
    const d = distanceToBox(px, py, pz, x0, y0, z0, x1, y1, z1)
    if (d > ranges[level]!) return false
    if (visible && d > leafSize * 2 && !visible(x0, y0, z0, x1, y1, z1)) return true
    if (level === 0 || d > ranges[level - 1]!) {
      out.push({ x: x0, z: z0, size, level })
      return true
    }
    for (let k = 0; k < 4; k++) {
      const ccx = cx * 2 + (k & 1)
      const ccz = cz * 2 + (k >> 1)
      if (!visit(level - 1, ccx, ccz)) {
        // The child is beyond its own range: draw that quarter at this level's resolution (fully morphed).
        const cs = size / 2
        const qx = ccx * cs - half
        const qz = ccz * cs - half
        if (qx < half && qz < half) out.push({ x: qx, z: qz, size: cs, level: level - 1 })
      }
    }
    return true
  }
  // Levels above the top cover everything: the root is always drawn within its own range or beyond.
  const rootSide = tree.sides[top]!
  for (let cz = 0; cz < rootSide; cz++) {
    for (let cx = 0; cx < rootSide; cx++) {
      if (!visit(top, cx, cz)) {
        // Farther than the coarsest range: still draw it (the horizon).
        const size = leafSize * 2 ** top
        out.push({ x: cx * size - half, z: cz * size - half, size, level: top })
      }
    }
  }
  return out
}
