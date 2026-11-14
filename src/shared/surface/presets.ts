/**
 * Ready-made layered materials: one click gives a beginner the look of a
 * real place (moss in the cracks of old stone, snow settled on rock, water
 * pooling between cobbles). Each is an ordinary layered material
 * (`base` + `layers`), referred to as `builtin:<name>`; "New material from
 * this…" writes the same fields to a file to change.
 */
import type { MaterialFields } from '../material'

export const PRESET_MATERIALS = [
  'mossy-stone',
  'snowy-rock',
  'worn-planks',
  'rusty-metal',
  'wet-cobbles',
  'sandy-ground',
  'cracked-plaster',
  'forest-floor',
  'muddy-path',
  'mossy-brick',
  'old-concrete',
  'frosted-grass',
] as const
export type PresetMaterial = (typeof PRESET_MATERIALS)[number]

interface PresetInfo {
  label: string
  description: string
  fields: MaterialFields
}

const rich = { detail: 0.6, variation: 0.55, noRepeat: true } as const
/** For laid patterns (bricks, boards, slabs, cobbles): shifting copies would break the joints. */
const laid = { detail: 0.6, variation: 0.5 } as const

export const PRESET_INFO: Record<PresetMaterial, PresetInfo> = {
  'mossy-stone': {
    label: 'Mossy stone',
    description: 'Old stone slabs with moss in the cracks and on top',
    fields: {
      base: 'stone',
      ...laid,
      layers: [
        { id: 'dirt', name: 'Dirt', material: 'builtin:dirt', where: ['crevices'], amount: 0.55, depth: 0.8, blend: 0.35 },
        { id: 'moss', name: 'Moss', material: 'builtin:moss', where: ['top', { on: 'patches', size: 2.5 }], amount: 0.7, depth: 0.7, breakup: 0.5 },
        { id: 'moss-in-cracks', name: 'Moss in cracks', material: 'builtin:moss', where: ['crevices'], amount: 0.6, depth: 0.9 },
      ],
    },
  },
  'snowy-rock': {
    label: 'Snowy rock',
    description: 'Rough rock with snow settled on every ledge',
    fields: {
      base: 'rock',
      ...rich,
      layers: [
        { id: 'snow', name: 'Snow', material: 'builtin:snow', where: ['top'], amount: 0.72, depth: 0.85, blend: 0.25, breakup: 0.45 },
        { id: 'frost', name: 'Frost', material: 'builtin:snow', where: ['crevices'], amount: 0.35, depth: 0.9, color: '#dfe6ee' },
      ],
    },
  },
  'worn-planks': {
    label: 'Worn planks',
    description: 'Old floor boards: dirt in the gaps, worn pale on the edges',
    fields: {
      base: 'planks',
      ...laid,
      layers: [
        { id: 'dirt', name: 'Dirt', material: 'builtin:dirt', where: ['crevices'], amount: 0.6, depth: 0.9 },
        { id: 'wear', name: 'Wear', material: 'builtin:wood', where: ['edges'], amount: 0.55, color: '#e2c79c', breakup: 0.6 },
        { id: 'dust', name: 'Dust', material: 'builtin:dirt', where: ['top', { on: 'patches', size: 1.5 }], amount: 0.3, color: '#c9b9a2', blend: 0.6 },
      ],
    },
  },
  'rusty-metal': {
    label: 'Rusty metal',
    description: 'Steel eaten by rust in patches and seams',
    fields: {
      base: 'metal',
      roughness: 0.45,
      ...rich,
      layers: [
        { id: 'grime', name: 'Grime', material: 'builtin:dirt', where: [{ on: 'patches', size: 1.2, seed: 2 }], amount: 0.35, color: '#8a8580', blend: 0.8 },
        { id: 'rust', name: 'Rust', material: 'builtin:rust', where: [{ on: 'patches', size: 0.9 }], amount: 0.55, depth: 0.5, blend: 0.45, breakup: 0.8 },
        { id: 'rust-streaks', name: 'Rust streaks', material: 'builtin:rust', where: [{ on: 'patches', size: 0.3, seed: 4 }], amount: 0.3, depth: 0.6, blend: 0.6, breakup: 0.6 },
      ],
    },
  },
  'wet-cobbles': {
    label: 'Wet cobbles',
    description: 'Paving stones after rain, water in the gaps',
    fields: {
      base: 'cobbles',
      ...laid,
      layers: [
        { id: 'damp', name: 'Damp', wetness: 0.35, amount: 1, depth: 0 },
        { id: 'water-in-the-gaps', name: 'Water in the gaps', wetness: 0.85, where: ['crevices'], amount: 0.5, depth: 1, blend: 0.25 },
        { id: 'pools', name: 'Pools', wetness: 1, where: ['top', { on: 'patches', size: 3 }], amount: 0.4, depth: 1, blend: 0.15 },
      ],
    },
  },
  'sandy-ground': {
    label: 'Sandy ground',
    description: 'Packed earth with drifts of sand',
    fields: {
      base: 'ground',
      ...rich,
      layers: [
        { id: 'sand', name: 'Sand', material: 'builtin:sand', where: ['top', { on: 'patches', size: 4 }], amount: 0.7, depth: 0.6, breakup: 0.5 },
        { id: 'pebbles', name: 'Pebbles', material: 'builtin:gravel', where: [{ on: 'patches', size: 1.2, seed: 4 }], amount: 0.3, depth: 0.8 },
      ],
    },
  },
  'cracked-plaster': {
    label: 'Cracked plaster',
    description: 'Painted wall with cracks and grime',
    fields: {
      base: 'plaster',
      ...rich,
      layers: [
        { id: 'cracks', name: 'Cracks', material: 'builtin:cracks', where: [{ on: 'patches', size: 2 }], amount: 0.5, depth: 1, blend: 0.1, breakup: 0.2, tileSize: [3, 3] },
        { id: 'grime', name: 'Grime', material: 'builtin:dirt', where: ['bottom', { on: 'patches', size: 1.6, seed: 3 }], amount: 0.3, color: '#c9bba8', blend: 0.7, depth: 0.3 },
        { id: 'stains', name: 'Stains', material: 'builtin:dirt', where: [{ on: 'patches', size: 1.4, seed: 7 }], amount: 0.25, color: '#b8a58e', blend: 0.8 },
      ],
    },
  },
  'forest-floor': {
    label: 'Forest floor',
    description: 'Fallen leaves and needles over dark earth, moss in patches',
    fields: {
      base: 'leaves',
      ...rich,
      layers: [
        { id: 'bare-earth', name: 'Bare earth', material: 'builtin:dirt', where: [{ on: 'patches', size: 2.2 }], amount: 0.3, depth: 0.85, breakup: 0.6, color: '#8a7766' },
        { id: 'moss', name: 'Moss', material: 'builtin:moss', where: [{ on: 'patches', size: 3.5, seed: 9 }], amount: 0.3, depth: 0.6, breakup: 0.6 },
        { id: 'damp', name: 'Damp', wetness: 0.35, where: ['crevices'], amount: 0.6, depth: 1 },
      ],
    },
  },
  'muddy-path': {
    label: 'Muddy path',
    description: 'Trodden mud with stones and puddles',
    fields: {
      base: 'mud',
      ...rich,
      layers: [
        { id: 'stones', name: 'Stones', material: 'builtin:gravel', where: [{ on: 'patches', size: 1.5 }], amount: 0.4, depth: 0.9 },
        { id: 'puddles', name: 'Puddles', wetness: 1, where: ['crevices', { on: 'patches', size: 2.5, seed: 5 }], amount: 0.7, depth: 1, blend: 0.15 },
      ],
    },
  },
  'mossy-brick': {
    label: 'Mossy brick',
    description: 'Old brick wall, moss in the mortar',
    fields: {
      base: 'brick',
      ...laid,
      layers: [
        { id: 'moss-in-mortar', name: 'Moss in mortar', material: 'builtin:moss', where: ['crevices'], amount: 0.6, depth: 0.9 },
        { id: 'moss', name: 'Moss', material: 'builtin:moss', where: ['top', { on: 'patches', size: 2 }], amount: 0.55, breakup: 0.6 },
        { id: 'soot', name: 'Soot', material: 'builtin:dirt', where: ['edges'], amount: 0.3, color: '#4a4038', blend: 0.6 },
      ],
    },
  },
  'old-concrete': {
    label: 'Old concrete',
    description: 'Weathered concrete: cracks, stains and dust',
    fields: {
      base: 'concrete',
      ...rich,
      layers: [
        { id: 'cracks', name: 'Cracks', material: 'builtin:cracks', where: [{ on: 'patches', size: 3 }], amount: 0.5, depth: 1, blend: 0.1, tileSize: [4, 4] },
        { id: 'water-stains', name: 'Water stains', material: 'builtin:dirt', where: [{ on: 'patches', size: 2, seed: 6 }], amount: 0.35, color: '#7d7266', blend: 0.7 },
        { id: 'dust', name: 'Dust', material: 'builtin:dirt', where: ['top'], amount: 0.4, color: '#c2b6a4', blend: 0.6 },
      ],
    },
  },
  'frosted-grass': {
    label: 'Frosted grass',
    description: 'Meadow grass with frost and patches of snow',
    fields: {
      base: 'grass',
      ...rich,
      layers: [
        { id: 'frost', name: 'Frost', material: 'builtin:snow', where: ['top'], amount: 0.4, depth: 0.9, color: '#e6edf2', blend: 0.5 },
        { id: 'snow', name: 'Snow', material: 'builtin:snow', where: [{ on: 'patches', size: 3 }], amount: 0.5, depth: 0.7, breakup: 0.6 },
      ],
    },
  },
}

const PREFIX = 'builtin:'

/** The ready-made material a reference names, or null. */
export function presetName(ref: string): PresetMaterial | null {
  if (!ref.startsWith(PREFIX)) return null
  const name = ref.slice(PREFIX.length)
  return (PRESET_MATERIALS as readonly string[]).includes(name) ? (name as PresetMaterial) : null
}
