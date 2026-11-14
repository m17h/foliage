/**
 * Layered materials: a material can carry up to four layers on top of its
 * base, each one a material of its own (a built-in, a `*.material.json` or an
 * image) plus *where it shows*:
 *
 *   {
 *     "format": "foliage.material", "version": 1,
 *     "base": "stone",
 *     "layers": [
 *       { "name": "Moss", "material": "builtin:moss", "where": ["top", "crevices"], "amount": 0.6 },
 *       { "name": "Puddles", "wetness": 1, "where": [{ "on": "patches", "size": 3 }], "amount": 0.4 }
 *     ]
 *   }
 *
 * `where` lists rules that must all agree (they multiply): on upward faces,
 * underneath, by slope, by height in the world, in crevices, along edges, in
 * patches of noise, or where the object was painted. No rules: everywhere.
 * `amount` is how much of the allowed area the layer covers. Layers settle
 * into the low parts of what is under them first (height-aware blending:
 * moss fills the cracks between stones before it covers their tops), with
 * `depth` saying how much, `blend` how soft their edge is and `breakup` how
 * ragged. A layer with `wetness` and no material makes the surface below wet
 * (darker and shiny: puddles pool in low spots).
 *
 * Pure: shared by the editor, the game, the agent's reference and tests.
 */
import { z } from 'zod'

export const MAX_SURFACE_LAYERS = 4
/** Paint mask channels per object (red, green, blue, alpha of one image). */
export const PAINT_CHANNELS = 4

export const SURFACE_RULE_KINDS = ['top', 'bottom', 'slope', 'height', 'crevices', 'edges', 'patches', 'painted'] as const
export type SurfaceRuleKind = (typeof SURFACE_RULE_KINDS)[number]

const not = z.boolean().optional().describe('Invert: everywhere except here')

/** One condition of where a layer shows (0..1 suitability, multiplied with the others). Missing fields take their defaults. */
export const SurfaceRuleObjectSchema = z.discriminatedUnion('on', [
  z.object({ on: z.literal('top'), not }).describe('Faces turned up: snow, moss, dust, sand drifts'),
  z.object({ on: z.literal('bottom'), not }).describe('Faces turned down: damp undersides, soot'),
  z.object({
    on: z.literal('slope'),
    min: z.number().min(0).max(180).optional().describe('Degrees from flat (default 0)'),
    max: z.number().min(0).max(180).optional().describe('Default 90'),
    not,
  }).describe('Between two slopes in degrees (0 flat, 90 vertical)'),
  z.object({
    on: z.literal('height'),
    above: z.number().min(-100000).max(100000).optional().describe('World height in meters it starts at'),
    below: z.number().min(-100000).max(100000).optional().describe('World height in meters it ends at'),
    fade: z.number().min(0).max(1000).optional().describe('Meters over which it fades in and out (default 0.5)'),
    not,
  }).describe('By height in the world: waterlines, dirt splashed near the ground, snow caps'),
  z.object({ on: z.literal('crevices'), not }).describe('In cracks, gaps and hollows: dirt, moss, water'),
  z.object({ on: z.literal('edges'), not }).describe('Along edges and high spots: wear, chipped paint, dust-free rims'),
  z.object({
    on: z.literal('patches'),
    size: z.number().min(0.05).max(1000).optional().describe('Meters across a patch (default 2)'),
    seed: z.number().int().min(0).max(9999).optional(),
    not,
  }).describe('Irregular patches of noise: breaks up anything'),
  z.object({
    on: z.literal('painted'),
    channel: z.number().int().min(0).max(PAINT_CHANNELS - 1).optional().describe('Which of the object\'s four paint masks (default 0)'),
    not,
  }).describe('Where the object was painted with the brush'),
])
type RuleObject = z.infer<typeof SurfaceRuleObjectSchema>

/** A rule, or just its kind ("top" means { "on": "top" } with defaults). */
export const SurfaceRuleSchema = z.union([z.enum(SURFACE_RULE_KINDS), SurfaceRuleObjectSchema])
export type SurfaceRuleInput = z.infer<typeof SurfaceRuleSchema>

/** A rule with every value decided. */
export type SurfaceRule =
  | { on: 'top' | 'bottom' | 'crevices' | 'edges'; not: boolean }
  | { on: 'slope'; min: number; max: number; not: boolean }
  | { on: 'height'; above: number | undefined; below: number | undefined; fade: number; not: boolean }
  | { on: 'patches'; size: number; seed: number; not: boolean }
  | { on: 'painted'; channel: number; not: boolean }

/** Fills a rule's defaults. */
export function normalizeRule(input: SurfaceRuleInput): SurfaceRule {
  const rule: RuleObject = typeof input === 'string' ? ({ on: input } as RuleObject) : input
  const inv = rule.not ?? false
  switch (rule.on) {
    case 'slope':
      return { on: 'slope', min: rule.min ?? 0, max: rule.max ?? 90, not: inv }
    case 'height':
      return { on: 'height', above: rule.above, below: rule.below, fade: rule.fade ?? 0.5, not: inv }
    case 'patches':
      return { on: 'patches', size: rule.size ?? 2, seed: rule.seed ?? 1, not: inv }
    case 'painted':
      return { on: 'painted', channel: rule.channel ?? 0, not: inv }
    default:
      return { on: rule.on, not: inv }
  }
}

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')

export const SurfaceLayerSchema = z.object({
  /** Stable id of the layer within its material (sliders and the AI address a layer by it, whatever its position). */
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'Lowercase letters, digits and dashes').max(40).optional(),
  /** Shown in the layers list. */
  name: z.string().max(60).optional(),
  /** What the layer is made of: "builtin:<name>", a `*.material.json` (its base, not its own layers) or an image. Omitted with `wetness`: water only. */
  material: z.string().min(1).max(500).optional(),
  /** Tint multiplied with the layer's colors. */
  color: HexColor.optional(),
  /** Where it shows; every rule must agree. Omitted or empty: everywhere. */
  where: z.array(SurfaceRuleSchema).max(4).optional(),
  /** How much of the allowed area it covers, 0..1. */
  amount: z.number().min(0).max(1).optional(),
  /** Softness of its edge: 0 crisp, 1 very soft. */
  blend: z.number().min(0).max(1).optional(),
  /** How much it settles into the low parts of the surface below first (instead of fading evenly). */
  depth: z.number().min(0).max(1).optional(),
  /** Ragged, noisy edge: 0 smooth, 1 very broken. */
  breakup: z.number().min(0).max(1).optional(),
  /** Makes what is under it wet: darker, shiny and flat where it gathers (puddles). */
  wetness: z.number().min(0).max(1).optional(),
  /** Meters covered by one repeat of the layer's images (default: its material's). */
  tileSize: z.tuple([z.number().positive().max(10000), z.number().positive().max(10000)]).optional(),
  /** Hidden layers are kept but not drawn. */
  hidden: z.boolean().optional(),
})
export type SurfaceLayer = z.infer<typeof SurfaceLayerSchema>
export type SurfaceLayerInput = z.input<typeof SurfaceLayerSchema>

/** A layer with every value decided (rules normalized). */
export interface ResolvedLayer {
  name: string
  material: string | null
  color: string
  where: SurfaceRule[]
  amount: number
  blend: number
  depth: number
  breakup: number
  wetness: number
  tileSize: [number, number] | null
}

export const LAYER_DEFAULTS = { amount: 0.5, blend: 0.3, depth: 0.6, breakup: 0.35, wetness: 0 } as const

/** A layer id from a name, unique among `taken` ("moss", "moss-2"...). */
export function layerId(name: string, taken: Iterable<string | undefined>): string {
  const used = new Set([...taken].filter(Boolean))
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'layer'
  let id = base
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`
  return id
}

/** Finds a layer by its id (or, for files without ids, by position). */
export function findLayer(layers: readonly SurfaceLayer[] | undefined, key: string | number): SurfaceLayer | undefined {
  if (!layers) return undefined
  return typeof key === 'number' ? layers[key] : layers.find((l) => l.id === key)
}

/** Decided values of a layer; hidden layers and layers with nothing to draw give null. */
export function resolveLayer(layer: SurfaceLayer): ResolvedLayer | null {
  if (layer.hidden) return null
  const wetness = layer.wetness ?? 0
  if (!layer.material && wetness <= 0) return null
  return {
    name: layer.name ?? '',
    material: layer.material ?? null,
    color: layer.color ?? '#ffffff',
    where: (layer.where ?? []).map(normalizeRule),
    amount: layer.amount ?? LAYER_DEFAULTS.amount,
    blend: layer.blend ?? LAYER_DEFAULTS.blend,
    depth: layer.depth ?? LAYER_DEFAULTS.depth,
    breakup: layer.breakup ?? LAYER_DEFAULTS.breakup,
    wetness,
    tileSize: layer.tileSize ?? null,
  }
}

/** The layers that are drawn, in order (bottom first), at most MAX_SURFACE_LAYERS. */
export function drawnLayers(layers: readonly SurfaceLayer[] | undefined): ResolvedLayer[] {
  const out: ResolvedLayer[] = []
  for (const layer of layers ?? []) {
    const resolved = resolveLayer(layer)
    if (resolved) out.push(resolved)
    if (out.length >= MAX_SURFACE_LAYERS) break
  }
  return out
}

// --- plain words ------------------------------------------------------------------------------

export const RULE_LABELS: Record<SurfaceRuleKind, string> = {
  top: 'On top',
  bottom: 'Underneath',
  slope: 'On slopes',
  height: 'By height',
  crevices: 'In crevices',
  edges: 'On edges',
  patches: 'In patches',
  painted: 'Painted',
}

export const RULE_HINTS: Record<SurfaceRuleKind, string> = {
  top: 'Faces turned up, like snow or moss',
  bottom: 'Faces turned down',
  slope: 'Between two slopes',
  height: 'Above or below a height in the world',
  crevices: 'In cracks, gaps and hollows',
  edges: 'Along edges and high spots, like wear',
  patches: 'Irregular patches',
  painted: 'Where you paint it with the brush',
}

function ruleWords(rule: SurfaceRule): string {
  const base = RULE_LABELS[rule.on]
  let text = base
  if (rule.on === 'slope') text = rule.min <= 0 ? `Up to ${Math.round(rule.max)}°` : rule.max >= 90 ? `Steeper than ${Math.round(rule.min)}°` : `${Math.round(rule.min)}–${Math.round(rule.max)}°`
  else if (rule.on === 'height') {
    if (rule.above !== undefined && rule.below !== undefined) text = `${fmt(rule.above)}–${fmt(rule.below)} m high`
    else if (rule.above !== undefined) text = `Above ${fmt(rule.above)} m`
    else if (rule.below !== undefined) text = `Below ${fmt(rule.below)} m`
  }
  return rule.not ? `Not ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text
}

function fmt(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

/** "On top, in crevices": where a layer shows, in plain words. */
export function describeWhere(where: readonly unknown[] | undefined): string {
  const rules = (where ?? []).map((r) => SurfaceRuleSchema.safeParse(r)).filter((r) => r.success).map((r) => normalizeRule(r.data))
  if (!rules.length) return 'Everywhere'
  const words = rules.map(ruleWords)
  return [words[0]!, ...words.slice(1).map((w) => w.charAt(0).toLowerCase() + w.slice(1))].join(', ')
}

/** Rule kinds that need something from the object (mesh shape data or a paint mask). */
export function layersNeed(layers: readonly SurfaceLayer[] | undefined): { shape: boolean; paint: number[] } {
  let shape = false
  const paint = new Set<number>()
  for (const layer of drawnLayers(layers)) {
    for (const rule of layer.where) {
      if (rule.on === 'crevices' || rule.on === 'edges') shape = true
      if (rule.on === 'painted') paint.add(rule.channel)
    }
  }
  return { shape, paint: [...paint].sort() }
}

// --- evaluation (the same math as the shader, for tests and CPU bakes) -----------------------

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a || 1e-6))
  return t * t * (3 - 2 * t)
}

/** What a point of a surface offers the rules. */
export interface SurfacePoint {
  /** World normal's Y (1 up, -1 down). */
  normalY: number
  /** World height in meters. */
  y: number
  /** 0..1: how much the point is in a crack or hollow (texture and shape combined). */
  cavity: number
  /** 0..1: how much the point is on an edge or high spot. */
  edge: number
  /** 0..1 noise at the point for a patches rule (by its size and seed). */
  patch(size: number, seed: number): number
  /** 0..1 painted amount of a channel. */
  paint(channel: number): number
}

/** Suitability (0..1) of one rule at a point. */
export function ruleValue(rule: SurfaceRule, p: SurfacePoint): number {
  let v: number
  switch (rule.on) {
    case 'top':
      v = smoothstep(0.15, 0.85, p.normalY)
      break
    case 'bottom':
      v = smoothstep(0.15, 0.85, -p.normalY)
      break
    case 'slope': {
      const angle = (Math.acos(Math.max(-1, Math.min(1, p.normalY))) * 180) / Math.PI
      v = smoothstep(rule.min - 4, rule.min + 4, angle) * (1 - smoothstep(rule.max - 4, rule.max + 4, angle))
      if (rule.min <= 0) v = 1 - smoothstep(rule.max - 4, rule.max + 4, angle)
      break
    }
    case 'height': {
      const f = Math.max(rule.fade, 1e-3)
      const above = rule.above === undefined ? 1 : smoothstep(rule.above - f, rule.above + f, p.y)
      const below = rule.below === undefined ? 1 : 1 - smoothstep(rule.below - f, rule.below + f, p.y)
      v = above * below
      break
    }
    case 'crevices':
      v = clamp01(p.cavity)
      break
    case 'edges':
      v = clamp01(p.edge)
      break
    case 'patches':
      // Noise is contrasted first so patches come out as clear patches (the shader does the same).
      v = smoothstep(0.4, 0.6, 0.5 + (p.patch(rule.size, rule.seed) - 0.5) * 2.2)
      break
    case 'painted':
      v = clamp01(p.paint(rule.channel))
      break
  }
  return rule.not ? 1 - v : v
}

/** Where a layer is allowed at a point: every rule multiplied (1 with none). */
export function layerSuitability(layer: ResolvedLayer, p: SurfacePoint): number {
  let s = 1
  for (const rule of layer.where) s *= ruleValue(rule, p)
  return s
}

/**
 * How much a layer covers a point (0..1), height-aware: `suitability` times
 * its amount, pushed toward where the layer's own texture stands higher
 * than the surface below (`layerHeight`, `belowHeight` 0..1), so layers
 * settle into low parts first. `noise` (0..1) roughens the edge.
 */
export function layerCoverage(layer: ResolvedLayer, suitability: number, layerHeight: number, belowHeight: number, noise = 0.5): number {
  // Wet layers have no texture of their own: water is the lowest thing, so it gathers where the surface is low.
  const own = layer.material ? layerHeight : 0.5
  const v = suitability * layer.amount
  if (v <= 0) return 0
  if (v >= 1 && layer.depth <= 0) return 1
  const soft = 0.04 + layer.blend * 0.5
  const shifted = v - 0.5 + (own - belowHeight) * layer.depth * 0.6 + (noise - 0.5) * layer.breakup * 0.5
  // Full amount covers everything allowed; none covers nothing.
  const t = clamp01(shifted / soft + 0.5)
  return v >= 0.999 ? Math.max(t, smoothstep(0.9, 1, v)) : t * smoothstep(0, 0.08, v)
}
