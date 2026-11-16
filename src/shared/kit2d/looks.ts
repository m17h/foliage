/**
 * The 2D kit's looks: one source of truth for scale, light, outline and the
 * color ramps of every material, shared by the kit's props and characters
 * and by the built-in tilesets (Tilemaps imports `KIT_LOOKS`), so tiles and
 * the things standing on them come from the same colors.
 *
 *   classic  16 px per meter (a 16 x 16 tile is 1 m), 4-tone ramps
 *            [line, shadow, base, light], one dark warm outline for everything.
 *   rich     32 px per meter (a 32 x 32 tile is 1 m), 6-tone hue-shifted ramps
 *            [line, deep shadow, shadow, half, base, light] (cool shadows, warm
 *            lights), selective outlines (each material's own darkest tone).
 *
 * Both: light from the upper left (and a little in front), top-down = the
 * bake's 3/4 view (35° camera, heights kept at full size), side = straight
 * side; a character stands about 1.6 m.
 *
 * Ramps run darkest first. `ramp[base]` is the material's own color as it
 * looks in full light on a top face; tiles use the base for flat ground and
 * the steps around it for detail.
 */
import { makeRamp, parseHex, rgbToOklch, toHex, type Rgba } from '../pixel/color'

export const KIT_LOOK_IDS = ['classic', 'rich'] as const
export type KitLookId = (typeof KIT_LOOK_IDS)[number]

export const KIT_VIEWS = ['top', 'side'] as const
export type KitView = (typeof KIT_VIEWS)[number]

/**
 * Material names (the base color is the rich look's base tone). Models use
 * these names; Tilemaps uses the same names for its terrains.
 */
export const KIT_MATERIALS = {
  // ground and plants
  grass: '#62a843',
  'grass-dry': '#a9a84a',
  leaf: '#4f9c3c',
  'leaf-light': '#7cbf45',
  'leaf-dark': '#2f7046',
  pine: '#2e6a4f',
  'leaf-autumn': '#d48a2c',
  'leaf-dead': '#8a7a52',
  moss: '#5f8f3a',
  reed: '#9fae55',
  dirt: '#8f5f3c',
  path: '#c39462',
  sand: '#ddc286',
  mud: '#6e4e36',
  snow: '#e6eef6',
  ice: '#a8d6ec',
  water: '#3d8fc6',
  'water-deep': '#2b5f9e',
  lava: '#f06a24',
  // stone and earth
  stone: '#8f919c',
  'stone-dark': '#5c5f6e',
  cobble: '#9d978a',
  rock: '#857f7a',
  brick: '#a8533c',
  plaster: '#eadbb6',
  marble: '#d9d7d0',
  // wood
  wood: '#9a6340',
  bark: '#6f4a33',
  'bark-light': '#c9c1b2',
  plank: '#c0874f',
  'plank-dark': '#7d5236',
  log: '#a6703f',
  // roofs and buildings
  'roof-red': '#c4482f',
  'roof-slate': '#55617e',
  'roof-green': '#4f7f4a',
  thatch: '#c8a04c',
  glass: '#8fd0e6',
  'window-dark': '#2c3550',
  // metal and treasure
  metal: '#9aa3ad',
  iron: '#535866',
  gold: '#e8b43a',
  copper: '#c87a42',
  gem: '#45c7d9',
  'gem-red': '#e0405a',
  'gem-green': '#4fd27a',
  'gem-purple': '#a35be0',
  // cloth and people
  'cloth-red': '#b83a3a',
  'cloth-blue': '#3f63b0',
  'cloth-green': '#4c8a3c',
  'cloth-purple': '#7a4da8',
  'cloth-yellow': '#e0b445',
  'cloth-white': '#e8e2d4',
  'cloth-brown': '#8a6040',
  leather: '#7c4c2c',
  skin: '#eab48c',
  'skin-tan': '#c88a5e',
  'skin-dark': '#8c5a3c',
  'skin-pink': '#d98a8f',
  'hair-brown': '#5c3b25',
  'hair-blond': '#e2bf63',
  'hair-black': '#2e2a33',
  'hair-red': '#b0482a',
  'hair-grey': '#b8b4b0',
  bone: '#e6dcc0',
  // creatures
  slime: '#66c95e',
  'slime-blue': '#4fa6e0',
  fur: '#8a7a6a',
  'fur-grey': '#7c7f8a',
  goblin: '#7fa84a',
  bat: '#5a4a70',
  chitin: '#3a3440',
  eye: '#f4f0e0',
  pupil: '#1e1a24',
  // food and crops
  wheat: '#e0c25a',
  pumpkin: '#e27a2a',
  carrot: '#e6782c',
  cabbage: '#8cc45a',
  apple: '#d8392f',
  bread: '#d49a52',
  cheese: '#f0cc4a',
  meat: '#c0584a',
  // flowers and accents
  'flower-red': '#e0434d',
  'flower-yellow': '#f2d04a',
  'flower-white': '#f6f2ea',
  'flower-blue': '#6a8ee8',
  'flower-pink': '#ee8fb4',
  'mushroom-red': '#cf3f30',
  'mushroom-brown': '#b88a5a',
  // light and magic (emissive: always drawn at full light)
  fire: '#ffb23a',
  flame: '#ff7a2a',
  glow: '#fff1a8',
  magic: '#8a7cff',
  potion: '#e04a6a',
  'potion-blue': '#4a7ae0',
  'potion-green': '#5ad06a',
  heart: '#e83a52',
  paper: '#efe4c4',
  rope: '#b89a62',
  black: '#2a2630',
  white: '#f2f0ea',
} as const satisfies Record<string, string>

export type KitMaterial = keyof typeof KIT_MATERIALS

/** Materials that glow: drawn at full light whatever faces them. */
export const KIT_EMISSIVE: ReadonlySet<string> = new Set(['fire', 'flame', 'glow', 'magic', 'lava'])

export interface KitLook {
  id: KitLookId
  label: string
  description: string
  /** Art pixels per world unit (meter); a tile is one unit. */
  pixelsPerUnit: number
  /** Light bands per material (classic 2, rich 4); a ramp has bands + 2 tones. */
  bands: number
  /** Index of the base tone in every ramp (`bands`). */
  base: number
  /** How outlines are drawn: one dark color for everything, or each material's own darkest tone (lighter toward the light). */
  outline: 'dark' | 'selective'
  /** The outline color of `dark` outlines. */
  outlineColor: string
  /** Supersampling of the kit renderer (samples per pixel side). */
  samples: number
  /** Light thresholds between bands (0..1, length bands - 1). */
  thresholds: readonly number[]
  /** Hue shift of ramps (degrees across the ramp). */
  hueShift: number
  /** Edge highlights on the side facing the light. */
  highlights: boolean
  /** Ramps per material, darkest first (`bands + 2` hex colors). */
  ramps: Readonly<Record<KitMaterial, readonly string[]>>
}

/** Direction toward the sun in world space (x right, y up, z toward the viewer): upper left, a little in front. */
export const KIT_SUN: readonly [number, number, number] = normalize([-0.48, 0.78, 0.4])
/** Top-down camera pitch (degrees below the horizon), as the bake's top-down view. */
export const KIT_TOP_PITCH = 35

function normalize(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

/** A ramp of `bands + 2` tones around a base color: [line, shadows..., base, light]. */
export function kitRamp(base: string | Rgba, bands: number, hueShift: number, emissive = false): string[] {
  const c = typeof base === 'string' ? parseHex(base) : base
  const [L] = rgbToOklch(c[0], c[1], c[2])
  const steps = bands + 2
  if (emissive) {
    // Glowing things: a short, bright ramp (the line is a deep orange-brown, not a shadow).
    const ramp = makeRamp(c, { steps, baseIndex: bands, hueShift: hueShift * 0.6, darkest: Math.max(0.3, L - 0.36), lightest: Math.min(0.98, L + 0.12), endSaturation: 0.5 })
    return ramp.map((t) => toHex(t))
  }
  const darkest = Math.max(0.12, L - 0.085 * bands - 0.17)
  const lightest = Math.min(0.97, L + Math.max(0.06, Math.min(0.12, (1 - L) * 0.5)))
  const ramp = makeRamp(c, { steps, baseIndex: bands, hueShift, darkest, lightest, endSaturation: 0.72 })
  ramp[bands] = [c[0], c[1], c[2], 255]
  return ramp.map((t) => toHex(t))
}

function rampsFor(bands: number, hueShift: number): Record<KitMaterial, string[]> {
  const out = {} as Record<KitMaterial, string[]>
  for (const [name, hex] of Object.entries(KIT_MATERIALS) as [KitMaterial, string][]) out[name] = kitRamp(hex, bands, hueShift, KIT_EMISSIVE.has(name))
  return out
}

export const KIT_LOOKS: Readonly<Record<KitLookId, KitLook>> = {
  classic: {
    id: 'classic',
    label: 'Classic',
    description: 'Old-school 16-pixel art: four tones per material, one dark outline, bold shapes.',
    pixelsPerUnit: 16,
    bands: 2,
    base: 2,
    outline: 'dark',
    outlineColor: '#2b1b22',
    samples: 4,
    thresholds: [0.5],
    hueShift: 30,
    highlights: true,
    ramps: rampsFor(2, 30),
  },
  rich: {
    id: 'rich',
    label: 'Rich',
    description: 'Detailed 32-pixel art: six hue-shifted tones per material, soft selective outlines, edge light.',
    pixelsPerUnit: 32,
    bands: 4,
    base: 4,
    outline: 'selective',
    outlineColor: '#24161f',
    samples: 3,
    thresholds: [0.3, 0.46, 0.62],
    hueShift: 40,
    highlights: true,
    ramps: rampsFor(4, 40),
  },
}

export function isKitLook(id: string): id is KitLookId {
  return (KIT_LOOK_IDS as readonly string[]).includes(id)
}

export function isKitView(id: string): id is KitView {
  return (KIT_VIEWS as readonly string[]).includes(id)
}

export function isKitMaterial(name: string): name is KitMaterial {
  return Object.prototype.hasOwnProperty.call(KIT_MATERIALS, name)
}

/** The ramp of a material in a look (a hex color not in the list gets a ramp derived the same way). */
export function lookRamp(look: KitLook, material: string): readonly string[] {
  if (isKitMaterial(material)) return look.ramps[material]
  return kitRamp(material.startsWith('#') ? material : '#ff00ff', look.bands, look.hueShift)
}
