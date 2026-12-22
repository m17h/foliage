/**
 * Pixel-art bakes of 3D models: the recipe file (`<name>.bake.json`).
 *
 * A recipe says how one model becomes sprite sheets: which animations, from
 * which view and in how many directions, at what size, in what look (palette,
 * outline, shading). Its outputs sit next to it and are ordinary sprite
 * sheets the rest of the engine already understands:
 *
 *   hero-side.bake.json      the recipe (this format)
 *   hero-side.png            every frame of every animation and direction
 *   hero-side.normal.png     the matching normal map (for lit sprites)
 *   hero-side.sprite.json    frames, animations ("Walk@down-left"), directions
 *
 * When the model, the recipe or the style it uses changes, the editor bakes
 * again in the background and replaces exactly those three files. Per-frame
 * touch-ups (`fixes`) are kept in the recipe and reapplied as long as that
 * frame's pose is unchanged.
 *
 * Every field but `model` has a default chosen from the model and the
 * project, so `{ "model": "hero.glb" }` is a complete recipe.
 */
import { z } from 'zod'
import { formatField } from '../naming'

export const BAKE_FILE_SUFFIX = '.bake.json'
export const BAKE_FORMAT = 'foliage.bake'
export const BAKE_VERSION = 1

export const BAKE_VIEWS = ['side', 'topdown', 'isometric', 'overhead'] as const
export type BakeViewName = (typeof BAKE_VIEWS)[number]

export const BAKE_OUTLINES = ['auto', 'selective', 'dark', 'none'] as const
export type BakeOutline = (typeof BAKE_OUTLINES)[number]

export const BAKE_SHADING = ['flat', 'hard', 'medium', 'soft'] as const
export type BakeShading = (typeof BAKE_SHADING)[number]

export const BAKE_DETAIL = ['low', 'medium', 'high'] as const
export type BakeDetail = (typeof BAKE_DETAIL)[number]

export const BAKE_MOTION = ['snappy', 'normal', 'smooth'] as const
export type BakeMotion = (typeof BAKE_MOTION)[number]

export const BAKE_LIGHTS = ['top-left', 'top-right', 'front', 'top', 'left', 'right'] as const
export type BakeLightName = (typeof BAKE_LIGHTS)[number]

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a color like "#3a7bd5"')

export const BakeClipSchema = z.strictObject({
  /** Animation of the model (as the model names it). */
  clip: z.string().min(1).max(80),
  /** Name in the sprite sheet; default the clip's own name (so code plays the same name on the model and the sprite). */
  name: z.string().min(1).max(50).optional(),
  /** Number of distinct drawings; default chosen from the motion (key poses). */
  frames: z.number().int().min(1).max(48).optional(),
  /** Plays in a loop; default: idle, walk, run and similar loop, jumps and attacks play once. */
  loop: z.boolean().optional(),
})
export type BakeClip = z.infer<typeof BakeClipSchema>

/** One painted correction on one frame, kept while that frame's pose is unchanged. */
export const BakeFixSchema = z.strictObject({
  /** Sprite sheet animation name (the clip's `name`). */
  animation: z.string().min(1).max(50),
  /** Direction name ("" for one-facing art). */
  direction: z.string().max(40).default(''),
  /** Frame number within the animation's drawings (0-based). */
  frame: z.number().int().min(0).max(255),
  /** Fingerprint of the pose the fix was painted on (from the bake); the fix applies only while it matches. */
  pose: z.string().min(1).max(40),
  /** Pixels: [x, y, color] in frame coordinates; "" erases. */
  pixels: z.array(z.tuple([z.number().int().min(0).max(1023), z.number().int().min(0).max(1023), z.union([Hex, z.literal('')])])).max(65_536),
})
export type BakeFix = z.infer<typeof BakeFixSchema>

/** Color decisions for one color of the model: by its hex ("#2fa7a0") or by material name ("material:Steel"). */
export const BakeColorSchema = z.strictObject({
  /** Use this color instead (the ramp is built around it). */
  becomes: Hex.optional(),
  /** Exact ramp, darkest first (the outline step, shadows, base, highlight). Overrides `becomes`. */
  ramp: z.array(Hex).min(2).max(8).optional(),
  /** Glows: ignores light and shadow. */
  emissive: z.boolean().optional(),
})
export type BakeColor = z.infer<typeof BakeColorSchema>

export const BakeRecipeSchema = z.strictObject({
  format: formatField(BAKE_FORMAT),
  version: z.literal(BAKE_VERSION).default(BAKE_VERSION),
  /** The model, relative to this file's folder (or project-relative when it starts with "/"). */
  model: z.string().min(1).max(400),
  /** Animations to bake; omitted: every animation of the model (none: the rest pose as one picture). */
  clips: z.array(BakeClipSchema).max(200).optional(),
  /** Camera: side (platformers), topdown (3/4 RPG), isometric (2:1), overhead (straight down). */
  view: z.enum(BAKE_VIEWS).optional(),
  /** Facing directions: 1 (side view: one facing, the engine flips it), 4 or 8. */
  directions: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8)]).optional(),
  /** Show some directions as mirror images of others: auto (only when the model is symmetric), always, never. */
  mirror: z.enum(['auto', 'always', 'never']).default('auto'),
  /** Turn the model before baking (degrees, around the vertical axis); props and buildings use it to pick their best side. */
  turn: z.number().min(-360).max(360).default(0),
  /** Height of the model in sprite pixels. */
  height: z.number().int().min(8).max(256).optional(),
  /** Sprite pixels per world unit (meter) in the game, matching the project's other art. */
  pixelsPerUnit: z.number().positive().max(1024).optional(),
  /** A built-in pixel style name or a project `*.pixelstyle.json`: palette and outline rule; "model" keeps the model's own colors. */
  style: z.string().min(1).max(400).default('model'),
  outline: z.enum(BAKE_OUTLINES).optional(),
  /** Lines where parts overlap (an arm in front of the body). */
  innerLines: z.boolean().default(true),
  /** Light and shadow: flat (none), hard (2 tones), medium (3), soft (4). */
  shading: z.enum(BAKE_SHADING).default('medium'),
  /** Where the light comes from, as seen on screen, or a direction [x right, y up, z toward the viewer]. */
  light: z.union([z.enum(BAKE_LIGHTS), z.tuple([z.number(), z.number(), z.number()])]).default('top-left'),
  /** Small bright pixels on edges facing the light. */
  highlights: z.boolean().default(true),
  /** How many separate colors (and creases) survive: low, medium, high. */
  detail: z.enum(BAKE_DETAIL).default('medium'),
  /** Bigger head and hands so they read at small sizes (scales those bones in the bake only); default on for characters up to 36 px. */
  chunky: z.boolean().optional(),
  /** Eye marks placed from the head's orientation (both eyes from the front, one in profile, none from behind). */
  eyes: z.enum(['auto', 'none']).default('auto'),
  /** Color of the eye marks (default: the darkest line tone). */
  eyeColor: Hex.optional(),
  /** How much shading follows the form (a lit side and a shadow side) instead of each flat face, 0..1; default by detail. */
  form: z.number().min(0).max(1).optional(),
  /** Arcs behind fast weapon swings. */
  smears: z.boolean().default(true),
  /** Frames per motion: snappy (fewer, held longer), normal, smooth. */
  motion: z.enum(BAKE_MOTION).default('normal'),
  /** Per-color overrides, keyed by the model's color ("#2fa7a0") or "material:<name>". */
  colors: z.record(z.string().min(1).max(80), BakeColorSchema).default({}),
  /** Parts (bones or meshes) that must stay visible however thin (blades, staffs, straps); default found automatically. */
  thin: z.array(z.string().min(1).max(80)).max(32).optional(),
  /** Painted corrections (see BakeFixSchema). */
  fixes: z.array(BakeFixSchema).max(512).default([]),
  /**
   * Gear baked as layers over the character (docs/design/2026-12-10-baked-gear.md): false for none, or
   * "slot=table/id" entries for only those. Left out: every item with a worn model that a slot that shows
   * takes (models with a skeleton).
   */
  gear: z.union([z.literal(false), z.array(z.string().min(3).max(200)).max(256)]).optional(),
  /** Extra pixels around each frame for gear reaching outside the character (written by the editor). */
  room: z.strictObject({ side: z.number().int().min(0).max(256), top: z.number().int().min(0).max(256), bottom: z.number().int().min(0).max(256) }).optional(),
  /**
   * The files this recipe writes, relative to its folder. Written by the
   * editor on the first bake; re-bakes replace exactly these and nothing else.
   */
  outputs: z
    .strictObject({ image: z.string().min(1).max(200), normalMap: z.string().min(1).max(200), sheet: z.string().min(1).max(200), gear: z.string().min(1).max(200).optional() })
    .optional(),
  /** Fingerprint of what the outputs were made from (written by the editor); a different one means bake again. */
  baked: z.string().max(80).optional(),
})
export type BakeRecipe = z.infer<typeof BakeRecipeSchema>
export type BakeRecipeInput = z.input<typeof BakeRecipeSchema>

export type BakeRecipeParseResult = { ok: true; recipe: BakeRecipe } | { ok: false; error: string }

/** Parse recipe text. Never throws. */
export function parseBakeRecipe(text: string): BakeRecipeParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` }
  }
  return validateBakeRecipe(raw)
}

export function validateBakeRecipe(raw: unknown): BakeRecipeParseResult {
  const parsed = BakeRecipeSchema.safeParse(raw)
  if (!parsed.success) {
    const error = parsed.error.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.length ? issue.path.join('.') : '(root)'}: ${issue.message}`)
      .join('\n')
    return { ok: false, error }
  }
  return { ok: true, recipe: parsed.data }
}

/**
 * Recipe text: fields in a fixed order, defaults left out so the file shows
 * only the decisions someone made (and stays short for the agent).
 */
export function serializeBakeRecipe(recipe: BakeRecipe): string {
  const r = BakeRecipeSchema.parse(recipe)
  const defaults = BakeRecipeSchema.parse({ model: r.model })
  const out: Record<string, unknown> = { format: BAKE_FORMAT, version: BAKE_VERSION }
  for (const key of Object.keys(BakeRecipeSchema.shape) as (keyof BakeRecipe)[]) {
    if (key === 'format' || key === 'version') continue
    const value = r[key]
    if (value === undefined) continue
    if (key !== 'model' && JSON.stringify(value) === JSON.stringify(defaults[key])) continue
    out[key] = value
  }
  return compactJson(out) + '\n'
}

/** Pretty JSON with short arrays of numbers/strings and fix pixels on one line. */
function compactJson(value: unknown, indent = ''): string {
  if (Array.isArray(value)) {
    if (value.every((v) => v === null || typeof v !== 'object' || (Array.isArray(v) && v.every((w) => typeof w !== 'object')))) {
      const flat = JSON.stringify(value)
      if (flat.length <= 100 || value.every((v) => Array.isArray(v))) return flat.replaceAll('],[', '], [').replaceAll(',"', ', "')
    }
    const inner = indent + '  '
    return `[\n${value.map((v) => inner + compactJson(v, inner)).join(',\n')}\n${indent}]`
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)
    if (!entries.length) return '{}'
    const flat = JSON.stringify(value)
    if (flat.length <= 72 && !entries.some(([, v]) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 2)) return flat.replaceAll('":', '": ').replaceAll(',"', ', "')
    const inner = indent + '  '
    return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${compactJson(v, inner)}`).join(',\n')}\n${indent}}`
  }
  return JSON.stringify(value)
}

export function isBakeRecipePath(path: string): boolean {
  return path.toLowerCase().endsWith(BAKE_FILE_SUFFIX)
}

// --- paths ------------------------------------------------------------------------------

const norm = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '')

export function dirOf(path: string): string {
  const p = norm(path)
  const i = p.lastIndexOf('/')
  return i < 0 ? '' : p.slice(0, i)
}

export function baseOf(path: string): string {
  const p = norm(path)
  return p.slice(p.lastIndexOf('/') + 1)
}

/** Project path of something given relative to the recipe's folder ("/x" is project-relative); null when it leaves the project. */
export function resolveFromRecipe(recipePath: string, relative: string): string | null {
  const rel = norm(relative)
  const parts = rel.startsWith('/') ? [] : dirOf(recipePath).split('/').filter(Boolean)
  for (const segment of rel.replace(/^\/+/, '').split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (!parts.length) return null
      parts.pop()
    } else parts.push(segment)
  }
  return parts.join('/')
}

/** Path of `target` relative to the recipe's folder. */
export function relativeToRecipe(recipePath: string, target: string): string {
  const from = dirOf(recipePath).split('/').filter(Boolean)
  const to = norm(target).split('/').filter(Boolean)
  let common = 0
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++
  return [...from.slice(common).map(() => '..'), ...to.slice(common)].join('/')
}

/** Recipe name without the suffix ("assets/hero-side.bake.json" -> "hero-side"). */
export function recipeName(recipePath: string): string {
  const base = baseOf(recipePath)
  return base.toLowerCase().endsWith(BAKE_FILE_SUFFIX) ? base.slice(0, -BAKE_FILE_SUFFIX.length) : base
}

/** The three files a recipe writes, project-relative: recorded ones, else `<name>.png`, `<name>.normal.png`, `<name>.sprite.json` beside it. */
export function bakeOutputPaths(recipePath: string, recipe: Pick<BakeRecipe, 'outputs'>): { image: string; normalMap: string; sheet: string } {
  const name = recipeName(recipePath)
  const o = recipe.outputs ?? { image: `${name}.png`, normalMap: `${name}.normal.png`, sheet: `${name}.sprite.json` }
  const at = (rel: string) => resolveFromRecipe(recipePath, rel) ?? `${dirOf(recipePath) ? dirOf(recipePath) + '/' : ''}${baseOf(rel)}`
  return { image: at(o.image), normalMap: at(o.normalMap), sheet: at(o.sheet) }
}

/**
 * Output names for a new recipe that collide with nothing in `taken`
 * (project paths): "hero-side.png", else "hero-side 2.png", ...
 */
export function freshOutputs(recipePath: string, taken: ReadonlySet<string>): { image: string; normalMap: string; sheet: string } {
  const name = recipeName(recipePath)
  const dir = dirOf(recipePath)
  const at = (file: string) => (dir ? `${dir}/${file}` : file)
  for (let n = 1; n < 1000; n++) {
    const stem = n === 1 ? name : `${name} ${n}`
    const files = { image: `${stem}.png`, normalMap: `${stem}.normal.png`, sheet: `${stem}.sprite.json` }
    if (!Object.values(files).some((f) => taken.has(at(f)))) return files
  }
  return { image: `${name}.png`, normalMap: `${name}.normal.png`, sheet: `${name}.sprite.json` }
}

/** A recipe path for a model and view that is not taken: "assets/hero-side.bake.json". */
export function recipePathFor(modelPath: string, view: BakeViewName, taken: ReadonlySet<string>): string {
  // A built-in model (builtin:hero) has no folder: its sheets go to assets/sprites.
  if (modelPath.startsWith('builtin:')) return recipePathFor(`assets/sprites/${modelPath.slice(8).split('?')[0]}.glb`, view, taken)
  const dir = dirOf(modelPath)
  const stem = baseOf(modelPath).replace(/\.(glb|gltf)$/i, '')
  const at = (file: string) => (dir ? `${dir}/${file}` : file)
  for (let n = 1; n < 1000; n++) {
    const path = at(`${stem}-${view}${n === 1 ? '' : ` ${n}`}${BAKE_FILE_SUFFIX}`)
    if (!taken.has(path)) return path
  }
  return at(`${stem}-${view}${BAKE_FILE_SUFFIX}`)
}

/**
 * The recipe that makes a file (`hero-topdown.png`, `.normal.png`, `.sprite.json`
 * next to `hero-topdown.bake.json`), or null. By name, as recipes write their
 * outputs unless a name was taken when the recipe was created.
 */
export function bakeRecipeFor(path: string, exists: (path: string) => boolean): string | null {
  const m = /^(.*?)(\.normal\.png|\.png|\.sprite\.json)$/i.exec(path)
  if (!m) return null
  const recipe = `${m[1]}${BAKE_FILE_SUFFIX}`
  return exists(recipe) ? recipe : null
}
