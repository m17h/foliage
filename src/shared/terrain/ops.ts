/**
 * Terrain operations by description: what the agent's `terrain_edit` tool
 * runs (in the live editor, as one undoable step). Regions are given in
 * WORLD coordinates (meters, X east, Z south); a soft `feather` edge keeps
 * changes from leaving seams.
 */
import { z } from 'zod'
import { BUILTIN_COVERS, BUILTIN_OBJECTS, MAX_COVER_TYPES, MAX_LAYERS, ScatterTypeSchema, TerrainLayerSchema, WaterSchema, type ScatterType, type TerrainDoc } from './format'
import type { SampleRect, TerrainData } from './data'
import type { TerrainEdit } from './history'
import { boxBlur, noiseFor, raggedT, stampHeight, STAMP_SHAPES } from './brush'
import { erodeTerrain } from './erode'
import { clamp01, smoothstep } from './noise'
import { coverByRules, coverChannels, defaultPaintRules, defaultScatterRules, paintByRules, PaintRuleSchema, ruleContext, ScatterRuleSchema, RuleWhereSchema } from './rules'
import { clearObjects, placeObjects } from './scatter'

const point = z.tuple([z.number(), z.number()]).describe('[x, z] world meters')

export const RegionSchema = z.union([
  z.object({ circle: z.object({ center: point, radius: z.number().positive() }) }),
  z.object({ rect: z.object({ min: point, max: point }) }),
  z.object({ polygon: z.array(point).min(3).max(200) }),
  z.object({ path: z.object({ points: z.array(point).min(2).max(200), width: z.number().positive() }) }),
]).and(z.object({ feather: z.number().min(0).max(2000).optional().describe('Soft edge in meters (default 15% of the region, at least 2 m)') }))
export type Region = z.infer<typeof RegionSchema>

const region = RegionSchema.optional().describe('Where; omitted = the whole terrain')

export const TerrainOpSchemas = [
  z.object({ op: z.literal('raise'), region, amount: z.number().min(-2000).max(2000).describe('Meters up (negative lowers)') }),
  z.object({ op: z.literal('flatten'), region, height: z.number().optional().describe('Meters; default the average height inside') , strength: z.number().min(0).max(1).optional() }),
  z.object({ op: z.literal('smooth'), region, strength: z.number().min(0).max(1).optional(), passes: z.number().int().min(1).max(20).optional() }),
  z.object({ op: z.literal('noise'), region, amplitude: z.number().min(0).max(500).describe('Meters'), scale: z.number().min(1).max(5000).optional().describe('Feature size in meters (default 40)'), ridged: z.boolean().optional(), seed: z.number().int().optional() }),
  z.object({ op: z.literal('feature'), kind: z.enum([...STAMP_SHAPES, 'riverbed', 'lake'] as [string, ...string[]]).describe('mountain, hill, crater, plateau, valley, ridge, riverbed, lake'),
    at: point.optional().describe('Center (mountain, hill, crater, plateau, valley, lake)'),
    path: z.array(point).min(2).max(200).optional().describe('Along a line (ridge, valley, riverbed)'),
    size: z.number().positive().max(20000).describe('Radius, or full width along a path, in meters'),
    height: z.number().min(-2000).max(2000).describe('Meters (depth for valley, crater, riverbed, lake)'),
    naturalEdges: z.boolean().optional().describe('Ragged shores and banks for lake, valley, riverbed (default true)'),
    seed: z.number().int().optional() }),
  z.object({
    op: z.literal('rim'),
    height: z.number().min(1).max(500).optional().describe('Meters the land rises at the very edge (default 14)'),
    width: z.number().min(4).max(2000).optional().describe('How far in from the edge the rise starts, meters (default 12% of the terrain, at least 12)'),
    steep: z.number().min(0).max(1).optional().describe('0 rolling hills .. 1 a cliff wall (default 0.6); its outer part is always too steep to walk up'),
    roughness: z.number().min(0).max(1).optional().describe('How much it wanders and varies (default 0.5)'),
    seed: z.number().int().optional(),
  }).describe("Raises the land along the terrain's edges into a natural rim (hills, or a cliff wall when steep) that the distant land carries on: the world ends at something the player sees, not an invisible wall, and the rise is too steep to walk out"),
  z.object({ op: z.literal('erode'), region, strength: z.number().min(0).max(1).optional(), seed: z.number().int().optional() }),
  z.object({ op: z.literal('paint'), layer: z.string(), region, amount: z.number().min(0).max(1).optional().describe('Weight 0..1 (default 1)'), noiseEdge: z.number().min(0).max(1).optional() }),
  z.object({ op: z.literal('paintRules'), rules: z.array(PaintRuleSchema).max(24).optional().describe('First rule = base layer; later rules cover earlier ones. Omitted: the default rules'), region }),
  z.object({ op: z.literal('scatter'), type: z.string(), density: z.number().min(0).max(400).describe('Objects per 100 m², or 0..1 for cover types'), region, where: RuleWhereSchema.optional(), seed: z.number().int().optional() }),
  z.object({ op: z.literal('scatterRules'), rules: z.array(ScatterRuleSchema).max(24).optional().describe('Omitted: the default rules'), region, replace: z.boolean().optional().describe('Remove what those types had there first (default true)') }),
  z.object({ op: z.literal('clear'), types: z.array(z.string()).max(32).optional().describe('Scatter type ids; omitted = everything scattered'), region }),
  z.object({ op: z.literal('water'), water: WaterSchema.partial() }),
  z.object({ op: z.literal('setLayer'), layer: TerrainLayerSchema.partial().extend({ id: z.string() }).describe('Adds the layer, or changes the one with this id') }),
  z.object({ op: z.literal('setScatterType'), type: ScatterTypeSchema.partial().extend({ id: z.string() }).describe('Adds the type (source required), or changes the one with this id') }),
] as const
export const TerrainOpSchema = z.discriminatedUnion('op', [...TerrainOpSchemas])
export type TerrainOp = z.infer<typeof TerrainOpSchema>

// --- regions ------------------------------------------------------------------------------

export interface Mask {
  /** Local-space bounds (meters). */
  minX: number
  minZ: number
  maxX: number
  maxZ: number
  /** 0..1 at a local position. */
  at(x: number, z: number): number
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax
  const dz = bz - az
  const len2 = dx * dx + dz * dz || 1e-9
  const t = clamp01(((px - ax) * dx + (pz - az) * dz) / len2)
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t))
}

/** Distance along/to a polyline: nearest distance and the position along it (0..1). */
export function polylineDistance(px: number, pz: number, points: readonly (readonly [number, number])[]): { d: number; t: number } {
  let best = Infinity
  let bestT = 0
  let total = 0
  const lengths: number[] = []
  for (let i = 1; i < points.length; i++) {
    const l = Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1])
    lengths.push(l)
    total += l
  }
  let acc = 0
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1]!
    const [bx, bz] = points[i]!
    const dx = bx - ax
    const dz = bz - az
    const len2 = dx * dx + dz * dz || 1e-9
    const t = clamp01(((px - ax) * dx + (pz - az) * dz) / len2)
    const d = Math.hypot(px - (ax + dx * t), pz - (az + dz * t))
    if (d < best) {
      best = d
      bestT = total > 0 ? (acc + t * lengths[i - 1]!) / total : 0
    }
    acc += lengths[i - 1]!
  }
  return { d: best, t: bestT }
}

function insidePolygon(x: number, z: number, poly: readonly (readonly [number, number])[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!
    const [xj, zj] = poly[j]!
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

/** A region's mask in terrain-local space (`origin`: the terrain's world position). */
export function regionMask(region: Region | undefined, data: TerrainData, origin: readonly [number, number] = [0, 0]): Mask {
  const half = data.half
  if (!region) return { minX: -half, minZ: -half, maxX: half, maxZ: half, at: () => 1 }
  const [ox, oz] = origin
  const loc = (p: readonly [number, number]): [number, number] => [p[0] - ox, p[1] - oz]
  const featherOf = (extent: number) => region.feather ?? Math.max(2, extent * 0.15)
  if ('circle' in region) {
    const [cx, cz] = loc(region.circle.center)
    const r = region.circle.radius
    const f = Math.min(r, featherOf(r))
    return { minX: cx - r, minZ: cz - r, maxX: cx + r, maxZ: cz + r, at: (x, z) => 1 - smoothstep(r - f, r, Math.hypot(x - cx, z - cz)) }
  }
  if ('rect' in region) {
    const [ax, az] = loc(region.rect.min)
    const [bx, bz] = loc(region.rect.max)
    const x0 = Math.min(ax, bx)
    const x1 = Math.max(ax, bx)
    const z0 = Math.min(az, bz)
    const z1 = Math.max(az, bz)
    const f = Math.min((x1 - x0) / 2, (z1 - z0) / 2, featherOf(Math.min(x1 - x0, z1 - z0) / 2))
    return {
      minX: x0, minZ: z0, maxX: x1, maxZ: z1,
      at: (x, z) => {
        const d = Math.min(x - x0, x1 - x, z - z0, z1 - z)
        return d <= 0 ? 0 : f > 0 ? smoothstep(0, f, d) : 1
      },
    }
  }
  if ('polygon' in region) {
    const poly = region.polygon.map(loc)
    const xs = poly.map((p) => p[0])
    const zs = poly.map((p) => p[1])
    const extent = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 2
    const f = featherOf(extent)
    return {
      minX: Math.min(...xs), minZ: Math.min(...zs), maxX: Math.max(...xs), maxZ: Math.max(...zs),
      at: (x, z) => {
        if (!insidePolygon(x, z, poly)) return 0
        if (f <= 0) return 1
        let d = Infinity
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) d = Math.min(d, distToSegment(x, z, poly[j]![0], poly[j]![1], poly[i]![0], poly[i]![1]))
        return smoothstep(0, f, d)
      },
    }
  }
  const points = region.path.points.map(loc)
  const halfWidth = region.path.width / 2
  const f = Math.min(halfWidth, featherOf(halfWidth))
  const xs = points.map((p) => p[0])
  const zs = points.map((p) => p[1])
  return {
    minX: Math.min(...xs) - halfWidth, minZ: Math.min(...zs) - halfWidth, maxX: Math.max(...xs) + halfWidth, maxZ: Math.max(...zs) + halfWidth,
    at: (x, z) => 1 - smoothstep(halfWidth - f, halfWidth, polylineDistance(x, z, points).d),
  }
}

/** Height of a river bed along a path (0..1): follows the ground, smoothed, falling (or level) downstream. */
function riverProfile(data: TerrainData, points: readonly (readonly [number, number])[], depth: number): (t: number) => number {
  const lengths: number[] = []
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const l = Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1])
    lengths.push(l)
    total += l
  }
  const count = Math.max(2, Math.ceil(total / Math.max(1, data.cell)))
  const at = (t: number): [number, number] => {
    let d = t * total
    for (let i = 0; i < lengths.length; i++) {
      if (d <= lengths[i]! || i === lengths.length - 1) {
        const k = lengths[i]! > 0 ? Math.min(1, d / lengths[i]!) : 0
        return [points[i]![0] + (points[i + 1]![0] - points[i]![0]) * k, points[i]![1] + (points[i + 1]![1] - points[i]![1]) * k]
      }
      d -= lengths[i]!
    }
    return [points[points.length - 1]![0], points[points.length - 1]![1]]
  }
  const raw = Array.from({ length: count + 1 }, (_, i) => {
    const [x, z] = at(i / count)
    return data.heightAt(x, z)
  })
  // Smooth over about 30 m, then never rise downstream.
  const k = Math.max(1, Math.round(15 / Math.max(0.25, total / count)))
  const smooth = raw.map((_, i) => {
    let sum = 0
    let n = 0
    for (let j = Math.max(0, i - k); j <= Math.min(raw.length - 1, i + k); j++) {
      sum += raw[j]!
      n++
    }
    return sum / n
  })
  for (let i = 1; i < smooth.length; i++) smooth[i] = Math.min(smooth[i]!, smooth[i - 1]!)
  return (t) => {
    const f = Math.min(count, Math.max(0, t * count))
    const i = Math.min(count - 1, Math.floor(f))
    return smooth[i]! + (smooth[i + 1]! - smooth[i]!) * (f - i) - depth
  }
}

function maskRect(data: TerrainData, mask: Mask): SampleRect | null {
  const x0 = Math.max(0, Math.floor(data.toGridX(mask.minX)))
  const z0 = Math.max(0, Math.floor(data.toGridZ(mask.minZ)))
  const x1 = Math.min(data.n, Math.ceil(data.toGridX(mask.maxX)) + 1)
  const z1 = Math.min(data.n, Math.ceil(data.toGridZ(mask.maxZ)) + 1)
  return x1 > x0 && z1 > z0 ? { x0, z0, x1, z1 } : null
}

/** Per-sample mask weights of a rect. */
function sampleMask(data: TerrainData, rect: SampleRect, mask: Mask): Float32Array {
  const w = rect.x1 - rect.x0
  const out = new Float32Array(w * (rect.z1 - rect.z0))
  for (let iz = rect.z0; iz < rect.z1; iz++) for (let ix = rect.x0; ix < rect.x1; ix++) out[(iz - rect.z0) * w + ix - rect.x0] = mask.at(data.sampleX(ix), data.sampleZ(iz))
  return out
}

// --- applying ----------------------------------------------------------------------------

export interface OpContext {
  data: TerrainData
  doc: TerrainDoc
  edit: TerrainEdit
  /** World position of the terrain (x, z) and its height (y). */
  origin: readonly [number, number, number]
  seed: number
}

export interface OpResult {
  doc: TerrainDoc
  /** One line per op, for the agent. */
  lines: string[]
}

const fmt = (v: number) => (Math.round(v * 10) / 10).toString()

/** Applies ops in order; the document may change (water, layers, scatter types). Throws on a bad reference before changing anything else. */
export function applyTerrainOps(ctx: OpContext, ops: readonly TerrainOp[]): OpResult {
  let doc = ctx.doc
  const lines: string[] = []
  const { data, edit } = ctx
  const origin2: [number, number] = [ctx.origin[0], ctx.origin[2]]
  const oy = ctx.origin[1]
  const limits = doc.heightRange
  const clampH = (v: number) => Math.min(limits[1], Math.max(limits[0], v))
  for (const [index, op] of ops.entries()) {
    const where = `op ${index + 1} (${op.op})`
    switch (op.op) {
      case 'raise':
      case 'flatten':
      case 'smooth':
      case 'noise':
      case 'erode': {
        const mask = regionMask(op.region, data, origin2)
        const rect = maskRect(data, mask)
        if (!rect) {
          lines.push(`${where}: the region is outside the terrain; nothing changed`)
          break
        }
        edit.capture('h', rect)
        const weights = sampleMask(data, rect, mask)
        const w = rect.x1 - rect.x0
        const { heights, n } = data
        if (op.op === 'raise') {
          for (let iz = rect.z0; iz < rect.z1; iz++) for (let ix = rect.x0; ix < rect.x1; ix++) {
            const k = weights[(iz - rect.z0) * w + ix - rect.x0]!
            if (k > 0) heights[iz * n + ix] = clampH(heights[iz * n + ix]! + op.amount * k)
          }
          lines.push(`${where}: ${op.amount >= 0 ? 'raised' : 'lowered'} by up to ${fmt(Math.abs(op.amount))} m`)
        } else if (op.op === 'flatten') {
          let target = op.height !== undefined ? op.height - oy : 0
          if (op.height === undefined) {
            let sum = 0
            let wsum = 0
            for (let iz = rect.z0; iz < rect.z1; iz++) for (let ix = rect.x0; ix < rect.x1; ix++) {
              const k = weights[(iz - rect.z0) * w + ix - rect.x0]!
              sum += heights[iz * n + ix]! * k
              wsum += k
            }
            target = wsum > 0 ? sum / wsum : 0
          }
          const s = op.strength ?? 1
          for (let iz = rect.z0; iz < rect.z1; iz++) for (let ix = rect.x0; ix < rect.x1; ix++) {
            const k = weights[(iz - rect.z0) * w + ix - rect.x0]! * s
            const i = iz * n + ix
            if (k > 0) heights[i] = clampH(heights[i]! + (target - heights[i]!) * k)
          }
          lines.push(`${where}: flattened to ${fmt(target + oy)} m (world height)`)
        } else if (op.op === 'smooth') {
          const passes = op.passes ?? 3
          const s = op.strength ?? 0.8
          const kernel = Math.max(1, Math.round(3 / data.cell))
          for (let p = 0; p < passes; p++) {
            const blurred = boxBlur(heights, n, rect, kernel)
            for (let iz = rect.z0; iz < rect.z1; iz++) for (let ix = rect.x0; ix < rect.x1; ix++) {
              const j = (iz - rect.z0) * w + ix - rect.x0
              const k = weights[j]! * s
              if (k > 0) heights[iz * n + ix] = heights[iz * n + ix]! + (blurred[j]! - heights[iz * n + ix]!) * k
            }
          }
          lines.push(`${where}: smoothed (${passes} passes)`)
        } else if (op.op === 'noise') {
          const noise = noiseFor(op.seed ?? ctx.seed + index)
          const scale = op.scale ?? 40
          for (let iz = rect.z0; iz < rect.z1; iz++) for (let ix = rect.x0; ix < rect.x1; ix++) {
            const k = weights[(iz - rect.z0) * w + ix - rect.x0]!
            if (k <= 0) continue
            const x = data.sampleX(ix) / scale
            const z = data.sampleZ(iz) / scale
            const v = op.ridged ? noise.ridged(x, z, 5) * 2 - 0.6 : noise.fbm(x, z, 5)
            heights[iz * n + ix] = clampH(heights[iz * n + ix]! + v * op.amplitude * k)
          }
          lines.push(`${where}: added ${op.ridged ? 'ridged ' : ''}noise of ±${fmt(op.amplitude)} m`)
        } else {
          erodeTerrain(data, rect, { strength: op.strength ?? 0.5, seed: op.seed ?? ctx.seed + index, droplets: 80 }, (ix, iz) => weights[(iz - rect.z0) * w + ix - rect.x0] ?? 0)
          lines.push(`${where}: eroded`)
        }
        data.touch('h', rect)
        break
      }
      case 'feature': {
        const kind = op.kind
        const seed = op.seed ?? ctx.seed + index * 31
        if (kind === 'ridge' || kind === 'valley' || kind === 'riverbed') {
          const pts = (op.path ?? (op.at ? [[op.at[0] - op.size, op.at[1]], [op.at[0] + op.size, op.at[1]]] : null)) as [number, number][] | null
          if (!pts) throw new Error(`${where}: a ${kind} needs "path" (two or more [x, z] points) or "at".`)
          const local = pts.map(([x, zz]) => [x - origin2[0], zz - origin2[1]] as [number, number])
          const halfWidth = op.size / 2
          // Room for banks that wander outward.
          const reach = halfWidth * (kind !== 'ridge' && op.naturalEdges !== false ? 1.35 : 1)
          const mask: Mask = {
            minX: Math.min(...local.map((p) => p[0])) - reach, maxX: Math.max(...local.map((p) => p[0])) + reach,
            minZ: Math.min(...local.map((p) => p[1])) - reach, maxZ: Math.max(...local.map((p) => p[1])) + reach, at: () => 1,
          }
          const rect = maskRect(data, mask)
          if (!rect) {
            lines.push(`${where}: outside the terrain; nothing changed`)
            break
          }
          edit.capture('h', rect)
          const noise = noiseFor(seed)
          const amount = Math.abs(op.height)
          const ragged = op.naturalEdges !== false
          // River bed profile: the ground along the path, smoothed and never rising downstream, minus the depth.
          const profile = kind === 'riverbed' ? riverProfile(data, local, amount) : null
          for (let iz = rect.z0; iz < rect.z1; iz++) for (let ix = rect.x0; ix < rect.x1; ix++) {
            const x = data.sampleX(ix)
            const z = data.sampleZ(iz)
            const { d, t } = polylineDistance(x, z, local)
            // Natural banks wander in and out (not for ridges).
            const u = kind !== 'ridge' && ragged ? raggedT(d / halfWidth, 0.55, halfWidth, x, z, seed) : d / halfWidth
            if (u >= 1) continue
            const i = iz * data.n + ix
            const ends = smoothstep(0, 0.08, t) * smoothstep(1, 0.92, t)
            if (kind === 'ridge') {
              const crest = Math.pow(1 - smoothstep(0, 1, u), 1.5) * (0.75 + 0.35 * noise.ridged(x / (op.size * 0.4), z / (op.size * 0.4), 4))
              data.heights[i] = clampH(data.heights[i]! + amount * crest * (0.4 + 0.6 * ends) * Math.sign(op.height || 1))
            } else if (kind === 'valley') {
              const bowl = Math.cos(Math.min(1, u) * Math.PI) * 0.5 + 0.5
              data.heights[i] = clampH(data.heights[i]! - amount * bowl * ends)
            } else {
              // River bed: a flat-bottomed channel with banks, falling gently downstream to the bed's height.
              const bank = 1 - smoothstep(0.35, 1, u)
              const bedHeight = profile!(t)
              const target = bedHeight + (u < 0.35 ? 0 : (u - 0.35) * amount * 1.2)
              const h = data.heights[i]!
              if (h > target) data.heights[i] = clampH(h + (target - h) * bank)
            }
          }
          data.touch('h', rect)
          lines.push(`${where}: ${kind} along ${pts.length} points, ${fmt(op.size)} m wide, ${fmt(amount)} m ${kind === 'ridge' ? 'high' : 'deep'}`)
          break
        }
        if (!op.at) throw new Error(`${where}: a ${kind} needs "at": [x, z].`)
        const cx = op.at[0] - origin2[0]
        const cz = op.at[1] - origin2[1]
        const r = op.size
        const ragged = op.naturalEdges !== false && (kind === 'lake' || kind === 'valley' || kind === 'crater')
        const rect = data.rectAround(cx, cz, r * (ragged ? 1.35 : 1))
        if (!rect) {
          lines.push(`${where}: outside the terrain; nothing changed`)
          break
        }
        edit.capture('h', rect)
        // Stamp shapes peak at about 1 (mountain), 0.5 (hill, plateau) or dip: normalize so `height` is the result.
        const peak = { mountain: 1, hill: 0.45, plateau: 0.5, crater: 0.45, valley: 0.4, ridge: 1 }[kind as 'mountain'] ?? 1
        for (let iz = rect.z0; iz < rect.z1; iz++) for (let ix = rect.x0; ix < rect.x1; ix++) {
          const x = data.sampleX(ix)
          const z = data.sampleZ(iz)
          let t = Math.hypot(x - cx, z - cz) / r
          if (ragged) t = raggedT(t, kind === 'lake' ? 0.7 : 0.45, r, x, z, seed)
          if (t >= 1) continue
          const i = iz * data.n + ix
          if (kind === 'lake') {
            // A basin: a gently dished floor, then the shore rising to the ground around it.
            const depth = Math.abs(op.height) * (1 - smoothstep(0.35, 1, t)) * (0.85 + 0.15 * (1 - t))
            data.heights[i] = clampH(data.heights[i]! - depth)
            continue
          }
          const v = stampHeight(kind as (typeof STAMP_SHAPES)[number], t, x - cx, z - cz, r, seed) / peak
          data.heights[i] = clampH(data.heights[i]! + v * op.height)
        }
        data.touch('h', rect)
        lines.push(`${where}: ${kind} at [${op.at.map(fmt).join(', ')}], radius ${fmt(r)} m, ${fmt(kind === 'lake' ? -Math.abs(op.height) : op.height)} m${ragged ? ', natural edges' : ''}`)
        break
      }
      case 'paint': {
        const layer = doc.layers.findIndex((l) => l.id === op.layer)
        if (layer < 0) throw new Error(`${where}: there is no layer "${op.layer}" (layers: ${doc.layers.map((l) => l.id).join(', ')}).`)
        const mask = regionMask(op.region, data, origin2)
        const rect = maskRect(data, mask)
        if (!rect) break
        edit.capture('p', rect)
        const amount = op.amount ?? 1
        const noise = op.noiseEdge ? noiseFor(ctx.seed + 5) : null
        for (let iz = rect.z0; iz < rect.z1; iz++) for (let ix = rect.x0; ix < rect.x1; ix++) {
          const x = data.sampleX(ix)
          const z = data.sampleZ(iz)
          let k = mask.at(x, z)
          if (noise && k > 0 && k < 1) k = clamp01(k + noise.fbm(x / 12, z / 12, 3) * op.noiseEdge!)
          if (k <= 0) continue
          const i = iz * data.n + ix
          const cur = data.paint[layer * data.count + i]!
          const want = Math.round(255 * amount)
          if (cur >= want) continue
          data.paint[layer * data.count + i] = Math.round(cur + (want - cur) * k)
          data.normalizePaint(i, layer)
        }
        data.touch('p', rect)
        lines.push(`${where}: painted ${op.layer}`)
        break
      }
      case 'paintRules': {
        const mask = regionMask(op.region, data, origin2)
        const rect = maskRect(data, mask)
        if (!rect) break
        const rules = op.rules ?? defaultPaintRules(doc, data)
        paintByRules(data, doc, rules, edit, { rect, mask: op.region ? (ix, iz) => mask.at(data.sampleX(ix), data.sampleZ(iz)) : undefined, seed: ctx.seed })
        lines.push(`${where}: painted by ${rules.length} rules (${rules.map((r) => r.layer).join(' > ')})`)
        break
      }
      case 'scatter':
      case 'scatterRules':
      case 'clear': {
        const mask = regionMask(op.region, data, origin2)
        const rect = maskRect(data, mask)
        if (!rect) break
        const covers = coverChannels(doc)
        const types = new Map(doc.scatter.map((t) => [t.id, t]))
        const check = (id: string) => {
          if (!types.has(id)) throw new Error(`${where}: there is no scatter type "${id}" (types: ${doc.scatter.map((t) => t.id).join(', ')}). Add one with setScatterType.`)
          return types.get(id)!
        }
        if (op.op === 'clear') {
          const only = op.types ? new Set(op.types.map((t) => check(t).id)) : undefined
          const removed = clearObjects(data, edit, (x, z) => mask.at(x, z) > 0.5, only)
          const coverIds = [...covers.keys()].filter((id) => !only || only.has(id))
          if (coverIds.length) {
            edit.capture('c', rect)
            for (const id of coverIds) {
              const c = covers.get(id)!
              for (let iz = rect.z0; iz < rect.z1; iz++) for (let ix = rect.x0; ix < rect.x1; ix++) {
                const k = mask.at(data.sampleX(ix), data.sampleZ(iz))
                const j = c * data.count + iz * data.n + ix
                if (k > 0) data.cover[j] = Math.round(data.cover[j]! * (1 - k))
              }
            }
            data.touch('c', rect)
          }
          lines.push(`${where}: removed ${removed} objects${coverIds.length ? ` and ${coverIds.join(', ')} cover` : ''}`)
          break
        }
        const rules = op.op === 'scatter'
          ? [{ ...(op.where ?? {}), type: check(op.type).id, density: op.density }]
          : (op.rules ?? defaultScatterRules(doc, data))
        for (const r of rules) check(r.type)
        const coverRules = rules.filter((r) => covers.has(r.type))
        const objectRules = rules.filter((r) => types.get(r.type)!.kind === 'object')
        const replace = op.op === 'scatterRules' ? op.replace !== false : false
        if (coverRules.length) coverByRules(data, doc, coverRules.map((r) => ({ ...r, density: Math.min(1, r.density) })), edit, { rect, mask: (ix, iz) => mask.at(data.sampleX(ix), data.sampleZ(iz)), seed: ctx.seed, replace: replace || op.op === 'scatter' })
        let added = 0
        if (objectRules.length) {
          if (replace) clearObjects(data, edit, (x, z) => mask.at(x, z) > 0.5, new Set(objectRules.map((r) => r.type)))
          const context = ruleContext(data, doc, ctx.seed)
          added = placeObjects(data, doc, objectRules.map((r) => ({ type: types.get(r.type)!, density: r.density, where: r })), edit, {
            minX: mask.minX, minZ: mask.minZ, maxX: mask.maxX, maxZ: mask.maxZ, weight: (x, z) => mask.at(x, z), seed: op.op === 'scatter' ? (op.seed ?? ctx.seed) : ctx.seed, context,
          })
        }
        lines.push(`${where}: ${added ? `placed ${added} objects (${objectRules.map((r) => r.type).join(', ')})` : objectRules.length ? `placed no objects (the conditions or spacing left no room)` : ''}${coverRules.length ? `${added || objectRules.length ? '; ' : ''}grew ${coverRules.map((r) => r.type).join(', ')}` : ''}`)
        break
      }
      case 'rim': {
        const height = op.height ?? 14
        const size = data.sampleX(data.n - 1) - data.sampleX(0)
        const width = Math.min(size / 2, op.width ?? Math.max(12, size * 0.12))
        const steep = op.steep ?? 0.6
        const rough = op.roughness ?? 0.5
        const noise = noiseFor(op.seed ?? ctx.seed + index * 53)
        const half = size / 2
        const rect = { x0: 0, z0: 0, x1: data.n, z1: data.n }
        edit.capture('h', rect)
        const { heights, n } = data
        let top = 0
        for (let iz = 0; iz < n; iz++) {
          const z = data.sampleZ(iz)
          for (let ix = 0; ix < n; ix++) {
            const x = data.sampleX(ix)
            // Distance in from the nearest edge, the corners rounded (a soft minimum of the two sides).
            const dx = half - Math.abs(x)
            const dz = half - Math.abs(z)
            const k = width * 0.35
            const d = -k * Math.log(Math.exp(-dx / k) + Math.exp(-dz / k))
            // The rim's inner line wanders, and its height varies along it.
            const wander = noise.fbm(x / (width * 2.5), z / (width * 2.5), 3)
            const w = width * (1 + rough * 0.45 * wander)
            const t = clamp01(1 - d / Math.max(1, w))
            if (t <= 0) continue
            // Rolling: a rise over the whole width, steepest at the edge; steep: flat land, then a wall.
            const hills = t * t
            const wall = smoothstep(0.35, 0.8, t)
            const profile = hills + (wall - hills) * steep
            const varied = height * (1 + rough * 0.35 * noise.fbm(x / (width * 1.3) + 17, z / (width * 1.3) - 9, 4))
            const detail = rough * height * 0.12 * (noise.ridged(x / (width * 0.45), z / (width * 0.45), 4) - 0.4) * profile
            // Whatever the profile, the last stretch ends in a lip too steep to walk up (well over 50°).
            const lip = height * 0.4 * (1 - steep * 0.5) * Math.pow(clamp01((t - 0.8) / 0.2), 1.5)
            const add = Math.max(0, varied * profile + detail + lip)
            const i = iz * n + ix
            heights[i] = clampH(heights[i]! + add)
            top = Math.max(top, add)
          }
        }
        data.touch('h', rect)
        lines.push(`${where}: raised the land along the edges by up to ${fmt(top)} m over the outer ${fmt(width)} m (${steep >= 0.5 ? 'a steep rim' : 'rolling hills'})`)
        break
      }
      case 'water':
        doc = { ...doc, water: { ...doc.water, ...op.water } }
        lines.push(`${where}: water ${doc.water.enabled ? `at ${fmt(doc.water.level + oy)} m (world height)` : 'off'}`)
        break
      case 'setLayer': {
        const existing = doc.layers.findIndex((l) => l.id === op.layer.id)
        if (existing >= 0) {
          const layers = doc.layers.slice()
          layers[existing] = TerrainLayerSchema.parse({ ...layers[existing], ...op.layer })
          doc = { ...doc, layers }
          lines.push(`${where}: changed layer ${op.layer.id}`)
        } else {
          if (doc.layers.length >= MAX_LAYERS) throw new Error(`${where}: a terrain has at most ${MAX_LAYERS} layers; change an existing one instead.`)
          doc = { ...doc, layers: [...doc.layers, TerrainLayerSchema.parse({ name: op.layer.id, ...op.layer })] }
          lines.push(`${where}: added layer ${op.layer.id}`)
        }
        break
      }
      case 'setScatterType': {
        const existing = doc.scatter.findIndex((t) => t.id === op.type.id)
        if (existing >= 0) {
          const scatter = doc.scatter.slice()
          scatter[existing] = ScatterTypeSchema.parse({ ...scatter[existing], ...op.type })
          doc = { ...doc, scatter }
          lines.push(`${where}: changed scatter type ${op.type.id}`)
        } else {
          if (!op.type.source) throw new Error(`${where}: a new scatter type needs "source": a built-in (${[...BUILTIN_OBJECTS, ...BUILTIN_COVERS].join(', ')}), a .glb/.gltf path or an image path.`)
          const created: ScatterType = ScatterTypeSchema.parse({ name: op.type.id, ...op.type })
          if (created.kind === 'cover' && doc.scatter.filter((t) => t.kind === 'cover').length >= MAX_COVER_TYPES) throw new Error(`${where}: at most ${MAX_COVER_TYPES} cover types.`)
          doc = { ...doc, scatter: [...doc.scatter, created] }
          lines.push(`${where}: added scatter type ${created.id} (${created.kind}, ${created.source})`)
        }
        break
      }
    }
  }
  return { doc, lines }
}
