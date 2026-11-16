/**
 * Finding a way around things, for characters the game runs (Enemy,
 * Companion), in 2D (the XY plane) and 3D (the ground, XZ).
 *
 * The world is seen as a grid of cells around the walker. A cell is open
 * when `open(x, y)` says so (the behaviors ask physics: nothing solid there,
 * in 3D also ground that isn't too steep or under water); answers are kept
 * for a while, since walls rarely move. A* searches the cells between the
 * start and the goal (with a margin), diagonal steps never cut a corner, and
 * the path is pulled tight (straight runs where the cells allow). In 2D
 * scenes with a tilemap that can find paths itself (`game.tilemap.findPath`),
 * that is used instead.
 */

export interface Point {
  x: number
  y: number
}

export interface GridSearch {
  /** Cell size in world units. */
  cell: number
  /** Is the cell whose center is (x, y) walkable? */
  open(x: number, y: number): boolean
  /** Cells searched at most (default 3000). */
  maxSteps?: number
  /** Cells of margin around the box spanning start and goal (default 8). */
  margin?: number
  diagonal?: boolean
}

const key = (i: number, j: number) => i * 73856093 ^ j * 19349663

/** Binary heap of cell indices keyed by f. */
class Heap {
  private items: number[] = []
  private f: number[] = []
  get size(): number {
    return this.items.length
  }
  push(item: number, f: number): void {
    const items = this.items
    const fs = this.f
    items.push(item)
    fs.push(f)
    let i = items.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (fs[p]! <= fs[i]!) break
      ;[items[p], items[i]] = [items[i]!, items[p]!]
      ;[fs[p], fs[i]] = [fs[i]!, fs[p]!]
      i = p
    }
  }
  pop(): number {
    const items = this.items
    const fs = this.f
    const top = items[0]!
    const lastItem = items.pop()!
    const lastF = fs.pop()!
    if (items.length) {
      items[0] = lastItem
      fs[0] = lastF
      let i = 0
      for (;;) {
        const l = i * 2 + 1
        const r = l + 1
        let m = i
        if (l < items.length && fs[l]! < fs[m]!) m = l
        if (r < items.length && fs[r]! < fs[m]!) m = r
        if (m === i) break
        ;[items[m], items[i]] = [items[i]!, items[m]!]
        ;[fs[m], fs[i]] = [fs[i]!, fs[m]!]
        i = m
      }
    }
    return top
  }
}

/**
 * A path from `from` to `to` over the grid: world points of cell centers
 * (pulled tight), the first step first and `to` last; null when there is
 * none within the search limits. A blocked goal cell is replaced by the
 * nearest open cell next to it.
 */
export function findGridPath(from: Point, to: Point, g: GridSearch): Point[] | null {
  const c = g.cell
  const si = Math.floor(from.x / c)
  const sj = Math.floor(from.y / c)
  let gi = Math.floor(to.x / c)
  let gj = Math.floor(to.y / c)
  const center = (i: number, j: number): Point => ({ x: (i + 0.5) * c, y: (j + 0.5) * c })
  const openCell = (i: number, j: number) => {
    const p = center(i, j)
    return g.open(p.x, p.y)
  }
  if (si === gi && sj === gj) return [{ x: to.x, y: to.y }]
  if (!openCell(gi, gj)) {
    let best: [number, number] | null = null
    let bestD = Infinity
    for (let dj = -2; dj <= 2; dj++)
      for (let di = -2; di <= 2; di++) {
        if (!di && !dj) continue
        if (!openCell(gi + di, gj + dj)) continue
        const d = Math.hypot(gi + di - si, gj + dj - sj) + Math.hypot(di, dj) * 2
        if (d < bestD) {
          bestD = d
          best = [gi + di, gj + dj]
        }
      }
    if (!best) return null
    ;[gi, gj] = best
  }
  const margin = g.margin ?? 8
  const minI = Math.min(si, gi) - margin
  const maxI = Math.max(si, gi) + margin
  const minJ = Math.min(sj, gj) - margin
  const maxJ = Math.max(sj, gj) + margin
  const w = maxI - minI + 1
  const h = maxJ - minJ + 1
  if (w * h > 250_000) return null
  const idx = (i: number, j: number) => (j - minJ) * w + (i - minI)
  const gScore = new Float32Array(w * h).fill(Infinity)
  const came = new Int32Array(w * h).fill(-1)
  const closed = new Uint8Array(w * h)
  const known = new Int8Array(w * h) // 0 unknown, 1 open, 2 blocked
  const isOpen = (i: number, j: number) => {
    if (i < minI || i > maxI || j < minJ || j > maxJ) return false
    const k = idx(i, j)
    if (!known[k]) known[k] = openCell(i, j) || (i === si && j === sj) ? 1 : 2
    return known[k] === 1
  }
  const heuristic = (i: number, j: number) => {
    const dx = Math.abs(i - gi)
    const dy = Math.abs(j - gj)
    return g.diagonal === false ? dx + dy : Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)
  }
  const heap = new Heap()
  const start = idx(si, sj)
  gScore[start] = 0
  heap.push(start, heuristic(si, sj))
  const goal = idx(gi, gj)
  const maxSteps = g.maxSteps ?? 3000
  let steps = 0
  const dirs = g.diagonal === false ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
  let found = false
  while (heap.size) {
    const cur = heap.pop()
    if (closed[cur]) continue
    if (cur === goal) {
      found = true
      break
    }
    if (++steps > maxSteps) break
    closed[cur] = 1
    const ci = (cur % w) + minI
    const cj = Math.floor(cur / w) + minJ
    for (const [di, dj] of dirs) {
      const ni = ci + di!
      const nj = cj + dj!
      if (!isOpen(ni, nj)) continue
      // Diagonals never cut a corner.
      if (di && dj && (!isOpen(ci + di, cj) || !isOpen(ci, cj + dj!))) continue
      const n = idx(ni, nj)
      if (closed[n]) continue
      const cost = gScore[cur]! + (di && dj ? Math.SQRT2 : 1)
      if (cost < gScore[n]!) {
        gScore[n] = cost
        came[n] = cur
        heap.push(n, cost + heuristic(ni, nj))
      }
    }
  }
  if (!found) return null
  const cells: [number, number][] = []
  for (let k = goal; k !== -1 && k !== start; k = came[k]!) cells.push([(k % w) + minI, Math.floor(k / w) + minJ])
  cells.reverse()
  // Pull tight: skip cells while the straight line to a later one stays on open cells.
  const clear = (a: [number, number], b: [number, number]) => {
    const n = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) * 2)
    for (let s = 1; s < n; s++) {
      const t = s / n
      const x = a[0] + (b[0] - a[0]) * t
      const y = a[1] + (b[1] - a[1]) * t
      // The line and the cells beside it at half a cell (the walker's width).
      for (const [ox, oy] of [[0, 0], [0.35, 0.35], [-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35]]) if (!isOpen(Math.round(x + ox!), Math.round(y + oy!))) return false
    }
    return true
  }
  const out: Point[] = []
  let anchor: [number, number] = [si, sj]
  let i = 0
  while (i < cells.length) {
    let j = cells.length - 1
    while (j > i && !clear(anchor, cells[j]!)) j--
    anchor = cells[j]!
    out.push(center(anchor[0], anchor[1]))
    i = j + 1
  }
  if (out.length && gi === Math.floor(to.x / c) && gj === Math.floor(to.y / c)) out[out.length - 1] = { x: to.x, y: to.y }
  return out
}

/** Remembers which cells are open, for `seconds`, so repeated searches don't ask physics again. */
export class OpenCache {
  private cells = new Map<number, { open: boolean; at: number }>()
  constructor(
    private readonly probe: (x: number, y: number) => boolean,
    public cell: number,
    public seconds = 2,
  ) {}
  open(x: number, y: number, now: number): boolean {
    const k = key(Math.floor(x / this.cell), Math.floor(y / this.cell))
    const hit = this.cells.get(k)
    if (hit && now - hit.at < this.seconds) return hit.open
    const open = this.probe(x, y)
    this.cells.set(k, { open, at: now })
    if (this.cells.size > 20000) this.cells.clear()
    return open
  }
  clear(): void {
    this.cells.clear()
  }
}
