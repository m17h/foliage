/**
 * Looks for bakes: the pixel core's styles (built-in or a project
 * `*.pixelstyle.json`) turned into what the bake needs: ramps of colors and
 * an outline color. "model" means no style: the model's own colors.
 */
import { buildPaletteModel } from '../pixel/palette-model'
import { builtinPalette } from '../pixel/palettes'
import { parseHex, type Rgba } from '../pixel/color'
import { BUILTIN_STYLES, builtinStyle, type PixelStyle } from '../pixel/styles'
import type { StylePalette } from './palette'

export const MODEL_LOOK = 'model'

export interface LookOption {
  /** Value for the recipe's `style`. */
  id: string
  label: string
  description: string
}

const LABELS: Record<string, string> = {
  'bright-platformer': 'Bright platformer',
  'old-school-rpg': 'Old-school RPG',
  'modern-indie': 'Modern indie',
  'moody-limited': 'Moody, limited',
  'iso-citybuilder': 'Isometric city',
  handheld: 'Handheld (4 tones)',
}

/** The looks offered everywhere: the model's own colors, then the built-in styles. */
export function builtinLooks(): LookOption[] {
  return [
    { id: MODEL_LOOK, label: 'Model colors', description: 'The model’s own colors, shaded in clean ramps.' },
    ...BUILTIN_STYLES.map((s) => ({ id: s.name, label: LABELS[s.name] ?? s.name, description: s.description })),
  ]
}

export function isModelLook(style: string): boolean {
  return !style || style === MODEL_LOOK
}

/** A built-in style by name (project styles are read by the caller). */
export function builtinLook(name: string): PixelStyle | null {
  return isModelLook(name) ? null : (builtinStyle(name) ?? null)
}

/** Colors of a palette given as a document (resolved by the caller). */
export interface DocPalette {
  colors: Rgba[]
  ramps: number[][]
}

/**
 * The style's palette as ramps. A built-in palette name uses its ramps; a
 * list of colors (or a document's palette without ramps) is grouped into
 * ramps by hue and lightness (pixel core palette model).
 */
export function stylePalette(style: PixelStyle, doc?: DocPalette | null): StylePalette | null {
  const palette = style.palette
  if (typeof palette === 'string') {
    const builtin = builtinPalette(palette)
    if (builtin) {
      const colors = builtin.colors.map((c) => parseHex(c.color))
      const ramps = builtin.ramps.map((r) => r.colors.map((v) => colors[v - 1]!))
      const outline = builtin.colors.find((c) => c.name === 'outline')
      return { ramps: ramps.filter((r) => r.length), outline: outline ? parseHex(outline.color) : null }
    }
    if (!doc) return null
    return fromColors(doc.colors, doc.ramps)
  }
  return fromColors(palette.map((p) => parseHex(p.color)), [])
}

function fromColors(colors: Rgba[], ramps: number[][]): StylePalette {
  const model = buildPaletteModel(colors, ramps.map((r) => ({ colors: r })))
  const out = model.ramps.map((r) => r.map((v) => colors[v - 1]!)).filter((r) => r.length)
  // The darkest color of the palette outlines, when it is clearly dark.
  const darkest = model.darkest ? colors[model.darkest - 1]! : null
  return { ramps: out, outline: darkest && model.light[model.darkest]! < 0.3 ? darkest : null }
}
