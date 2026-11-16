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
import { fbm2, noise2, rand, terrainValue, wanderLine } from './ops'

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
}

export interface Generated {
  doc: TilemapDoc
  data: TilemapData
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

/** A plot for a building of the 2D kit: flat ground, a yard, its door facing the road. */
function plot(g: Gen, x: number, y: number, w: number, h: number, tags: string[], facing: Place['facing'] = 'down', yard = 'dirt-light'): void {
  g.rect('walls', null, x - 1, y - 1, w + 2, h + 3)
  g.rect('details', null, x - 1, y - 1, w + 2, h + 3)
  g.blob('ground', 'grass', x - 2, y - 2, w + 4, h + 4, 0.15, 3)
  // A worn patch of yard in front of the door, ragged at its edge.
  const yx = facing === 'left' ? x - 1 : facing === 'right' ? x + w + 1 : x + w / 2
  const yy = facing === 'up' ? y - 1.5 : facing === 'down' ? y + h + 1.2 : y + h / 2
  g.disc('ground', yard, yx, yy, Math.max(2, Math.min(w, h) * 0.4), 0.55)
  g.place('building', x, y, { w, h, facing, tags })
  const dx = facing === 'left' ? x - 1 : facing === 'right' ? x + w : x + (w >> 1)
  const dy = facing === 'up' ? y - 1 : facing === 'down' ? y + h : y + (h >> 1)
  g.place('door', dx, dy, { facing, tags })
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

function village(g: Gen): void {
  const { W, H } = g
  grassBase(g)
  const cx = Math.round(W / 2)
  const cy = Math.round(H / 2)
  // Roads: east-west and north-south through a square.
  const ew = g.band('ground', 'path', [[-2, cy], [cx, cy + 1], [W + 2, cy - 1]], 3, 0.25)
  const ns = g.band('ground', 'path', [[cx + 1, -2], [cx, cy], [cx - 1, H + 2]], 3, 0.25)
  g.rect('ground', 'stone-floor', cx - 7, cy - 5, 15, 11)
  g.place('plaza', cx - 7, cy - 5, { w: 15, h: 11 })
  g.place('prop', cx, cy, { tags: ['well'] })
  // Building plots along the roads, doors facing them.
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
  for (const [x, y, w, h, tags, facing] of plots) {
    if (x < 2 || y < 2 || x + w > W - 2 || y + h > H - 3) continue
    plot(g, x, y, w, h, tags, facing)
    // A short path from the door to the road.
    const dx = x + (w >> 1)
    const dy = y + (h >> 1)
    // A short, slightly winding path from the door to the road.
    if (facing === 'down') g.band('ground', 'path', [[dx, y + h], [dx + (g.r() - 0.5) * 2, cy - 1]], 2, 0.6)
    else if (facing === 'up') g.band('ground', 'path', [[dx, y - 1], [dx + (g.r() - 0.5) * 2, cy + 2]], 2, 0.6)
    else if (facing === 'right') g.band('ground', 'path', [[x + w, dy], [cx - 1, dy + (g.r() - 0.5) * 2]], 2, 0.6)
    else g.band('ground', 'path', [[x - 1, dy], [cx + 2, dy + (g.r() - 0.5) * 2]], 2, 0.6)
    if (facing === 'down' || facing === 'up') g.place('yard', x - 1, facing === 'down' ? y + h : y - 3, { w: w + 2, h: 3 })
  }
  // Fenced gardens behind the houses.
  for (const [x, y, w, , tags, facing] of plots.slice(0, 2)) {
    if (tags[0] !== 'house' || facing !== 'down' || y < 9) continue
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
  const fy = Math.round(H * 0.74)
  if (fy + 10 < H) {
    g.rect('ground', 'farmland', fx, fy, 16, 9)
    g.fill('details', 'crops', (x, y) => (y - fy) % 3 !== 2, fx + 1, fy + 1, fx + 15, fy + 8)
    g.place('field', fx, fy, { w: 16, h: 9 })
  }
  const stream = g.band('ground', 'water', [[Math.round(W * 0.12), -2], [Math.round(W * 0.1), cy], [Math.round(W * 0.16), H + 2]], 3, 0.5)
  g.band('ground', 'sand', [[Math.round(W * 0.12), -2], [Math.round(W * 0.1), cy], [Math.round(W * 0.16), H + 2]], 5.4, 0.5, (x, y) => g.get('ground', x, y) !== 'water')
  g.fill('walls', null, (x, y) => ['water', 'sand'].includes(g.get('ground', x, y)))
  // A bridge where the road crosses the stream.
  for (const [x, y] of ew) if (g.get('ground', Math.round(x), Math.round(y)) === 'water') for (let k = -1; k <= 1; k++) g.set('details', Math.round(x), Math.round(y) + k, 'bridge')
  void stream
  // Lamps along the roads, barrels by the shop.
  for (let i = 0; i < ew.length; i += 26) g.place('prop', Math.round(ew[i]![0]), Math.round(ew[i]![1]) - 3, { tags: ['lamp'] })
  for (let i = 0; i < ns.length; i += 26) g.place('prop', Math.round(ns[i]![0]) + 3, Math.round(ns[i]![1]), { tags: ['lamp'] })
  g.place('prop', cx + 19, cy - 7, { tags: ['barrel'] })
  g.place('prop', cx + 20, cy - 7, { tags: ['crate'] })
  g.place('prop', cx - 9, cy + 7, { tags: ['bench'] })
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
  // Torches on wall faces, rubble and bones in corners.
  for (const [x, y, w] of rooms) for (let i = 2; i < w - 1; i += 4) if (g.get('walls', x + i, y - 1)) g.set('details', x + i, y - 1, 'torch')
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
  plot(g, Math.round(W * 0.2), Math.round(H * 0.18), 9, 7, ['house'], 'down')
  g.band('ground', 'path', [[Math.round(W * 0.2) + 4, Math.round(H * 0.18) + 8], [Math.round(W * 0.2) + 5, Math.round(H * 0.5)]], 2, 0.6)
  plot(g, Math.round(W * 0.38), Math.round(H * 0.16), 11, 8, ['barn'], 'down')
  g.blob('ground', 'dirt-light', Math.round(W * 0.38), Math.round(H * 0.16) + 8, 11, Math.round(H * 0.5) - Math.round(H * 0.16) - 8, 0.2, 3)
  g.place('yard', Math.round(W * 0.38), Math.round(H * 0.16) + 9, { w: 11, h: 5 })
  // Fenced fields south of the road.
  const fields: [number, number, number, number][] = [
    [Math.round(W * 0.08), Math.round(H * 0.62), 18, 12],
    [Math.round(W * 0.32), Math.round(H * 0.62), 20, 12],
    [Math.round(W * 0.58), Math.round(H * 0.6), 16, 14],
  ]
  fields.forEach(([x, y, w, h], i) => {
    if (y + h >= H - 1) return
    for (let k = 0; k < w; k++) {
      g.set('walls', x + k, y, k === (w >> 1) || k === (w >> 1) + 1 ? null : 'fence')
      g.set('walls', x + k, y + h - 1, 'fence')
    }
    for (let k = 0; k < h; k++) {
      g.set('walls', x, y + k, 'fence')
      g.set('walls', x + w - 1, y + k, 'fence')
    }
    g.rect('ground', 'farmland', x + 1, y + 1, w - 2, h - 2)
    if (i !== 2) g.fill('details', 'crops', (_, yy) => (yy - y) % 3 !== 0, x + 2, y + 2, x + w - 2, y + h - 2)
    g.place('field', x + 1, y + 1, { w: w - 2, h: h - 2 })
  })
  // An orchard north-east.
  for (let y = 6; y < Math.round(H * 0.38); y += 4) for (let x = Math.round(W * 0.66); x < W - 4; x += 4) if (g.free(x, y, ['grass', 'tall-grass', 'dirt'], 1)) g.set('walls', x, y, 'oak')
  lake(g, W * 0.88, H * 0.8, 5, 4)
  forest(g, (x, y) => (y < 4 || x < 3 ? 0.8 : 0))
  decorate(g, 0.04, 0.08)
  g.place('player-start', 3, Math.round(H * 0.5))
  g.place('prop', Math.round(W * 0.3), Math.round(H * 0.42), { tags: ['well'] })
  g.place('prop', Math.round(W * 0.47), Math.round(H * 0.42), { tags: ['cart'] })
  g.place('path', 0, Math.round(H * 0.5), { points: road.filter((_, i) => i % 10 === 0).map(([x, y]) => [Math.round(x), Math.round(y)] as [number, number]).slice(0, 40) })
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

// --- side view ---------------------------------------------------------------------------------

/** Side view: solid below `surface[x]` (row of the top solid cell). */
function sideGround(g: Gen, surface: number[], id: string, deep = 'stone', depth = 6): void {
  for (let x = 0; x < g.W; x++) {
    const s = surface[x]!
    if (s >= g.H) continue
    for (let y = Math.max(0, s); y < g.H; y++) g.set('ground', x, y, y - s > depth + Math.floor(noise2(x * 0.3, y * 0.3, g.seed) * 3) ? deep : id)
  }
}

/** Slopes where the surface steps by one: the cell above the lower side gets a ramp. */
function addSlopes(g: Gen, surface: number[], right: string, left: string): void {
  for (let x = 1; x < g.W - 1; x++) {
    const s = surface[x]!
    if (surface[x + 1] === s - 1 && surface[x - 1]! >= s) g.set('ground', x, s - 1, right)
    if (surface[x - 1] === s - 1 && surface[x + 1]! >= s) g.set('ground', x, s - 1, left)
  }
}

function hills(g: Gen): void {
  const { W, H } = g
  const base = Math.round(H * 0.72)
  const surface: number[] = []
  for (let x = 0; x < W; x++) surface.push(Math.round(base - (fbm2(x / 28, 0.5, g.seed, 3) - 0.5) * H * 0.5 - (x < 12 ? 0 : 0)))
  // Flatten into steps (one-cell stairs become slopes; bigger ones are ledges).
  for (let x = 1; x < W; x++) if (Math.abs(surface[x]! - surface[x - 1]!) === 1 && g.r() < 0.5) surface[x] = surface[x - 1]!
  // Pits with water.
  for (let i = 0; i < 4; i++) {
    const px = Math.round(W * (0.2 + 0.2 * i) + g.r() * 10)
    for (let x = px; x < px + 5 && x < W; x++) surface[x] = Math.min(H - 2, surface[x]! + 3)
    for (let x = px; x < px + 5 && x < W; x++) for (let y = surface[x]! - 2; y < surface[x]!; y++) g.set('details', x, y, 'side-water')
  }
  sideGround(g, surface, 'earth', 'cave', 5)
  addSlopes(g, surface, 'earth-slope', 'earth-slope-left')
  // Floating platforms and ladders up to ledges.
  for (let x = 10; x < W - 10; x += 14 + Math.floor(g.r() * 10)) {
    const y = surface[x]! - 4 - Math.floor(g.r() * 3)
    for (let k = 0; k < 4 + Math.floor(g.r() * 3); k++) if (y > 2) g.set('ground', x + k, y, 'platform')
    if (g.r() < 0.4) for (let yy = y; yy < surface[x - 1]!; yy++) g.set('details', x - 1, yy, 'ladder')
    if (y > 3) g.place('item', x + 2, y - 1, { tags: ['coin'] })
  }
  // Plants on top.
  for (let x = 0; x < W; x++) {
    const y = surface[x]! - 1
    if (y < 1 || g.get('ground', x, y) || g.get('details', x, y)) continue
    const n = g.r()
    if (n < 0.08) g.set('details', x, y, 'side-tree')
    else if (n < 0.14) g.set('details', x, y, 'side-bush')
    else if (n < 0.4) g.set('details', x, y, 'grass-tufts')
    else if (n < 0.48) g.set('details', x, y, 'side-flowers')
    else if (n < 0.52) g.set('details', x, y, 'side-rocks')
  }
  g.place('player-start', 3, surface[3]! - 1)
  g.place('exit', W - 2, surface[W - 2]! - 1)
  for (let x = 30; x < W - 10; x += 30) g.place('enemy', x, surface[x]! - 1)
  g.place('chest', Math.round(W * 0.55), surface[Math.round(W * 0.55)]! - 1)
}

function caveRun(g: Gen): void {
  const { W, H } = g
  g.fill('back', 'cave-back')
  const floor: number[] = []
  const ceil: number[] = []
  for (let x = 0; x < W; x++) {
    floor.push(Math.round(H * 0.72 + (fbm2(x / 20, 1.5, g.seed) - 0.5) * H * 0.3))
    ceil.push(Math.round(H * 0.2 + (fbm2(x / 16, 4.5, g.seed) - 0.5) * H * 0.25))
  }
  for (let x = 1; x < W; x++) if (Math.abs(floor[x]! - floor[x - 1]!) === 1 && g.r() < 0.5) floor[x] = floor[x - 1]!
  // Pits with spikes or lava.
  for (let i = 0; i < 6; i++) {
    const px = Math.round(W * (0.12 + 0.14 * i))
    for (let x = px; x < px + 4; x++) floor[x] = H - 2
    g.fill('details', i % 2 ? 'lava' : 'spikes', () => true, px, H - 3, px + 4, H - 2)
    // A platform across.
    for (let x = px; x < px + 4; x++) g.set('ground', x, floor[px - 1]! - 2, 'platform')
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y <= ceil[x]!; y++) g.set('ground', x, y, 'cave')
    for (let y = floor[x]!; y < H; y++) g.set('ground', x, y, 'cave')
  }
  addSlopes(g, floor, 'stone-slope', 'stone-slope-left')
  for (let x = 0; x < W; x++) {
    const y = floor[x]! - 1
    if (g.get('ground', x, y) || g.get('details', x, y) || floor[x] === H - 2) continue
    const n = g.r()
    if (n < 0.06) g.set('details', x, y, 'side-mushrooms')
    else if (n < 0.14) g.set('details', x, y, 'side-rocks')
    if (n > 0.97) g.set('details', x, ceil[x]! + 1, 'vines')
    if (x % 18 === 0 && floor[x]! - 3 > ceil[x]!) g.set('details', x, floor[x]! - 3, 'side-torch')
  }
  // Openings in the cave's back wall: the far caverns (the backdrop layers) show through.
  for (let x = 14 + Math.floor(g.r() * 8); x < W - 6; x += 16 + Math.floor(g.r() * 14)) {
    const mid = (ceil[x]! + floor[x]!) / 2
    g.disc('back', null, x, mid, 2 + g.r() * 2.5, 0.6)
  }
  g.place('player-start', 3, floor[3]! - 1)
  g.place('exit', W - 2, floor[W - 2]! - 1)
  for (let x = 25; x < W - 10; x += 25) g.place('enemy', x, floor[x]! - 1, { tags: [x % 50 ? 'bat' : 'slime'] })
  // Something to see on the first screen: a lit camp spot, then coins leading on.
  g.place('prop', 9, floor[9]! - 1, { tags: ['torch'] })
  g.place('prop', 12, floor[12]! - 1, { tags: ['pot'] })
  for (let x = 15; x < W - 6; x += 9) if (floor[x]! < H - 2) g.place('item', x, floor[x]! - 2, { tags: ['coin'] })
  g.place('chest', Math.round(W * 0.5), floor[Math.round(W * 0.5)]! - 1)
}

function castle(g: Gen): void {
  const { W, H } = g
  g.fill('back', 'brick-back', (_, y) => y > 4)
  const floorY = H - 6
  g.rect('ground', 'castle', 0, floorY, W, 6)
  // Upper floors with gaps, ladders between them.
  for (let level = 1; level <= 3; level++) {
    const y = floorY - level * 11
    if (y < 4) break
    for (let x = 0; x < W; x++) if (((x + level * 17) % 48) > 9) g.set('ground', x, y, 'bricks')
    for (let x = 10 + level * 7; x < W - 4; x += 48) for (let yy = y; yy < y + 11; yy++) g.set('details', x, yy, 'ladder')
    for (let x = 6 + level * 13; x < W; x += 31) {
      g.set('details', x, y + 2, 'side-torch')
      for (let k = 0; k < 3; k++) g.set('details', x + 8, y + 1 + k, 'chain')
    }
    for (let x = ((level * 17) % 48) + 1; x < W; x += 48) for (let k = 0; k < 5; k++) g.set('ground', x + 2 + k, y + 4, 'platform')
  }
  // Towers.
  for (let x = 0; x < W; x += 64) {
    g.rect('ground', 'castle', x, 2, 3, floorY - 2)
    g.rect('ground', null, x, 2, 1, 1)
  }
  g.fill('details', 'spikes', (x) => x % 37 > 32, 0, floorY - 1, W, floorY)
  // Tall arched windows in the back wall on every floor: the sky and the far hills show through.
  for (let level = 0; level <= 3; level++) {
    const bottom = floorY - level * 11 - 3
    const top = bottom - 4
    if (top < 6) break
    for (let x = 9 + level * 5; x < W - 5; x += 13) {
      if (x % 64 < 4) continue
      for (let yy = top; yy <= bottom; yy++) for (let k = 0; k < 3; k++) if (yy !== top || k === 1) g.set('back', x + k, yy, null)
      // A banner between this window and the next, on the ground floor and the first one up.
      if (level < 2 && x + 8 < W - 5) g.place('prop', x + 7, floorY - level * 11 - 1, { tags: ['banner'] })
    }
  }
  g.place('player-start', 5, floorY - 1)
  g.place('exit', W - 3, floorY - 1)
  for (let x = 20; x < W - 10; x += 26) g.place('enemy', x, floorY - 1, { tags: ['skeleton'] })
  g.place('prop', 2, floorY - 1, { tags: ['barrel'] })
  g.place('prop', 13, floorY - 1, { tags: ['crate'] })
  for (let x = 16; x < W - 6; x += 11) g.place('item', x, floorY - 3, { tags: ['coin'] })
  g.place('chest', W - 10, floorY - 34 > 0 ? floorY - 34 : floorY - 1)
}

function floating(g: Gen): void {
  const { W, H } = g
  let x = 2
  let first = true
  while (x < W - 8) {
    const w = 8 + Math.floor(g.r() * 12)
    const top = Math.round(H * (0.3 + 0.45 * g.r()))
    const depth = 3 + Math.floor(g.r() * 4)
    for (let i = 0; i < w && x + i < W; i++) {
      const taper = Math.min(i, w - 1 - i)
      const d = Math.min(depth + 2, 1 + taper + Math.floor(g.r() * 2))
      for (let y = top; y < top + d; y++) g.set('ground', x + i, y, y - top > 2 ? 'stone' : 'earth')
      const n = g.r()
      if (n < 0.1 && i > 1 && i < w - 2) g.set('details', x + i, top - 1, 'side-tree')
      else if (n < 0.45) g.set('details', x + i, top - 1, 'grass-tufts')
      else if (n < 0.55) g.set('details', x + i, top - 1, 'side-flowers')
      if (g.r() < 0.15) g.set('details', x + i, top + d, 'vines')
    }
    if (first) {
      g.place('player-start', x + 2, top - 1)
      first = false
    } else g.place(g.r() < 0.3 ? 'chest' : 'enemy', x + (w >> 1), top - 1)
    g.place('item', x + (w >> 1), top - 3, { tags: ['coin'] })
    const gap = 5 + Math.floor(g.r() * 6)
    // A platform halfway across the gap.
    const py = top - 2 - Math.floor(g.r() * 3)
    for (let k = 0; k < 3; k++) g.set('ground', x + w + Math.floor(gap / 2) - 1 + k, py, 'platform')
    x += w + gap
  }
  g.place('exit', W - 3, Math.round(H * 0.5))
}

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
  }
  const g = new Gen(doc, seed)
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
        return hills(g)
      case 'cave-run':
        return caveRun(g)
      case 'castle':
        return castle(g)
      case 'floating-islands':
        return floating(g)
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
  return g.finish()
}
