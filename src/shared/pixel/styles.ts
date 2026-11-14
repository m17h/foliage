/**
 * Styles: the decisions that make every piece of a game look drawn by one
 * artist (palette and ramps, outline rule, light direction, shading,
 * dithering, sizes, view). A document created with a style takes its
 * palette, light and export scale, and keeps the style's rules in its notes
 * so whoever draws next (user or agent) follows them.
 *
 * Built-in styles are below; a project can keep its own as
 * `<name>.pixelstyle.json` (same fields; `palette` may also be a document
 * path or a list of colors).
 */
import { z } from 'zod'

export const PIXEL_STYLE_SUFFIX = '.pixelstyle.json'

export const PixelStyleSchema = z.object({
  name: z.string().min(1).max(60),
  description: z.string().max(400).default(''),
  /** Built-in palette name, a document path whose palette is shared, or colors. */
  palette: z.union([z.string().min(1).max(400), z.array(z.object({ name: z.string().min(1).max(60), color: z.string().min(4).max(9) })).min(1).max(255)]),
  outline: z.enum(['auto', 'selective', 'dark', 'none']).default('auto'),
  light: z.tuple([z.number(), z.number()]).default([-1, -1]),
  shading: z.object({ strength: z.number().min(0).max(4).default(1.2), dither: z.boolean().default(false) }).default({ strength: 1.2, dither: false }),
  dithering: z.enum(['none', 'sparse', 'allowed']).default('none'),
  view: z.enum(['side', 'topdown', 'isometric']).default('side'),
  sizes: z.object({ character: z.tuple([z.number().int(), z.number().int()]), item: z.number().int(), tile: z.tuple([z.number().int(), z.number().int()]) }),
  pixelsPerUnit: z.number().positive().default(16),
  rules: z.array(z.string().max(200)).max(12).default([]),
})
export type PixelStyle = z.infer<typeof PixelStyleSchema>

export const BUILTIN_STYLES: readonly PixelStyle[] = [
  {
    name: 'bright-platformer',
    description: 'Bright 16-bit platformer: saturated, friendly, colored outlines, clear shapes.',
    palette: 'meadow', outline: 'auto', light: [-1, -1], shading: { strength: 1.2, dither: false }, dithering: 'none', view: 'side',
    sizes: { character: [24, 32], item: 16, tile: [16, 16] }, pixelsPerUnit: 16,
    rules: ['Outline every sprite with the darkest color of its own ramp (outline auto).', 'Base tone covers most of a form; one shadow band away from the light; small highlights.', 'No dithering on characters; 2-3 steps per ramp on small sprites.'],
  },
  {
    name: 'old-school-rpg',
    description: 'Muted old-school top-down RPG: earthy colors, soft dark-brown lines, 3/4 view.',
    palette: 'parchment', outline: 'dark', light: [-0.5, -1], shading: { strength: 1, dither: false }, dithering: 'sparse', view: 'topdown',
    sizes: { character: [16, 24], item: 16, tile: [16, 16] }, pixelsPerUnit: 16,
    rules: ['Seen from above and slightly in front: tops of things are lit, front faces one step darker.', 'Characters face down, left, right and up; 3-4 walk frames per direction.', 'Sparse dithering only on large ground tiles.'],
  },
  {
    name: 'modern-indie',
    description: 'Crisp modern indie: deep navy base, punchy accents, selective outlines, clean light.',
    palette: 'neon', outline: 'selective', light: [-1, -1], shading: { strength: 1.4, dither: false }, dithering: 'none', view: 'side',
    sizes: { character: [32, 40], item: 16, tile: [16, 16] }, pixelsPerUnit: 16,
    rules: ['Selective outline: softer on the lit side.', 'Strong rim light on the side facing the light.', 'Few colors per sprite, high contrast between neighbours.'],
  },
  {
    name: 'moody-limited',
    description: 'Moody limited palette: dusk purples, one warm accent, shapes carried by value.',
    palette: 'ember', outline: 'none', light: [1, -1], shading: { strength: 1.5, dither: true }, dithering: 'allowed', view: 'side',
    sizes: { character: [24, 32], item: 16, tile: [16, 16] }, pixelsPerUnit: 16,
    rules: ['No outlines: silhouettes read by value against the background.', 'The warm accent only for light sources and what matters.', 'Dithered transitions are part of the look.'],
  },
  {
    name: 'iso-citybuilder',
    description: 'Clean isometric city-builder: 2:1 lines, three face tones per material, bright roofs.',
    palette: 'citybuilder', outline: 'dark', light: [-1, -1], shading: { strength: 1, dither: false }, dithering: 'none', view: 'isometric',
    sizes: { character: [12, 20], item: 12, tile: [32, 16] }, pixelsPerUnit: 32,
    rules: ['2:1 isometric lines (isoBox, isoTile in scripts).', 'Top face lightest, left face base, right face darkest, for every material.', 'Diamond tiles 32x16; buildings stand on whole tiles.'],
  },
  {
    name: 'handheld',
    description: 'Four-tone handheld green: everything in four values, strong silhouettes.',
    palette: 'moss', outline: 'dark', light: [-1, -1], shading: { strength: 1, dither: true }, dithering: 'allowed', view: 'side',
    sizes: { character: [16, 16], item: 8, tile: [8, 8] }, pixelsPerUnit: 8,
    rules: ['Four values only: darkest for outlines and shadow, lightest for highlights and background.', 'Checker dithering stands in for in-between tones.'],
  },
]

export function builtinStyle(name: string): PixelStyle | undefined {
  return BUILTIN_STYLES.find((s) => s.name === name.trim().toLowerCase())
}

/** The style as notes kept in a document. */
export function styleNotes(style: PixelStyle): string {
  return [`Style "${style.name}": ${style.description}`, `View ${style.view}; outline ${style.outline}; light from [${style.light.join(', ')}]; shading strength ${style.shading.strength}${style.shading.dither ? ' with dithered bands' : ''}; dithering ${style.dithering}.`,
    `Sizes: characters ${style.sizes.character.join('x')}, items ${style.sizes.item}, tiles ${style.sizes.tile.join('x')}.`, ...style.rules.map((r) => `- ${r}`)].join('\n')
}

export function parsePixelStyle(text: string): { ok: true; style: PixelStyle } | { ok: false; error: string } {
  try {
    const parsed = PixelStyleSchema.safeParse(JSON.parse(text))
    return parsed.success ? { ok: true, style: parsed.data } : { ok: false, error: parsed.error.issues.slice(0, 4).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` }
  }
}
