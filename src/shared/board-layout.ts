/**
 * Where cards go on a board.
 *
 * - `autoLayout` arranges a whole board as a clean flow (left to right or
 *   top to bottom): cards in columns by how far along the arrows they are,
 *   branches fanned out and centered, sections kept together in their own
 *   lanes, unconnected cards in a tidy grid. It is deterministic: the same
 *   board always gives the same result.
 * - `resolveLayout` keeps every position stored in the file and places only
 *   the cards that have none (cards an agent or a person added by hand),
 *   next to the cards they connect to, without overlapping anything.
 *
 * All sizes are board units (1 unit = 1 CSS pixel at 100% zoom). Positions
 * are the top-left corner of a card. Cards have a fixed size.
 */
import type { BoardDirection, BoardDoc } from './board'

export const CARD_WIDTH = 240
export const CARD_HEIGHT = 120
/** Space kept around a frame's cards, and the height of its title strip. */
export const SECTION_PAD = 16
export const SECTION_HEADER = 28

const GAPS: Record<BoardDirection, { main: number; cross: number }> = {
  right: { main: 136, cross: 32 },
  down: { main: 88, cross: 40 },
}

/** Sections starting at or after this column wrap back to the first column. */
const WRAP_AFTER = 4

export type Point = [number, number]
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export const cardRect = ([x, y]: Point): Rect => ({ x, y, w: CARD_WIDTH, h: CARD_HEIGHT })

function steps(direction: BoardDirection) {
  const gap = GAPS[direction]
  return direction === 'right'
    ? { main: CARD_WIDTH + gap.main, cross: CARD_HEIGHT + gap.cross, crossSize: CARD_HEIGHT }
    : { main: CARD_HEIGHT + gap.main, cross: CARD_WIDTH + gap.cross, crossSize: CARD_WIDTH }
}

interface Graph {
  ids: string[]
  index: Map<string, number>
  out: number[][]
  inc: number[][]
}

function buildGraph(doc: BoardDoc): Graph {
  const ids = doc.cards.map((card) => card.id)
  const index = new Map(ids.map((id, i) => [id, i]))
  const out: number[][] = ids.map(() => [])
  const inc: number[][] = ids.map(() => [])
  for (const arrow of doc.arrows) {
    const a = index.get(arrow.from)
    const b = index.get(arrow.to)
    if (a === undefined || b === undefined || a === b) continue
    out[a]!.push(b)
    inc[b]!.push(a)
  }
  return { ids, index, out, inc }
}

/** Edges that close a cycle (found by a depth-first walk in card order); ignored for ranking. */
function backEdges(graph: Graph): Set<string> {
  const n = graph.ids.length
  const state = new Uint8Array(n) // 0 new, 1 on stack, 2 done
  const back = new Set<string>()
  for (let root = 0; root < n; root++) {
    if (state[root]) continue
    const stack: [number, number][] = [[root, 0]]
    state[root] = 1
    while (stack.length) {
      const top = stack[stack.length - 1]!
      const [v, i] = top
      const next = graph.out[v]![i]
      if (next === undefined) {
        state[v] = 2
        stack.pop()
        continue
      }
      top[1]++
      if (state[next] === 1) back.add(`${v}:${next}`)
      else if (state[next] === 0) {
        state[next] = 1
        stack.push([next, 0])
      }
    }
  }
  return back
}

/** Rank (column along the flow) of every card. */
function ranks(graph: Graph, back: Set<string>): { rank: number[]; succ: number[][]; pred: number[][] } {
  const n = graph.ids.length
  const succ = graph.out.map((list, v) => list.filter((w) => !back.has(`${v}:${w}`)))
  const pred: number[][] = graph.ids.map(() => [])
  succ.forEach((list, v) => list.forEach((w) => pred[w]!.push(v)))
  const indegree = pred.map((list) => list.length)
  const rank = new Array<number>(n).fill(0)
  const order: number[] = []
  // Kahn's algorithm, always taking the earliest card in file order.
  const ready: number[] = []
  for (let v = 0; v < n; v++) if (indegree[v] === 0) ready.push(v)
  while (ready.length) {
    ready.sort((a, b) => a - b)
    const v = ready.shift()!
    order.push(v)
    for (const w of succ[v]!) {
      rank[w] = Math.max(rank[w]!, rank[v]! + 1)
      if (--indegree[w]! === 0) ready.push(w)
    }
  }
  // Cards that only lead somewhere sit right before the first card they lead to.
  for (let i = order.length - 1; i >= 0; i--) {
    const v = order[i]!
    if (pred[v]!.length === 0 && succ[v]!.length > 0) {
      rank[v] = Math.max(0, Math.min(...succ[v]!.map((w) => rank[w]!)) - 1)
    }
  }
  return { rank, succ, pred }
}

/**
 * Arranges every card. `direction` defaults to the board's own.
 * Returns positions for all cards, with the top-left of the content at (0, 0).
 */
export function autoLayout(doc: BoardDoc, direction: BoardDirection = doc.layout.direction): Record<string, Point> {
  const graph = buildGraph(doc)
  const n = graph.ids.length
  if (n === 0) return {}
  const { rank, succ, pred } = ranks(graph, backEdges(graph))
  const step = steps(direction)
  const connected = (v: number) => graph.out[v]!.length > 0 || graph.inc[v]!.length > 0

  // --- lanes: unsectioned cards share lane 0; every section gets its own lane (a row when
  // flowing right, a column when flowing down), in the order the flow reaches them. A section
  // that starts far along the flow wraps back to the beginning of its lane, so a long story in
  // acts reads like lines of text instead of one very wide row.
  const sectionOf = doc.cards.map((card) => card.section ?? '')
  const sectionOrder: string[] = []
  const range = new Map<string, { min: number; first: number }>()
  for (let v = 0; v < n; v++) {
    const key = sectionOf[v]!
    if (!key) continue
    const r = connected(v) ? rank[v]! : Infinity
    const current = range.get(key)
    if (!current) {
      range.set(key, { min: r, first: v })
      sectionOrder.push(key)
    } else current.min = Math.min(current.min, r)
  }
  const hasLoose = sectionOf.some((s) => !s)
  const laneOf = new Map<string, number>()
  if (hasLoose) laneOf.set('', 0)
  sectionOrder
    .slice()
    .sort((a, b) => range.get(a)!.min - range.get(b)!.min || range.get(a)!.first - range.get(b)!.first)
    .forEach((key, i) => laneOf.set(key, i + (hasLoose ? 1 : 0)))
  const lane = (v: number) => laneOf.get(sectionOf[v]!) ?? 0
  const laneCount = laneOf.size
  for (let v = 0; v < n; v++) {
    const start = range.get(sectionOf[v]!)?.min
    if (start !== undefined && Number.isFinite(start) && start >= WRAP_AFTER && connected(v)) rank[v] = rank[v]! - start
  }

  // --- order within columns: file order, then a few barycenter sweeps.
  const maxRank = Math.max(0, ...graph.ids.map((_, v) => (connected(v) ? rank[v]! : 0)))
  const columns: number[][] = Array.from({ length: maxRank + 1 }, () => [])
  for (let v = 0; v < n; v++) if (connected(v)) columns[rank[v]!]!.push(v)
  const position = new Map<number, number>()
  const renumber = (column: number[]) => column.forEach((v, i) => position.set(v, i))
  for (const column of columns) {
    column.sort((a, b) => lane(a) - lane(b) || a - b)
    renumber(column)
  }
  const barycenter = (v: number, neighbors: number[]) => {
    const placed = neighbors.filter((w) => position.has(w) && lane(w) === lane(v))
    return placed.length ? placed.reduce((sum, w) => sum + position.get(w)!, 0) / placed.length : null
  }
  for (let sweep = 0; sweep < 4; sweep++) {
    const down = sweep % 2 === 0
    const sequence = down ? columns.slice(1) : columns.slice(0, -1).reverse()
    for (const column of sequence) {
      const keys = new Map(column.map((v) => [v, barycenter(v, down ? pred[v]! : succ[v]!) ?? position.get(v)!]))
      column.sort((a, b) => lane(a) - lane(b) || keys.get(a)! - keys.get(b)! || position.get(a)! - position.get(b)!)
      renumber(column)
    }
  }

  // --- cross coordinates, one lane after another.
  const cross = new Map<number, number>()
  const laneGap =
    GAPS[direction].cross + 2 * SECTION_PAD + (direction === 'right' ? SECTION_HEADER : 0)
  let laneTop = 0
  const loose: number[][] = Array.from({ length: laneCount }, () => [])
  for (let v = 0; v < n; v++) if (!connected(v)) loose[lane(v)]!.push(v)

  for (let l = 0; l < laneCount; l++) {
    const inLane = columns.map((column) => column.filter((v) => lane(v) === l))
    const sameLane = (list: number[]) => list.filter((w) => lane(w) === l)
    // Forward: each card goes where its predecessors are, pushed apart to avoid overlaps.
    for (const column of inLane) {
      if (!column.length) continue
      const desired = column.map((v) => {
        const ps = sameLane(pred[v]!).filter((w) => cross.has(w))
        return ps.length ? ps.reduce((sum, w) => sum + cross.get(w)!, 0) / ps.length : null
      })
      const placed: number[] = []
      column.forEach((_, i) => {
        const previous = i > 0 ? placed[i - 1]! + step.cross : laneTop
        placed.push(Math.max(desired[i] ?? previous, previous, laneTop))
      })
      const wanted = desired.flatMap((d, i) => (d === null ? [] : [d - placed[i]!]))
      if (wanted.length) {
        const shift = wanted.reduce((a, b) => a + b, 0) / wanted.length
        if (shift < 0) {
          const applied = Math.max(shift, laneTop - placed[0]!)
          for (let i = 0; i < placed.length; i++) placed[i] = placed[i]! + applied
        }
      }
      column.forEach((v, i) => cross.set(v, placed[i]!))
    }
    // Backward: center cards over what they lead to, where there is room.
    for (let r = inLane.length - 1; r >= 0; r--) {
      const column = inLane[r]!
      column.forEach((v, i) => {
        const children = sameLane(succ[v]!).filter((w) => cross.has(w))
        if (!children.length) return
        const target = children.reduce((sum, w) => sum + cross.get(w)!, 0) / children.length
        const low = i > 0 ? cross.get(column[i - 1]!)! + step.cross : laneTop
        const high = i < column.length - 1 ? cross.get(column[i + 1]!)! - step.cross : Infinity
        cross.set(v, Math.min(high, Math.max(low, target)))
      })
    }
    let bottom = laneTop - step.cross
    for (const column of inLane) for (const v of column) bottom = Math.max(bottom, cross.get(v)!)
    // Cards without arrows: a grid under the flow.
    const grid = loose[l]!
    if (grid.length) {
      const top = bottom + step.cross
      const cols = Math.max(1, Math.min(grid.length, Math.max(maxRank + 1, Math.ceil(Math.sqrt(grid.length * 1.5)))))
      grid.forEach((v, i) => {
        rank[v] = i % cols
        cross.set(v, top + Math.floor(i / cols) * step.cross)
      })
      bottom = top + Math.floor((grid.length - 1) / cols) * step.cross
    }
    laneTop = bottom + step.crossSize + laneGap
  }

  const result: Record<string, Point> = {}
  let minX = Infinity
  let minY = Infinity
  for (let v = 0; v < n; v++) {
    const main = rank[v]! * step.main
    const c = Math.round(cross.get(v) ?? 0)
    const point: Point = direction === 'right' ? [main, c] : [c, main]
    minX = Math.min(minX, point[0])
    minY = Math.min(minY, point[1])
    result[graph.ids[v]!] = point
  }
  for (const id of Object.keys(result)) {
    const [x, y] = result[id]!
    result[id] = [Math.round(x - minX), Math.round(y - minY)]
  }
  return result
}

const MARGIN = 16

function overlaps(rect: Rect, others: Iterable<Rect>): boolean {
  for (const other of others) {
    if (rect.x < other.x + other.w + MARGIN && rect.x + rect.w + MARGIN > other.x &&
      rect.y < other.y + other.h + MARGIN && rect.y + rect.h + MARGIN > other.y) return true
  }
  return false
}

/**
 * Positions for every card: stored ones as they are, the rest placed next to
 * the cards they connect to (after what leads to them, before what they lead
 * to, or with their section), never on top of another card. A board with no
 * stored positions at all is arranged with `autoLayout`.
 */
export function resolveLayout(doc: BoardDoc): Record<string, Point> {
  const stored = doc.layout.cards
  const known = doc.cards.filter((card) => stored[card.id])
  if (known.length === 0) return autoLayout(doc)
  const result: Record<string, Point> = {}
  for (const card of known) result[card.id] = [stored[card.id]![0], stored[card.id]![1]]
  if (known.length === doc.cards.length) return result
  return placeMissing(doc, result)
}

/** Places cards missing from `placed` (mutates and returns it). */
export function placeMissing(doc: BoardDoc, placed: Record<string, Point>): Record<string, Point> {
  const direction = doc.layout.direction
  const step = steps(direction)
  const rects = new Map<string, Rect>(Object.entries(placed).map(([id, p]) => [id, cardRect(p)]))
  const preds = new Map<string, string[]>()
  const succs = new Map<string, string[]>()
  for (const arrow of doc.arrows) {
    if (!preds.has(arrow.to)) preds.set(arrow.to, [])
    preds.get(arrow.to)!.push(arrow.from)
    if (!succs.has(arrow.from)) succs.set(arrow.from, [])
    succs.get(arrow.from)!.push(arrow.to)
  }
  const along = (p: Point, delta: number): Point => (direction === 'right' ? [p[0] + delta, p[1]] : [p[0], p[1] + delta])
  const acrossBy = (p: Point, delta: number): Point => (direction === 'right' ? [p[0], p[1] + delta] : [p[0] + delta, p[1]])
  const free = (start: Point): Point => {
    // Slide across the flow (below / right first, then above / left) until there is room.
    for (let k = 0; k < 400; k++) {
      const offset = k === 0 ? 0 : (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * step.cross
      const candidate = acrossBy(start, offset)
      if (!overlaps(cardRect(candidate), rects.values())) return candidate
    }
    return start
  }
  const put = (id: string, p: Point) => {
    const point: Point = [Math.round(p[0]), Math.round(p[1])]
    placed[id] = point
    rects.set(id, cardRect(point))
  }
  const bounds = () => {
    let maxMain = -Infinity
    let maxCross = -Infinity
    let minMain = Infinity
    for (const [x, y] of Object.values(placed)) {
      const [m, c] = direction === 'right' ? [x, y] : [y, x]
      maxMain = Math.max(maxMain, m)
      maxCross = Math.max(maxCross, c)
      minMain = Math.min(minMain, m)
    }
    return { maxMain, maxCross, minMain }
  }

  let missing = doc.cards.filter((card) => !placed[card.id])
  let looseRow: Point | null = null
  while (missing.length) {
    let progress = false
    for (const card of missing) {
      const before = (preds.get(card.id) ?? []).find((id) => placed[id])
      const after = (succs.get(card.id) ?? []).find((id) => placed[id])
      let start: Point | null = null
      if (before) start = along(placed[before]!, step.main)
      else if (after) start = along(placed[after]!, -step.main)
      else if (card.section) {
        const mates = doc.cards.filter((c) => c.section === card.section && placed[c.id]).map((c) => placed[c.id]!)
        if (mates.length) {
          const crossOf = (p: Point) => (direction === 'right' ? p[1] : p[0])
          const lowest = mates.reduce((a, b) => (crossOf(b) > crossOf(a) ? b : a))
          start = acrossBy(lowest, step.cross)
        }
      }
      if (start) {
        put(card.id, free(start))
        progress = true
      }
    }
    missing = missing.filter((card) => !placed[card.id])
    if (!progress && missing.length) {
      // Nothing to attach to: start a new row under everything.
      const card = missing[0]!
      if (!looseRow) {
        const b = bounds()
        const main = Number.isFinite(b.minMain) ? b.minMain : 0
        const crossPos = Number.isFinite(b.maxCross) ? b.maxCross + step.cross + SECTION_HEADER : 0
        looseRow = direction === 'right' ? [main, crossPos] : [crossPos, main]
      }
      const spot = free(looseRow)
      put(card.id, spot)
      looseRow = along(spot, step.main)
      missing = missing.slice(1)
    }
  }
  return placed
}

export interface SectionFrame extends Rect {
  id: string
  title: string
}

/** Frame of each section around its cards (sections without cards have none). */
export function sectionFrames(doc: BoardDoc, positions: Record<string, Point>): SectionFrame[] {
  const frames: SectionFrame[] = []
  for (const section of doc.sections) {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const card of doc.cards) {
      if (card.section !== section.id) continue
      const p = positions[card.id]
      if (!p) continue
      minX = Math.min(minX, p[0])
      minY = Math.min(minY, p[1])
      maxX = Math.max(maxX, p[0] + CARD_WIDTH)
      maxY = Math.max(maxY, p[1] + CARD_HEIGHT)
    }
    if (!Number.isFinite(minX)) continue
    frames.push({
      id: section.id,
      title: section.title,
      x: minX - SECTION_PAD,
      y: minY - SECTION_PAD - SECTION_HEADER,
      w: maxX - minX + 2 * SECTION_PAD,
      h: maxY - minY + 2 * SECTION_PAD + SECTION_HEADER,
    })
  }
  return frames
}

/** Bounding box of all cards (and frames), or null for an empty board. */
export function contentBounds(positions: Record<string, Point>, frames: readonly Rect[] = []): Rect | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of Object.values(positions)) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + CARD_WIDTH)
    maxY = Math.max(maxY, y + CARD_HEIGHT)
  }
  for (const f of frames) {
    minX = Math.min(minX, f.x)
    minY = Math.min(minY, f.y)
    maxX = Math.max(maxX, f.x + f.w)
    maxY = Math.max(maxY, f.y + f.h)
  }
  return Number.isFinite(minX) ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : null
}

/** Where a new card goes after `from` (Enter) or as another way out of `from` (Tab / branches). */
export function slotAfter(doc: BoardDoc, positions: Record<string, Point>, from: string): Point {
  const placed = { ...positions }
  delete placed.__new__
  const probe: BoardDoc = {
    ...doc,
    cards: [...doc.cards, { id: '__new__', title: '', text: '', status: 'idea' }],
    arrows: [...doc.arrows, { from, to: '__new__' }],
  }
  return placeMissing(probe, placed).__new__!
}
