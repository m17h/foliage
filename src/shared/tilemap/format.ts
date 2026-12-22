/**
 * Tilemap file format: the 2D world system (the 2D sibling of terrain).
 *
 * A tilemap is two things in the project, next to each other:
 *
 *   tilemaps/village.tilemap.json   the description (JSON, small, readable):
 *                                   size, look, tile layers, the terrains and
 *                                   tiles it uses, marked places
 *   tilemaps/village.tilemap/       the cells, in chunks of 32 x 32:
 *     <cx>-<cy>.chunk                 one text file per chunk holding every
 *                                     layer's cells (see chunks.ts)
 *
 * Why chunks: painting rewrites only the chunks it touched (a few kilobytes),
 * so saving is instant on a 4096 x 4096 map and git stores only what changed;
 * a running game reloads only those. A missing chunk is empty.
 *
 * Cells hold what was PAINTED, not which picture shows: a terrain ("grass",
 * "water", "wall") or one explicit tile. The pictures (edges, corners,
 * transitions between any two terrains, variants, animation frames) are
 * chosen when drawing (autotile.ts), so painting stays a one-value change and
 * the AI can write a map as text.
 *
 * Coordinates: cell (0, 0) is the map's top-left cell; x grows to the right,
 * y grows DOWN (rows, as the text grids read). The map's entity sits at the
 * top-left corner of cell (0, 0); one cell is one world unit (1 m) in both
 * looks, so cell (x, y) covers local x..x+1 and -(y+1)..-y.
 */
import { z } from 'zod'
import { formatField } from '../naming'
import { ColorCyclesSchema } from '../color-cycle'
import { TileSwaySchema } from './sway'
import { WaterSettingsSchema } from '../water/format'

export const TILEMAP_FORMAT = 'foliage.tilemap'
export const TILEMAP_VERSION = 1
export const TILEMAP_FILE_SUFFIX = '.tilemap.json'
/** Folder of new tilemaps (project-relative). */
export const TILEMAPS_DIR = 'tilemaps'
/** Cells per chunk side. */
export const CHUNK = 32
export const MAX_TILEMAP_SIZE = 4096
export const MIN_TILEMAP_SIZE = 4
export const MAX_LAYERS = 32
/** Terrains a map can use (cell values 1..255). */
export const MAX_TERRAINS = 255
/** Explicit tiles a map can use (cell values 256..4095). */
export const MAX_TILES = 4096 - 256

export const LOOKS = ['classic', 'rich'] as const
export type TilemapLook = (typeof LOOKS)[number]
export const VIEWS = ['top', 'side'] as const
export type TilemapView = (typeof VIEWS)[number]

const Id = z.string().min(1).max(40).regex(/^[a-z0-9][a-z0-9-]*$/, 'Ids are lowercase letters, digits and dashes, like "grass" or "stone-wall"')

/**
 * A tile layer. `slot` says where it draws against things that stand on the
 * map (characters, props sorted by where they stand): `below` layers (ground,
 * details, wall and cliff faces) under all of them, `above` layers (tree
 * tops, roofs, bridges) over all of them. Wall tops and the upper parts of
 * stamps are drawn in the above slot whatever layer holds them.
 */
export const TileLayerSchema = z.object({
  id: Id,
  name: z.string().min(1).max(60),
  slot: z.enum(['below', 'above']).default('below'),
  visible: z.boolean().default(true),
  opacity: z.number().min(0).max(1).default(1),
  /** Its tiles block, carry, hurt...; off for backdrops and roofs. */
  collide: z.boolean().default(true),
  /** Large-scale brightness variation of its ground (0 none .. 0.2), so big fields never look stamped. */
  variation: z.number().min(0).max(0.2).default(0),
})
export type TileLayer = z.infer<typeof TileLayerSchema>

/**
 * A terrain the map uses: a built-in (`builtin` = its id in the catalog, see
 * terrains.ts) or one from a tileset file. Properties set here replace the
 * catalog's (a "lava" that hurts, water you can walk through...).
 */
export const MapTerrainSchema = z.object({
  id: Id,
  /** Catalog id of a built-in terrain, or `<tileset path>#<terrain id>` for an imported set. Default: the same as `id`. */
  source: z.string().min(1).max(500).optional(),
  blocks: z.boolean().optional(),
  oneWay: z.boolean().optional(),
  ladder: z.boolean().optional(),
  water: z.boolean().optional(),
  hazard: z.boolean().optional(),
  /** Footstep sound: grass, dirt, stone, wood, sand, snow, water, metal. */
  surface: z.string().max(20).optional(),
  /** Walking cost for path finding (1 = normal; higher is avoided). */
  cost: z.number().min(0.1).max(100).optional(),
  /** 2D shadows: false lets light through its solid tiles (fences, glass). Omitted: solid tiles block light. */
  blocksLight: z.boolean().optional(),
  /** Your own 47-piece sets seen from above: steps of one cell are drawn as straight diagonals (tilemap/diagonals.ts). Omitted: as the set's file says. */
  diagonals: z.boolean().optional(),
})
export type MapTerrain = z.infer<typeof MapTerrainSchema>

/** Where a marked place points: building plots, prop spots, the player's start (see the 2D kit's marks). */
export const PLACE_KINDS = [
  'player-start',
  'building',
  'door',
  'yard',
  'plaza',
  'path',
  'forest-edge',
  'room',
  'camp',
  'field',
  'water-edge',
  'clearing',
  'tree',
  'prop',
  'enemy',
  'item',
  'chest',
  'spawn',
  'exit',
] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]

const Cell = z.number().int().min(-1).max(MAX_TILEMAP_SIZE)

/** A marked place, in tile cells (x right, y down). Stable when tiles are repainted. */
export const PlaceSchema = z.object({
  id: z.string().min(1).max(60),
  kind: z.enum(PLACE_KINDS),
  x: Cell,
  y: Cell,
  w: z.number().int().min(1).max(MAX_TILEMAP_SIZE).optional(),
  h: z.number().int().min(1).max(MAX_TILEMAP_SIZE).optional(),
  /** A line (path, forest-edge, water-edge, exits), in order: [x, y] cells. */
  points: z.array(z.tuple([Cell, Cell])).max(400).optional(),
  facing: z.enum(['up', 'down', 'left', 'right']).optional(),
  side: z.enum(['left', 'right']).optional(),
  tags: z.array(z.string().min(1).max(40)).max(12).optional(),
})
export type Place = z.infer<typeof PlaceSchema>

export const TilemapDocSchema = z.object({
  format: formatField(TILEMAP_FORMAT),
  version: z.literal(TILEMAP_VERSION).default(TILEMAP_VERSION),
  /** Cells across and down. */
  size: z.tuple([z.number().int().min(MIN_TILEMAP_SIZE).max(MAX_TILEMAP_SIZE), z.number().int().min(MIN_TILEMAP_SIZE).max(MAX_TILEMAP_SIZE)]),
  /** The built-in tiles' look: classic (16 px tiles) or rich (32 px tiles). One tile is one meter in both. */
  look: z.enum(LOOKS).default('classic'),
  /** top (seen from above, 3/4) or side (platformers). */
  view: z.enum(VIEWS).default('top'),
  /** Back to front. */
  layers: z.array(TileLayerSchema).min(1).max(MAX_LAYERS),
  /** Terrains in use; a cell holding value k (1..255) is `terrains[k - 1]`. Order also decides which terrain's edge overlaps which: later ones lie on top. */
  terrains: z.array(MapTerrainSchema).max(MAX_TERRAINS).default([]),
  /** Explicit tiles in use ("<set>/<index>": `builtin/<name>` or `<tileset path>/<index>`); cell value 256 + i is `tiles[i]`. */
  tiles: z.array(z.string().min(1).max(500)).max(MAX_TILES).default([]),
  places: z.array(PlaceSchema).max(5000).default([]),
  /** Seed of variants and of the starting map. */
  seed: z.number().int().min(0).max(2 ** 31).default(1),
  /** How it was started (informational): a starting map's id and options. */
  start: z.string().max(200).optional(),
  /**
   * Side view: the map's left and right ends stop the player ("walls": an
   * unseen wall the full height of the map and well above it, whatever is
   * painted at the ends, so erasing or repainting the edge tiles never opens
   * them) or let it run off ("open"). Unset: see `mapEnds`.
   */
  ends: z.enum(['walls', 'open']).optional(),
  /**
   * Side view: how much water and lava show over what is in them (0..1). They are drawn behind
   * characters as before and again in front at this strength, so a hero wading in a pond is
   * under its surface. 0 draws them only behind. Unset: `DEFAULT_LIQUID_FRONT`.
   */
  liquidFront: z.number().min(0).max(1).optional(),
  /**
   * How strongly glowing tiles (wall torches, lava) light what is around them in 2D light (0..3;
   * 0: no light). Unset: 1 (see tilemap/lights.ts).
   */
  tileLight: z.number().min(0).max(3).optional(),
  /**
   * How far that light reaches, times the usual (0.5..3). Unset: 1 (maps made before it). New castles
   * and cave runs have more (`generate.ts`), so torches high on a wall light the floor below.
   */
  tileLightReach: z.number().min(0.5).max(3).optional(),
  /**
   * Color cycles of the map's tiles (color-cycle.ts): pixels of a cycle's colors move along it
   * over game time, so water and lava flow without extra frames. They act on every tile of the map
   * (built-in and outside tilesets); an outside tileset's own `cycles` add to them for its tiles.
   */
  cycles: ColorCyclesSchema.optional(),
  /**
   * Plants move with the scene's wind and bend where things walk through them (grass, flowers, bushes,
   * trees; vines and chains swing; tall grass ripples). Unset: they stand still as drawn (maps made
   * before it). New maps have it. See tilemap/sway.ts.
   */
  sway: TileSwaySchema.optional(),
  /**
   * Living water (shared/water/format.ts): its water tiles reflect, wave and wobble what is under
   * them. `{}` uses the usual look. Unset: water tiles draw as they always did.
   */
  water: WaterSettingsSchema.optional(),
  /**
   * When the scene's 2D light has shadows: its walls and solid tiles block light (default true;
   * false: light passes the whole map). Per terrain: `blocksLight` on its terrain.
   */
  blocksLight: z.boolean().optional(),
})
export type TilemapDoc = z.infer<typeof TilemapDocSchema>

/** How much side-view water and lava show over what is in them when a map does not say. */
export const DEFAULT_LIQUID_FRONT = 0.5

/** A map's `liquidFront` (side view only; seen from above, water is ground and draws under everything). */
export function liquidFrontOf(doc: Pick<TilemapDoc, 'view' | 'liquidFront'>): number {
  if (doc.view !== 'side') return 0
  return doc.liquidFront ?? DEFAULT_LIQUID_FRONT
}

/**
 * Whether a map's ends stop the player: its `ends`, else walls for side
 * maps made from a side-view starting map without open ends (they were
 * painted with edge walls), else open (top-down maps, hand-painted ones).
 */
export function mapEnds(doc: Pick<TilemapDoc, 'view' | 'ends' | 'start'>): 'walls' | 'open' {
  if (doc.view !== 'side') return 'open'
  if (doc.ends) return doc.ends
  const start = doc.start ?? ''
  if (!start || /^blank\b/.test(start) || /open-ends/.test(start)) return 'open'
  return 'walls'
}

export type TilemapParseResult = { ok: true; doc: TilemapDoc } | { ok: false; error: string }

export function validateTilemapDoc(value: unknown): TilemapParseResult {
  const parsed = TilemapDocSchema.safeParse(value)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.slice(0, 6).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('\n') }
  }
  const doc = parsed.data
  const seen = new Set<string>()
  for (const l of doc.layers) {
    if (seen.has(l.id)) return { ok: false, error: `Duplicate layer id "${l.id}".` }
    seen.add(l.id)
  }
  seen.clear()
  for (const t of doc.terrains) {
    if (seen.has(t.id)) return { ok: false, error: `Duplicate terrain id "${t.id}".` }
    seen.add(t.id)
  }
  seen.clear()
  for (const p of doc.places) {
    if (seen.has(p.id)) return { ok: false, error: `Duplicate place id "${p.id}".` }
    seen.add(p.id)
  }
  return { ok: true, doc }
}

export function parseTilemapDoc(text: string): TilemapParseResult {
  try {
    return validateTilemapDoc(JSON.parse(text))
  } catch (error) {
    return { ok: false, error: `Invalid JSON: ${(error as Error).message}` }
  }
}

/** Stable, diff-friendly JSON (places one per line, so moving one changes one line). */
export function serializeTilemapDoc(doc: TilemapDoc): string {
  const checked = validateTilemapDoc(doc)
  if (!checked.ok) throw new Error(`Cannot save tilemap: ${checked.error}`)
  const d = checked.doc
  const { places, tiles, terrains, layers, ...rest } = d
  const lines: string[] = []
  const head = JSON.stringify(rest, null, 2).slice(0, -2)
  lines.push(head + ',')
  const list = (name: string, items: unknown[], last = false) => {
    if (!items.length) lines.push(`  "${name}": []${last ? '' : ','}`)
    else lines.push(`  "${name}": [\n${items.map((i) => '    ' + JSON.stringify(i)).join(',\n')}\n  ]${last ? '' : ','}`)
  }
  list('layers', layers)
  list('terrains', terrains)
  list('tiles', tiles)
  list('places', places, true)
  return lines.join('\n') + '\n}\n'
}

export function isTilemapPath(path: string): boolean {
  return path.toLowerCase().endsWith(TILEMAP_FILE_SUFFIX)
}

/** Folder holding a tilemap's chunks: `tilemaps/village.tilemap.json` -> `tilemaps/village.tilemap`. */
export function tilemapDataDir(path: string): string {
  return path.slice(0, path.length - '.json'.length)
}

export function chunkFileName(cx: number, cy: number): string {
  return `${cx}-${cy}.chunk`
}

export function chunkPath(mapPath: string, cx: number, cy: number): string {
  return `${tilemapDataDir(mapPath)}/${chunkFileName(cx, cy)}`
}

/** Parses a chunk path back (null when it is not one of `mapPath`'s chunks). */
export function parseChunkPath(mapPath: string, path: string): { cx: number; cy: number } | null {
  const dir = tilemapDataDir(mapPath) + '/'
  if (!path.startsWith(dir)) return null
  const m = /^(\d+)-(\d+)\.chunk$/.exec(path.slice(dir.length))
  return m ? { cx: Number(m[1]), cy: Number(m[2]) } : null
}

/** The `tilemap` component of an entity. */
export const TilemapComponentSchema = z.object({
  /** Project-relative path of the map description (`*.tilemap.json`). */
  file: z.string().default(''),
  /** Its tiles collide (solid ground, walls, one-way platforms, ladders, water, hazards). */
  collider: z.boolean().default(true),
})
export type TilemapComponent = z.infer<typeof TilemapComponentSchema>

/** Default layers of a new map. */
export function defaultLayers(view: TilemapView): TileLayer[] {
  const base = { visible: true, opacity: 1, collide: true, variation: 0 }
  if (view === 'side') {
    return [
      { ...base, id: 'back', name: 'Back', slot: 'below', collide: false },
      { ...base, id: 'ground', name: 'Ground', slot: 'below' },
      { ...base, id: 'details', name: 'Details', slot: 'below' },
      { ...base, id: 'front', name: 'Front', slot: 'above', collide: false },
    ]
  }
  return [
    { ...base, id: 'ground', name: 'Ground', slot: 'below', variation: 0.11 },
    { ...base, id: 'details', name: 'Details', slot: 'below' },
    { ...base, id: 'walls', name: 'Walls', slot: 'below' },
    // What hangs on a wall (torches): over it, behind characters.
    { ...base, id: 'on-walls', name: 'On walls', slot: 'below', collide: false },
    { ...base, id: 'above', name: 'Above', slot: 'above', collide: false },
  ]
}

/** Map pixels per world unit for a look (one tile is one unit). */
export function tilePixels(look: TilemapLook): number {
  return look === 'rich' ? 32 : 16
}
