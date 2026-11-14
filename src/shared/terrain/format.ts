/**
 * Terrain file format.
 *
 * A terrain is two things in the project, next to each other:
 *
 *   terrains/island.terrain.json   the description (JSON, small, readable): size,
 *                                  resolution, paint layers, scatter types, water
 *   terrains/island.terrain/       the data, in tiles of 128 x 128 samples:
 *     h-<tx>-<tz>.bin                heights
 *     p-<tx>-<tz>.bin                paint weights (8 layers)
 *     c-<tx>-<tz>.bin                ground cover density (4 cover types: grass, flowers...)
 *     o-<tx>-<tz>.bin                scattered objects (trees, rocks, props)
 *
 * Why tiles: a brush stroke rewrites only the tiles it touched (a few tens
 * of kilobytes, so saving is instant and git stores only what changed), and
 * a running game reloads only those. Every tile is written atomically
 * (temp file + rename) and carries its own checksum, so a crash or a bad
 * write can at worst lose the last unsaved stroke on some tiles; a damaged
 * tile is detected and reported, never read as garbage. A missing tile is
 * flat ground / no paint (so a new terrain costs nothing until edited).
 *
 * Coordinates: the terrain is a square of `size` meters centered on its
 * entity, X to the right (east), Z towards the viewer (south), Y up.
 * Sample (0, 0) is the corner at (-size/2, -size/2); there are
 * `resolution + 1` samples per side, `size / resolution` meters apart.
 */
import { z } from 'zod'
import { formatField } from '../naming'

export const TERRAIN_FORMAT = 'foliage.terrain'
export const TERRAIN_VERSION = 1
export const TERRAIN_FILE_SUFFIX = '.terrain.json'
/** Folder of new terrains (project-relative). */
export const TERRAINS_DIR = 'terrains'
/** Samples per tile side. */
export const TILE = 128

/** Supported resolutions (cells per side). Up to 4096 x 4096 samples: e.g. 4 km at 1 m, 2 km at 0.5 m. */
export const TERRAIN_RESOLUTIONS = [64, 128, 256, 512, 1024, 2048, 4096] as const
export const MAX_TERRAIN_SIZE = 16384
export const MAX_LAYERS = 8
export const MAX_COVER_TYPES = 4
export const MAX_OBJECT_TYPES = 24

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')
const Id = z.string().min(1).max(40).regex(/^[a-z0-9][a-z0-9-]*$/, 'Ids are lowercase letters, digits and dashes, like "rock" or "pine-tall"')

/**
 * Built-in ground materials: painting works in an empty project. A layer's
 * `material` is one of these names, or a project image path (a seamless
 * texture) once the project has its own.
 */
export const BUILTIN_GROUND_MATERIALS = ['grass', 'meadow', 'forest-floor', 'dirt', 'mud', 'sand', 'gravel', 'rock', 'cliff', 'snow'] as const
export type BuiltinGroundMaterial = (typeof BUILTIN_GROUND_MATERIALS)[number]

export const TerrainLayerSchema = z.object({
  id: Id,
  name: z.string().min(1).max(60),
  /** A built-in ground material name, or a project-relative image path (seamless texture). */
  material: z.string().min(1).max(500).default('grass'),
  /** Multiplied with the material's colors. */
  tint: HexColor.default('#ffffff'),
  /** Meters one repeat of the texture covers up close. */
  tiling: z.number().min(0.25).max(200).default(4),
})
export type TerrainLayer = z.infer<typeof TerrainLayerSchema>

/** Built-in scattered things, made procedurally (stylized, low poly). */
export const BUILTIN_OBJECTS = ['pine', 'fir', 'oak', 'birch', 'bush', 'rock', 'boulder', 'stump', 'reeds'] as const
export const BUILTIN_COVERS = ['grass', 'tall-grass', 'flowers', 'clover'] as const

/**
 * A kind of thing scattered on the terrain. `object` types are placed one by
 * one (trees, rocks, props: any built-in, glTF model or image); `cover`
 * types are ground cover painted as a density (grass, flowers), grown near
 * the camera only, so a whole meadow costs one byte per sample.
 */
export const ScatterTypeSchema = z.object({
  id: Id,
  name: z.string().min(1).max(60),
  kind: z.enum(['object', 'cover']).default('object'),
  /** Built-in name (see BUILTIN_OBJECTS / BUILTIN_COVERS), a project .glb/.gltf path, or a project image path (drawn as an upright billboard). */
  source: z.string().min(1).max(500),
  /** Random uniform scale range. */
  scale: z.tuple([z.number().min(0.01).max(100), z.number().min(0.01).max(100)]).default([0.8, 1.2]),
  /** 0 stands straight up, 1 leans fully with the ground's slope. */
  align: z.number().min(0).max(1).default(0),
  /** Smallest distance between two of these, in meters (overlap avoidance). */
  spacing: z.number().min(0).max(100).default(2),
  /** Objects: a collider (trunk or rock) characters bump into. */
  collider: z.boolean().default(false),
  /** How much wind moves it (0 none, 1 grass-like). */
  wind: z.number().min(0).max(1).default(0.3),
  /** Distance in meters where it fades out. */
  fadeDistance: z.number().min(5).max(5000).default(400),
  tint: HexColor.default('#ffffff'),
  /**
   * How many are drawn, as a multiple of what is planted: cover 0-4 (more or
   * fewer blades), objects 0-1 (a share of them). Omitted: 1. Changes show
   * at once without replanting (a "grass density" slider sets it).
   */
  density: z.number().min(0).max(4).optional(),
})
export type ScatterType = z.infer<typeof ScatterTypeSchema>

export const WaterSchema = z.object({
  enabled: z.boolean().default(false),
  /** Height of the water surface in meters (terrain-local). */
  level: z.number().min(-10000).max(10000).default(0),
  color: HexColor.default('#2f7f8f'),
  deepColor: HexColor.default('#0d2f45'),
  /** Meters of water at which it looks fully deep. */
  depth: z.number().min(0.1).max(200).default(6),
})
export type Water = z.infer<typeof WaterSchema>

export const TerrainDocSchema = z.object({
  format: formatField(TERRAIN_FORMAT),
  version: z.literal(TERRAIN_VERSION).default(TERRAIN_VERSION),
  /** Side length in meters. */
  size: z.number().min(16).max(MAX_TERRAIN_SIZE).default(512),
  /** Cells per side (samples per side = resolution + 1). */
  resolution: z.number().int().refine((r) => (TERRAIN_RESOLUTIONS as readonly number[]).includes(r), `Resolution must be one of ${TERRAIN_RESOLUTIONS.join(', ')}`).default(512),
  /** Heights are stored with 16-bit precision between these (meters). */
  heightRange: z.tuple([z.number(), z.number()]).default([-128, 512]),
  layers: z.array(TerrainLayerSchema).max(MAX_LAYERS).default([]),
  scatter: z.array(ScatterTypeSchema).max(MAX_OBJECT_TYPES).default([]),
  water: WaterSchema.default({ enabled: false, level: 0, color: '#2f7f8f', deepColor: '#0d2f45', depth: 6 }),
  /** How the terrain was started (informational). */
  start: z.string().max(200).optional(),
  /** Level of detail: higher keeps full detail farther away (0.5 .. 4). */
  detail: z.number().min(0.5).max(4).default(1),
  /** Low land drawn from the terrain's edge out to the horizon (terrains of 256 m and more), so the world does not end at a hard edge. */
  horizon: z.boolean().default(true),
})
export type TerrainDoc = z.infer<typeof TerrainDocSchema>

export type TerrainParseResult = { ok: true; doc: TerrainDoc } | { ok: false; error: string }

export function validateTerrainDoc(value: unknown): TerrainParseResult {
  const parsed = TerrainDocSchema.safeParse(value)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.slice(0, 6).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('\n') }
  }
  const doc = parsed.data
  if (!(doc.heightRange[1] > doc.heightRange[0])) return { ok: false, error: 'heightRange: the second value must be greater than the first.' }
  const ids = new Set<string>()
  for (const layer of doc.layers) {
    if (ids.has(layer.id)) return { ok: false, error: `Duplicate layer id "${layer.id}".` }
    ids.add(layer.id)
  }
  ids.clear()
  for (const type of doc.scatter) {
    if (ids.has(type.id)) return { ok: false, error: `Duplicate scatter id "${type.id}".` }
    ids.add(type.id)
  }
  if (doc.scatter.filter((t) => t.kind === 'cover').length > MAX_COVER_TYPES) return { ok: false, error: `At most ${MAX_COVER_TYPES} cover types (grass, flowers...).` }
  return { ok: true, doc }
}

export function parseTerrainDoc(text: string): TerrainParseResult {
  try {
    return validateTerrainDoc(JSON.parse(text))
  } catch (error) {
    return { ok: false, error: `Invalid JSON: ${(error as Error).message}` }
  }
}

export function isTerrainPath(path: string): boolean {
  return path.toLowerCase().endsWith(TERRAIN_FILE_SUFFIX)
}

/** Folder holding a terrain's tiles: `terrains/island.terrain.json` -> `terrains/island.terrain`. */
export function terrainDataDir(path: string): string {
  return path.slice(0, path.length - '.json'.length)
}

export type TileKind = 'h' | 'p' | 'c' | 'o'
export function tileFileName(kind: TileKind, tx: number, tz: number): string {
  return `${kind}-${tx}-${tz}.bin`
}
/** All of a terrain's tiles in one file, so a game loads a terrain with one request (see tiles.ts). */
export const TILE_PACK = 'tiles.pack'
export function tilePackPath(terrainPath: string): string {
  return `${terrainDataDir(terrainPath)}/${TILE_PACK}`
}
export function tilePath(terrainPath: string, kind: TileKind, tx: number, tz: number): string {
  return `${terrainDataDir(terrainPath)}/${tileFileName(kind, tx, tz)}`
}
/** Parses a tile path back (null when it is not one of `terrainPath`'s tiles). */
export function parseTilePath(terrainPath: string, path: string): { kind: TileKind; tx: number; tz: number } | null {
  const dir = terrainDataDir(terrainPath) + '/'
  if (!path.startsWith(dir)) return null
  const m = /^([hpco])-(\d+)-(\d+)\.bin$/.exec(path.slice(dir.length))
  return m ? { kind: m[1] as TileKind, tx: Number(m[2]), tz: Number(m[3]) } : null
}

/** Stable, diff-friendly JSON for terrain descriptions. */
export function serializeTerrainDoc(doc: TerrainDoc): string {
  const checked = validateTerrainDoc(doc)
  if (!checked.ok) throw new Error(`Cannot save terrain: ${checked.error}`)
  return JSON.stringify(checked.doc, (_key, value) => value, 2) + '\n'
}

/** The `terrain` component of an entity. */
export const TerrainComponentSchema = z.object({
  /** Project-relative path of the terrain description (`*.terrain.json`). */
  file: z.string().default(''),
  /** Heightfield collider: characters and bodies stand on it. */
  collider: z.boolean().default(true),
  castShadow: z.boolean().default(true),
  receiveShadow: z.boolean().default(true),
})
export type TerrainComponent = z.infer<typeof TerrainComponentSchema>

/** Default layers of a new terrain (painted by the default rules). */
/** `rugged`: mountains get gravel (scree) instead of meadow; every terrain keeps sand for shores added later. */
export function defaultLayers(rugged = false): TerrainLayer[] {
  return [
    { id: 'grass', name: 'Grass', material: 'grass', tint: '#ffffff', tiling: 5 },
    rugged ? { id: 'gravel', name: 'Gravel', material: 'gravel', tint: '#ffffff', tiling: 5 } : { id: 'meadow', name: 'Meadow', material: 'meadow', tint: '#ffffff', tiling: 6 },
    { id: 'dirt', name: 'Dirt', material: 'dirt', tint: '#ffffff', tiling: 4 },
    { id: 'rock', name: 'Rock', material: 'rock', tint: '#ffffff', tiling: 8 },
    { id: 'sand', name: 'Sand', material: 'sand', tint: '#ffffff', tiling: 4 },
    { id: 'snow', name: 'Snow', material: 'snow', tint: '#ffffff', tiling: 6 },
    { id: 'forest-floor', name: 'Forest floor', material: 'forest-floor', tint: '#ffffff', tiling: 4 },
    { id: 'cliff', name: 'Cliff', material: 'cliff', tint: '#ffffff', tiling: 12 },
  ]
}

/** Default scatter types of a new terrain. */
export function defaultScatter(): ScatterType[] {
  const base = { align: 0, collider: false, wind: 0.3, fadeDistance: 400, tint: '#ffffff' }
  return [
    { ...base, id: 'pine', name: 'Pine', kind: 'object', source: 'pine', scale: [0.8, 1.35], spacing: 4, collider: true, wind: 0.15, fadeDistance: 900 },
    { ...base, id: 'oak', name: 'Oak', kind: 'object', source: 'oak', scale: [0.8, 1.25], spacing: 6, collider: true, wind: 0.15, fadeDistance: 900 },
    { ...base, id: 'birch', name: 'Birch', kind: 'object', source: 'birch', scale: [0.8, 1.2], spacing: 3.5, collider: true, wind: 0.2, fadeDistance: 800 },
    { ...base, id: 'bush', name: 'Bush', kind: 'object', source: 'bush', scale: [0.7, 1.3], spacing: 2, wind: 0.25, fadeDistance: 300 },
    { ...base, id: 'rock', name: 'Rock', kind: 'object', source: 'rock', scale: [0.6, 1.6], spacing: 2.5, align: 0.8, collider: true, wind: 0, fadeDistance: 500 },
    { ...base, id: 'boulder', name: 'Boulder', kind: 'object', source: 'boulder', scale: [0.8, 1.5], spacing: 6, align: 0.6, collider: true, wind: 0, fadeDistance: 900 },
    { ...base, id: 'reeds', name: 'Reeds', kind: 'object', source: 'reeds', scale: [0.8, 1.3], spacing: 1.2, wind: 0.7, fadeDistance: 250 },
    { ...base, id: 'grass', name: 'Grass', kind: 'cover', source: 'grass', scale: [0.8, 1.2], spacing: 0, wind: 1, fadeDistance: 70 },
    { ...base, id: 'flowers', name: 'Flowers', kind: 'cover', source: 'flowers', scale: [0.8, 1.2], spacing: 0, wind: 0.8, fadeDistance: 60 },
  ]
}
