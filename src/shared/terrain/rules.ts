/**
 * Painting and scattering by rules: "steep slopes are rock, high ground is
 * snow, flat ground near the water is sand, pines on grass below the snow
 * line". Rules are evaluated per sample with soft edges (`blend`), later
 * rules covering earlier ones, so the result looks painted rather than
 * thresholded; the user then touches it up with brushes.
 */
import { z } from 'zod'
import { MAX_COVER_TYPES, MAX_LAYERS, type TerrainDoc } from './format'
import type { SampleRect, TerrainData } from './data'
import type { TerrainEdit } from './history'
import { noiseFor } from './brush'
import { clamp01, smoothstep } from './noise'

const range = z.tuple([z.number(), z.number()])

/** Where a rule applies. All given conditions must hold. */
export const RuleWhereSchema = z.object({
  /** Height range in meters (terrain-local). */
  height: range.optional().describe('[min, max] meters'),
  /** Slope range in degrees (0 flat .. 90 vertical). */
  slope: range.optional().describe('[min, max] degrees'),
  /** Height above the water level (meters), e.g. [-1, 2] for beaches. Needs water on. */
  aboveWater: range.optional().describe('[min, max] meters above the water level'),
  /** Only where these layers are painted (ids), at least half. */
  onLayers: z.array(z.string()).max(8).optional(),
  /** Patchy: 0 everywhere .. 1 only in scattered patches. */
  patches: z.number().min(0).max(1).optional(),
  /** Patch size in meters (default 40; forests ~150). */
  patchSize: z.number().min(5).max(2000).optional(),
  /** Instead of `patches`: where the patch noise (0..1) is within [min, max]; e.g. forests [0.55, 1], their edges [0.5, 0.58]. */
  patchRange: range.optional(),
  /** Hollowness in meters: positive in gullies and hollows, negative on ridges and bumps (e.g. [0.3, 100] gullies). */
  curvature: range.optional().describe('[min, max] meters, + gullies, - ridges'),
  /** Wobbles the height and water conditions by up to this many meters, for natural, uneven lines (snow lines, shores). */
  jitter: z.number().min(0).max(500).optional(),
  /** Soft edge width of the ranges, in their units (default 8% of the range, at least 1). */
  blend: z.number().min(0).max(1000).optional(),
})
export type RuleWhere = z.infer<typeof RuleWhereSchema>

export const PaintRuleSchema = RuleWhereSchema.extend({
  layer: z.string().min(1).describe('Layer id'),
  /** 0..1 how much of the layer at full match. */
  amount: z.number().min(0).max(1).optional(),
})
export type PaintRule = z.infer<typeof PaintRuleSchema>

export const ScatterRuleSchema = RuleWhereSchema.extend({
  type: z.string().min(1).describe('Scatter type id'),
  /** Objects: per 100 m². Cover: 0..1 density. */
  density: z.number().min(0).max(400),
})
export type ScatterRule = z.infer<typeof ScatterRuleSchema>

function soft(value: number, r: readonly [number, number] | undefined, blend: number | undefined): number {
  if (!r) return 1
  const [lo, hi] = r[0] <= r[1] ? r : [r[1], r[0]]
  const b = blend ?? Math.max(1, (hi - lo) * 0.08)
  if (b <= 0) return value >= lo && value <= hi ? 1 : 0
  return smoothstep(lo - b, lo + b, value) * (1 - smoothstep(hi - b, hi + b, value))
}

export interface RuleContext {
  data: TerrainData
  doc: TerrainDoc
  layerIndex: Map<string, number>
  slopes: Float32Array
  seed: number
  /** Patch noise per sample (0..1) by patch size, made on first use. */
  patchFields?: Map<number, Float32Array>
  /** Hollowness per sample (meters), made on first use. */
  curvatureField?: Float32Array
}

/** Slope (degrees) of every sample, computed once per evaluation. */
export function slopeField(data: TerrainData): Float32Array {
  const out = new Float32Array(data.count)
  const { n } = data
  const n3: [number, number, number] = [0, 1, 0]
  for (let iz = 0; iz < n; iz++) for (let ix = 0; ix < n; ix++) out[iz * n + ix] = (Math.acos(Math.min(1, data.sampleNormal(ix, iz, n3)[1])) * 180) / Math.PI
  return out
}

export function ruleContext(data: TerrainData, doc: TerrainDoc, seed = 1): RuleContext {
  return { data, doc, layerIndex: new Map(doc.layers.map((l, i) => [l.id, i])), slopes: slopeField(data), seed }
}

function patchValue(ctx: RuleContext, i: number, size = 40): number {
  ctx.patchFields ??= new Map()
  let field = ctx.patchFields.get(size)
  if (!field) {
    const { data } = ctx
    field = new Float32Array(data.count)
    const noise = noiseFor(ctx.seed + 101 + (size === 40 ? 0 : Math.round(size)))
    // Patches about `size` m across, whatever the resolution: sample the noise every few meters and interpolate.
    const step = Math.max(1, Math.round(Math.max(4, size / 10) / data.cell))
    const cols = Math.ceil((data.n - 1) / step) + 1
    const coarse = new Float32Array(cols * cols)
    for (let cz = 0; cz < cols; cz++) for (let cx = 0; cx < cols; cx++) coarse[cz * cols + cx] = noise.fbm(data.sampleX(Math.min(data.n - 1, cx * step)) / size, data.sampleZ(Math.min(data.n - 1, cz * step)) / size, 3) * 0.5 + 0.5
    for (let iz = 0; iz < data.n; iz++) {
      const gz = iz / step
      const z0 = Math.min(cols - 2, Math.floor(gz))
      const fz = Math.min(1, gz - z0)
      for (let ix = 0; ix < data.n; ix++) {
        const gx = ix / step
        const x0 = Math.min(cols - 2, Math.floor(gx))
        const fx = Math.min(1, gx - x0)
        const a = coarse[z0 * cols + x0]! + (coarse[z0 * cols + x0 + 1]! - coarse[z0 * cols + x0]!) * fx
        const b = coarse[(z0 + 1) * cols + x0]! + (coarse[(z0 + 1) * cols + x0 + 1]! - coarse[(z0 + 1) * cols + x0]!) * fx
        field[iz * data.n + ix] = a + (b - a) * fz
      }
    }
    ctx.patchFields.set(size, field)
  }
  return field[i]!
}

/** Hollowness (meters): the mean height around a sample (about 6 m away) minus its own; + gullies, - ridges. */
export function curvatureValue(ctx: RuleContext, i: number): number {
  if (!ctx.curvatureField) {
    const { data } = ctx
    const { n, heights } = data
    const k = Math.max(1, Math.round(6 / data.cell))
    const field = new Float32Array(data.count)
    for (let iz = 0; iz < n; iz++) {
      const zm = Math.max(0, iz - k) * n
      const zp = Math.min(n - 1, iz + k) * n
      const row = iz * n
      for (let ix = 0; ix < n; ix++) {
        const xm = Math.max(0, ix - k)
        const xp = Math.min(n - 1, ix + k)
        const around = heights[row + xm]! + heights[row + xp]! + heights[zm + ix]! + heights[zp + ix]! + heights[zm + xm]! + heights[zm + xp]! + heights[zp + xm]! + heights[zp + xp]!
        field[row + ix] = around / 8 - heights[row + ix]!
      }
    }
    ctx.curvatureField = field
  }
  return ctx.curvatureField[i]!
}

/** Smooth noise (-1..1) for wobbly lines, by world position. */
function jitterValue(ctx: RuleContext, ix: number, iz: number): number {
  const { data } = ctx
  return noiseFor(ctx.seed + 211).fbm(data.sampleX(ix) / 30, data.sampleZ(iz) / 30, 3)
}

/** How much a rule applies at sample (ix, iz), 0..1. */
export function ruleWeight(ctx: RuleContext, rule: RuleWhere, ix: number, iz: number): number {
  const { data, doc } = ctx
  const i = iz * data.n + ix
  const h = data.heights[i]! + (rule.jitter && (rule.height || rule.aboveWater) ? jitterValue(ctx, ix, iz) * rule.jitter : 0)
  let w = soft(h, rule.height, rule.blend) * soft(ctx.slopes[i]!, rule.slope, rule.blend)
  if (w <= 0) return 0
  if (rule.curvature) {
    w *= soft(curvatureValue(ctx, i), rule.curvature, 0.12)
    if (w <= 0) return 0
  }
  if (rule.aboveWater) {
    if (!doc.water.enabled) return 0
    w *= soft(h - doc.water.level, rule.aboveWater, rule.blend ?? 0.75)
  }
  if (rule.onLayers?.length) {
    let sum = 0
    for (const id of rule.onLayers) {
      const l = ctx.layerIndex.get(id)
      if (l !== undefined) sum += data.paint[l * data.count + i]! / 255
    }
    w *= smoothstep(0.3, 0.6, sum)
  }
  if (rule.patchRange) w *= soft(patchValue(ctx, i, rule.patchSize), rule.patchRange, 0.03)
  else if (rule.patches) {
    const v = patchValue(ctx, i, rule.patchSize)
    w *= smoothstep(rule.patches * 0.7, rule.patches * 0.7 + 0.25, v)
  }
  return clamp01(w)
}

/**
 * Paints by rules inside `rect` (default everything), weighted by `mask`
 * (0..1 per sample; e.g. a region). The first rule's layer is the base.
 */
export function paintByRules(data: TerrainData, doc: TerrainDoc, rules: readonly PaintRule[], edit: TerrainEdit | null, options: { rect?: SampleRect; mask?: (ix: number, iz: number) => number; seed?: number; context?: RuleContext } = {}): SampleRect {
  const rect = options.rect ?? { x0: 0, z0: 0, x1: data.n, z1: data.n }
  edit?.capture('p', rect)
  const ctx = options.context ?? ruleContext(data, doc, options.seed ?? 1)
  const layers = rules.map((r) => ctx.layerIndex.get(r.layer) ?? -1)
  for (const [i, l] of layers.entries()) if (l < 0) throw new Error(`Paint rule ${i + 1}: there is no layer "${rules[i]!.layer}" (layers: ${doc.layers.map((x) => x.id).join(', ') || 'none'}).`)
  const weights = new Float32Array(MAX_LAYERS)
  const { count, n, paint } = data
  for (let iz = rect.z0; iz < rect.z1; iz++) {
    for (let ix = rect.x0; ix < rect.x1; ix++) {
      const m = options.mask ? options.mask(ix, iz) : 1
      if (m <= 0) continue
      weights.fill(0)
      for (let r = 0; r < rules.length; r++) {
        const rule = rules[r]!
        const w = r === 0 && !hasConditions(rule) ? 1 : ruleWeight(ctx, rule, ix, iz) * (rule.amount ?? 1)
        if (w <= 0) continue
        // Later rules cover earlier ones by their weight.
        for (let l = 0; l < MAX_LAYERS; l++) weights[l]! *= 1 - w
        weights[layers[r]!]! += w
      }
      let sum = 0
      for (let l = 0; l < MAX_LAYERS; l++) sum += weights[l]!
      if (sum <= 0) continue
      const i = iz * n + ix
      let assigned = 0
      let top = 0
      for (let l = 0; l < MAX_LAYERS; l++) {
        const cur = paint[l * count + i]!
        const want = (weights[l]! / sum) * 255
        const v = Math.round(cur + (want - cur) * m)
        paint[l * count + i] = v
        assigned += v
        if (v > paint[top * count + i]!) top = l
      }
      paint[top * count + i] = Math.max(0, paint[top * count + i]! + 255 - assigned)
    }
  }
  data.touch('p', rect)
  return rect
}

function hasConditions(rule: RuleWhere): boolean {
  return !!(rule.height || rule.slope || rule.aboveWater || rule.onLayers?.length || rule.patches || rule.patchRange || rule.curvature)
}

/** Sets cover density by rules (cover types only). */
export function coverByRules(data: TerrainData, doc: TerrainDoc, rules: readonly ScatterRule[], edit: TerrainEdit | null, options: { rect?: SampleRect; mask?: (ix: number, iz: number) => number; seed?: number; replace?: boolean; context?: RuleContext } = {}): SampleRect {
  const rect = options.rect ?? { x0: 0, z0: 0, x1: data.n, z1: data.n }
  const covers = coverChannels(doc)
  const list = rules.filter((r) => covers.has(r.type))
  if (!list.length) return rect
  edit?.capture('c', rect)
  const ctx = options.context ?? ruleContext(data, doc, options.seed ?? 1)
  const touched = new Set(list.map((r) => covers.get(r.type)!))
  for (let iz = rect.z0; iz < rect.z1; iz++) {
    for (let ix = rect.x0; ix < rect.x1; ix++) {
      const m = options.mask ? options.mask(ix, iz) : 1
      if (m <= 0) continue
      const i = iz * data.n + ix
      if (options.replace !== false) for (const c of touched) data.cover[c * data.count + i] = Math.round(data.cover[c * data.count + i]! * (1 - m))
      for (const rule of list) {
        const c = covers.get(rule.type)!
        const w = ruleWeight(ctx, rule, ix, iz) * Math.min(1, rule.density) * m
        if (w <= 0) continue
        const j = c * data.count + i
        data.cover[j] = Math.max(data.cover[j]!, Math.round(w * 255))
      }
    }
  }
  data.touch('c', rect)
  return rect
}

/** Cover type id -> density channel (cover types in document order). */
export function coverChannels(doc: TerrainDoc): Map<string, number> {
  const out = new Map<string, number>()
  for (const t of doc.scatter) if (t.kind === 'cover' && out.size < MAX_COVER_TYPES) out.set(t.id, out.size)
  return out
}

/** Forests: big patches of woodland with clearings (the same field for the forest floor and the trees). */
const FOREST = { patchSize: 140, patchRange: [0.5, 1] as [number, number] }
/** The rim of the forests: shrubs and stones. */
const FOREST_EDGE = { patchSize: 140, patchRange: [0.44, 0.52] as [number, number] }

/** Height below which a share `q` (0..1) of the land lies (sampled). */
function heightQuantile(data: TerrainData, q: number, above: number): number {
  const step = Math.max(1, Math.floor(data.count / 60000))
  const values: number[] = []
  for (let i = 0; i < data.count; i += step) if (data.heights[i]! >= above) values.push(data.heights[i]!)
  if (!values.length) return above
  values.sort((a, b) => a - b)
  return values[Math.min(values.length - 1, Math.floor(q * values.length))]!
}

/**
 * Heights that matter to the defaults (terrain-local meters): the snow line
 * (the top ~12% of the land on tall terrains) and the tree line below it.
 */
export function defaultLines(doc: TerrainDoc, terrain: TerrainData | [number, number]): { snowLine: number; treeLine: number; snowy: boolean; low: number; span: number; bounds: [number, number] } {
  const bounds = Array.isArray(terrain) ? terrain : terrain.heightBounds()
  const [lo, hi] = bounds
  const span = Math.max(1, hi - lo)
  const low = doc.water.enabled ? Math.max(lo, doc.water.level) : lo
  const land = Math.max(1, hi - low)
  const snowy = span > 70
  const byShare = Array.isArray(terrain) ? low + land * 0.74 : heightQuantile(terrain, 0.88, low)
  const snowLine = Math.max(low + land * 0.6, Math.min(low + land * 0.8, byShare))
  return { snowLine, treeLine: Math.min(low + land * 0.62, snowLine - span * 0.08), snowy, low, span, bounds }
}

/**
 * Default painting rules for the default layers (missing layers are
 * skipped): grass and meadows, forest floor under the forests, rock and
 * cliff on steep ground broken by scree on gentler shelves, grass reaching
 * up the gullies, sand by water, snow caps with an uneven edge.
 */
export function defaultPaintRules(doc: TerrainDoc, terrain: TerrainData | [number, number]): PaintRule[] {
  const { snowLine, treeLine, snowy, span, bounds } = defaultLines(doc, terrain)
  const [lo, hi] = bounds
  const has = new Set(doc.layers.map((l) => l.id))
  const rules: PaintRule[] = [{ layer: has.has('grass') ? 'grass' : (doc.layers[0]?.id ?? 'grass') }]
  const add = (rule: PaintRule) => {
    if (has.has(rule.layer)) rules.push(rule)
  }
  const scree = has.has('gravel') ? 'gravel' : 'dirt'
  add({ layer: 'meadow', patches: 0.55, slope: [0, 18] })
  add({ layer: 'forest-floor', ...FOREST, slope: [0, 32], height: span < 12 ? undefined : [lo - 1, treeLine], jitter: span * 0.03 })
  add({ layer: 'dirt', slope: [27, 37], blend: 4, patches: 0.35 })
  const rugged = span > 60
  if (rugged) add({ layer: scree, slope: [20, 36], height: [lo + span * 0.3, hi + 1], patches: 0.3, blend: 4, amount: 0.9 })
  add({ layer: 'rock', slope: [35, 90], blend: 5 })
  add({ layer: 'cliff', slope: [50, 90], blend: 6 })
  // Scree gathers on the gentler shelves between rock faces.
  if (rugged) add({ layer: scree, slope: [24, 38], curvature: [0.25, 100], height: [lo + span * 0.25, hi + 1], blend: 3, amount: 0.8 })
  // Grass creeps up the gullies (not into the snow).
  add({ layer: 'grass', slope: [0, 46], curvature: [0.45, 100], height: [lo - 1, snowLine - span * 0.04], jitter: span * 0.03, amount: 0.85, blend: 4 })
  if (doc.water.enabled) add({ layer: 'sand', aboveWater: [-50, 0.7], slope: [0, 20], blend: 0.6, jitter: 0.5 })
  if (snowy) {
    add({ layer: 'snow', height: [snowLine, hi + 1000], slope: [0, 52], jitter: span * 0.045, blend: Math.max(3, span * 0.02) })
    // Snow lingers lower in the gullies.
    add({ layer: 'snow', height: [snowLine - span * 0.08, hi + 1000], curvature: [0.4, 100], slope: [0, 50], jitter: span * 0.04, blend: Math.max(3, span * 0.02), amount: 0.9 })
  }
  return rules
}

/**
 * Default scatter rules: pine forests in bands with clearings, denser in
 * the valleys and thinning toward the tree line; oaks and birches lower
 * down; shrubs and stones at the forest edges; rocks on steep ground;
 * reeds at the shore; grass and flowers on the meadows.
 */
export function defaultScatterRules(doc: TerrainDoc, terrain: TerrainData | [number, number]): ScatterRule[] {
  const { treeLine, span, low, bounds } = defaultLines(doc, terrain)
  const hi = bounds[1]
  const ids = new Set(doc.scatter.map((t) => t.id))
  const minH = doc.water.enabled ? doc.water.level + 1.2 : low - 1
  const land = Math.max(1, treeLine - minH)
  const out: ScatterRule[] = []
  const add = (rule: ScatterRule) => {
    if (ids.has(rule.type)) out.push(rule)
  }
  const trees = ['grass', 'forest-floor', 'meadow', 'gravel']
  // Nearly flat ground has no bands to speak of: heights do not matter there.
  const band = (a: number, b: number): [number, number] | undefined => (span < 12 ? undefined : [a, b])
  add({ type: 'pine', density: 2.2, ...FOREST, height: band(minH + land * 0.12, treeLine - land * 0.18), slope: [0, 34], onLayers: trees, jitter: span * 0.03 })
  // Thinning toward the tree line.
  add({ type: 'pine', density: 0.55, ...FOREST, height: band(treeLine - land * 0.2, treeLine), slope: [0, 34], onLayers: trees, jitter: span * 0.03 })
  // Denser in the valleys and hollows.
  add({ type: 'pine', density: 1.2, patchSize: 140, patchRange: [0.45, 1], curvature: [0.2, 100], height: band(minH, treeLine - land * 0.25), slope: [0, 30], onLayers: trees })
  add({ type: 'birch', density: 0.6, ...FOREST, height: band(minH, minH + land * 0.45), slope: [0, 24], onLayers: trees })
  add({ type: 'oak', density: 0.3, patchSize: 140, patchRange: [0.3, 0.5], height: band(minH, minH + land * 0.4), slope: [0, 16], onLayers: ['grass', 'meadow'] })
  add({ type: 'bush', density: 2.6, ...FOREST_EDGE, height: band(minH, treeLine), slope: [0, 32] })
  add({ type: 'bush', density: 0.25, height: band(minH, treeLine), slope: [0, 28], patches: 0.5 })
  add({ type: 'rock', density: 0.5, ...FOREST_EDGE, height: band(minH, treeLine), slope: [0, 35] })
  add({ type: 'rock', density: 0.7, slope: [26, 60], height: band(minH - 0.8, hi + 1) })
  add({ type: 'boulder', density: 0.06, slope: [0, 35], height: band(minH, hi + 1), patches: 0.5 })
  if (doc.water.enabled) add({ type: 'reeds', density: 6, aboveWater: [-0.7, 0.35], slope: [0, 14], blend: 0.3, patches: 0.3 })
  add({ type: 'grass', density: 0.85, slope: [0, 30], height: band(minH, treeLine + span * 0.05), onLayers: ['grass', 'meadow'] })
  add({ type: 'flowers', density: 0.6, slope: [0, 16], height: band(minH, treeLine), onLayers: ['meadow'], patches: 0.45 })
  return out
}
