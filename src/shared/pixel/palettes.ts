/**
 * Built-in starter palettes, composed for this engine. Each is a set of
 * hue-shifted ramps (shadows cool, highlights warm) plus a near-black
 * outline color, named so text grids and scripts read naturally
 * ("skin2" is the middle skin tone). Darkest first within each ramp.
 */
import { makeRamp, parseHex, toHex, type Rgba } from './color'
import type { Ramp } from './format'

interface RampSpec {
  name: string
  base: string
  steps: number
  /** Position of `base` in the ramp (default middle). */
  at?: number
  shift?: number
  darkest?: number
  lightest?: number
}

interface PaletteSpec {
  name: string
  mood: string
  outline?: string
  extras?: { name: string; color: string }[]
  ramps: RampSpec[]
}

export interface BuiltinPalette {
  name: string
  mood: string
  colors: { name: string; color: string }[]
  ramps: Ramp[]
}

const SPECS: PaletteSpec[] = [
  {
    name: 'meadow',
    mood: 'Bright, friendly 16-bit platformer: saturated greens and sky, warm skin, clear outlines. 32 colors.',
    outline: '#1b1626',
    extras: [{ name: 'white', color: '#fbf7ef' }],
    ramps: [
      { name: 'skin', base: '#f2b98f', steps: 3, at: 1, shift: 30 },
      { name: 'red', base: '#e0463c', steps: 4, at: 2, shift: 36 },
      { name: 'gold', base: '#f2bd3a', steps: 4, at: 2, shift: 40 },
      { name: 'leaf', base: '#5cb84a', steps: 4, at: 2, shift: 40 },
      { name: 'sky', base: '#4aa3df', steps: 4, at: 2, shift: 30 },
      { name: 'violet', base: '#7b5cc4', steps: 3, at: 1, shift: 30 },
      { name: 'wood', base: '#9c6440', steps: 4, at: 2, shift: 34 },
      { name: 'stone', base: '#8a8ea3', steps: 4, at: 2, shift: 26 },
    ],
  },
  {
    name: 'parchment',
    mood: 'Muted old-school top-down RPG: earthy, slightly desaturated, soft dark brown lines. 30 colors.',
    outline: '#2a1e22',
    extras: [{ name: 'cream', color: '#f1e6c8' }],
    ramps: [
      { name: 'skin', base: '#dca883', steps: 3, at: 1, shift: 24 },
      { name: 'grass', base: '#7a9a4e', steps: 4, at: 2, shift: 34 },
      { name: 'dirt', base: '#a07b52', steps: 4, at: 2, shift: 28 },
      { name: 'water', base: '#4f86a0', steps: 4, at: 2, shift: 26 },
      { name: 'stone', base: '#8b8678', steps: 4, at: 2, shift: 22 },
      { name: 'cloth', base: '#a2463e', steps: 3, at: 1, shift: 28 },
      { name: 'royal', base: '#4f4f8c', steps: 3, at: 1, shift: 26 },
      { name: 'gold', base: '#d1a646', steps: 3, at: 1, shift: 34 },
    ],
  },
  {
    name: 'neon',
    mood: 'Crisp modern indie: deep navy base, punchy cyan, magenta and lime accents, clean light. 24 colors.',
    outline: '#0d0b1e',
    extras: [{ name: 'white', color: '#f4f6ff' }],
    ramps: [
      { name: 'night', base: '#2a2b5c', steps: 4, at: 1, shift: 20 },
      { name: 'cyan', base: '#28c7e0', steps: 4, at: 2, shift: 30 },
      { name: 'pink', base: '#e83f9c', steps: 4, at: 2, shift: 30 },
      { name: 'lime', base: '#9be04a', steps: 3, at: 1, shift: 30 },
      { name: 'amber', base: '#f5a524', steps: 3, at: 1, shift: 36 },
      { name: 'skin', base: '#f0b48c', steps: 3, at: 1, shift: 26 },
    ],
  },
  {
    name: 'ember',
    mood: 'Moody limited palette: dusk purples and one warm fire accent. 14 colors.',
    outline: '#120c18',
    ramps: [
      { name: 'dusk', base: '#4b3a6b', steps: 5, at: 2, shift: 30, lightest: 0.82 },
      { name: 'ember', base: '#e2703a', steps: 4, at: 2, shift: 44 },
      { name: 'moss', base: '#4f6b4e', steps: 3, at: 1, shift: 30 },
      { name: 'bone', base: '#cfc3a8', steps: 1 },
    ],
  },
  {
    name: 'citybuilder',
    mood: 'Clean isometric city-builder: bright roofs, light pavements, three clear face tones per material. 30 colors.',
    outline: '#22232e',
    extras: [{ name: 'white', color: '#f7f8fb' }],
    ramps: [
      { name: 'roof', base: '#d0573f', steps: 3, at: 1, shift: 26 },
      { name: 'roofblue', base: '#4f7fc0', steps: 3, at: 1, shift: 24 },
      { name: 'wall', base: '#e8dcc2', steps: 3, at: 2, shift: 20 },
      { name: 'brick', base: '#a8604a', steps: 3, at: 1, shift: 24 },
      { name: 'grass', base: '#6fbf57', steps: 3, at: 1, shift: 34 },
      { name: 'tree', base: '#3f8a4f', steps: 3, at: 1, shift: 30 },
      { name: 'road', base: '#7b7f8e', steps: 3, at: 1, shift: 18 },
      { name: 'water', base: '#4cb3d9', steps: 3, at: 1, shift: 24 },
      { name: 'glass', base: '#9fd8ef', steps: 2, at: 1, shift: 16 },
      { name: 'sand', base: '#e3c27f', steps: 2, at: 1, shift: 24 },
    ],
  },
  {
    name: 'moss',
    mood: 'Four-tone handheld green, for a retro limited look. 4 colors.',
    ramps: [{ name: 'moss', base: '#6a8f3a', steps: 4, at: 2, shift: 20, darkest: 0.2, lightest: 0.9 }],
  },
]

function build(spec: PaletteSpec): BuiltinPalette {
  const colors: { name: string; color: string }[] = []
  const ramps: Ramp[] = []
  if (spec.outline) colors.push({ name: 'outline', color: spec.outline })
  for (const r of spec.ramps) {
    const tones: Rgba[] = r.steps === 1 ? [parseHex(r.base)] : makeRamp(r.base, { steps: r.steps, baseIndex: r.at, hueShift: r.shift, darkest: r.darkest, lightest: r.lightest })
    const values: number[] = []
    tones.forEach((t, i) => {
      colors.push({ name: r.steps === 1 ? r.name : `${r.name}${i + 1}`, color: toHex(t) })
      values.push(colors.length)
    })
    ramps.push({ name: r.name, colors: values })
  }
  for (const e of spec.extras ?? []) colors.push(e)
  return { name: spec.name, mood: spec.mood, colors, ramps }
}

export const BUILTIN_PALETTES: readonly BuiltinPalette[] = SPECS.map(build)

export function builtinPalette(name: string): BuiltinPalette | undefined {
  return BUILTIN_PALETTES.find((p) => p.name === name.toLowerCase())
}

/** Generic Lantern Hollow palette, so its art can be redrawn in documents. */
export const LANTERN_HOLLOW_PALETTE = {
  colors: [
    ['outline', '#1c1626'], ['skin', '#f4c9a0'], ['skinShade', '#d39673'], ['hair', '#7a4a32'], ['hairDark', '#4f2d22'], ['hairLight', '#a0663f'],
    ['coat', '#3b8f86'], ['coatDark', '#286660'], ['coatLight', '#5fbba8'], ['scarf', '#e0473c'], ['scarfDark', '#a32f3a'], ['scarfLight', '#ff8a5c'],
    ['pants', '#3d3756'], ['pantsDark', '#29243d'], ['boots', '#6b4532'], ['bootsDark', '#45291f'], ['belt', '#d8a94e'],
  ].map(([name, color]) => ({ name: name!, color: color! })),
}

/** Base colors for ramps a game often wants but a palette may lack (used to say how to add one). */
const MATERIAL_BASES: Record<string, string> = {
  dirt: '#7a5232', earth: '#7a5232', soil: '#6b4a2e', mud: '#5c4030', path: '#9a7448', sand: '#d6b46a', grass: '#5aa83a', moss: '#5f8a3a',
  water: '#3d7fc4', sea: '#2f6fb0', stone: '#8a8a8f', rock: '#7d7a78', brick: '#a0482e', wood: '#8b5a2b', bark: '#6a4428', snow: '#e8eef5',
  ice: '#9fd3e6', lava: '#e0502a', fire: '#f08a24', metal: '#9aa3ad', steel: '#9aa3ad', gold: '#e2b23a', cloth: '#b0413e', roof: '#9c3b30',
}

/**
 * The message for a ramp a document lacks: the ramps it has, the closest
 * names, and the exact call that adds it (pixel_draw op addRamp) with a
 * sensible base color.
 */
export function missingRampMessage(name: string, ramps: readonly string[], didYouMean: (name: string, candidates: readonly string[]) => string): string {
  const base = MATERIAL_BASES[name.toLowerCase()] ?? '#808080'
  return `No ramp "${name}" in the palette. Ramps: ${ramps.join(', ') || 'none'}.${didYouMean(name, ramps)} Use one of them, or add it first: pixel_draw {doc, ops: [{op: "addRamp", name: "${name}", base: "${base}"}]} (a hue-shifted ramp around the base color).`
}
