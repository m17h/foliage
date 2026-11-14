/**
 * Decals: an object that projects an image (or a material in an image's
 * shape) onto whatever is under it: cracks, puddles, moss patches, fallen
 * leaves, paths, stains, scorch marks, tire tracks, signs, blood.
 *
 * A decal is an ordinary scene object with a `decal` component. Its box is
 * the object's transform: scale X is the width, scale Z the length, scale Y
 * how deep it reaches; it projects down its own -Y axis (rotate the object to
 * put a decal on a wall). It shows on Shapes, models and terrain, fades on
 * surfaces turned away from it and toward the ends of its box, and changes
 * color, bumps and shine separately (a puddle darkens and turns glossy).
 * Later decals in the list draw over earlier ones; `order` overrides that.
 *
 *   "decal": { "image": "builtin:puddle" }
 *   "decal": { "image": "assets/decals/logo.png", "color": "#ffffff", "opacity": 0.9 }
 *   "decal": { "image": "builtin:splotch", "material": "builtin:moss" }
 */
import { z } from 'zod'

export const BUILTIN_DECALS = [
  'cracks',
  'puddle',
  'moss',
  'leaves',
  'path',
  'stain',
  'scorch',
  'tracks',
  'footprints',
  'blood',
  'arrow',
  'grime',
  'splotch',
] as const
export type BuiltinDecal = (typeof BUILTIN_DECALS)[number]

interface DecalInfo {
  label: string
  description: string
  /** How the built-in decal changes a surface by default. */
  defaults: { normal: number; roughness: number | null; wetness: number; color: string; tiles?: boolean }
  /** Width and length in meters a new one gets (default NEW_DECAL_SCALE). */
  size?: [number, number]
}

export const DECAL_INFO: Record<BuiltinDecal, DecalInfo> = {
  cracks: { label: 'Cracks', description: 'Cracks in a floor or wall', defaults: { normal: 1, roughness: null, wetness: 0, color: '#ffffff' } },
  puddle: { label: 'Puddle', description: 'A shallow puddle of clear water: dark, mirror-glossy, a wet rim (ripples in rain)', defaults: { normal: 0.3, roughness: null, wetness: 1, color: '#ffffff' } },
  moss: { label: 'Moss patch', description: 'A soft patch of moss', defaults: { normal: 0.8, roughness: 0.95, wetness: 0, color: '#ffffff' } },
  leaves: { label: 'Fallen leaves', description: 'A scatter of small fallen leaves (5-10 cm at the default size)', defaults: { normal: 0.7, roughness: 0.8, wetness: 0, color: '#ffffff' } },
  path: { label: 'Path', description: 'A worn dirt trail; repeats along its length (stretch Z)', defaults: { normal: 0.7, roughness: 0.95, wetness: 0, color: '#ffffff', tiles: true }, size: [1.6, 8] },
  stain: { label: 'Stain', description: 'A dark water or oil stain', defaults: { normal: 0, roughness: null, wetness: 0.25, color: '#ffffff' } },
  scorch: { label: 'Scorch mark', description: 'Burnt soot from fire or an explosion', defaults: { normal: 0.3, roughness: 0.95, wetness: 0, color: '#ffffff' } },
  tracks: { label: 'Tire tracks', description: 'Two tread tracks pressed into the ground; repeat along their length', defaults: { normal: 1, roughness: null, wetness: 0, color: '#ffffff', tiles: true }, size: [2.4, 8] },
  footprints: { label: 'Footprints', description: 'A trail of shoe prints pressed into the ground; repeats along its length', defaults: { normal: 1, roughness: null, wetness: 0.15, color: '#ffffff', tiles: true }, size: [0.6, 4.2] },
  blood: { label: 'Blood', description: 'A splatter of blood', defaults: { normal: 0.2, roughness: 0.25, wetness: 0.3, color: '#ffffff' } },
  arrow: { label: 'Painted arrow', description: 'A painted road arrow (a sign)', defaults: { normal: 0.1, roughness: 0.55, wetness: 0, color: '#ffffff' } },
  grime: { label: 'Grime', description: 'Streaks of dirt running down', defaults: { normal: 0, roughness: null, wetness: 0, color: '#ffffff' } },
  splotch: { label: 'Soft patch', description: 'A soft, irregular shape: fill it with any material', defaults: { normal: 0.6, roughness: null, wetness: 0, color: '#ffffff' } },
}

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')

export const DecalComponentSchema = z.object({
  /** "builtin:<decal>" or a project image (PNG/JPEG/WebP; its alpha is the shape). */
  image: z.string().min(1).max(500).default('builtin:cracks'),
  /** Optional material whose colors fill the image's shape ("builtin:moss", a .material.json or an image). */
  material: z.string().min(1).max(500).optional(),
  /** Tint multiplied with the decal's colors. */
  color: HexColor.default('#ffffff'),
  /** How strongly it shows, 0..1. */
  opacity: z.number().min(0).max(1).default(1),
  /** How much it changes the color under it, 0..1 (0: only bumps or shine, like a wet footprint). */
  colorAmount: z.number().min(0).max(1).default(1),
  /** How much its bumps show, 0..1. Omitted: the decal's own default. */
  normal: z.number().min(0).max(2).optional(),
  /** Shine where it shows: 0 glossy, 1 matte. Omitted: unchanged (or the decal's own default). */
  roughness: z.number().min(0).max(1).optional(),
  /** Makes the surface wet under it (darker and glossy). Omitted: the decal's own default. */
  wetness: z.number().min(0).max(1).optional(),
  /** Fades on surfaces turned away from it: 0 never, 1 strongly. */
  angleFade: z.number().min(0).max(1).default(0.6),
  /** Draw order among decals: higher draws over lower; equal keeps the scene order. */
  order: z.number().int().min(-1000).max(1000).default(0),
})
export type DecalComponent = z.infer<typeof DecalComponentSchema>

const BUILTIN_PREFIX = 'builtin:'

export function builtinDecalName(ref: string): BuiltinDecal | null {
  if (!ref.startsWith(BUILTIN_PREFIX)) return null
  const name = ref.slice(BUILTIN_PREFIX.length)
  return (BUILTIN_DECALS as readonly string[]).includes(name) ? (name as BuiltinDecal) : null
}

/** Everything a decal draws with, decided (component values over the built-in's defaults). */
export interface DecalLook {
  image: string
  material: string | null
  color: string
  opacity: number
  colorAmount: number
  normal: number
  /** -1: keep the surface's own. */
  roughness: number
  wetness: number
  angleFade: number
  order: number
  /** Built-in art made to repeat along the decal's length (paths, tracks). */
  tiles: boolean
}

export function resolveDecal(component: DecalComponent): DecalLook {
  const builtin = builtinDecalName(component.image)
  const d = builtin ? DECAL_INFO[builtin].defaults : { normal: 0.5, roughness: null, wetness: 0, color: '#ffffff' }
  return {
    image: component.image,
    material: component.material ?? null,
    color: component.color,
    opacity: component.opacity,
    colorAmount: component.colorAmount,
    normal: component.normal ?? d.normal,
    roughness: component.roughness ?? d.roughness ?? -1,
    wetness: component.wetness ?? d.wetness,
    angleFade: component.angleFade,
    order: component.order,
    tiles: builtin ? !!DECAL_INFO[builtin].defaults.tiles : false,
  }
}

/** Decals in draw order: by `order`, then by their position in the scene. */
export function sortDecals<T extends { order: number; index: number }>(decals: T[]): T[] {
  return decals.slice().sort((a, b) => a.order - b.order || a.index - b.index)
}

/** Default size of a new decal (width, depth reach, length) in meters. */
export const NEW_DECAL_SCALE: [number, number, number] = [2, 1, 2]
