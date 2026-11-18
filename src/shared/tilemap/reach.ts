/**
 * Side-view reachability: where a platformer hero can stand and what its body
 * can touch, starting from one spot, by walking, climbing ladders, dropping
 * through one-way platforms and jumping. Jumps are simulated as arcs over the
 * cell grid with the hero's real numbers (PlatformerCharacter's defaults:
 * 3 m jump, 6.5 m/s run, gravity 40 rising and x1.6 falling, ledge help
 * 0.3 m) and its body (0.5 x 1.5 m), so "reachable" means what playing can
 * do with single jumps (or more when the level enables air jumps).
 *
 * Tiles only: moving platforms, springs and other objects are not counted.
 * Used by the level generator (to fix or move what a start can't reach) and
 * by checks and lints (`checkPlacesReach`), on any side-view map.
 *
 * Cells: x right, y DOWN, one cell = 1 m; a "stand cell" is the air cell the
 * hero's feet are in (feet on the bottom edge of the cell, or mid-cell on a
 * slope, or anywhere on a ladder).
 */
import type { Place, TilemapDoc } from './format'
import type { TilemapData } from './data'
import { builtinTerrain, meaningOf } from './terrains'

/** How the hero moves (PlatformerCharacter's parameters with the same names). */
export interface ReachMover {
  /** Meters a held jump rises. */
  jumpHeight: number
  runSpeed: number
  gravity: number
  fallMultiplier: number
  maxFallSpeed: number
  /** Extra jumps in the air (double jump = 1). */
  airJumps: number
  /** A jump whose feet miss a ledge's top by up to this much still lands on it. */
  ledgeAssist: number
  /** Upward speed kept when jump is let go early (a short hop). */
  jumpCut: number
  /** How long a quick tap holds jump, s (0.05 s: a 1.2 m hop with the defaults; 0.1 s gives 1.7 m). */
  tapTime: number
  /** The hero's collision box. */
  width: number
  height: number
}

export const DEFAULT_MOVER: ReachMover = {
  jumpHeight: 3,
  runSpeed: 6.5,
  gravity: 40,
  fallMultiplier: 1.6,
  maxFallSpeed: 20,
  airJumps: 0,
  ledgeAssist: 0.3,
  jumpCut: 0.45,
  tapTime: 0.05,
  width: 0.5,
  height: 1.5,
}

/** What each cell means to a side-view hero. */
export interface SideGrid {
  width: number
  height: number
  solid: Uint8Array
  oneWay: Uint8Array
  ladder: Uint8Array
  hazard: Uint8Array
  water: Uint8Array
  /** 1 rises to the right, -1 rises to the left, 0 none. */
  slope: Int8Array
}

/** What a cell means (the subset of query.ts's CellInfo this needs). */
export interface CellMeaning {
  blocks: boolean
  oneWay: boolean
  ladder: boolean
  water: boolean
  hazard: boolean
  slope: 'right' | 'left' | null
}

/**
 * The grid of a map. `info` gives a cell's meaning (pass query.ts's `cellInfo`
 * with the map's resolver to honour imported tilesets); without it the
 * meanings come from the built-in terrains and the map's own overrides.
 */
export function sideGridOf(doc: TilemapDoc, data: TilemapData, info?: (x: number, y: number) => CellMeaning): SideGrid {
  const W = doc.size[0]
  const H = doc.size[1]
  const grid: SideGrid = { width: W, height: H, solid: new Uint8Array(W * H), oneWay: new Uint8Array(W * H), ladder: new Uint8Array(W * H), hazard: new Uint8Array(W * H), water: new Uint8Array(W * H), slope: new Int8Array(W * H) }
  const read = info ?? builtinMeanings(doc, data)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const m = read(x, y)
    const i = y * W + x
    if (m.slope) grid.slope[i] = m.slope === 'right' ? 1 : -1
    else if (m.blocks) grid.solid[i] = 1
    else if (m.oneWay) grid.oneWay[i] = 1
    if (m.ladder) grid.ladder[i] = 1
    if (m.hazard) grid.hazard[i] = 1
    if (m.water) grid.water[i] = 1
  }
  return grid
}

/** Cell meanings from the built-in terrain catalog (and the map's overrides), top layer first like cellInfo. */
function builtinMeanings(doc: TilemapDoc, data: TilemapData): (x: number, y: number) => CellMeaning {
  const meanings = doc.terrains.map((t) => {
    const spec = builtinTerrain(t.source ?? t.id)
    return { kind: spec?.kind, rises: spec?.rises, m: meaningOf(spec, t) }
  })
  const tileMeanings = doc.tiles.map((ref) => {
    const spec = builtinTerrain(/^builtin\/([a-z0-9-]+)/.exec(ref)?.[1] ?? '')
    return { kind: spec?.kind, rises: spec?.rises, m: meaningOf(spec) }
  })
  return (x, y) => {
    const out: CellMeaning = { blocks: false, oneWay: false, ladder: false, water: false, hazard: false, slope: null }
    for (let li = doc.layers.length - 1; li >= 0; li--) {
      if (!doc.layers[li]!.collide) continue
      const v = data.get(li, x, y)
      if (!v) continue
      const t = v < 256 ? meanings[v - 1] : tileMeanings[v - 256]
      if (!t) continue
      if (t.kind === 'slope') out.slope = t.rises ?? 'right'
      else out.blocks ||= t.m.blocks
      out.oneWay ||= t.m.oneWay
      out.ladder ||= t.m.ladder
      out.water ||= t.m.water
      out.hazard ||= t.m.hazard
      if (t.m.floor) break
    }
    return out
  }
}

export interface ReachResult {
  grid: SideGrid
  mover: ReachMover
  /** The stand cell the search started from, or null when the start is not on anything. */
  start: [number, number] | null
  /** 1 where the hero can stand (reached from the start). */
  stand: Uint8Array
  /** 1 where the hero's body can be (walking, climbing or mid-jump, reached from the start). */
  touch: Uint8Array
  canStand(x: number, y: number): boolean
  canTouch(x: number, y: number): boolean
}

const at = (g: SideGrid, a: Uint8Array | Int8Array, x: number, y: number) => (x >= 0 && y >= 0 && x < g.width && y < g.height ? a[y * g.width + x]! : 0)
const solidAt = (g: SideGrid, x: number, y: number) => at(g, g.solid, x, y) === 1
const slopeAt = (g: SideGrid, x: number, y: number) => at(g, g.slope, x, y)
/** Something the body can't be in: solid ground (slopes are walked, not walls). */
const blocksBody = (g: SideGrid, x: number, y: number) => solidAt(g, x, y)

/**
 * Can the hero stand with its feet in this cell? On top of solid ground or a
 * one-way platform, on a slope, or on a ladder; with room for its body.
 */
export function isStandCell(g: SideGrid, x: number, y: number, mover: ReachMover = DEFAULT_MOVER): boolean {
  if (x < 0 || y < 0 || x >= g.width || y >= g.height) return false
  if (solidAt(g, x, y) || at(g, g.hazard, x, y)) return false
  const supported = slopeAt(g, x, y) !== 0 || at(g, g.ladder, x, y) === 1 || solidAt(g, x, y + 1) || at(g, g.oneWay, x, y + 1) === 1
  if (!supported) return false
  // Headroom: the body reaches this many cells above the feet's cell.
  const rows = Math.ceil(mover.height - 1e-6) - 1
  for (let k = 1; k <= rows; k++) if (blocksBody(g, x, y - k)) return false
  return true
}

/** Flat ground to put a standing thing on: solid (not a platform, slope or ladder) under it, nothing in the way. */
export function isFlatGround(g: SideGrid, x: number, y: number, oneWayToo = false): boolean {
  if (x < 0 || y < 0 || x >= g.width || y + 1 >= g.height) return false
  if (solidAt(g, x, y) || slopeAt(g, x, y) || at(g, g.ladder, x, y) || at(g, g.hazard, x, y) || at(g, g.water, x, y) || at(g, g.oneWay, x, y)) return false
  if (blocksBody(g, x, y - 1)) return false
  return solidAt(g, x, y + 1) || (oneWayToo && at(g, g.oneWay, x, y + 1) === 1)
}

/** First stand cell at or below (x, y) in that column (a thing put in the air falls), or null. */
export function standBelow(g: SideGrid, x: number, y: number, mover: ReachMover = DEFAULT_MOVER): [number, number] | null {
  for (let yy = Math.max(0, y); yy < g.height; yy++) {
    if (solidAt(g, x, yy)) return null
    if (isStandCell(g, x, yy, mover)) return [x, yy]
  }
  return null
}

/**
 * Everything reachable from `start` (a stand cell, or a cell above one: the
 * hero drops onto what is below).
 */
export function analyzeReach(grid: SideGrid, start: readonly [number, number], mover: ReachMover = DEFAULT_MOVER, options: ReachOptions = {}): ReachResult {
  const W = grid.width
  const H = grid.height
  const stand = new Uint8Array(W * H)
  const touch = new Uint8Array(W * H)
  const result: ReachResult = {
    grid,
    mover,
    start: null,
    stand,
    touch,
    canStand: (x, y) => x >= 0 && y >= 0 && x < W && y < H && stand[y * W + x] === 1,
    canTouch: (x, y) => x >= 0 && y >= 0 && x < W && y < H && touch[y * W + x] === 1,
  }
  const s0 = standBelow(grid, Math.floor(start[0]), Math.floor(start[1]), mover)
  if (!s0) return result
  result.start = s0
  const queue: number[] = []
  const bodyRows = Math.ceil(mover.height - 1e-6)
  const touchStanding = (x: number, y: number) => {
    for (let k = 0; k < bodyRows; k++) if (y - k >= 0) touch[(y - k) * W + x] = 1
  }
  let from = -1
  const add = (x: number, y: number) => {
    const i = y * W + x
    if (from >= 0 && i !== from) options.move?.(from, i)
    if (stand[i]) return
    stand[i] = 1
    touchStanding(x, y)
    queue.push(i)
  }
  add(s0[0], s0[1])
  const arcs = new ArcRunner(grid, mover, options.taps ? mover.tapTime : Infinity)
  while (queue.length) {
    const i = queue.pop()!
    from = i
    const x = i % W
    const y = (i / W) | 0
    // Walking (and slopes, one row up or down).
    for (const d of [-1, 1]) {
      if (isStandCell(grid, x + d, y, mover) && !blocksBody(grid, x + d, y)) add(x + d, y)
      if (slopeAt(grid, x, y) === d && isStandCell(grid, x + d, y - 1, mover)) add(x + d, y - 1)
      if (slopeAt(grid, x + d, y + 1) === -d && isStandCell(grid, x + d, y + 1, mover)) add(x + d, y + 1)
    }
    // Ladders: up and down them, off their top to either side.
    const onLadder = at(grid, grid.ladder, x, y) === 1
    if (onLadder) {
      if (isStandCell(grid, x, y - 1, mover)) add(x, y - 1)
      else if (at(grid, grid.ladder, x, y - 1)) add(x, y - 1)
      for (const d of [-1, 1]) if (isStandCell(grid, x + d, y - 1, mover)) add(x + d, y - 1)
    }
    if (at(grid, grid.ladder, x, y + 1) && isStandCell(grid, x, y + 1, mover)) add(x, y + 1)
    // Jumps, walking off edges, dropping through one-way platforms.
    arcs.from(x, y, (lx, ly, touched) => {
      for (const c of touched) touch[c] = 1
      add(lx, ly)
    })
  }
  return result
}

export interface ReachOptions {
  /** Only quick taps of jump (short hops, `tapTime`), as a player who never holds it plays. */
  taps?: boolean
  /** Hears every move found, stand cell to stand cell (cell indexes y * width + x). */
  move?(from: number, to: number): void
}

/** Simulates the hero's jumps and falls from a stand cell over the grid. */
class ArcRunner {
  private readonly hw: number
  private readonly v0: number
  private readonly touched: number[] = []
  private readonly dt = 1 / 40

  constructor(
    private readonly g: SideGrid,
    private readonly m: ReachMover,
    /** Seconds jump is held (Infinity: a full jump; else a short hop cut by jumpCut). */
    private readonly hold = Infinity,
  ) {
    this.hw = m.width / 2
    this.v0 = Math.sqrt(2 * m.gravity * m.jumpHeight)
  }

  from(x: number, y: number, land: (x: number, y: number, touched: number[]) => void): void {
    const g = this.g
    const slope = slopeAt(g, x, y)
    const feet = slope ? y + 0.5 : y + 1
    const run = this.m.runSpeed
    const edge = (d: number) => !isStandCell(g, x + d, y, this.m) && !(slope === d) && !(slopeAt(g, x + d, y + 1) === -d)
    // Straight up.
    this.arc(x + 0.5, feet, 0, 0, true, 0, land)
    for (const d of [-1, 1]) {
      // Jumps from the middle of the cell and, at an edge, from its very end (a running jump off the edge).
      const starts = edge(d) ? [x + 0.5, x + 0.5 + d * (0.5 + this.hw * 0.8)] : [x + 0.5]
      for (const sx of starts) for (const f of [0.35, 0.6, 1]) for (const delay of [0, 0.2, 0.4]) this.arc(sx, feet, d * run * f, delay, true, 0, land)
      // Walking off an edge.
      if (edge(d) && !blocksBody(g, x + d, y)) for (const f of [0.3, 0.6, 1]) this.arc(x + 0.5 + d * (0.5 + this.hw + 0.02), feet, d * run * f, 0, false, 0, land)
    }
    // Down through a one-way platform.
    if (at(g, g.oneWay, x, y + 1) && !solidAt(g, x, y + 1)) for (const vx of [0, -run * 0.5, run * 0.5]) this.arc(x + 0.5, feet + 0.02, vx, 0, false, y + 1, land)
  }

  /**
   * One flight. `vx` (m/s, right positive) is held from `delay` seconds in;
   * `ignoreRow` is a one-way row the feet drop through. Calls `land` with the
   * stand cell it ends on (or a ladder it grabs) and the cells its body crossed.
   */
  private arc(cx: number, feet: number, vx: number, delay: number, jump: boolean, ignoreRow: number, land: (x: number, y: number, touched: number[]) => void): void {
    const g = this.g
    const m = this.m
    const hw = this.hw
    const touched = this.touched
    touched.length = 0
    let vy = jump ? -this.v0 : 0
    let airJumps = m.airJumps
    let t = 0
    let cut = !jump || !Number.isFinite(this.hold)
    /** Seconds since this jump began (air jumps begin again). */
    let rising = 0
    const startX = Math.floor(cx)
    const startY = Math.floor(feet - 1e-6)
    const W = g.width
    const mark = () => {
      const x0 = Math.floor(cx - hw + 1e-4)
      const x1 = Math.floor(cx + hw - 1e-4)
      const y0 = Math.floor(feet - m.height + 1e-4)
      const y1 = Math.floor(feet - 1e-4)
      for (let yy = Math.max(0, y0); yy <= y1 && yy < g.height; yy++) for (let xx = Math.max(0, x0); xx <= x1 && xx < W; xx++) touched.push(yy * W + xx)
    }
    const bodyHits = (px: number, pf: number): boolean => {
      const x0 = Math.floor(px - hw + 1e-4)
      const x1 = Math.floor(px + hw - 1e-4)
      const y0 = Math.floor(pf - m.height + 1e-4)
      const y1 = Math.floor(pf - 1e-4)
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) if (blocksBody(g, xx, yy)) return true
      return false
    }
    const hurts = (): boolean => {
      const x0 = Math.floor(cx - hw + 1e-4)
      const x1 = Math.floor(cx + hw - 1e-4)
      const y0 = Math.floor(feet - m.height + 1e-4)
      const y1 = Math.floor(feet - 1e-4)
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) if (at(g, g.hazard, xx, yy)) return true
      return false
    }
    for (let step = 0; step < 160; step++) {
      t += this.dt
      rising += this.dt
      // Across.
      const ux = t >= delay ? vx : 0
      if (ux) {
        const nx = cx + ux * this.dt
        if (!bodyHits(nx, feet)) cx = nx
        else if (m.ledgeAssist > 0) {
          // Ledge help: feet just under the top of what is in the way: up onto it.
          const top = Math.floor(feet - 1e-4)
          const lift = feet - top
          if (lift <= m.ledgeAssist + 1e-6 && !bodyHits(nx, top)) {
            cx = nx
            feet = top
            vy = Math.max(vy, 0)
          }
        }
      }
      // Up and down. Let go early (a tap): the rise is cut short, like PlatformerCharacter's "Short hop".
      if (!cut && rising > this.hold && vy < 0) {
        vy *= m.jumpCut
        cut = true
      }
      if (vy >= 0 && airJumps > 0 && jump) {
        airJumps--
        vy = -this.v0
        cut = !Number.isFinite(this.hold)
        rising = 0
      }
      vy += (vy < 0 ? m.gravity : m.gravity * m.fallMultiplier) * this.dt
      if (vy > m.maxFallSpeed) vy = m.maxFallSpeed
      const nf = feet + vy * this.dt
      if (vy < 0) {
        if (bodyHits(cx, nf)) {
          // Head bump: stop rising just under it.
          feet = Math.floor(nf - m.height + 1e-4) + 1 + m.height
          vy = 0
        } else feet = nf
      } else {
        // Falling: the first row top crossed with something to stand on under the body.
        let landed = false
        for (let b = Math.ceil(feet - 1e-6); b <= nf + 1e-6; b++) {
          const x0 = Math.floor(cx - hw + 1e-4)
          const x1 = Math.floor(cx + hw - 1e-4)
          const mid = Math.floor(cx)
          let col = -1
          for (let xx = x0; xx <= x1; xx++) {
            const support = solidAt(g, xx, b) || (at(g, g.oneWay, xx, b) === 1 && b !== ignoreRow && feet <= b + 1e-3)
            if (support && (col < 0 || Math.abs(xx - mid) < Math.abs(col - mid))) col = xx
          }
          // A slope under the middle: its surface is about mid-cell.
          if (col < 0 && slopeAt(g, mid, b) && feet <= b + 0.5 && nf >= b + 0.5) {
            feet = b + 0.5
            mark()
            if (!hurts() && isStandCell(g, mid, b, m)) land(mid, b, touched)
            landed = true
            break
          }
          if (col >= 0) {
            feet = b
            mark()
            const ly = b - 1
            if (!(col === startX && ly === startY && !jump) && !hurts() && isStandCell(g, col, ly, m)) land(col, ly, touched)
            landed = true
            break
          }
        }
        if (landed) return
        feet = nf
      }
      mark()
      if (hurts()) return
      if (feet - m.height > g.height + 1) return
      if (cx < -1 || cx > g.width + 1) return
      // A ladder within reach: grab it.
      const lx = Math.floor(cx)
      const ly = Math.floor(feet - 0.5)
      if (at(g, g.ladder, lx, ly) && (lx !== startX || ly !== startY) && isStandCell(g, lx, ly, m)) land(lx, ly, touched)
    }
  }
}

/** Kinds of marked places that stand on the ground (the rest are touched, like coins). */
export const STANDING_PLACES: ReadonlySet<string> = new Set(['player-start', 'exit', 'enemy', 'chest', 'prop', 'door', 'spawn', 'tree', 'building'])

export interface PlaceReach {
  id: string
  kind: string
  x: number
  y: number
  /** Why the place is a problem. */
  problem: 'unreachable' | 'not-on-ground' | 'inside-ground'
}

/**
 * The marked places of a side-view map the hero can't get to from the player
 * start (or that hang in the air or sit inside the ground). Things that stand
 * (chests, exits, enemies, props) must rest on a surface; pickups ("item")
 * must be touchable. Empty for top-down maps.
 */
export function checkPlacesReach(doc: TilemapDoc, data: TilemapData, options: { mover?: Partial<ReachMover>; info?: (x: number, y: number) => CellMeaning; start?: [number, number]; pits?: boolean } = {}): { problems: PlaceReach[]; reach: ReachResult | null; pits: TapPit[] } {
  if (doc.view !== 'side') return { problems: [], reach: null, pits: [] }
  const grid = sideGridOf(doc, data, options.info)
  const mover = { ...DEFAULT_MOVER, ...options.mover }
  const startPlace = doc.places.find((p) => p.kind === 'player-start')
  const start = options.start ?? (startPlace ? [startPlace.x, startPlace.y] as [number, number] : null)
  const reach = start ? analyzeReach(grid, start, mover) : null
  const problems: PlaceReach[] = []
  for (const p of doc.places) {
    const problem = placeProblem(grid, reach, p, mover)
    if (problem) problems.push({ id: p.id, kind: p.kind, x: p.x, y: p.y, problem })
  }
  // With `pits`: holes a short hop can't get out of (findTapPits).
  const exit = doc.places.find((p) => p.kind === 'exit')
  const pits = options.pits && reach?.start ? findTapPits(grid, reach.start, exit ? [exit.x, exit.y] : null, mover) : []
  return { problems, reach, pits }
}

function placeProblem(grid: SideGrid, reach: ReachResult | null, p: Place, mover: ReachMover): PlaceReach['problem'] | null {
  if (p.w || p.h || p.points?.length) return null
  if (p.kind !== 'item' && !STANDING_PLACES.has(p.kind)) return null
  if (solidAt(grid, p.x, p.y)) return 'inside-ground'
  if (STANDING_PLACES.has(p.kind)) {
    if (!isStandCell(grid, p.x, p.y, mover) || at(grid, grid.ladder, p.x, p.y)) return 'not-on-ground'
    if (p.kind === 'player-start') return reach?.start ? null : 'not-on-ground'
    if (reach && !reach.canStand(p.x, p.y) && !reach.canTouch(p.x, p.y)) return 'unreachable'
    return null
  }
  if (reach && !reach.canTouch(p.x, p.y)) return 'unreachable'
  return null
}

/** How wide a stuck place can be and still be a pit (m): wider ones are valleys whose way on is a ledge ahead. */
export const PIT_MAX_WIDTH = 8

/** A pit: stand cells a hero that only taps jump can get into from the start and not out of again. */
export interface TapPit {
  /** Its columns, left to right, and rows, top to bottom (cells: x right, y down). */
  x0: number
  x1: number
  y0: number
  y1: number
  /** Stand cells in it. */
  cells: number
}

/**
 * Pits a player who only taps jump (quick short hops, `tapTime`) walks or drops into from the
 * start and can't leave again: from inside, quick taps reach neither the start nor the exit, and
 * the place is a hole (at most `PIT_MAX_WIDTH` wide), like a pond with sheer sides. Wider stuck
 * places are valleys whose way on is a ledge to jump (the player sees it ahead and holds jump);
 * `all` counts them too. `exit` is the exit's cell, if the level has one.
 */
export function findTapPits(grid: SideGrid, start: readonly [number, number], exit: readonly [number, number] | null = null, mover: ReachMover = DEFAULT_MOVER, options: { all?: boolean } = {}): TapPit[] {
  const W = grid.width
  const from: number[] = []
  const to: number[] = []
  const reach = analyzeReach(grid, start, mover, { taps: true, move: (a, b) => (from.push(a), to.push(b)) })
  if (!reach.start) return []
  // Back from the start and the exit along the moves: every cell that gets to one of them.
  const n = W * grid.height
  const head = new Int32Array(n + 1)
  for (const b of to) head[b + 1]!++
  for (let i = 0; i < n; i++) head[i + 1]! += head[i]!
  const fill = head.slice()
  const back = new Int32Array(to.length)
  for (let k = 0; k < to.length; k++) back[fill[to[k]!]!++] = from[k]!
  const good = new Uint8Array(n)
  const queue: number[] = []
  const seed = (x: number, y: number) => {
    const i = y * W + x
    if (!reach.stand[i] || good[i]) return
    good[i] = 1
    queue.push(i)
  }
  seed(reach.start[0], reach.start[1])
  const e = exit ? standBelow(grid, Math.floor(exit[0]), Math.floor(exit[1]), mover) : null
  if (e) seed(e[0], e[1])
  while (queue.length) {
    const i = queue.pop()!
    for (let k = head[i]!; k < head[i + 1]!; k++) {
      const j = back[k]!
      if (good[j] || !reach.stand[j]) continue
      good[j] = 1
      queue.push(j)
    }
  }
  // The stuck cells, grouped by the moves between them (a platform it drops from belongs to the floor below).
  const parent = new Int32Array(n).map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!
    return i
  }
  for (let k = 0; k < to.length; k++) {
    const a = from[k]!
    const b = to[k]!
    if (good[a] || good[b] || !reach.stand[a] || !reach.stand[b]) continue
    parent[find(a)] = find(b)
  }
  const groups = new Map<number, TapPit>()
  for (let i = 0; i < n; i++) {
    if (!reach.stand[i] || good[i]) continue
    const r = find(i)
    let pit = groups.get(r)
    if (!pit) groups.set(r, (pit = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, cells: 0 }))
    const x = i % W
    const y = (i / W) | 0
    pit.cells++
    pit.x0 = Math.min(pit.x0, x)
    pit.x1 = Math.max(pit.x1, x)
    pit.y0 = Math.min(pit.y0, y)
    pit.y1 = Math.max(pit.y1, y)
  }
  const pits = [...groups.values()].sort((p, q) => p.x0 - q.x0 || p.y0 - q.y0)
  return options.all ? pits : pits.filter((p) => p.x1 - p.x0 + 1 <= PIT_MAX_WIDTH)
}
