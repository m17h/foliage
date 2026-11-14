/**
 * Materials: what a surface is made of. A `mesh` component refers to one by
 * a single string: `"builtin:<name>"`, the project path of a
 * `*.material.json` file, or of an image (its color texture, repeating
 * every meter in world space):
 *
 *   {
 *     "format": "foliage.material", "version": 1,
 *     "base": "stone",
 *     "color": "#a9b39a",
 *     "map": "assets/textures/rock.png",
 *     "normalMap": "assets/textures/rock_n.png",
 *     "roughness": 0.85,
 *     "tileSize": [2, 2]
 *   }
 *
 * Every field is optional: missing ones come from `base` (a built-in), else
 * from plain white. `layers` puts other materials on top of this one where
 * rules say (on top, in crevices, painted...; see `./surface/layers.ts`), and
 * `detail`, `variation` and `noRepeat` make it look rich up close and from
 * afar (close-up grain, large-scale color changes, tiling you cannot see).
 * Ready-made layered materials are built in too (`builtin:mossy-stone`,
 * `./surface/presets.ts`). Texture slots hold project-relative image paths; the slot
 * decides the color space (`map` and `emissiveMap` are sRGB, the others
 * linear data). Built-in materials need no files: their textures are made
 * by the engine.
 */
import { z } from 'zod'
import { formatField } from './naming'
import { SurfaceLayerSchema, type SurfaceLayer } from './surface/layers'
import { PRESET_INFO, presetName } from './surface/presets'

export const MATERIAL_FORMAT = 'foliage.material'
export const MATERIAL_VERSION = 1
export const MATERIAL_FILE_SUFFIX = '.material.json'
export const BUILTIN_PREFIX = 'builtin:'

export const BUILTIN_MATERIALS = ['ground', 'grass', 'stone', 'rock', 'wood', 'planks', 'metal', 'brick', 'sand', 'snow', 'plaster', 'water', 'glass', 'moss', 'dirt', 'mud', 'gravel', 'cobbles', 'leaves', 'rust', 'concrete', 'cracks'] as const
export type BuiltinMaterial = (typeof BUILTIN_MATERIALS)[number]
/** The built-ins of the first release (their look is kept exactly for scenes that use them). */
export const CLASSIC_BUILTINS: readonly BuiltinMaterial[] = ['ground', 'grass', 'stone', 'rock', 'wood', 'planks', 'metal', 'brick', 'sand', 'snow', 'plaster', 'water', 'glass']
/** Built-ins made to be layers on other materials (not offered as a whole material). */
export const LAYER_ONLY_BUILTINS: readonly BuiltinMaterial[] = ['cracks']

export const MATERIAL_KINDS = ['standard', 'water', 'glass'] as const
export type MaterialKind = (typeof MATERIAL_KINDS)[number]

export const MATERIAL_MAPPINGS = ['world', 'uv', 'object'] as const
export type MaterialMapping = (typeof MATERIAL_MAPPINGS)[number]

/** Texture slots and their color spaces. */
export const TEXTURE_SLOTS = {
  map: 'srgb',
  normalMap: 'linear',
  roughnessMap: 'linear',
  metalnessMap: 'linear',
  aoMap: 'linear',
  emissiveMap: 'srgb',
  heightMap: 'linear',
} as const
export type TextureSlot = keyof typeof TEXTURE_SLOTS

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')
const path = z.string().max(500)

/** Fields of a material (the file adds `format` and `version`). All optional. */
export const MaterialFieldsSchema = z.object({
  /** Built-in material to start from (its textures and values), e.g. "stone". */
  base: z.enum(BUILTIN_MATERIALS).optional(),
  /** `water` and `glass` get special shading; `standard` is everything else. */
  kind: z.enum(MATERIAL_KINDS).optional(),
  /** Multiplies the color image. */
  color: HexColor.optional(),
  map: path.optional(),
  normalMap: path.optional(),
  /** Strength of the normal map. */
  normalScale: z.number().min(0).max(10).optional(),
  roughness: z.number().min(0).max(1).optional(),
  /** Green channel used (glTF convention). */
  roughnessMap: path.optional(),
  metalness: z.number().min(0).max(1).optional(),
  /** Blue channel used (glTF convention; one packed image can serve both). */
  metalnessMap: path.optional(),
  /** Red channel used. */
  aoMap: path.optional(),
  /** Red channel: high and low parts (layers settle into the low parts; brighter is higher). */
  heightMap: path.optional(),
  emissive: HexColor.optional(),
  emissiveIntensity: z.number().min(0).max(100).optional(),
  emissiveMap: path.optional(),
  /** 1 opaque, below 1 see-through. */
  opacity: z.number().min(0).max(1).optional(),
  /** Above 0: pixels whose alpha is below it are cut out (leaves, fences) instead of blended. */
  alphaCutoff: z.number().min(0).max(1).optional(),
  /** `world`: meters covered by one repeat of the images. `uv`: repeats per UV unit. */
  tileSize: z.tuple([z.number().positive().max(10000), z.number().positive().max(10000)]).optional(),
  /**
   * `world` projects images in world meters from three sides (seamless across blocks); `uv` uses the mesh's UVs;
   * `object` projects from three sides in the object's own space, so the pattern moves with it (animated models).
   */
  mapping: z.enum(MATERIAL_MAPPINGS).optional(),
  doubleSided: z.boolean().optional(),
  /** Other materials on top of this one, bottom first (see surface/layers.ts). */
  layers: z.array(SurfaceLayerSchema).max(8).optional(),
  /** Close-up grain that fades in near the camera, 0..1. */
  detail: z.number().min(0).max(1).optional(),
  /** Large, slow changes in color and brightness across big surfaces, 0..1. */
  variation: z.number().min(0).max(1).optional(),
  /** Hide the repeat of the images (each tile is shifted and turned a little). */
  noRepeat: z.boolean().optional(),
})
export type MaterialFields = z.infer<typeof MaterialFieldsSchema>

export const MaterialFileSchema = MaterialFieldsSchema.extend({
  format: formatField(MATERIAL_FORMAT),
  version: z.literal(MATERIAL_VERSION).default(MATERIAL_VERSION),
})
export type MaterialFile = z.infer<typeof MaterialFileSchema>

/** A material with every field decided: what the renderer builds. */
export interface MaterialDesc {
  kind: MaterialKind
  color: string
  /** Built-in procedural texture set to use for slots without an image path. */
  builtin: BuiltinMaterial | null
  map: string
  normalMap: string
  normalScale: number
  roughness: number
  roughnessMap: string
  metalness: number
  metalnessMap: string
  aoMap: string
  emissive: string
  emissiveIntensity: number
  emissiveMap: string
  opacity: number
  alphaCutoff: number
  tileSize: [number, number]
  mapping: MaterialMapping
  doubleSided: boolean
  heightMap: string
  layers: SurfaceLayer[]
  detail: number
  variation: number
  noRepeat: boolean
}

interface BuiltinInfo {
  label: string
  /** One line for the picker and the agent. */
  description: string
  fields: MaterialFields
}

/** Built-in materials: values, and the procedural textures the renderer makes for them. */
export const BUILTIN_INFO: Record<BuiltinMaterial, BuiltinInfo> = {
  ground: { label: 'Ground', description: 'Packed earth with small stones', fields: { color: '#7f7060', roughness: 0.95, tileSize: [2.5, 2.5], detail: 0.55, variation: 0.5, noRepeat: true } },
  grass: { label: 'Grass', description: 'Short meadow grass', fields: { color: '#64783f', roughness: 0.95, tileSize: [1.5, 1.5], detail: 0.55, variation: 0.5, noRepeat: true } },
  stone: { label: 'Stone', description: 'Cut stone slabs', fields: { color: '#97948c', roughness: 0.85, tileSize: [2.4, 2.4], detail: 0.55, variation: 0.45 } },
  rock: { label: 'Rock', description: 'Rough natural rock', fields: { color: '#878178', roughness: 0.9, tileSize: [3, 3], detail: 0.55, variation: 0.5, noRepeat: true } },
  wood: { label: 'Wood', description: 'Planed wood with straight grain', fields: { color: '#9a7048', roughness: 0.7, tileSize: [1, 1], detail: 0.55, variation: 0.45 } },
  planks: { label: 'Planks', description: 'Wooden floor boards', fields: { color: '#9c7450', roughness: 0.75, tileSize: [2.4, 0.72], detail: 0.55, variation: 0.45 } },
  metal: { label: 'Metal', description: 'Brushed steel', fields: { color: '#c2c6cc', roughness: 0.35, metalness: 1, tileSize: [1, 1], detail: 0.4, variation: 0.35 } },
  brick: { label: 'Brick', description: 'Red brick wall', fields: { color: '#985f4b', roughness: 0.9, tileSize: [0.9, 0.6], detail: 0.55, variation: 0.45 } },
  sand: { label: 'Sand', description: 'Fine rippled sand', fields: { color: '#cfbb94', roughness: 0.95, tileSize: [2, 2], detail: 0.55, variation: 0.5, noRepeat: true } },
  snow: { label: 'Snow', description: 'Wind-shaped snow', fields: { color: '#eef2f7', roughness: 0.8, tileSize: [3, 3], detail: 0.55, variation: 0.5, noRepeat: true } },
  plaster: { label: 'Plaster', description: 'Hand-troweled painted wall', fields: { color: '#ddd6ca', roughness: 0.9, tileSize: [2, 2], detail: 0.55, variation: 0.5, noRepeat: true } },
  water: { label: 'Water', description: 'Moving water with waves and reflections', fields: { kind: 'water', color: '#0e3442', roughness: 0.03, opacity: 0.92, normalScale: 0.6, tileSize: [5, 5] } },
  glass: { label: 'Glass', description: 'Clear glass', fields: { kind: 'glass', color: '#e8f4f8', roughness: 0.04, opacity: 0.25, doubleSided: true, tileSize: [1, 1] } },
  moss: { label: 'Moss', description: 'Soft green moss in cushions', fields: { color: '#5b6e34', roughness: 0.95, tileSize: [1, 1], detail: 0.55, variation: 0.5, noRepeat: true } },
  dirt: { label: 'Dirt', description: 'Loose dry dirt with clods and small stones', fields: { color: '#6f5a46', roughness: 0.95, tileSize: [1.5, 1.5], detail: 0.55, variation: 0.5, noRepeat: true } },
  mud: { label: 'Mud', description: 'Wet trodden mud', fields: { color: '#54443a', roughness: 0.55, tileSize: [2, 2], detail: 0.55, variation: 0.5, noRepeat: true } },
  gravel: { label: 'Gravel', description: 'Small loose stones', fields: { color: '#8f8a82', roughness: 0.9, tileSize: [0.8, 0.8], detail: 0.55, variation: 0.45 } },
  cobbles: { label: 'Cobbles', description: 'Rounded paving stones', fields: { color: '#8a857d', roughness: 0.85, tileSize: [1.2, 1.2], detail: 0.55, variation: 0.45 } },
  leaves: { label: 'Leaves', description: 'Fallen leaves, needles and twigs', fields: { color: '#806838', roughness: 0.85, tileSize: [1, 1], detail: 0.55, variation: 0.45 } },
  rust: { label: 'Rust', description: 'Corroded steel', fields: { color: '#7c5036', roughness: 0.95, tileSize: [1, 1], detail: 0.55, variation: 0.5, noRepeat: true } },
  concrete: { label: 'Concrete', description: 'Cast concrete with pores and stains', fields: { color: '#a3a09a', roughness: 0.9, tileSize: [2, 2], detail: 0.55, variation: 0.5, noRepeat: true } },
  cracks: { label: 'Cracks', description: 'Dark crack lines (a layer for walls and floors)', fields: { color: '#5a5048', roughness: 0.95, tileSize: [2, 2] } },
}

export function isBuiltinRef(ref: string): boolean {
  return ref.startsWith(BUILTIN_PREFIX)
}

export function builtinName(ref: string): BuiltinMaterial | null {
  if (!isBuiltinRef(ref)) return null
  const name = ref.slice(BUILTIN_PREFIX.length) as BuiltinMaterial
  return (BUILTIN_MATERIALS as readonly string[]).includes(name) ? name : null
}

export function isMaterialPath(path: string): boolean {
  return path.toLowerCase().endsWith(MATERIAL_FILE_SUFFIX)
}

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp']
export function isTextureImagePath(path: string): boolean {
  const lower = path.toLowerCase()
  return IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

const PLAIN: MaterialDesc = {
  kind: 'standard',
  color: '#ffffff',
  builtin: null,
  map: '',
  normalMap: '',
  normalScale: 1,
  roughness: 0.65,
  roughnessMap: '',
  metalness: 0,
  metalnessMap: '',
  aoMap: '',
  emissive: '#000000',
  emissiveIntensity: 1,
  emissiveMap: '',
  opacity: 1,
  alphaCutoff: 0,
  tileSize: [1, 1],
  mapping: 'world',
  doubleSided: false,
  heightMap: '',
  layers: [],
  detail: 0,
  variation: 0,
  noRepeat: false,
}

/** Merges fields over a built-in base (or plain white) into a full description. */
export function resolveMaterialFields(fields: MaterialFields): MaterialDesc {
  const base = fields.base ? BUILTIN_INFO[fields.base].fields : {}
  const merged: MaterialFields = { ...base, ...stripUndefined(fields) }
  const desc: MaterialDesc = { ...PLAIN, builtin: fields.base ?? null }
  for (const key of Object.keys(merged) as (keyof MaterialFields)[]) {
    if (key === 'base') continue
    const value = merged[key]
    if (value !== undefined) (desc as unknown as Record<string, unknown>)[key] = value
  }
  // An image of the user's own replaces the built-in's procedural one; uv mapping is what files usually expect.
  if (fields.mapping === undefined && !fields.base && fields.map) desc.mapping = 'uv'
  return desc
}

/** True when a description needs the layered surface shader (layers, detail, variation or no-repeat). */
export function isRichMaterial(desc: MaterialDesc): boolean {
  return desc.kind === 'standard' && (desc.layers.length > 0 || desc.detail > 0 || desc.variation > 0 || desc.noRepeat)
}

/** The description of a built-in material. */
export function builtinMaterial(name: BuiltinMaterial): MaterialDesc {
  return resolveMaterialFields({ base: name })
}

export type MaterialParseResult = { ok: true; fields: MaterialFields } | { ok: false; error: string }

/** Parses a `*.material.json` file. Never throws. */
export function parseMaterialFile(text: string): MaterialParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { ok: false, error: `Invalid JSON: ${(error as Error).message}` }
  }
  const parsed = MaterialFileSchema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.slice(0, 4).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('\n') }
  }
  const { format: _format, version: _version, ...fields } = parsed.data
  return { ok: true, fields }
}

/**
 * The full description for a material reference: a built-in, or a file read
 * with `read` (project path -> text). Unknown built-ins, missing or broken
 * files fall back to `fallback` (the mesh's own plain values) and report why.
 */
export async function resolveMaterialRef(
  ref: string,
  read: (path: string) => Promise<string>,
  fallback: MaterialDesc = PLAIN,
): Promise<{ desc: MaterialDesc; error: string | null }> {
  const builtin = builtinName(ref)
  if (builtin) return { desc: builtinMaterial(builtin), error: null }
  const preset = presetName(ref)
  if (preset) return { desc: resolveMaterialFields(PRESET_INFO[preset].fields), error: null }
  if (isBuiltinRef(ref)) return { desc: fallback, error: `Unknown built-in material "${ref}". Built-ins: ${BUILTIN_MATERIALS.join(', ')}; ready-made: ${Object.keys(PRESET_INFO).join(', ')}.` }
  if (isTextureImagePath(ref)) return { desc: imageMaterial(ref), error: null }
  if (!isMaterialPath(ref)) return { desc: fallback, error: `"${ref}" is not a material: use "builtin:<name>", a ${MATERIAL_FILE_SUFFIX} file or an image.` }
  let text: string
  try {
    text = await read(ref)
  } catch (error) {
    return { desc: fallback, error: `Material "${ref}" could not be read: ${(error as Error).message}` }
  }
  const parsed = parseMaterialFile(text)
  if (!parsed.ok) return { desc: fallback, error: `Material "${ref}" is not valid:\n${parsed.error}` }
  return { desc: resolveMaterialFields(parsed.fields), error: null }
}

/** An image used directly as a material: its colors, repeating every meter in world space. */
export function imageMaterial(path: string): MaterialDesc {
  return { ...PLAIN, map: path, mapping: 'world', tileSize: [1, 1], roughness: 0.8 }
}

/** A plain description from a mesh component's own color, metalness and roughness. */
export function plainMaterial(color: string, metalness: number, roughness: number): MaterialDesc {
  return { ...PLAIN, color, metalness, roughness }
}

/** Text for a new material file based on a built-in (the "New material…" action and the agent). */
export function materialFileText(fields: MaterialFields): string {
  return `${JSON.stringify({ format: MATERIAL_FORMAT, version: MATERIAL_VERSION, ...stripUndefined(fields) }, null, 2)}\n`
}

function stripUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}
