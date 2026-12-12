/**
 * Starting maps, like the terrain's starting landscapes: a believable,
 * large, detailed map in one step, from a seed and a size, already painted
 * (ground variation, paths that go somewhere, water with shores, clearings,
 * walls and doorways, decoration) and with marked places (player start,
 * building plots with their doors, yards, fields, prop spots...) for the
 * 2D kit's things to be placed on by rule. Then a person or the AI changes it.
 */
import { defaultLayers, type Place, type TilemapDoc, type TilemapLook, type TilemapView } from './format'
import { EMPTY, TilemapData } from './data'
import { DEFAULT_TILE_SWAY } from './sway'
import { fbm2, noise2, rand, terrainValue, wanderLine } from './ops'
import { DEFAULT_SIDE_KNOBS, finishSide, sideCastle, sideCaveRun, sideFloating, sideGround, sideHills, type SideFinishReport, type SideKnobs } from './generate-side'

export const START_IDS = ['meadow', 'village', 'forest', 'cave', 'dungeon', 'island', 'farm', 'interior', 'hills', 'cave-run', 'castle', 'floating-islands', 'blank'] as const
export type StartId = (typeof START_IDS)[number]

export interface StartInfo {
  id: StartId
  name: string
  view: TilemapView
  size: [number, number]
  description: string
}

export const STARTS: readonly StartInfo[] = [
  { id: 'meadow', name: 'Meadow with a path', view: 'top', size: [96, 72], description: 'Open grass, a winding path, a pond with a sandy shore, groves and flowers.' },
  { id: 'village', name: 'Village', view: 'top', size: [128, 96], description: 'Roads around a stone square, building plots with yards and doors, fields, a stream, woods around.' },
  { id: 'forest', name: 'Forest', view: 'top', size: [128, 128], description: 'Dense woods with clearings, trails between them, a stream and a hidden glade.' },
  { id: 'cave', name: 'Cave', view: 'top', size: [112, 96], description: 'Winding caverns with an underground lake, rubble and a way out.' },
  { id: 'dungeon', name: 'Dungeon rooms', view: 'top', size: [96, 96], description: 'Stone rooms joined by corridors and doorways, a throne room, torches.' },
  { id: 'island', name: 'Island', view: 'top', size: [128, 128], description: 'An island in the sea: beaches with palms, woods, a rocky plateau and a pier.' },
  { id: 'farm', name: 'Farm', view: 'top', size: [112, 80], description: 'A farmhouse and barn, fenced fields of crops, an orchard and a pond.' },
  { id: 'interior', name: 'Town interior', view: 'top', size: [48, 36], description: 'Rooms of a house or inn: wooden floors, rugs, walls and doorways.' },
  { id: 'hills', name: 'Hills', view: 'side', size: [256, 48], description: 'Rolling grassy hills with slopes, ledges, ladders, pools and trees.' },
  { id: 'cave-run', name: 'Cave run', view: 'side', size: [240, 48], description: 'An underground run: rock floors and ceilings, pits, spikes, platforms and torches.' },
  { id: 'castle', name: 'Castle', view: 'side', size: [200, 56], description: 'Castle halls and towers: brick floors, ladders, platforms, chains and torches.' },
  { id: 'floating-islands', name: 'Floating islands', view: 'side', size: [220, 64], description: 'Grassy islands in the sky with platforms between them, vines and trees.' },
  { id: 'blank', name: 'Blank', view: 'top', size: [64, 48], description: 'Plain ground to paint on.' },
]

export function startInfo(id: string): StartInfo | undefined {
  return STARTS.find((s) => s.id === id)
}

export interface GenerateOptions {
  start: StartId
  size?: [number, number]
  look?: TilemapLook
  seed?: number
  /** Blank maps: top or side. */
  view?: TilemapView
  /** Side-view starts: how rough the ground is, 0 (long runs, gentle ramps) .. 1 (more ledges, pits and jumps). Default 0.5. */
  rough?: number
  /** Side-view starts: walls at the map's left and right ends so the player can't run off it (default true). */
  edges?: boolean
}

export interface Generated {
  doc: TilemapDoc
  data: TilemapData
  /** Side-view starts: marked places the finishing pass moved onto the ground or within reach, or dropped. */
  settled?: SideFinishReport
}

/** A painter with shortcuts the generators share. */
class Gen {
  readonly data: TilemapData
  readonly W: number
  readonly H: number
  readonly r: () => number
  readonly places: Place[] = []
  private ids = new Map<string, number>()
  private placeCount = new Map<string, number>()

  constructor(
    readonly doc: TilemapDoc,
    readonly seed: number,
  ) {
    this.data = TilemapData.forDoc(doc)
    this.W = doc.size[0]
    this.H = doc.size[1]
    this.r = rand(seed * 7 + 1)
  }

  v(id: string): number {
    let v = this.ids.get(id)
    if (v === undefined) {
      v = terrainValue(this.doc, id)
      this.ids.set(id, v)
    }
    return v
  }

  layer(id: string): number {
    const i = this.doc.layers.findIndex((l) => l.id === id)
    return i < 0 ? 0 : i
  }

  get(layer: string, x: number, y: number): string {
    const v = this.data.get(this.layer(layer), x, y)
    return v ? (this.doc.terrains[v - 1]?.id ?? '') : ''
  }

  set(layer: string, x: number, y: number, id: string | null): void {
    this.data.set(this.layer(layer), x, y, id ? this.v(id) : EMPTY)
  }

  fill(layer: string, id: string | null, test: (x: number, y: number) => boolean = () => true, x0 = 0, y0 = 0, x1 = this.W, y1 = this.H): void {
    const l = this.layer(layer)
    const v = id ? this.v(id) : EMPTY
    for (let y = Math.max(0, y0); y < Math.min(this.H, y1); y++) for (let x = Math.max(0, x0); x < Math.min(this.W, x1); x++) if (test(x, y)) this.data.set(l, x, y, v)
  }

  rect(layer: string, id: string | null, x: number, y: number, w: number, h: number): void {
    this.fill(layer, id, () => true, x, y, x + w, y + h)
  }

  /** A rounded patch about the rectangle x, y, w, h: a squircle (round 2 = ellipse, higher = squarer) with a ragged edge. */
  blob(layer: string, id: string | null, x: number, y: number, w: number, h: number, rough = 0.2, round = 4): void {
    const cx = x + w / 2
    const cy = y + h / 2
    const s = this.seed + Math.floor(cx * 17 + cy * 5)
    const test = (px: number, py: number) => {
      const dx = Math.abs(px + 0.5 - cx) / (w / 2)
      const dy = Math.abs(py + 0.5 - cy) / (h / 2)
      const d = Math.pow(Math.pow(dx, round) + Math.pow(dy, round), 1 / round)
      return d < 1 + (fbm2(px / 3, py / 3, s, 3) - 0.5) * rough * 2
    }
    const m = Math.ceil(Math.max(w, h) * rough) + 1
    this.fill(layer, id, test, Math.floor(x - m), Math.floor(y - m), Math.ceil(x + w + m), Math.ceil(y + h + m))
  }

  disc(layer: string, id: string | null, cx: number, cy: number, r: number, rough = 0.3, only?: (x: number, y: number) => boolean): void {
    const s = this.seed + Math.floor(cx * 13 + cy * 7)
    this.fill(layer, id, (x, y) => Math.hypot(x + 0.5 - cx, y + 0.5 - cy) < r * (1 + (fbm2(x / 4, y / 4, s, 3) - 0.5) * rough * 2) && (!only || only(x, y)), Math.floor(cx - r * 1.6), Math.floor(cy - r * 1.6), Math.ceil(cx + r * 1.6), Math.ceil(cy + r * 1.6))
  }

  /** A wandering band through points. */
  band(layer: string, id: string, points: [number, number][], width: number, wander = 0.4, only?: (x: number, y: number) => boolean): [number, number][] {
    const line = wanderLine(points, wander, this.seed + points.length * 31 + Math.floor(points[0]![0]))
    const l = this.layer(layer)
    const v = this.v(id)
    for (const [px, py] of line) {
      // Roads and rivers narrow and widen along their way.
      const w = (width / 2) * (0.65 + 0.7 * noise2(px * 0.09, py * 0.09, this.seed))
      for (let y = Math.floor(py - w - 1); y <= py + w + 1; y++) for (let x = Math.floor(px - w - 1); x <= px + w + 1; x++) {
        if (Math.hypot(x + 0.5 - px, y + 0.5 - py) <= w && (!only || only(x, y))) this.data.set(l, x, y, v)
      }
    }
    return line
  }

  place(kind: Place['kind'], x: number, y: number, extra: Partial<Place> = {}): Place {
    const n = (this.placeCount.get(kind) ?? 0) + 1
    this.placeCount.set(kind, n)
    const cx = (v: number) => Math.max(0, Math.min(this.W - 1, Math.round(v)))
    const cy = (v: number) => Math.max(0, Math.min(this.H - 1, Math.round(v)))
    const p: Place = { id: kind === 'player-start' && n === 1 ? 'player-start' : `${kind}-${n}`, kind, x: cx(x), y: cy(y), ...extra }
    if (p.points) p.points = p.points.map(([px, py]) => [cx(px), cy(py)])
    if (p.w) p.w = Math.max(1, Math.min(this.W - p.x, p.w))
    if (p.h) p.h = Math.max(1, Math.min(this.H - p.y, p.h))
    this.places.push(p)
    return p
  }

  /** Free for an object here: nothing on the walls layer around, ground is one of `on`. */
  free(x: number, y: number, on: readonly string[], radius = 1, layers: readonly string[] = ['walls']): boolean {
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const xx = x + dx
      const yy = y + dy
      if (!this.data.inside(xx, yy)) return false
      for (const l of layers) if (this.get(l, xx, yy)) return false
    }
    return on.includes(this.get('ground', x, y))
  }

  /** Scatters `id` on cells passing `test`, at least `spacing` apart, with probability `p` per cell. */
  scatter(layer: string, id: string, p: number, test: (x: number, y: number) => boolean, spacing = 0, x0 = 0, y0 = 0, x1 = this.W, y1 = this.H): number {
    let n = 0
    const taken: [number, number][] = []
    const grid = new Map<number, [number, number][]>()
    const cell = Math.max(1, spacing)
    const key = (x: number, y: number) => Math.floor(y / cell) * 100000 + Math.floor(x / cell)
    for (let y = Math.max(0, y0); y < Math.min(this.H, y1); y++) for (let x = Math.max(0, x0); x < Math.min(this.W, x1); x++) {
      if (this.r() >= p || !test(x, y)) continue
      if (spacing > 0) {
        let near = false
        for (let gy = -1; gy <= 1 && !near; gy++) for (let gx = -1; gx <= 1 && !near; gx++) {
          for (const [tx, ty] of grid.get(key(x + gx * cell, y + gy * cell)) ?? []) if (Math.abs(tx - x) < spacing && Math.abs(ty - y) < spacing) near = true
        }
        if (near) continue
        const k = key(x, y)
        let list = grid.get(k)
        if (!list) grid.set(k, (list = []))
        list.push([x, y])
      }
      taken.push([x, y])
      this.set(layer, x, y, id)
      n++
    }
    return n
  }

  /**
   * Rounds off the ground's cell steps: single-cell spurs of soft ground go,
   * single-cell notches fill in, so edges read as curves, not stairs.
   */
  private smooth(): void {
    const l = this.layer('ground')
    const { W, H, data } = this
    for (let pass = 0; pass < 2; pass++) {
      const changes: [number, number, number][] = []
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const v = data.get(l, x, y)
        const counts = new Map<number, number>()
        let same4 = 0
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue
          const n = data.get(l, x + dx, y + dy)
          counts.set(n, (counts.get(n) ?? 0) + 1)
          if (n === v && (!dx || !dy)) same4++
        }
        let best = v
        let most = 0
        for (const [n, c] of counts) if (c > most) [best, most] = [n, c]
        if (best === v || !best) continue
        const id = this.doc.terrains[v - 1]?.id ?? ''
        const other = this.doc.terrains[best - 1]?.id ?? ''
        // A spur of soft ground (one same side or none) gives way; a notch in soft ground fills in.
        if ((SOFT_GROUND.has(id) && same4 <= 1 && most >= 5) || (SOFT_GROUND.has(other) && most >= 6 && same4 <= 1)) changes.push([x, y, best])
      }
      if (!changes.length) break
      for (const [x, y, v] of changes) data.set(l, x, y, v)
    }
  }

  finish(): Generated {
    if (this.doc.view === 'top') this.smooth()
    this.doc.places = this.places
    this.data.dirty.clear()
    for (const k of this.data.usedChunks()) this.data.dirty.add(k)
    return { doc: this.doc, data: this.data }
  }
}

/** Soft ground that natural edges may round off (roads, water and floors keep their drawn shape). */
const SOFT_GROUND = new Set(['grass', 'grass-dark', 'grass-light', 'tall-grass', 'dirt', 'dirt-light', 'sand'])

const TREES = ['oak', 'oak', 'pine', 'birch']

function hashCell(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Groves and forest belts: trees where the forest noise is high, around clear areas. */
function forest(g: Gen, density: (x: number, y: number) => number, on: readonly string[] = ['grass', 'tall-grass', 'dirt'], kinds = TREES): void {
  // Candidates in a shuffled order, so trees never line up in rows.
  const cells: number[] = []
  for (let y = 3; y < g.H - 1; y++) for (let x = 1; x < g.W - 1; x++) if (density(x, y) > 0) cells.push(y * g.W + x)
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(g.r() * (i + 1))
    const t = cells[i]!
    cells[i] = cells[j]!
    cells[j] = t
  }
  const isTree = (id: string) => id === 'oak' || id === 'pine' || id === 'birch' || id === 'palm'
  for (const c of cells) {
    const x = c % g.W
    const y = Math.floor(c / g.W)
    const d = density(x, y)
    if (g.r() > d * 0.6) continue
    if (!g.free(x, y, on, 1)) continue
    // Wider apart across than down: canopies overlap like a real wood seen from above.
    const sx = 2 + (g.r() < 0.5 ? 1 : 0)
    let near = false
    for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -sx + 1; dx < sx; dx++) {
      if (isTree(g.get('walls', x + dx, y + dy))) {
        near = true
        break
      }
    }
    if (near) continue
    const k = kinds[Math.floor(noise2(x * 0.08, y * 0.08, g.seed + 3) * kinds.length * 0.999 + g.r() * 0.6) % kinds.length]!
    g.set('walls', x, y, k)
  }
}

function decorate(g: Gen, flowers = 0.04, tufts = 0.08): void {
  const grassy = (x: number, y: number) => (g.get('ground', x, y) === 'grass') && !g.get('walls', x, y) && !g.get('details', x, y)
  g.fill('details', 'flowers', (x, y) => grassy(x, y) && fbm2(x / 9, y / 9, g.seed + 41) > 0.6 && g.r() < flowers * 6)
  g.scatter('details', 'flowers', flowers * 0.4, grassy)
  g.scatter('details', 'tufts', tufts, grassy)
  g.scatter('details', 'pebbles', 0.04, (x, y) => ['dirt', 'path'].includes(g.get('ground', x, y)) && !g.get('details', x, y))
  g.scatter('walls', 'bush', 0.006, (x, y) => g.free(x, y, ['grass'], 1))
  g.scatter('walls', 'rock', 0.004, (x, y) => g.free(x, y, ['grass', 'dirt', 'sand'], 1))
}

/** A pond or lake: water in a noisy blob, a sandy ring, reeds and lilies. */
function lake(g: Gen, cx: number, cy: number, rx: number, ry: number, shore = 'sand'): void {
  const s = g.seed + 77
  const shape = (x: number, y: number, k: number) => Math.hypot((x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry) < k * (1 + (fbm2(x / 6, y / 6, s, 3) - 0.5) * 0.6)
  g.fill('ground', shore, (x, y) => shape(x, y, 1.3), Math.floor(cx - rx * 2), Math.floor(cy - ry * 2), Math.ceil(cx + rx * 2), Math.ceil(cy + ry * 2))
  g.fill('ground', 'water', (x, y) => shape(x, y, 1), Math.floor(cx - rx * 2), Math.floor(cy - ry * 2), Math.ceil(cx + rx * 2), Math.ceil(cy + ry * 2))
  g.fill('walls', null, (x, y) => shape(x, y, 1.45), Math.floor(cx - rx * 2), Math.floor(cy - ry * 2), Math.ceil(cx + rx * 2), Math.ceil(cy + ry * 2))
  g.scatter('details', 'lilies', 0.05, (x, y) => g.get('ground', x, y) === 'water' && !shape(x, y, 0.85))
  g.scatter('details', 'reeds', 0.25, (x, y) => g.get('ground', x, y) === shore && ['water'].some((w) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => g.get('ground', x + dx!, y + dy!) === w)))
  const pts: [number, number][] = []
  for (let a = 0; a < 6; a++) pts.push([Math.round(cx + Math.cos(a) * rx * 1.15), Math.round(cy + Math.sin(a) * ry * 1.15)])
  g.place('water-edge', pts[0]![0], pts[0]![1], { points: pts })
}

/** Ground that varies at two scales: broad light and dark stretches, and smaller patches inside them. */
export function vary(g: { fill: Gen['fill']; get: Gen['get'] }, seed: number): void {
  const is = (x: number, y: number, id: string) => g.get('ground', x, y) === id
  g.fill('ground', 'grass-dark', (x, y) => is(x, y, 'grass') && fbm2(x / 16, y / 16, seed + 21) + (fbm2(x / 7, y / 7, seed + 22) - 0.5) * 0.12 < 0.36)
  g.fill('ground', 'grass-light', (x, y) => is(x, y, 'grass') && fbm2(x / 12, y / 12, seed + 23) + (fbm2(x / 6, y / 6, seed + 24) - 0.5) * 0.12 > 0.68)
  g.fill('ground', 'dirt-light', (x, y) => is(x, y, 'dirt') && fbm2(x / 5, y / 5, seed + 25) > 0.55)
}

function grassBase(g: Gen): void {
  g.fill('ground', 'grass')
  g.fill('ground', 'tall-grass', (x, y) => fbm2(x / 14, y / 14, g.seed + 5) > 0.63)
  patches(g, 'dirt-light', 260, 1.1, 2.5)
}

/** Ragged patches of a ground, spread apart (blue-noise spacing, no blocky noise fields): one per `area` cells. */
function patches(g: Gen, id: string, area: number, rMin: number, rMax: number, only?: (x: number, y: number) => boolean): void {
  const spots: [number, number][] = []
  const want = Math.round((g.W * g.H) / area)
  const apart = Math.sqrt(area) * 0.55
  for (let tries = 0; tries < want * 8 && spots.length < want; tries++) {
    const x = g.r() * g.W
    const y = g.r() * g.H
    if (spots.some(([sx, sy]) => Math.hypot(sx - x, sy - y) < apart)) continue
    if (only && !only(Math.floor(x), Math.floor(y))) continue
    spots.push([x, y])
    g.disc('ground', id, x, y, rMin + g.r() * (rMax - rMin), 0.75, only)
  }
}

/** The kit always draws the facade at the bottom of the plot, even across the street. */
function plot(g: Gen, x: number, y: number, w: number, h: number, tags: string[]): void {
  g.rect('walls', null, x - 1, y - 1, w + 2, h + 3)
  g.rect('details', null, x - 1, y - 1, w + 2, h + 3)
  g.blob('ground', 'grass', x - 2, y - 2, w + 4, h + 4, 0.15, 3)
  // A worn patch of yard in front of the door, ragged at its edge.
  g.disc('ground', 'dirt-light', x + w / 2, y + h + 1.2, Math.max(2, Math.min(w, h) * 0.4), 0.55)
  g.place('building', x, y, { w, h, facing: 'down', tags })
  g.place('door', x + (w >> 1), y + h, { facing: 'down', tags })
}

// --- top-down maps ----------------------------------------------------------------------------

function meadow(g: Gen): void {
  const { W, H } = g
  grassBase(g)
  const mid = Math.round(H * 0.45)
  const fork: [number, number] = [Math.round(W * 0.42), mid + 2]
  const path = g.band('ground', 'path', [[-2, mid], fork, [Math.round(W * 0.7), mid - 6], [W + 2, mid - 3]], 2.4, 0.5)
  const clear: [number, number] = [Math.round(W * 0.3), Math.round(H * 0.78)]
  g.band('ground', 'path', [fork, clear], 2, 0.5)
  g.disc('ground', 'grass', clear[0], clear[1], 6, 0.3)
  g.place('clearing', clear[0] - 5, clear[1] - 4, { w: 10, h: 8 })
  g.place('camp', clear[0], clear[1])
  lake(g, W * 0.76, H * 0.73, Math.max(5, W * 0.09), Math.max(4, H * 0.1))
  forest(g, (x, y) => {
    const edge = Math.min(x, y, W - 1 - x, H - 1 - y)
    const nearPath = path.some(([px, py]) => Math.abs(px - x) < 4 && Math.abs(py - y) < 4)
    if (nearPath || Math.hypot(x - clear[0], y - clear[1]) < 9) return 0
    return Math.max(0, fbm2(x / 16, y / 16, g.seed + 11) - 0.55) * 3 + (edge < 6 ? 0.6 : 0)
  })
  decorate(g, 0.05, 0.1)
  // The first screen (about 16 x 9 tiles) shows the camp and its chest, not a bare stretch of road.
  g.place('player-start', clear[0] + 3, clear[1] - 3)
  g.place('exit', 0, mid, { points: [[0, mid - 1], [0, mid + 1]] })
  g.place('exit', W - 1, mid - 3, { points: [[W - 1, mid - 4], [W - 1, mid - 2]] })
  g.place('path', 0, mid, { points: path.filter((_, i) => i % 12 === 0).map(([x, y]) => [Math.round(x), Math.round(y)] as [number, number]).slice(0, 40) })
  g.place('prop', fork[0] + 2, fork[1] - 2, { tags: ['sign'] })
  for (let i = 0; i < 4; i++) g.place('enemy', Math.round(W * (0.55 + 0.1 * i)), Math.round(H * 0.25 + i * 3))
  g.place('chest', clear[0] + 4, clear[1] - 2)
}

/** Join each front step to the nearest street, square or already connected walk. */
function villageWalks(g: Gen): void {
  const reserved = new Set<number>()
  const key = (x: number, y: number) => y * g.W + x
  for (const p of g.places) {
    if (!['building', 'prop', 'yard', 'field'].includes(p.kind)) continue
    const w = p.w ?? 1, front = p.y + (p.h ?? 1)
    for (let y = p.y; y < front; y++) for (let x = p.x; x < p.x + w; x++) reserved.add(key(x, y))
    if (p.kind === 'building') {
      // Keep turns beyond the corner props, leaving a two-tile approach in the middle.
      const mid = p.x + (w >> 1)
      for (let y = front; y < front + 2; y++) for (let x = p.x; x < p.x + w; x++) {
        // Leave room for the shop's offset door and cottages on odd-width plots.
        const landing = y === front && Math.abs(x + 0.5 - (p.x + w / 2)) <= 1.5
        if (!landing && (x < mid - 1 || x > mid)) reserved.add(key(x, y))
      }
    }
  }
  const clear = (x: number, y: number) => g.data.inside(x, y) && !reserved.has(key(x, y)) && !g.get('walls', x, y) && g.get('ground', x, y) !== 'water'
  const road = (x: number, y: number) => ['path', 'stone-floor'].includes(g.get('ground', x, y))
  const pave = (x: number, y: number) => {
    if (clear(x, y) && !road(x, y)) g.set('ground', x, y, 'path')
  }
  for (const door of g.places) {
    if (door.kind !== 'door') continue
    const sx = door.x, sy = door.y
    if (!clear(sx, sy)) continue
    // Four-way steps cannot cut diagonally through a fence or a corner post.
    const queue = [key(sx, sy)]
    const from = new Map([[queue[0]!, -1]])
    for (let i = 0; i < queue.length; i++) {
      const k = queue[i]!
      const x = k % g.W, y = Math.floor(k / g.W)
      if (road(x, y)) {
        for (let a = sx - 2; a <= sx + 1; a++) pave(a, sy)
        for (let step = from.get(k)!; step !== -1; step = from.get(step)!) {
          const px = step % g.W, py = Math.floor(step / g.W)
          for (let j = py; j <= py + 1; j++) {
            pave(px, j)
            pave(clear(px - 1, j) ? px - 1 : px + 1, j)
          }
        }
        break
      }
      for (const [nx, ny] of [[x, y - 1], [x, y + 1], [x - 1, y], [x + 1, y]] as const) {
        // Plots are at most 13 tiles off a road. Bound the search on very large maps.
        if (Math.abs(nx - sx) > 24 || Math.abs(ny - sy) > 24 || from.has(key(nx, ny)) || !clear(nx, ny)) continue
        from.set(key(nx, ny), k)
        queue.push(key(nx, ny))
      }
    }
  }
}

function village(g: Gen): void {
  const { W, H } = g
  grassBase(g)
  const cx = Math.round(W / 2)
  const cy = Math.round(H / 2)
  g.place('plaza', cx - 7, cy - 5, { w: 15, h: 11 })
  g.place('prop', cx, cy, { tags: ['well'] })
  // The direction here is the side of the plot nearest the street.
  const plots: [number, number, number, number, string[], Place['facing']][] = [
    [cx - 22, cy - 13, 8, 6, ['house'], 'down'],
    [cx - 11, cy - 15, 9, 7, ['inn'], 'down'],
    [cx + 10, cy - 14, 8, 6, ['shop'], 'down'],
    [cx + 21, cy - 13, 7, 6, ['house'], 'down'],
    [cx - 21, cy + 5, 8, 6, ['house'], 'up'],
    [cx + 11, cy + 6, 10, 7, ['church'], 'up'],
    [cx - 32, cy - 12, 7, 6, ['house'], 'down'],
    [cx + 31, cy + 5, 7, 6, ['house'], 'up'],
  ]
  // Bigger maps: the village grows along its roads (both sides), as far as the woods.
  const taken = (x: number, y: number, w: number, h: number) => plots.some(([px, py, pw, ph]) => x < px + pw + 3 && px < x + w + 3 && y < py + ph + 4 && py < y + h + 4) || Math.abs(x + w / 2 - cx) < w / 2 + 9 && Math.abs(y + h / 2 - cy) < h / 2 + 7
  const kinds = ['house', 'house', 'shop', 'house', 'barn', 'house', 'inn', 'house']
  for (let x = 6; x < W - 14; x += 12) for (const facing of ['down', 'up'] as const) {
    const w = 7 + Math.floor(g.r() * 3)
    const h = 6 + Math.floor(g.r() * 2)
    const y = facing === 'down' ? cy - 6 - h : cy + 5
    if (Math.abs(x - cx) < 40 || g.r() < 0.3 || taken(x, y, w, h) || x < W * 0.16) continue
    plots.push([x, y, w, h, [kinds[plots.length % kinds.length]!], facing])
  }
  for (let y = 6; y < H - 14; y += 11) for (const side of [-1, 1]) {
    const w = 7 + Math.floor(g.r() * 3)
    const h = 6
    const x = side < 0 ? cx - 6 - w : cx + 5
    if (Math.abs(y - cy) < 26 || g.r() < 0.3 || taken(x, y, w, h)) continue
    plots.push([x, y, w, h, [kinds[plots.length % kinds.length]!], side < 0 ? 'right' : 'left'])
  }
  const lots = plots.filter(([x, y, w, h]) => x >= 5 && y >= 2 && x + w <= W - 2 && y + h <= H - 3)
  for (const [x, y, w, h, tags] of lots) plot(g, x, y, w, h, tags)
  // Paint the streets after the plots so the inn's grass cannot cut the road in two.
  const ew = g.band('ground', 'path', [[-2, cy], [cx, cy + 1], [W + 2, cy - 1]], 3, 0.25)
  const ns = g.band('ground', 'path', [[cx + 1, -2], [cx, cy], [cx - 1, H + 2]], 3, 0.25)
  g.rect('ground', 'stone-floor', cx - 7, cy - 5, 15, 11)
  // A full-width fenced front yard would close off the walk when populated.
  // Leave the yard out where a bend in the street already occupies its site.
  const yard = (x: number, y: number, w: number) => {
    for (let j = y; j < y + 3; j++) for (let i = x; i < x + w; i++) {
      if (['path', 'stone-floor'].includes(g.get('ground', i, j))) return
    }
    g.place('yard', x, y, { w, h: 3 })
  }
  for (const [x, y, w, h, , facing] of lots) {
    if (facing === 'down') yard(x + (w >> 1) + 2, y + h, Math.ceil(w / 2) - 1)
    if (facing === 'up') yard(x, y - 3, w)
  }
  // Fenced gardens behind the houses.
  for (const [x, y, w, , tags, facing] of plots.slice(0, 2)) {
    if (tags[0] !== 'house' || facing !== 'down' || y < 9 || x < 5) continue
    const gy = y - 7
    for (let i = 0; i < w; i++) {
      g.set('walls', x + i, gy, 'fence')
      g.set('walls', x + i, gy + 5, i === (w >> 1) ? null : 'fence')
    }
    for (let j = 0; j <= 5; j++) {
      g.set('walls', x, gy + j, 'fence')
      g.set('walls', x + w - 1, gy + j, 'fence')
    }
    g.rect('ground', 'farmland', x + 1, gy + 1, w - 2, 4)
    g.fill('details', 'crops', () => true, x + 1, gy + 1, x + w - 1, gy + 5)
    g.place('field', x + 1, gy + 1, { w: w - 2, h: 4 })
  }
  // Fields south-east, a stream to the west.
  const fx = Math.round(W * 0.68)
  let fy = Math.round(H * 0.74)
  for (const [x, y, w, h] of lots) {
    if (x < fx + 16 && x + w > fx && y < fy + 9) fy = Math.max(fy, y + h + 4)
  }
  if (fy + 10 < H) {
    g.rect('ground', 'farmland', fx, fy, 16, 9)
    g.fill('details', 'crops', (x, y) => (y - fy) % 3 !== 2, fx + 1, fy + 1, fx + 15, fy + 8)
    g.place('field', fx, fy, { w: 16, h: 9 })
  }
  const west = Math.min(...lots.map(([x]) => x - 4))
  const bank = (f: number) => Math.min(west, Math.round(W * f))
  const stream: [number, number][] = [[bank(0.12), -2], [bank(0.1), cy], [bank(0.16), H + 2]]
  g.band('ground', 'water', stream, 3, 0.5)
  g.band('ground', 'sand', stream, 5.4, 0.5, (x, y) => !['water', 'path'].includes(g.get('ground', x, y)))
  g.fill('walls', null, (x, y) => ['water', 'sand'].includes(g.get('ground', x, y)))
  // A bridge where the road crosses the stream.
  for (const [x, y] of ew) if (g.get('ground', Math.round(x), Math.round(y)) === 'water') for (let k = -1; k <= 1; k++) g.set('details', Math.round(x), Math.round(y) + k, 'bridge')
  // Barrels by the shop, benches and lamps beside the roads.
  g.place('prop', cx + 19, cy - 7, { tags: ['barrel'] })
  g.place('prop', cx + 20, cy - 7, { tags: ['crate'] })
  g.place('prop', cx - 9, cy + 7, { tags: ['bench'] })
  villageWalks(g)
  const lamp = (x: number, y: number) => {
    if (g.free(x, y, ['grass', 'tall-grass', 'dirt-light', 'sand'], 0)) g.place('prop', x, y, { tags: ['lamp'] })
  }
  for (let i = 0; i < ew.length; i += 26) lamp(Math.round(ew[i]![0]), Math.round(ew[i]![1]) - 3)
  for (let i = 0; i < ns.length; i += 26) lamp(Math.round(ns[i]![0]) + 3, Math.round(ns[i]![1]))
  // Woods around the village.
  const roads = [...ew, ...ns].filter((_, i) => i % 2 === 0)
  forest(g, (x, y) => {
    const d = Math.max(Math.abs(x - cx) / (W / 2), Math.abs(y - cy) / (H / 2))
    if (roads.some(([px, py]) => Math.abs(px - x) < 3 && Math.abs(py - y) < 3)) return 0
    if (g.places.some((p) => (p.kind === 'building' || p.kind === 'field') && x >= p.x - 3 && x < p.x + (p.w ?? 1) + 3 && y >= p.y - 3 && y < p.y + (p.h ?? 1) + 5)) return 0
    return d > 0.78 ? (d - 0.7) * 3 + fbm2(x / 10, y / 10, g.seed) * 0.4 : 0
  })
  g.place('forest-edge', 2, 2, { points: [[4, 4], [W - 5, 4]], side: 'left' })
  decorate(g, 0.04, 0.06)
  // Start where the first screen shows the village: on the road in front of the inn, facing the square.
  const inn = g.places.find((p) => p.kind === 'building' && p.tags?.includes('inn')) ?? g.places.find((p) => p.kind === 'building')
  if (inn) g.place('player-start', inn.x + Math.floor((inn.w ?? 1) / 2), Math.min(cy - 1, inn.y + (inn.h ?? 1) + 3), { facing: 'down' })
  else g.place('player-start', cx - 9, cy)
  g.place('exit', 0, cy, { points: [[0, cy - 1], [0, cy + 1]] })
}

function forestMap(g: Gen): void {
  const { W, H } = g
  grassBase(g)
  const clearings: [number, number, number][] = []
  for (let i = 0; i < 7; i++) clearings.push([Math.round(W * (0.15 + 0.7 * g.r())), Math.round(H * (0.15 + 0.7 * g.r())), 5 + Math.round(g.r() * 4)])
  clearings.sort((a, b) => a[0] - b[0])
  const trails: [number, number][][] = []
  trails.push(g.band('ground', 'path', [[-2, Math.round(H * 0.5)], [clearings[0]![0], clearings[0]![1]]], 2, 0.6))
  for (let i = 0; i < clearings.length - 1; i++) trails.push(g.band('ground', i % 2 ? 'dirt' : 'path', [[clearings[i]![0], clearings[i]![1]], [clearings[i + 1]![0], clearings[i + 1]![1]]], 2, 0.6))
  for (const [x, y, r] of clearings) {
    g.disc('ground', 'grass', x, y, r, 0.35)
    g.place('clearing', x - r, y - r, { w: r * 2, h: r * 2 })
  }
  const sx = Math.round(W * 0.6)
  g.band('ground', 'water', [[sx, -2], [sx - 8, Math.round(H * 0.5)], [sx + 6, H + 2]], 2.5, 0.7)
  g.band('ground', 'dirt', [[sx, -2], [sx - 8, Math.round(H * 0.5)], [sx + 6, H + 2]], 4.5, 0.7, (x, y) => g.get('ground', x, y) !== 'water')
  forest(g, (x, y) => {
    if (clearings.some(([cx, cy, r]) => Math.hypot(x - cx, y - cy) < r + 1.5)) return 0
    if (trails.some((t) => t.some(([px, py]) => Math.abs(px - x) < 2.5 && Math.abs(py - y) < 2.5))) return 0
    return 1.2 + fbm2(x / 12, y / 12, g.seed) * 0.6
  }, ['grass', 'tall-grass', 'dirt'], ['oak', 'pine', 'pine', 'birch', 'oak'])
  g.scatter('details', 'mushrooms', 0.03, (x, y) => !g.get('walls', x, y) && g.get('ground', x, y) !== 'water')
  g.scatter('details', 'leaves', 0.08, (x, y) => !g.get('walls', x, y) && g.get('ground', x, y) !== 'water' && !g.get('details', x, y))
  g.scatter('walls', 'boulder', 0.002, (x, y) => g.free(x, y, ['grass', 'tall-grass'], 2))
  decorate(g, 0.03, 0.1)
  g.place('player-start', clearings[0]![0], clearings[0]![1])
  const last = clearings[clearings.length - 1]!
  g.place('chest', last[0], last[1])
  g.place('camp', clearings[2]![0], clearings[2]![1])
  for (const [x, y] of clearings.slice(1, -1)) g.place('enemy', x + 2, y + 1)
  g.place('exit', W - 1, last[1])
}

/** Cellular automaton caves: true = open floor. */
function caveMask(g: Gen, fill: number, steps: number): Uint8Array {
  const { W, H } = g
  let m = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) m[y * W + x] = x < 3 || y < 4 || x >= W - 3 || y >= H - 3 ? 0 : g.r() < fill ? 1 : 0
  for (let s = 0; s < steps; s++) {
    const n = new Uint8Array(W * H)
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      let c = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) c += m[(y + dy) * W + x + dx]!
      n[y * W + x] = c >= 5 ? 1 : 0
    }
    m = n
  }
  return m
}

function cave(g: Gen): void {
  const { W, H } = g
  const m = caveMask(g, 0.56, 5)
  // Keep the biggest open region; join others to it with tunnels.
  g.fill('ground', 'cave-floor')
  g.fill('walls', 'cave-wall', (x, y) => !m[y * W + x])
  const tunnel = (pts: [number, number][]) => g.band('walls', 'cave-wall', pts, 3, 0.5) && g.fill('walls', null, () => false)
  void tunnel
  for (let i = 0; i < 4; i++) {
    const a: [number, number] = [Math.round(W * (0.1 + 0.2 * i)), Math.round(H * (0.3 + 0.4 * g.r()))]
    const b: [number, number] = [Math.round(W * (0.3 + 0.2 * i)), Math.round(H * (0.3 + 0.4 * g.r()))]
    const line = wanderLine([a, b], 0.5, g.seed + i)
    for (const [px, py] of line) g.fill('walls', null, (x, y) => Math.hypot(x + 0.5 - px, y + 0.5 - py) < 2, Math.floor(px - 3), Math.floor(py - 3), Math.ceil(px + 3), Math.ceil(py + 3))
  }
  // An underground lake and dark pools.
  const lx = Math.round(W * 0.65)
  const ly = Math.round(H * 0.55)
  g.fill('walls', null, (x, y) => Math.hypot((x - lx) / 10, (y - ly) / 7) < 1.2)
  // Darker earth and loose stone over the rock floor, a sandy shore around the lake.
  patches(g, 'dirt', 140, 1.5, 3.5)
  patches(g, 'stone-floor', 900, 1.2, 2.2)
  g.fill('ground', 'sand', (x, y) => Math.hypot((x - lx) / 9.5, (y - ly) / 7) < 1 + (fbm2(x / 5, y / 5, g.seed + 3) - 0.5) * 0.5)
  g.fill('ground', 'water', (x, y) => Math.hypot((x - lx) / 8, (y - ly) / 5.5) < 1 + (fbm2(x / 5, y / 5, g.seed) - 0.5) * 0.5)
  g.scatter('details', 'rubble', 0.03, (x, y) => !g.get('walls', x, y) && g.get('ground', x, y) === 'cave-floor')
  g.scatter('details', 'bones', 0.006, (x, y) => !g.get('walls', x, y) && g.get('ground', x, y) === 'cave-floor' && !g.get('details', x, y))
  g.scatter('details', 'mushrooms', 0.01, (x, y) => !g.get('walls', x, y) && g.get('ground', x, y) === 'cave-floor' && !g.get('details', x, y))
  g.scatter('walls', 'rock', 0.006, (x, y) => !g.get('walls', x, y) && g.get('ground', x, y) === 'cave-floor' && g.free(x, y, ['cave-floor'], 1))
  // Places on open floor.
  const open: [number, number][] = []
  for (let y = 4; y < H - 4; y++) for (let x = 4; x < W - 4; x++) if (!g.get('walls', x, y) && g.get('ground', x, y) === 'cave-floor') open.push([x, y])
  open.sort((a, b) => a[0] - b[0])
  const start = open[Math.floor(open.length * 0.02)] ?? [W >> 1, H >> 1]
  const end = open[Math.floor(open.length * 0.98)] ?? [W >> 1, H >> 1]
  g.place('player-start', start[0], start[1])
  g.place('exit', end[0], end[1])
  for (let i = 1; i <= 6; i++) {
    const p = open[Math.floor((open.length * i) / 7)]
    if (p) g.place(i % 3 === 0 ? 'chest' : 'enemy', p[0], p[1])
  }
  g.place('prop', start[0] + 1, start[1] - 1, { tags: ['campfire'] })
  // A camp by the entrance: something to look at, lit, with the way on marked by torches.
  g.place('prop', start[0] - 2, start[1] - 2, { tags: ['crate'] })
  g.place('prop', start[0] + 3, start[1] + 1, { tags: ['pot'] })
  for (let k = 1; k <= 3; k++) {
    const p = open[Math.floor(open.length * (0.02 + k * 0.03))]
    if (p) g.place('prop', p[0], p[1], { tags: ['torch'] })
  }
}

function dungeon(g: Gen): void {
  const { W, H } = g
  g.fill('ground', 'cave-floor')
  g.fill('walls', 'stone-wall')
  // Rooms on a jittered grid, joined by corridors.
  const rooms: [number, number, number, number][] = []
  const cols = Math.max(2, Math.floor(W / 24))
  const rows = Math.max(2, Math.floor(H / 22))
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    if (g.r() < 0.12 && rooms.length > 2) continue
    const cw = W / cols
    const ch = H / rows
    const w = 8 + Math.floor(g.r() * (cw - 12))
    const h = 6 + Math.floor(g.r() * (ch - 12))
    const x = Math.floor(i * cw + 3 + g.r() * (cw - w - 5))
    const y = Math.floor(j * ch + 5 + g.r() * (ch - h - 7))
    rooms.push([x, y, w, h])
  }
  const carve = (x: number, y: number, w: number, h: number, floor: string) => {
    g.rect('walls', null, x, y, w, h)
    g.rect('ground', floor, x, y, w, h)
  }
  rooms.forEach(([x, y, w, h], i) => {
    carve(x, y, w, h, 'stone-floor')
    g.place('room', x, y, { w, h, tags: i === 0 ? ['start'] : i === rooms.length - 1 ? ['boss'] : [] })
  })
  const center = (r: [number, number, number, number]) => [Math.floor(r[0] + r[2] / 2), Math.floor(r[1] + r[3] / 2)] as [number, number]
  for (let i = 1; i < rooms.length; i++) {
    const [ax, ay] = center(rooms[i - 1]!)
    const [bx, by] = center(rooms[i]!)
    // L-shaped corridors, two cells wide.
    carve(Math.min(ax, bx), ay, Math.abs(bx - ax) + 2, 2, 'stone-floor')
    carve(bx, Math.min(ay, by), 2, Math.abs(by - ay) + 2, 'stone-floor')
  }
  // A throne room: carpet down the middle.
  const boss = rooms[rooms.length - 1]!
  g.rect('details', 'carpet', boss[0] + (boss[2] >> 1) - 1, boss[1] + 1, 3, boss[3] - 2)
  // Rubble and bones in corners. The torches are objects the dressing hangs on each room's back wall
  // (kit2d/sets.ts), each with its own light to select and change.
  g.scatter('details', 'rubble', 0.02, (x, y) => !g.get('walls', x, y) && !g.get('details', x, y))
  g.scatter('details', 'bones', 0.01, (x, y) => !g.get('walls', x, y) && !g.get('details', x, y))
  const [sx, sy] = center(rooms[0]!)
  g.place('player-start', sx, sy)
  const [ex, ey] = center(boss)
  g.place('exit', ex, boss[1] + 1)
  rooms.slice(1).forEach((r, i) => {
    const [x, y] = center(r)
    g.place(i % 3 === 2 ? 'chest' : 'enemy', x + 1, y)
  })
  void ey
}

function island(g: Gen): void {
  const { W, H } = g
  const cx = W / 2
  const cy = H / 2
  const land = (x: number, y: number) => {
    const d = Math.hypot((x - cx) / (W * 0.38), (y - cy) / (H * 0.36))
    return 1 - d + (fbm2(x / 18, y / 18, g.seed) - 0.5) * 0.5
  }
  g.fill('ground', 'deep-water')
  g.fill('ground', 'water', (x, y) => land(x, y) > -0.12)
  g.fill('ground', 'sand', (x, y) => land(x, y) > 0)
  g.fill('ground', 'grass', (x, y) => land(x, y) > 0.1)
  g.fill('ground', 'tall-grass', (x, y) => land(x, y) > 0.14 && fbm2(x / 10, y / 10, g.seed + 4) > 0.62)
  // A rocky plateau in the middle.
  g.fill('walls', 'cliff', (x, y) => land(x, y) > 0.5 && fbm2(x / 8, y / 8, g.seed + 6) > 0.45)
  // Palms on the beach, woods inland.
  g.scatter('walls', 'palm', 0.05, (x, y) => g.get('ground', x, y) === 'sand' && land(x, y) > 0.03 && g.free(x, y, ['sand'], 1), 3)
  forest(g, (x, y) => (land(x, y) > 0.2 && land(x, y) < 0.48 ? fbm2(x / 12, y / 12, g.seed + 2) * 1.2 - 0.3 : 0), ['grass', 'tall-grass'], ['oak', 'birch', 'oak'])
  // A pier on the south shore.
  let px = Math.round(cx)
  let py = Math.round(cy)
  while (py < H - 1 && g.get('ground', px, py) !== 'water') py++
  for (let k = 0; k < 8 && py + k < H; k++) for (let dx = 0; dx < 2; dx++) g.set('details', px + dx, py - 1 + k, 'bridge')
  g.place('player-start', px, py - 3)
  g.place('exit', px, py + 6)
  g.band('ground', 'path', [[px, py - 2], [Math.round(cx), Math.round(cy + H * 0.12)], [Math.round(cx - W * 0.12), Math.round(cy)]], 2, 0.5, (x, y) => g.get('ground', x, y) !== 'water' && g.get('ground', x, y) !== 'deep-water')
  g.fill('walls', null, (x, y) => g.get('ground', x, y) === 'path' && g.get('walls', x, y) !== 'cliff')
  g.place('building', Math.round(cx - W * 0.12) - 3, Math.round(cy) - 6, { w: 6, h: 5, tags: ['hut'], facing: 'down' })
  g.place('camp', Math.round(cx + W * 0.15), Math.round(cy + H * 0.2))
  g.place('chest', Math.round(cx), Math.round(cy - H * 0.05))
  decorate(g, 0.05, 0.08)
  g.scatter('details', 'pebbles', 0.03, (x, y) => g.get('ground', x, y) === 'sand' && !g.get('walls', x, y))
  void px
  px = 0
}

function farm(g: Gen): void {
  const { W, H } = g
  grassBase(g)
  const road = g.band('ground', 'path', [[-2, Math.round(H * 0.5)], [Math.round(W * 0.5), Math.round(H * 0.52)], [W + 2, Math.round(H * 0.45)]], 3, 0.3)
  // Put the first view at the working end of the farm. A short walk connects
  // the front step, the east-west road and the two open tiles of the first gate.
  const door = Math.round(W * 0.2) + 4
  const street = Math.round(H * 0.51)
  const step = Math.max(7, street - 4)
  const gate = Math.max(step + 5, street + 1)
  plot(g, door - 4, step - 7, 9, 7, ['farmhouse'])
  const barn = Math.max(door + 9, Math.round(W * 0.38))
  if (barn + 11 < W && street >= 15) {
    plot(g, barn, street - 15, 11, 8, ['barn'])
    g.blob('ground', 'dirt-light', barn, street - 7, 11, 7, 0.2, 3)
    g.place('yard', barn, street - 6, { w: 11, h: 5 })
    g.place('prop', barn + 12, street - 4, { tags: ['cart'] })
  }
  g.place('prop', door + 4, step + 1, { tags: ['well'] })
  g.place('tree', door - 4, step + 1, { tags: ['apple-tree'] })
  g.place('prop', door - 3, step + 2, { tags: ['hay-bale'] })
  g.place('prop', door - 2, step + 1, { tags: ['flowers-red'] })
  g.place('prop', door + 2, step + 1, { tags: ['flowers-yellow'] })
  g.place('tree', door - 6, step - 2, { tags: ['pine'] })
  g.place('tree', door + 5, step - 2, { tags: ['apple-tree'] })
  if (door + 8 < W) {
    g.rect('ground', 'farmland', door + 5, step, 4, 3)
    for (const [i, crop] of ['pumpkin-vine', 'pumpkin-flower', 'pumpkin-vine'].entries()) {
      g.place('prop', door + 6 + i, step + 1, { tags: [crop] })
    }
  }
  // Fenced fields south of the road.
  const width = Math.min(18, Math.max(6, Math.floor(W * 0.18)))
  const left = door - (width >> 1)
  const middle = Math.max(left + width + 2, Math.round(W * 0.32))
  const right = Math.round(W * 0.58)
  const fields = [
    [left, width], [middle, Math.min(20, right - middle - 2)], [right, Math.min(16, Math.floor(W * 0.88) - right - 8)],
  ] as const
  fields.forEach(([x, w], i) => {
    const y = gate + (i === 1 ? 1 : 0)
    const h = Math.min(i === 2 ? 14 : 12, H - y - 1)
    if (w < 6 || h < 5) return
    for (let k = 0; k < w; k++) {
      g.set('walls', x + k, y, k === (w >> 1) || k === (w >> 1) + 1 ? null : 'fence')
      g.set('walls', x + k, y + h - 1, 'fence')
    }
    for (let k = 0; k < h; k++) {
      g.set('walls', x, y + k, 'fence')
      g.set('walls', x + w - 1, y + k, 'fence')
    }
    g.rect('ground', 'farmland', x + 1, y + 1, w - 2, h - 2)
    // Keep the first rows individually editable. The rest are tiles, with
    // walking aisles. Do not dress a tile of crops with another plant on top.
    g.place('field', x + 1, y + 1, { w: w - 2, h: 2 })
    g.fill('details', 'crops', (_, yy) => (yy - y) % 3 !== 0, x + 1, y + 4, x + w - 1, y + h - 1)
  })
  // An orchard north-east.
  for (let y = 6; y < Math.round(H * 0.38); y += 4) for (let x = Math.round(W * 0.66); x < W - 4; x += 4) if (g.free(x, y, ['grass', 'tall-grass', 'dirt'], 1)) g.set('walls', x, y, 'oak')
  // A full-size pond on the smallest maps reaches the gate and the porch.
  lake(g, W * 0.88, H * 0.8, Math.min(5, (W - 12) / 4), Math.min(4, H / 10))
  forest(g, (x, y) => (y < 4 || x < 3 ? 0.8 : 0))
  decorate(g, 0.04, 0.08)
  g.rect('walls', null, door - 4, step - 3, 13, 6)
  g.rect('walls', null, door, step, 2, gate - step + 1)
  g.rect('details', null, door, step, 2, gate - step + 1)
  g.rect('ground', 'path', door - 1, step, 3, 3)
  g.rect('ground', 'path', door, step, 2, gate - step + 1)
  g.place('player-start', door + 1, step + 2, { facing: 'down' })
  // Two stretches of roadside dressing. Lamps and rocks along an unbroken
  // path can block the driveway or even land on the player's start.
  const verge = road.filter((_, i) => i % 10 === 0).map(([x, y]) => [Math.round(x), Math.round(y)] as [number, number])
  for (const side of [verge.filter(([x]) => x < door - 5), verge.filter(([x]) => x > door + 8)]) {
    const start = side[0]
    if (start && side.length > 1) g.place('path', start[0], start[1], { points: side.slice(0, 40) })
  }
}

function interior(g: Gen): void {
  const { W, H } = g
  // The house: outer walls, rooms split by inner walls with doorways.
  const x0 = 2
  const y0 = 1
  const w = W - 4
  const h = H - 3
  g.rect('ground', 'wood-floor', x0, y0, w, h)
  const wall = 'plaster-wall'
  const top = 3
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const edge = x === x0 || x === x0 + w - 1 || y < y0 + top || y === y0 + h - 1
    if (edge) g.set('walls', x, y, wall)
  }
  const midX = x0 + Math.round(w * 0.55)
  const midY = y0 + Math.round(h * 0.5)
  for (let y = y0; y < y0 + h; y++) if (Math.abs(y - midY) > 1) g.set('walls', midX, y, 'wood-wall')
  for (let x = midX; x < x0 + w; x++) for (let k = 0; k < top; k++) if (Math.abs(x - (midX + Math.round(w * 0.22))) > 1) g.set('walls', x, midY + k - 1, 'wood-wall')
  // The main room's rug, the front door.
  g.rect('details', 'carpet', x0 + 4, y0 + top + 3, Math.round(w * 0.35), Math.round(h * 0.4))
  const door = x0 + Math.round(w * 0.25)
  g.set('walls', door, y0 + h - 1, null)
  g.set('walls', door + 1, y0 + h - 1, null)
  g.place('door', door, y0 + h - 1, { facing: 'down', tags: ['exit'] })
  g.place('player-start', door, y0 + h - 3)
  g.place('room', x0 + 1, y0 + top, { w: midX - x0 - 1, h: h - top - 1, tags: ['hall'] })
  g.place('room', midX + 1, y0 + top, { w: x0 + w - midX - 2, h: midY - y0 - top - 1, tags: ['bedroom'] })
  g.place('room', midX + 1, midY + top - 1, { w: x0 + w - midX - 2, h: y0 + h - midY - top, tags: ['kitchen'] })
  const props: [number, number, string][] = [
    [x0 + 3, y0 + top, 'shelf'], [x0 + 8, y0 + top, 'fireplace'], [x0 + 6, y0 + top + 5, 'table'], [x0 + 5, y0 + top + 5, 'chair'],
    [midX + 3, y0 + top, 'bed'], [midX + 6, y0 + top, 'chest'], [midX + 3, midY + top, 'stove'], [midX + 6, midY + top + 1, 'barrel'], [x0 + w - 3, y0 + h - 3, 'pot'],
  ]
  for (const [x, y, tag] of props) g.place(tag === 'chest' ? 'chest' : 'prop', x, y, { tags: [tag] })
}

// --- side view: generate-side.ts --------------------------------------------------------------

/** Makes a starting map. */
export function generateMap(options: GenerateOptions): Generated {
  const info = startInfo(options.start) ?? STARTS[0]!
  const view = options.start === 'blank' ? (options.view ?? 'top') : info.view
  const size = options.size ?? info.size
  const seed = options.seed ?? 1
  const doc: TilemapDoc = {
    format: 'foliage.tilemap',
    version: 1,
    size: [Math.max(16, Math.min(4096, Math.round(size[0]))), Math.max(16, Math.min(4096, Math.round(size[1])))],
    look: options.look ?? 'classic',
    view,
    layers: defaultLayers(view),
    terrains: [],
    tiles: [],
    places: [],
    seed,
    start: `${options.start} ${size[0]}x${size[1]} seed ${seed}`,
    // New maps' plants move with the wind (maps made before keep standing still).
    sway: { ...DEFAULT_TILE_SWAY },
    // Halls and caves are taller than a torch's usual light: their torch tiles reach the floor.
    ...(info.id === 'castle' || info.id === 'cave-run' ? { tileLightReach: 1.8 } : {}),
  }
  const sideStart = view === 'side' && info.id !== 'blank'
  const knobs: SideKnobs = { rough: Math.max(0, Math.min(1, options.rough ?? DEFAULT_SIDE_KNOBS.rough)), edges: options.edges ?? DEFAULT_SIDE_KNOBS.edges }
  if (sideStart) {
    doc.start += ` rough ${knobs.rough}${knobs.edges ? '' : ' open-ends'}`
    // The ends hold whatever is painted there later (the runtime's unseen end walls).
    doc.ends = knobs.edges ? 'walls' : 'open'
  }
  const g = new Gen(doc, seed)
  let settled: SideFinishReport | undefined
  g.data.batch(() => {
    switch (info.id) {
      case 'meadow':
        return meadow(g)
      case 'village':
        return village(g)
      case 'forest':
        return forestMap(g)
      case 'cave':
        return cave(g)
      case 'dungeon':
        return dungeon(g)
      case 'island':
        return island(g)
      case 'farm':
        return farm(g)
      case 'interior':
        return interior(g)
      case 'hills':
        sideHills(g, knobs)
        settled = finishSide(g, knobs, 'earth', { treeEvery: 15, bushEvery: 18 })
        return
      case 'cave-run':
        sideCaveRun(g, knobs)
        settled = finishSide(g, knobs, 'cave')
        return
      case 'castle':
        sideCastle(g, knobs)
        settled = finishSide(g, knobs, 'castle')
        return
      case 'floating-islands':
        sideFloating(g, knobs)
        settled = finishSide(g, knobs, 'stone', { treeEvery: 20, bushEvery: Infinity })
        return
      default:
        if (view === 'side') {
          const surface = Array.from({ length: g.W }, () => Math.round(g.H * 0.75))
          sideGround(g, surface, 'earth')
          g.place('player-start', 3, surface[3]! - 1)
        } else {
          g.fill('ground', 'grass')
          g.place('player-start', g.W >> 1, g.H >> 1)
        }
    }
  })
  const out = g.finish()
  if (settled) out.settled = settled
  return out
}
