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
 * from plain white. Texture slots hold project-relative image paths; the slot
 * decides the color space (`map` and `emissiveMap` are sRGB, the others
 * linear data). Built-in materials need no files: their textures are made
 * by the engine.
 */
import { z } from 'zod'
import { formatField } from './naming'

export const MATERIAL_FORMAT = 'foliage.material'
export const MATERIAL_VERSION = 1
export const MATERIAL_FILE_SUFFIX = '.material.json'
export const BUILTIN_PREFIX = 'builtin:'

export const BUILTIN_MATERIALS = ['ground', 'grass', 'stone', 'rock', 'wood', 'planks', 'metal', 'brick', 'sand', 'snow', 'plaster', 'water', 'glass'] as const
export type BuiltinMaterial = (typeof BUILTIN_MATERIALS)[number]

export const MATERIAL_KINDS = ['standard', 'water', 'glass'] as const
export type MaterialKind = (typeof MATERIAL_KINDS)[number]

export const MATERIAL_MAPPINGS = ['world', 'uv'] as const
export type MaterialMapping = (typeof MATERIAL_MAPPINGS)[number]

/** Texture slots and their color spaces. */
export const TEXTURE_SLOTS = {
  map: 'srgb',
  normalMap: 'linear',
  roughnessMap: 'linear',
  metalnessMap: 'linear',
  aoMap: 'linear',
  emissiveMap: 'srgb',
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
  emissive: HexColor.optional(),
  emissiveIntensity: z.number().min(0).max(100).optional(),
  emissiveMap: path.optional(),
  /** 1 opaque, below 1 see-through. */
  opacity: z.number().min(0).max(1).optional(),
  /** Above 0: pixels whose alpha is below it are cut out (leaves, fences) instead of blended. */
  alphaCutoff: z.number().min(0).max(1).optional(),
  /** `world`: meters covered by one repeat of the images. `uv`: repeats per UV unit. */
  tileSize: z.tuple([z.number().positive().max(10000), z.number().positive().max(10000)]).optional(),
  /** `world` projects images in world meters from three sides (seamless across blocks); `uv` uses the mesh's UVs. */
  mapping: z.enum(MATERIAL_MAPPINGS).optional(),
  doubleSided: z.boolean().optional(),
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
}

interface BuiltinInfo {
  label: string
  /** One line for the picker and the agent. */
  description: string
  fields: MaterialFields
}

/** Built-in materials: values, and the procedural textures the renderer makes for them. */
export const BUILTIN_INFO: Record<BuiltinMaterial, BuiltinInfo> = {
  ground: { label: 'Ground', description: 'Packed earth with pebbles', fields: { color: '#8a7a64', roughness: 0.95, tileSize: [4, 4] } },
  grass: { label: 'Grass', description: 'Short meadow grass', fields: { color: '#6d8f45', roughness: 0.95, tileSize: [3, 3] } },
  stone: { label: 'Stone', description: 'Cut stone slabs', fields: { color: '#9a9a96', roughness: 0.85, tileSize: [2, 2] } },
  rock: { label: 'Rock', description: 'Rough natural rock', fields: { color: '#8d8880', roughness: 0.9, tileSize: [3, 3] } },
  wood: { label: 'Wood', description: 'Wood grain', fields: { color: '#a5774a', roughness: 0.7, tileSize: [1.5, 1.5] } },
  planks: { label: 'Planks', description: 'Wooden floor boards', fields: { color: '#a87b4f', roughness: 0.75, tileSize: [2, 2] } },
  metal: { label: 'Metal', description: 'Brushed steel', fields: { color: '#c7ccd2', roughness: 0.35, metalness: 1, tileSize: [1, 1] } },
  brick: { label: 'Brick', description: 'Red brick wall', fields: { color: '#a85a44', roughness: 0.9, tileSize: [1.6, 1.6] } },
  sand: { label: 'Sand', description: 'Fine rippled sand', fields: { color: '#d8c29a', roughness: 0.95, tileSize: [3, 3] } },
  snow: { label: 'Snow', description: 'Fresh snow', fields: { color: '#f2f5fa', roughness: 0.8, tileSize: [4, 4] } },
  plaster: { label: 'Plaster', description: 'Smooth painted wall', fields: { color: '#e3ddd2', roughness: 0.9, tileSize: [2, 2] } },
  water: { label: 'Water', description: 'Moving water with waves and reflections', fields: { kind: 'water', color: '#0e3442', roughness: 0.03, opacity: 0.92, normalScale: 0.6, tileSize: [5, 5] } },
  glass: { label: 'Glass', description: 'Clear glass', fields: { kind: 'glass', color: '#e8f4f8', roughness: 0.04, opacity: 0.25, doubleSided: true, tileSize: [1, 1] } },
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
  if (isBuiltinRef(ref)) return { desc: fallback, error: `Unknown built-in material "${ref}". Built-ins: ${BUILTIN_MATERIALS.join(', ')}.` }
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
