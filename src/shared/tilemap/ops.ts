/**
 * Editing a tilemap in bulk: the AI's `tilemap_edit` operations, the
 * starting-map generators and the painter's tools all come down to these.
 * Coordinates are cells (x right, y down from the top-left cell).
 *
 * One request must never freeze the editor: coordinates and sizes are bounded
 * by the schema, and `checkTilemapOps` refuses operations that would visit
 * more cells than `TILEMAP_OP_LIMITS` (before anything changes).
 */
import { z } from 'zod'
import { LOOKS, MAX_TILEMAP_SIZE, PLACE_KINDS, PlaceSchema, type Place, type TilemapDoc } from './format'
import { WaterSettingsSchema, type WaterSettings } from '../water/format'
import { ColorCyclesSchema } from '../color-cycle'
import { DEFAULT_TILE_SWAY, TileSwaySchema } from './sway'
import { EMPTY, TILE_BASE, type TilemapData } from './data'
import { builtinTerrain, BUILTIN_TERRAINS } from './terrains'

/** Cells as far as this from the map's corner are allowed (twice the largest map); further makes no sense. */
const MAX_COORD = MAX_TILEMAP_SIZE * 2
const Coord = z.number().min(-MAX_COORD).max(MAX_COORD)
const P = z.tuple([Coord, Coord])
const Rect = z.tuple([Coord.int(), Coord.int(), z.number().int().min(1).max(MAX_COORD), z.number().int().min(1).max(MAX_COORD)]).describe('[x, y, w, h] cells')
const Area = {
  rect: Rect.optional(),
  circle: z.tuple([Coord, Coord, z.number().min(0.5).max(MAX_COORD)]).optional().describe('[x, y, radius] cells'),
  polygon: z.array(P).min(3).max(200).optional().describe('[[x, y], ...] cells'),
}
const Terrain = z.string().min(1).max(500).describe('Terrain id: grass, path, water, stone-wall, cliff, oak... or a tileset terrain')
const Layer = z.string().min(1).max(40).optional().describe("Layer id; omitted: the terrain's usual layer")

/**
 * The map's own settings (not its cells), changed field by field: what is not given stays as it is
 * (a value set by hand included); null takes a setting away. `water` and `sway` merge key by key.
 */
export const TilemapSettingsShape = {
  water: WaterSettingsSchema.nullable().optional().describe('Living water, merged key by key (engine_reference("water")); null: plain water tiles'),
  // Not TileSwaySchema.partial(): its defaults would fill in what was not given and undo hand-set values.
  sway: z.object({ amount: z.number().min(0).max(2).optional(), touch: z.number().min(0).max(1).optional() }).nullable().optional().describe('Plants sway {amount 0..2, touch 0..1}, merged; null: still plants'),
  cycles: ColorCyclesSchema.nullable().optional().describe('Color cycles of the tiles (replaces the list); null: none'),
  blocksLight: z.boolean().nullable().optional().describe('Walls and solid tiles block 2D light (default true)'),
  tileLight: z.number().min(0).max(3).nullable().optional().describe('Torch and lava tile light 0..3 (default 1)'),
  tileLightReach: z.number().min(0.5).max(3).nullable().optional().describe('How far it reaches, times 5 cells'),
  liquidFront: z.number().min(0).max(1).nullable().optional().describe('Side view: water over what is in it 0..1'),
  ends: z.enum(['walls', 'open']).nullable().optional().describe('Side view: map ends stop the player or not'),
  look: z.enum(LOOKS).optional().describe('Built-in tiles: classic 16 px or rich 32 px'),
}
const TilemapSettingsSchema = z.object(TilemapSettingsShape)
export type TilemapSettings = z.infer<typeof TilemapSettingsSchema>

export const TilemapOpSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('fill'), terrain: Terrain, layer: Layer, ...Area, all: z.boolean().optional(), ragged: z.number().min(0).max(1).optional().describe('Rough, natural outline (0..1)'), chance: z.number().min(0).max(1).optional().describe('Share of cells filled (sparse decor)'), on: z.array(z.string()).max(20).optional().describe('Only over these terrains (any layer)'), seed: z.number().int().optional() }),
  z.strictObject({ op: z.literal('erase'), layer: Layer, ...Area, all: z.boolean().optional() }),
  z.strictObject({ op: z.literal('replace'), from: Terrain, to: z.string().max(500).describe('Terrain id, or "" to erase'), layer: Layer, ...Area }),
  z.strictObject({ op: z.literal('path'), terrain: Terrain, points: z.array(P).min(2).max(100), width: z.number().min(1).max(40).optional(), wander: z.number().min(0).max(1).optional().describe('How much it meanders (0..1, default 0.4)'), layer: Layer, bank: z.string().max(100).optional().describe('Terrain along both sides (sand for rivers)'), seed: z.number().int().optional() }),
  z.strictObject({ op: z.literal('room'), rect: Rect, wall: z.string().max(100).optional(), floor: z.string().max(100).optional(), doors: z.array(P).max(20).optional().describe('Door cells on the walls'), layer: Layer }),
  z.strictObject({ op: z.literal('scatter'), terrain: Terrain, ...Area, all: z.boolean().optional(), count: z.number().int().min(1).max(20000).optional(), density: z.number().min(0).max(1).optional().describe('Share of free cells (default 0.05)'), spacing: z.number().min(0).max(20).optional().describe('Least cells between two'), on: z.array(z.string()).max(20).optional(), avoid: z.array(z.string()).max(20).optional(), layer: Layer, seed: z.number().int().optional() }),
  z.strictObject({ op: z.literal('stamp'), terrain: Terrain, at: z.array(P).min(1).max(2000), layer: Layer }),
  z.strictObject({ op: z.literal('grid'), at: P.describe('Top-left cell'), rows: z.array(z.string().max(1024)).min(1).max(1024), legend: z.record(z.string().length(1), z.string().max(500)).describe('char -> terrain ("" erases); "." keeps what is there'), layer: Layer }),
  z.strictObject({ op: z.literal('place'), place: PlaceSchema }),
  z.strictObject({ op: z.literal('unplace'), id: z.string().max(60) }),
  z.strictObject({ op: z.literal('settings'), ...TilemapSettingsShape }),
  z.strictObject({ op: z.literal('populate'), kind: z.array(z.enum(PLACE_KINDS)).max(20).optional().describe('Place kinds (default all)'), tag: z.string().max(40).optional(), object: z.string().max(500).optional().describe('This object at each place; omitted: ready-made 2D kit things by rule'), seed: z.number().int().optional() }),
])
export type TilemapOp = z.infer<typeof TilemapOpSchema>

export { PLACE_KINDS }

/** The map's value for a terrain id, adding the terrain to the description when it is new (a built-in or a tileset terrain). */
export function terrainValue(doc: TilemapDoc, id: string): number {
  // An explicit tile: "<image or tileset>/<index>" or "builtin/<terrain>/<variant>".
  if (/\/\d+$/.test(id)) return tileValue(doc, id)
  const at = doc.terrains.findIndex((t) => t.id === id)
  if (at >= 0) return at + 1
  if (id.includes('#')) {
    // The same tileset painted again: its terrain is already there (under its short name).
    const same = doc.terrains.findIndex((t) => t.source === id)
    if (same >= 0) return same + 1
    const local = id.slice(id.lastIndexOf('#') + 1).replace(/[^a-z0-9-]/g, '-').slice(0, 40) || 'terrain'
    let name = local
    for (let k = 2; doc.terrains.some((t) => t.id === name); k++) name = `${local}-${k}`
    doc.terrains.push({ id: name, source: id })
    return doc.terrains.length
  }
  if (!builtinTerrain(id)) throw new Error(`Unknown terrain "${id}". Built-in ${doc.view === 'side' ? 'side-view' : 'top-down'} terrains: ${BUILTIN_TERRAINS.filter((t) => t.view === doc.view).map((t) => t.id).join(', ')}.`)
  if (doc.terrains.length >= 255) throw new Error('A map can use at most 255 terrains.')
  doc.terrains.push({ id })
  return doc.terrains.length
}

/** Value of an explicit tile ref, adding it to the map's tile list when new. */
export function tileValue(doc: TilemapDoc, ref: string): number {
  let at = doc.tiles.indexOf(ref)
  if (at < 0) {
    doc.tiles.push(ref)
    at = doc.tiles.length - 1
  }
  return TILE_BASE + at
}

/** Index of a layer by id, or the layer a terrain is usually painted on. */
export function layerIndex(doc: TilemapDoc, layer: string | undefined, terrain?: string): number {
  if (layer) {
    const i = doc.layers.findIndex((l) => l.id === layer)
    if (i < 0) throw new Error(`No layer "${layer}". Layers: ${doc.layers.map((l) => l.id).join(', ')}.`)
    return i
  }
  const spec = terrain ? builtinTerrain(doc.terrains.find((t) => t.id === terrain)?.source ?? terrain) : undefined
  const want = spec?.layer ?? 'ground'
  const i = doc.layers.findIndex((l) => l.id === want)
  if (i >= 0) return i
  // A map without that layer: walls go on the last layer below things, decor on the second, ground on the first.
  const below = doc.layers.map((l, k) => [l, k] as const).filter(([l]) => l.slot === 'below')
  if (want === 'walls' || want === 'front') return below[below.length - 1]?.[1] ?? 0
  if (want === 'details') return below[Math.min(1, below.length - 1)]?.[1] ?? 0
  // Older maps: over the walls is only the layer above characters (on `details` a wall would hide it).
  if (want === 'above' || want === 'on-walls') return doc.layers.findIndex((l) => l.slot === 'above') >= 0 ? doc.layers.findIndex((l) => l.slot === 'above') : doc.layers.length - 1
  return below[0]?.[1] ?? 0
}

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export function noise2(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const tx = x - x0
  const ty = y - y0
  const s = (v: number) => v * v * (3 - 2 * v)
  const a = hash(x0, y0, seed) + (hash(x0 + 1, y0, seed) - hash(x0, y0, seed)) * s(tx)
  const b = hash(x0, y0 + 1, seed) + (hash(x0 + 1, y0 + 1, seed) - hash(x0, y0 + 1, seed)) * s(tx)
  return a + (b - a) * s(ty)
}

export function fbm2(x: number, y: number, seed: number, octaves = 4): number {
  let sum = 0
  let amp = 1
  let total = 0
  let f = 1
  for (let o = 0; o < octaves; o++) {
    sum += noise2(x * f, y * f, seed + o * 17) * amp
    total += amp
    amp *= 0.5
    f *= 2
  }
  return sum / total
}

export function rand(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface AreaSpec {
  rect?: [number, number, number, number]
  circle?: [number, number, number]
  polygon?: [number, number][]
  all?: boolean
}

/** Cells of an area (clipped to the map), as a test and bounds. */
export function areaCells(data: TilemapData, a: AreaSpec, ragged = 0, seed = 1): { x0: number; y0: number; x1: number; y1: number; test: (x: number, y: number) => boolean } {
  const W = data.width
  const H = data.height
  let x0 = 0
  let y0 = 0
  let x1 = W
  let y1 = H
  let test: (x: number, y: number) => boolean = () => true
  const rough = (x: number, y: number) => (ragged > 0 ? (fbm2(x / 5, y / 5, seed, 3) - 0.5) * ragged * 2 : 0)
  if (a.rect) {
    const [rx, ry, rw, rh] = a.rect
    x0 = rx
    y0 = ry
    x1 = rx + rw
    y1 = ry + rh
    if (ragged > 0) {
      const cx = rx + rw / 2
      const cy = ry + rh / 2
      test = (x, y) => {
        const dx = Math.abs(x + 0.5 - cx) / (rw / 2)
        const dy = Math.abs(y + 0.5 - cy) / (rh / 2)
        return Math.max(dx, dy) < 1 + rough(x, y) * 0.35 - (Math.max(dx, dy) > 0.8 ? ragged * 0.15 : 0)
      }
    }
  } else if (a.circle) {
    const [cx, cy, r] = a.circle
    x0 = Math.floor(cx - r - 2)
    y0 = Math.floor(cy - r - 2)
    x1 = Math.ceil(cx + r + 2)
    y1 = Math.ceil(cy + r + 2)
    test = (x, y) => Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / r < 1 + rough(x, y) * 0.5
  } else if (a.polygon) {
    const pts = a.polygon
    x0 = Math.floor(Math.min(...pts.map((p) => p[0])))
    y0 = Math.floor(Math.min(...pts.map((p) => p[1])))
    x1 = Math.ceil(Math.max(...pts.map((p) => p[0]))) + 1
    y1 = Math.ceil(Math.max(...pts.map((p) => p[1]))) + 1
    test = (x, y) => {
      const px = x + 0.5
      const py = y + 0.5
      let inside = false
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i]!
        const [xj, yj] = pts[j]!
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside
      }
      return inside
    }
  } else if (!a.all) throw new Error('Say where: rect [x, y, w, h], circle [x, y, r], polygon [[x, y], ...] or all: true.')
  return { x0: Math.max(0, x0), y0: Math.max(0, y0), x1: Math.min(W, x1), y1: Math.min(H, y1), test }
}

/** Terrain id of a value (or ''), for "on" / "avoid" tests. */
function idOf(doc: TilemapDoc, v: number): string {
  if (!v) return ''
  if (v >= TILE_BASE) return doc.tiles[v - TILE_BASE] ?? ''
  return doc.terrains[v - 1]?.id ?? ''
}

/** True when any layer at (x, y) holds one of `ids`. */
export function cellHas(doc: TilemapDoc, data: TilemapData, x: number, y: number, ids: ReadonlySet<string>): boolean {
  for (let l = 0; l < doc.layers.length; l++) if (ids.has(idOf(doc, data.get(l, x, y)))) return true
  return false
}

/** A wandering line through points (cells), as a list of cell centers along it. */
export function wanderLine(points: readonly [number, number][], wander: number, seed: number): [number, number][] {
  const out: [number, number][] = []
  const r = rand(seed)
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, ay] = points[i]!
    const [bx, by] = points[i + 1]!
    const len = Math.hypot(bx - ax, by - ay)
    const steps = Math.max(1, Math.ceil(len * 2))
    const nx = -(by - ay) / (len || 1)
    const ny = (bx - ax) / (len || 1)
    const amp = wander * Math.min(12, len * 0.18)
    const phase = r() * 100
    for (let s = 0; s <= steps; s++) {
      const t = s / steps
      const env = Math.sin(Math.PI * t)
      const off = (fbm2(phase + t * len * 0.08, i * 3.1, seed, 3) - 0.5) * 2 * amp * env
      out.push([ax + (bx - ax) * t + nx * off, ay + (by - ay) * t + ny * off])
    }
  }
  return out
}

export interface OpResult {
  lines: string[]
  changed: number
}

/**
 * How much one request may do, in cell visits (a cell looked at on three
 * layers counts three). Generous for real levels: one operation may cover a
 * whole layer of the largest map (4096 x 4096).
 */
export const TILEMAP_OP_LIMITS = {
  cellsPerOp: 16_777_216,
  cellsPerCall: 33_554_432,
} as const

function areaSize(data: TilemapData, a: AreaSpec): number {
  try {
    const r = areaCells(data, a)
    return Math.max(0, r.x1 - r.x0) * Math.max(0, r.y1 - r.y0)
  } catch {
    return 0
  }
}

/** Roughly how many cells an operation visits (see `TILEMAP_OP_LIMITS`). */
export function opCost(doc: TilemapDoc, data: TilemapData, op: TilemapOp): number {
  const layers = Math.max(1, doc.layers.length)
  const shape = (a: { polygon?: unknown[] }) => (a.polygon ? Math.max(1, Math.ceil(a.polygon.length / 8)) : 1)
  switch (op.op) {
    case 'fill':
      return areaSize(data, op) * (shape(op) + (op.on ? layers : 0))
    case 'erase':
      return areaSize(data, op) * (shape(op) + (op.layer ? 1 : layers))
    case 'replace':
      return areaSize(data, { ...op, all: !op.rect && !op.circle && !op.polygon }) * (shape(op) + (op.layer ? 1 : layers))
    case 'scatter':
      return areaSize(data, { ...op, all: op.all ?? (!op.rect && !op.circle && !op.polygon) }) * (shape(op) + 1 + (op.on || op.avoid ? layers : 0))
    case 'path': {
      let points = 0
      for (let i = 0; i < op.points.length - 1; i++) {
        const [ax, ay] = op.points[i]!
        const [bx, by] = op.points[i + 1]!
        points += Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2)) + 1
      }
      const reach = ((op.width ?? 2) / 2 + (op.bank ? 1.2 : 0.5)) * 1.3
      const wet = builtinTerrain(op.terrain)?.water === true
      const passes = 1 + (op.bank ? 1 : 0) + (wet ? layers + 1 : 0)
      return points * (2 * reach + 3) ** 2 * passes
    }
    case 'room': {
      const [rx, ry, rw, rh] = op.rect
      const area = Math.max(0, Math.min(data.width, rx + rw) - Math.max(0, rx)) * Math.max(0, Math.min(data.height, ry + rh) - Math.max(0, ry))
      return area * (op.floor ? 2 : 1)
    }
    case 'stamp':
      return op.at.length
    case 'grid': {
      const width = Math.max(0, ...op.rows.map((r) => r.length))
      const erases = !op.layer && Object.values(op.legend).some((v) => !v)
      return width * op.rows.length * (erases ? layers : 1)
    }
    default:
      return 1
  }
}

const count = (n: number) => Math.round(n).toLocaleString('en-US')

/** Throws, naming the limit, when operations would do too much at once (call before changing anything). */
export function checkTilemapOps(doc: TilemapDoc, data: TilemapData, ops: readonly TilemapOp[]): void {
  let total = 0
  for (const [i, op] of ops.entries()) {
    const cost = opCost(doc, data, op)
    if (cost > TILEMAP_OP_LIMITS.cellsPerOp) {
      throw new Error(`Operation ${i + 1} (${op.op}) is too big: it would touch about ${count(cost)} cells, and the limit is ${count(TILEMAP_OP_LIMITS.cellsPerOp)} cells per operation. Split it into smaller areas${op.op === 'path' ? ', or make the path shorter or narrower' : ''}.`)
    }
    total += cost
  }
  if (total > TILEMAP_OP_LIMITS.cellsPerCall) {
    throw new Error(`These operations are too big together: about ${count(total)} cells, and the limit is ${count(TILEMAP_OP_LIMITS.cellsPerCall)} cells per call. Send them in several calls.`)
  }
}

/**
 * Applies operations to a map (the description is changed in place: new
 * terrains, places). Refuses oversized operations before changing anything
 * (`checkTilemapOps`); an operation that fails part-way leaves earlier ones
 * applied, so callers that need all-or-nothing work on copies (see the
 * editor's `runTilemapOps`).
 */
export function applyOps(doc: TilemapDoc, data: TilemapData, ops: readonly TilemapOp[]): OpResult {
  checkTilemapOps(doc, data, ops)
  const lines: string[] = []
  let changed = 0
  data.batch(() => {
    for (const op of ops) {
      const before = changed
      const set = (layer: number, x: number, y: number, v: number) => {
        if (data.set(layer, x, y, v)) changed++
      }
      switch (op.op) {
        case 'fill': {
          const v = terrainValue(doc, op.terrain)
          const layer = layerIndex(doc, op.layer, op.terrain)
          const a = areaCells(data, op, op.ragged ?? 0, op.seed ?? doc.seed)
          const on = op.on ? new Set(op.on) : null
          const r = rand(op.seed ?? doc.seed + 11)
          for (let y = a.y0; y < a.y1; y++) for (let x = a.x0; x < a.x1; x++) {
            if (!a.test(x, y)) continue
            if (on && !cellHas(doc, data, x, y, on)) continue
            if (op.chance !== undefined && r() >= op.chance) continue
            set(layer, x, y, v)
          }
          lines.push(`fill ${op.terrain} on ${doc.layers[layer]!.id}: ${changed - before} cells`)
          break
        }
        case 'erase': {
          const layers = op.layer ? [layerIndex(doc, op.layer)] : doc.layers.map((_, i) => i)
          const a = areaCells(data, op)
          for (const layer of layers) for (let y = a.y0; y < a.y1; y++) for (let x = a.x0; x < a.x1; x++) if (a.test(x, y)) set(layer, x, y, EMPTY)
          lines.push(`erase: ${changed - before} cells`)
          break
        }
        case 'replace': {
          const from = doc.terrains.findIndex((t) => t.id === op.from) + 1
          if (!from) {
            lines.push(`replace: the map has no "${op.from}"`)
            break
          }
          const to = op.to ? terrainValue(doc, op.to) : EMPTY
          const layers = op.layer ? [layerIndex(doc, op.layer)] : doc.layers.map((_, i) => i)
          const a = areaCells(data, { ...op, all: !op.rect && !op.circle && !op.polygon })
          for (const layer of layers) for (let y = a.y0; y < a.y1; y++) for (let x = a.x0; x < a.x1; x++) if (a.test(x, y) && data.get(layer, x, y) === from) set(layer, x, y, to)
          lines.push(`replace ${op.from} -> ${op.to || '(empty)'}: ${changed - before} cells`)
          break
        }
        case 'path': {
          const v = terrainValue(doc, op.terrain)
          const layer = layerIndex(doc, op.layer, op.terrain)
          const width = op.width ?? 2
          const bank = op.bank ? terrainValue(doc, op.bank) : 0
          const bankLayer = op.bank ? layerIndex(doc, op.layer, op.bank) : layer
          const line = wanderLine(op.points as [number, number][], op.wander ?? 0.4, op.seed ?? doc.seed + 3)
          const paint = (radius: number, value: number, l: number, only?: (x: number, y: number) => boolean) => {
            for (const [px, py] of line) {
              const w = radius * (0.7 + 0.6 * noise2(px * 0.09, py * 0.09, doc.seed))
              for (let y = Math.floor(py - w - 1); y <= py + w + 1; y++) for (let x = Math.floor(px - w - 1); x <= px + w + 1; x++) {
                if (Math.hypot(x + 0.5 - px, y + 0.5 - py) <= w && (!only || only(x, y))) set(l, x, y, value)
              }
            }
          }
          // A river across a road gets a bridge.
          const roads = new Set(['path', 'dirt', 'stone-floor'].map((id) => doc.terrains.findIndex((t) => t.id === id) + 1).filter((k) => k > 0))
          const wet = builtinTerrain(doc.terrains[v - 1]?.source ?? doc.terrains[v - 1]?.id ?? '')?.water === true
          const crossings: [number, number][] = []
          if (wet && roads.size) paint(width / 2, v, layer, (x, y) => {
            if (roads.has(data.get(layer, x, y))) crossings.push([x, y])
            return false
          })
          if (bank) paint(width / 2 + 1.2, bank, bankLayer, (x, y) => data.get(layer, x, y) !== v)
          paint(width / 2, v, layer)
          // Nothing stands in a river: trees, rocks and decor along it go.
          if (wet) for (let l = layer + 1; l < doc.layers.length; l++) paint(width / 2 + (bank ? 1.2 : 0.5), EMPTY, l)
          if (crossings.length) {
            const bridge = terrainValue(doc, 'bridge')
            const dl = layerIndex(doc, undefined, 'bridge')
            for (const [x, y] of crossings) set(dl, x, y, bridge)
            lines.push(`bridge where it crosses a road: ${crossings.length} cells`)
          }
          lines.push(`${op.terrain} through ${op.points.length} points, ${width} wide: ${changed - before} cells`)
          break
        }
        case 'room': {
          const [rx, ry, rw, rh] = op.rect
          const wallId = op.wall ?? (doc.view === 'side' ? 'bricks' : 'stone-wall')
          const wall = terrainValue(doc, wallId)
          const wl = layerIndex(doc, op.layer, wallId)
          // Only the cells on the map are visited (the rest could not change).
          const xs = Math.max(0, rx)
          const xe = Math.min(data.width, rx + rw)
          const ys = Math.max(0, ry)
          const ye = Math.min(data.height, ry + rh)
          if (op.floor) {
            const floor = terrainValue(doc, op.floor)
            const fl = layerIndex(doc, undefined, op.floor)
            for (let y = ys; y < ye; y++) for (let x = xs; x < xe; x++) set(fl, x, y, floor)
          }
          const doors = new Set((op.doors ?? []).map(([x, y]) => `${Math.round(x)},${Math.round(y)}`))
          const spec = builtinTerrain(wallId)
          // Walls: the top row is as thick as the wall's face so its front shows; the sides and bottom one cell.
          const top = doc.view === 'top' ? (spec?.height ?? 2) + 1 : 1
          for (let y = ys; y < ye; y++) for (let x = xs; x < xe; x++) {
            const edge = x === rx || x === rx + rw - 1 || y < ry + top || y === ry + rh - 1
            if (!edge) {
              set(wl, x, y, EMPTY)
              continue
            }
            if (doors.has(`${x},${y}`) || (y < ry + top && doors.has(`${x},${ry + top - 1}`))) set(wl, x, y, EMPTY)
            else set(wl, x, y, wall)
          }
          lines.push(`room ${rw} x ${rh} at ${rx},${ry} (${wallId}${op.floor ? `, ${op.floor} floor` : ''}, ${doors.size} doors)`)
          break
        }
        case 'scatter': {
          const v = terrainValue(doc, op.terrain)
          const layer = layerIndex(doc, op.layer, op.terrain)
          const a = areaCells(data, { ...op, all: op.all ?? (!op.rect && !op.circle && !op.polygon) })
          const on = op.on ? new Set(op.on) : null
          const avoid = new Set(op.avoid ?? [])
          const spacing = op.spacing ?? (builtinTerrain(op.terrain)?.kind === 'object' ? 2 : 0)
          const r = rand(op.seed ?? doc.seed + 29)
          const cells: [number, number][] = []
          for (let y = a.y0; y < a.y1; y++) for (let x = a.x0; x < a.x1; x++) {
            if (!a.test(x, y) || data.get(layer, x, y)) continue
            if (on && !cellHas(doc, data, x, y, on)) continue
            if (avoid.size && cellHas(doc, data, x, y, avoid)) continue
            cells.push([x, y])
          }
          const want = op.count ?? Math.round(cells.length * (op.density ?? 0.05))
          for (let i = cells.length - 1; i > 0; i--) {
            const j = Math.floor(r() * (i + 1))
            ;[cells[i], cells[j]] = [cells[j]!, cells[i]!]
          }
          const taken: [number, number][] = []
          // Spacing checks only look at nearby placements (buckets as wide as the spacing).
          const size = Math.max(1, Math.ceil(spacing))
          const buckets = new Map<number, [number, number][]>()
          const bucket = (bx: number, by: number) => by * 65536 + bx
          const crowded = (x: number, y: number) => {
            const bx = Math.floor(x / size)
            const by = Math.floor(y / size)
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
              if (buckets.get(bucket(bx + dx, by + dy))?.some(([tx, ty]) => Math.abs(tx - x) < spacing && Math.abs(ty - y) < spacing)) return true
            }
            return false
          }
          for (const [x, y] of cells) {
            if (taken.length >= want) break
            if (spacing > 0 && crowded(x, y)) continue
            set(layer, x, y, v)
            taken.push([x, y])
            if (spacing > 0) {
              const key = bucket(Math.floor(x / size), Math.floor(y / size))
              const list = buckets.get(key)
              if (list) list.push([x, y])
              else buckets.set(key, [[x, y]])
            }
          }
          lines.push(`scatter ${op.terrain}: ${taken.length} placed`)
          break
        }
        case 'stamp': {
          const v = terrainValue(doc, op.terrain)
          const layer = layerIndex(doc, op.layer, op.terrain)
          for (const [x, y] of op.at) set(layer, Math.round(x), Math.round(y), v)
          lines.push(`stamp ${op.terrain} x${op.at.length}`)
          break
        }
        case 'grid': {
          const layerFixed = op.layer ? layerIndex(doc, op.layer) : null
          const legend = new Map<string, { v: number; layer: number }>()
          for (const [ch, id] of Object.entries(op.legend)) legend.set(ch, id ? { v: terrainValue(doc, id), layer: layerFixed ?? layerIndex(doc, undefined, id) } : { v: EMPTY, layer: layerFixed ?? 0 })
          const [gx, gy] = op.at
          op.rows.forEach((row, j) => {
            for (let i = 0; i < row.length; i++) {
              const ch = row[i]!
              if (ch === '.' || ch === ' ') continue
              const hit = legend.get(ch)
              if (!hit) throw new Error(`grid: "${ch}" is not in the legend.`)
              if (hit.v === EMPTY && layerFixed === null) for (let l = 0; l < doc.layers.length; l++) set(l, gx + i, gy + j, EMPTY)
              else set(hit.layer, gx + i, gy + j, hit.v)
            }
          })
          lines.push(`grid ${op.rows[0]!.length} x ${op.rows.length} at ${gx},${gy}: ${changed - before} cells`)
          break
        }
        case 'place': {
          const i = doc.places.findIndex((p) => p.id === op.place.id)
          if (i >= 0) doc.places[i] = op.place as Place
          else doc.places.push(op.place as Place)
          lines.push(`place ${op.place.kind} "${op.place.id}" at ${op.place.x},${op.place.y}`)
          break
        }
        case 'settings': {
          const { op: _op, ...settings } = op
          const changed = mergeTilemapSettings(doc, settings)
          lines.push(changed.length ? `settings: ${changed.join(', ')}` : 'settings: nothing changed')
          break
        }
        case 'populate':
          lines.push('populate: done by the editor')
          break
        case 'unplace': {
          const n = doc.places.length
          doc.places = doc.places.filter((p) => p.id !== op.id)
          lines.push(n === doc.places.length ? `no place "${op.id}"` : `removed place "${op.id}"`)
          break
        }
      }
    }
  })
  return { lines, changed }
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * Changes a map's settings field by field (in place): fields not given stay as they are, null
 * removes one, `water` and `sway` merge key by key (a water color set by hand stays when only the
 * waves are given). Returns the names of the settings that changed.
 */
export function mergeTilemapSettings(doc: TilemapDoc, settings: Partial<Record<keyof TilemapSettings, unknown>>): string[] {
  const parsed = TilemapSettingsSchema.parse(settings)
  const changed: string[] = []
  const set = <K extends keyof TilemapDoc>(key: K, value: TilemapDoc[K] | undefined) => {
    if (sameJson(doc[key], value)) return
    if (value === undefined) delete doc[key]
    else doc[key] = value
    changed.push(key)
  }
  for (const key of Object.keys(TilemapSettingsShape) as (keyof TilemapSettings)[]) {
    if (!(key in settings) || settings[key] === undefined) continue
    const value = parsed[key]
    if (key === 'water') {
      const water = value as WaterSettings | null
      set('water', water === null ? undefined : WaterSettingsSchema.parse({ ...doc.water, ...water }))
    } else if (key === 'sway') {
      const sway = value as Partial<TilemapDoc['sway']> | null
      set('sway', sway === null ? undefined : TileSwaySchema.parse({ ...DEFAULT_TILE_SWAY, ...doc.sway, ...sway }))
    } else if (key === 'look') set('look', value as TilemapDoc['look'])
    else set(key, (value ?? undefined) as TilemapDoc[typeof key])
  }
  return changed
}
