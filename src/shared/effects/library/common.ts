/**
 * What the built-in effect files (../library.ts, one file per category)
 * share: the shape of a built-in, and recurring parts (smoke, a soft glow)
 * that effects start from and change.
 */
import type { EffectCategory, EffectDocInput, EmitterInput } from '../format'

/** A built-in effect: an effect file's fields plus its id (`builtin:<id>`, never renamed: see RENAMED_BUILTINS). */
export type Builtin = Omit<EffectDocInput, 'format' | 'version'> & { id: string; category: EffectCategory }

type PictureInput = NonNullable<NonNullable<EmitterInput['render']>['picture']>

/**
 * A part's picture from the engine's own pixel art (`builtin:<name>`, ../builtin-pictures.ts): drawn in grays,
 * so it takes the part's colors (tint), and only in 2D pixel art (smooth 3D draws the part's engine shape).
 * Keep such a part's size over life at 1 and let the picture's frames animate it: shrinking pixel art drops pixels.
 */
export const engineArt = (name: string, over: Partial<PictureInput> = {}): PictureInput => ({ file: `builtin:${name}`, play: 'life', tint: true, pixelOnly: true, ...over })

export const EMBER = ['#fff0b0', '#ffb347', '#ff6a1a', '#8a2208']

export const smoke = (over: Partial<EmitterInput> = {}): EmitterInput => ({
  name: 'smoke',
  shape: { type: 'disc', radius: 0.2 },
  rate: 6,
  lifetime: [2.5, 4],
  speed: [0.4, 0.8],
  spread: 10,
  size: [0.4, 0.6],
  sizeOverLife: [0.5, 1.4, 2.4],
  color: ['#4a4a4c', '#6a6a6c', '#7c7c7e'],
  opacity: [0, 0.32, 0.18, 0],
  forces: { gravity: -0.35, drag: 0.6, wind: 1, turbulence: { strength: 0.5, scale: 1.2, speed: 0.6 } },
  render: { shape: 'smoke', blend: 'normal', lit: true, soft: 0.4, frames: 0.6 },
  ...over,
})

export const glow = (over: Partial<EmitterInput> = {}): EmitterInput => ({
  name: 'glow',
  shape: { type: 'point', offset: [0, 0.45, 0] },
  rate: 3,
  max: 8,
  lifetime: [0.8, 1.1],
  speed: 0,
  size: [1.2, 1.4],
  rotation: 0,
  color: '#ff8a35',
  opacity: [0, 0.16, 0.16, 0],
  brightness: 2,
  render: { shape: 'glow', blend: 'add', soft: 0.6 },
  ...over,
})
