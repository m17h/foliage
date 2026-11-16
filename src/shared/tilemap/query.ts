/**
 * What is at a cell (the meaning of the tiles stacked there), merged
 * collision shapes per chunk, and path finding.
 */
import { CHUNK, type TilemapDoc } from './format'
import type { TilemapData } from './data'
import { faceRow, type MapResolver } from './autotile'

export interface CellInfo {
  /** Terrain (or tile ref) per layer id, top layer first; only layers with something. */
  layers: { layer: string; terrain: string }[]
  /** The terrain that decides footing (top non-decor), or ''. */
  terrain: string
  blocks: boolean
  oneWay: boolean
  ladder: boolean
  water: boolean
  hazard: boolean
  slope: 'right' | 'left' | null
  surface: string
  cost: number
}

const EMPTY_INFO: CellInfo = { layers: [], terrain: '', blocks: false, oneWay: false, ladder: false, water: false, hazard: false, slope: null, surface: '', cost: 1 }

export function cellInfo(doc: TilemapDoc, data: TilemapData, r: MapResolver, x: number, y: number, collideOnly = true): CellInfo {
  if (!data.inside(x, y)) return { ...EMPTY_INFO, blocks: doc.view === 'top' }
  const info: CellInfo = { layers: [], terrain: '', blocks: false, oneWay: false, ladder: false, water: false, hazard: false, slope: null, surface: '', cost: 1 }
  let floored = false
  for (let li = doc.layers.length - 1; li >= 0; li--) {
    const layer = doc.layers[li]!
    const v = data.get(li, x, y)
    if (!v) continue
    const t = r.terrainOf(v)
    const name = t ? t.id : (doc.tiles[v - 256] ?? '')
    info.layers.push({ layer: layer.id, terrain: name })
    if (collideOnly && !layer.collide) continue
    const m = r.meaningOfValue(v)
    if (!m) continue
    const kind = t?.spec.kind
    if (!info.terrain && kind !== 'decor') {
      info.terrain = name
      info.surface = m.surface
      info.cost = m.cost
    } else if (m.cost > 1) info.cost = Math.max(info.cost, m.cost)
    if (floored) continue
    let blocks = m.blocks
    if (kind === 'cliff') blocks = faceRow(data, r, li, x, y, 'cliff', t!.spec.height ?? 2) >= 0
    if (kind === 'slope') info.slope = t!.spec.rises ?? 'right'
    info.blocks ||= blocks && kind !== 'slope'
    info.oneWay ||= m.oneWay
    info.ladder ||= m.ladder
    info.water ||= m.water
    info.hazard ||= m.hazard
    if (m.floor) floored = true
  }
  if (!info.surface) {
    const top = info.layers[0]
    info.surface = top ? (r.byId.get(top.terrain)?.meaning.surface ?? '') : ''
    info.terrain ||= top?.terrain ?? ''
  }
  return info
}

/** A rectangle of cells (x right, y down). */
export interface CellRect {
  x: number
  y: number
  w: number
  h: number
}

export interface ChunkShapes {
  solid: CellRect[]
  oneWay: CellRect[]
  ladder: CellRect[]
  water: CellRect[]
  hazard: CellRect[]
  slopes: { x: number; y: number; rises: 'right' | 'left' }[]
}

/** Greedy merge of a cell mask into rectangles: runs along rows, joined down while they line up. */
export function mergeRects(mask: Uint8Array, w: number, h: number, ox = 0, oy = 0, rowsOnly = false): CellRect[] {
  const out: CellRect[] = []
  const open = new Map<string, CellRect>()
  for (let y = 0; y < h; y++) {
    const next = new Map<string, CellRect>()
    let x = 0
    while (x < w) {
      if (!mask[y * w + x]) {
        x++
        continue
      }
      const x0 = x
      while (x < w && mask[y * w + x]) x++
      const key = `${x0}:${x}`
      const prev = rowsOnly ? undefined : open.get(key)
      if (prev) {
        prev.h++
        next.set(key, prev)
      } else {
        const r = { x: ox + x0, y: oy + y, w: x - x0, h: 1 }
        out.push(r)
        next.set(key, r)
      }
    }
    open.clear()
    for (const [k, v] of next) open.set(k, v)
  }
  return out
}

/** Collision shapes of one chunk (merged). */
export function chunkShapes(doc: TilemapDoc, data: TilemapData, r: MapResolver, cx: number, cy: number): ChunkShapes {
  const x0 = cx * CHUNK
  const y0 = cy * CHUNK
  const w = Math.min(CHUNK, data.width - x0)
  const h = Math.min(CHUNK, data.height - y0)
  const solid = new Uint8Array(w * h)
  const oneWay = new Uint8Array(w * h)
  const ladder = new Uint8Array(w * h)
  const water = new Uint8Array(w * h)
  const hazard = new Uint8Array(w * h)
  const slopes: ChunkShapes['slopes'] = []
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const info = cellInfo(doc, data, r, x0 + x, y0 + y)
    const i = y * w + x
    if (info.slope) slopes.push({ x: x0 + x, y: y0 + y, rises: info.slope })
    if (info.blocks) solid[i] = 1
    else if (info.oneWay) oneWay[i] = 1
    if (info.ladder) ladder[i] = 1
    if (info.water) water[i] = 1
    if (info.hazard) hazard[i] = 1
  }
  // Water that blocks (top-down lakes) is solid already; water triggers matter for swimming in side view.
  return {
    solid: mergeRects(solid, w, h, x0, y0),
    oneWay: mergeRects(oneWay, w, h, x0, y0, true),
    ladder: mergeRects(ladder, w, h, x0, y0),
    water: doc.view === 'side' ? mergeRects(water, w, h, x0, y0) : [],
    hazard: mergeRects(hazard, w, h, x0, y0),
    slopes,
  }
}

/** Walkability grid of the whole map (top-down path finding): cost per cell, 0 = blocked. */
export class WalkGrid {
  readonly cost: Float32Array
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.cost = new Float32Array(width * height)
  }

  static build(doc: TilemapDoc, data: TilemapData, r: MapResolver): WalkGrid {
    const g = new WalkGrid(data.width, data.height)
    for (let cy = 0; cy < data.chunksY; cy++) for (let cx = 0; cx < data.chunksX; cx++) g.updateChunk(doc, data, r, cx, cy)
    return g
  }

  updateChunk(doc: TilemapDoc, data: TilemapData, r: MapResolver, cx: number, cy: number): void {
    const x1 = Math.min(data.width, (cx + 1) * CHUNK)
    const y1 = Math.min(data.height, (cy + 1) * CHUNK)
    for (let y = cy * CHUNK; y < y1; y++) for (let x = cx * CHUNK; x < x1; x++) {
      const info = cellInfo(doc, data, r, x, y)
      this.cost[y * this.width + x] = info.blocks || info.hazard ? 0 : info.cost
    }
  }

  walkable(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height && this.cost[y * this.width + x]! > 0
  }
}

export interface PathOptions {
  diagonal?: boolean
  /** Extra cells that are not walkable (other things standing there). */
  blocked?: (x: number, y: number) => boolean
  /** Give up after visiting this many cells (default 200,000). */
  maxCells?: number
}

/** A* over the walk grid; cells from start (excluded) to goal (included), or null. Diagonals never cut corners. */
export function findPath(grid: WalkGrid, sx: number, sy: number, gx: number, gy: number, options: PathOptions = {}): [number, number][] | null {
  const W = grid.width
  const H = grid.height
  const ok = (x: number, y: number) => grid.walkable(x, y) && !(options.blocked?.(x, y) ?? false)
  if (!ok(gx, gy) || sx < 0 || sy < 0 || sx >= W || sy >= H) return null
  if (sx === gx && sy === gy) return []
  const diagonal = options.diagonal !== false
  const max = options.maxCells ?? 200000
  const g = new Map<number, number>()
  const from = new Map<number, number>()
  const start = sy * W + sx
  const goal = gy * W + gx
  // Binary heap of (f, index) pairs.
  const hf: number[] = []
  const hi: number[] = []
  const swap = (a: number, b: number) => {
    const f = hf[a]!
    hf[a] = hf[b]!
    hf[b] = f
    const i = hi[a]!
    hi[a] = hi[b]!
    hi[b] = i
  }
  const push = (f: number, i: number) => {
    hf.push(f)
    hi.push(i)
    let k = hf.length - 1
    while (k > 0) {
      const p = (k - 1) >> 1
      if (hf[p]! <= hf[k]!) break
      swap(p, k)
      k = p
    }
  }
  const pop = (): number => {
    const top = hi[0]!
    const lf = hf.pop()!
    const li = hi.pop()!
    if (hf.length) {
      hf[0] = lf
      hi[0] = li
      let k = 0
      const n = hf.length
      for (;;) {
        const a = k * 2 + 1
        const b = a + 1
        let m = k
        if (a < n && hf[a]! < hf[m]!) m = a
        if (b < n && hf[b]! < hf[m]!) m = b
        if (m === k) break
        swap(m, k)
        k = m
      }
    }
    return top
  }
  const h = (i: number) => {
    const x = i % W
    const y = (i / W) | 0
    const dx = Math.abs(x - gx)
    const dy = Math.abs(y - gy)
    return diagonal ? Math.max(dx, dy) + 0.414 * Math.min(dx, dy) : dx + dy
  }
  g.set(start, 0)
  push(h(start), start)
  let visited = 0
  const closed = new Set<number>()
  while (hf.length) {
    const cur = pop()
    if (cur === goal) {
      const out: [number, number][] = []
      for (let c = cur; c !== start; c = from.get(c)!) out.push([c % W, (c / W) | 0])
      return out.reverse()
    }
    if (closed.has(cur)) continue
    closed.add(cur)
    if (++visited > max) return null
    const cx = cur % W
    const cy = (cur / W) | 0
    const gc = g.get(cur)!
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue
      if (dx && dy && (!diagonal || !ok(cx + dx, cy) || !ok(cx, cy + dy))) continue
      const nx = cx + dx
      const ny = cy + dy
      if (!ok(nx, ny)) continue
      const ni = ny * W + nx
      if (closed.has(ni)) continue
      const step = (dx && dy ? 1.414 : 1) * (grid.cost[ni]! + grid.cost[cur]!) * 0.5
      const ng = gc + step
      if (ng < (g.get(ni) ?? Infinity)) {
        g.set(ni, ng)
        from.set(ni, cur)
        push(ng + h(ni) * 0.7, ni)
      }
    }
  }
  return null
}
