/**
 * The project's effect style (`effects/style.json`, format `foliage.effectstyle`):
 * what makes every effect of one game look made by one artist, and how many
 * particles its scenes may have.
 *
 *   {
 *     "format": "foliage.effectstyle", "version": 1,
 *     "palette": "meadow",        // a built-in palette, a project *.pixel.json /
 *                                 // *.pixelstyle.json, or hex colors
 *     "look": "chunky",           // soft: smooth motion; chunky: stepped 12 fps, fewer shades
 *     "pixelSize": 1,             // particles in pixel art: 1 as made, 2 twice as big
 *     "budget": 2000              // particles a scene's placed effects may reach together
 *   }
 *
 * Every field is optional. New effects take the style when they are made
 * ("Make my own", "Start from…", "Draw your own…", and Claude, who reads this
 * file and is told about it by view_effect); each effect file then keeps its
 * own values, so it stays editable by hand on its own. Nothing here changes
 * how an existing effect plays.
 */
import { z } from 'zod'
import { formatField } from '../naming'
import { readField, type EffectRaw, type FieldOp } from './edit'
import { paletteOps } from './picture'

export const EFFECT_STYLE_FORMAT = 'foliage.effectstyle'
export const EFFECT_STYLE_VERSION = 1
/** Where a project keeps its effect style. */
export const EFFECT_STYLE_PATH = 'effects/style.json'

export const EFFECT_LOOKS = ['soft', 'chunky'] as const
export type EffectLook = (typeof EFFECT_LOOKS)[number]

/** Particles a scene's placed effects may reach together when the style does not say (a few big effects, or many small ones). */
export const DEFAULT_PARTICLE_BUDGET = 2000
/** Stepped motion of the chunky look (classic hand-drawn effects). */
export const CHUNKY_FPS = 12
/** Shades per gradient of the chunky look in pixel art. */
export const CHUNKY_COLORS = 3

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')

export const EffectStyleSchema = z.strictObject({
  format: formatField(EFFECT_STYLE_FORMAT),
  version: z.literal(EFFECT_STYLE_VERSION).default(EFFECT_STYLE_VERSION),
  /** The palette effects use: a built-in palette name, a project *.pixel.json or *.pixelstyle.json, or hex colors. */
  palette: z.union([z.string().min(1).max(500), z.array(HexColor).min(2).max(64)]).optional(),
  /** `soft`: smooth motion and soft shading; `chunky`: stepped motion (12 fps) and fewer shades, like hand-drawn effects. */
  look: z.enum(EFFECT_LOOKS).default('soft'),
  /** Particle size in pixel art: 1 as made, 2 twice as big (chunkier effects). */
  pixelSize: z.number().min(0.25).max(4).default(1),
  /** Particles a scene's placed effects may reach together; the editor warns above it. */
  budget: z.number().int().min(50).max(100_000).default(DEFAULT_PARTICLE_BUDGET),
})
export type EffectStyle = z.infer<typeof EffectStyleSchema>

/** The style when a project has none (no palette, soft, as made). */
export function defaultEffectStyle(): EffectStyle {
  return EffectStyleSchema.parse({})
}

/** Reads a style file's text. Never throws: a broken file is the default style with why. */
export function parseEffectStyle(text: string | null): { style: EffectStyle; error: string | null } {
  if (text === null) return { style: defaultEffectStyle(), error: null }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { style: defaultEffectStyle(), error: `${EFFECT_STYLE_PATH} is not readable JSON (${(error as Error).message}).` }
  }
  const parsed = EffectStyleSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue?.path.length ? issue.path.join('.') : '(root)'
    const what = issue?.code === 'unrecognized_keys' ? `unknown field ${issue.keys.join(', ')}` : (issue?.message ?? 'not valid')
    return { style: defaultEffectStyle(), error: `${EFFECT_STYLE_PATH}: ${where}: ${what}.` }
  }
  return { style: parsed.data, error: null }
}

/** The file's JSON for a style: only what differs from the default is written. */
export function effectStyleJson(style: EffectStyle): Record<string, unknown> {
  const base = defaultEffectStyle()
  const out: Record<string, unknown> = { format: EFFECT_STYLE_FORMAT, version: EFFECT_STYLE_VERSION }
  if (style.palette !== undefined) out.palette = style.palette
  if (style.look !== base.look) out.look = style.look
  if (style.pixelSize !== base.pixelSize) out.pixelSize = style.pixelSize
  if (style.budget !== base.budget) out.budget = style.budget
  return out
}

/** A style with nothing set (no palette, soft, as made): new effects are left as they are. */
export function isPlainStyle(style: EffectStyle): boolean {
  return style.palette === undefined && style.look === 'soft' && style.pixelSize === 1
}

const paletteName = (spec: string | readonly string[]) => (typeof spec === 'string' ? spec.slice(spec.lastIndexOf('/') + 1).replace(/\.(pixel|pixelstyle)\.json$/i, '') : `${spec.length} colors`)

/** The style in a few plain words ("meadow palette, chunky, budget 2000"). */
export function effectStyleWords(style: EffectStyle): string {
  const parts: string[] = [style.palette !== undefined ? `${paletteName(style.palette)} palette` : 'no palette', style.look === 'chunky' ? `chunky (stepped ${CHUNKY_FPS} fps, ${CHUNKY_COLORS} shades in pixel art)` : 'soft']
  if (style.pixelSize !== 1) parts.push(`pixel art size ${style.pixelSize}x`)
  parts.push(`budget ${style.budget} particles a scene`)
  return parts.join(', ')
}

/**
 * The changes that put an effect in the project's style (a new effect: a copy
 * of a built-in, a start from one; and the `check` fix for one that is not):
 * its palette (every color moved to the nearest palette color: `colors` are
 * the palette's colors, read by the caller for a project file), and the look
 * and size of its pixel art where the effect does not say yet. Fields the
 * effect already sets for its pixel art stay.
 */
export function styleOps(raw: EffectRaw, style: EffectStyle, colors: readonly string[] | null): FieldOp[] {
  const ops: FieldOp[] = []
  if (style.palette !== undefined && colors?.length) ops.push(...paletteOps(raw, style.palette, colors))
  const unset = (path: string[]) => readField(raw, { emitter: null, path }) === undefined
  if (style.look === 'chunky') {
    if (unset(['pixel', 'fps'])) ops.push({ emitter: null, path: ['pixel', 'fps'], value: CHUNKY_FPS })
    if (unset(['pixel', 'colors'])) ops.push({ emitter: null, path: ['pixel', 'colors'], value: CHUNKY_COLORS })
  }
  if (style.pixelSize !== 1 && unset(['pixel', 'size'])) ops.push({ emitter: null, path: ['pixel', 'size'], value: style.pixelSize })
  return ops
}

/** Field changes as a `view_effect` `set` patch (effect fields nested, parts by name). */
export function opsToPatch(ops: readonly FieldOp[]): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  const parts = new Map<string, Record<string, unknown>>()
  const put = (into: Record<string, unknown>, path: readonly string[], value: unknown) => {
    let at = into
    for (let i = 0; i < path.length - 1; i++) {
      const key = path[i]!
      const next = at[key]
      if (!next || typeof next !== 'object' || Array.isArray(next)) at[key] = {}
      at = at[key] as Record<string, unknown>
    }
    at[path[path.length - 1]!] = value === undefined ? null : value
  }
  for (const op of ops) {
    if (op.emitter === null) put(patch, op.path, op.value)
    else {
      let part = parts.get(op.emitter)
      if (!part) parts.set(op.emitter, (part = { name: op.emitter }))
      put(part, op.path, op.value)
    }
  }
  if (parts.size) patch.emitters = [...parts.values()]
  return patch
}
