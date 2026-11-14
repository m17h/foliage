/**
 * Starting points for new terrains: rolling hills, an island, a valley with
 * a river bed, mountains, flat ground. Each is noise shaped into that
 * landscape, eroded a little so it looks weathered, then painted and
 * planted by the default rules, so a new terrain is a place to sculpt
 * further rather than a grey square.
 */
import { defaultLayers, defaultScatter, TerrainDocSchema, type TerrainDoc } from './format'
import { TerrainData } from './data'
import { erodeTerrain } from './erode'
import { Noise2D, smoothstep, clamp01 } from './noise'
import { coverByRules, defaultPaintRules, defaultScatterRules, paintByRules, ruleContext } from './rules'
import { placeObjects } from './scatter'

export const TERRAIN_STARTS = ['hills', 'island', 'valley', 'mountains', 'flat'] as const
export type TerrainStart = (typeof TERRAIN_STARTS)[number]

export const START_INFO: Record<TerrainStart, { label: string; description: string; relief: number }> = {
  hills: { label: 'Rolling hills', description: 'Soft green hills with woods and meadows', relief: 32 },
  island: { label: 'Island', description: 'Land rising out of the sea, with beaches', relief: 60 },
  valley: { label: 'River valley', description: 'A valley between ridges with a river bed', relief: 70 },
  mountains: { label: 'Mountains', description: 'Snowy peaks over forested valleys', relief: 160 },
  flat: { label: 'Flat', description: 'Level ground to build on', relief: 0 },
}

export interface GenerateOptions {
  start: TerrainStart
  seed?: number
  /** Side length in meters (default 512). */
  size?: number
  /** Cells per side (default: 1 m cells up to 1024, then coarser). */
  resolution?: number
  /** How tall the land gets, in meters (default per start). */
  relief?: number
  /** 0 smooth .. 1 rugged. */
  roughness?: number
  /** Paint by the default rules (default true). */
  paint?: boolean
  /** Scatter trees, rocks and grass by the default rules (default true). */
  scatter?: boolean
}

export function defaultResolution(size: number): number {
  const target = Math.min(1024, size)
  let r = 64
  while (r < target) r *= 2
  return Math.min(4096, r)
}

/** Shapes the heights of `data` for a start (no paint, no scatter). */
export function shapeHeights(data: TerrainData, start: TerrainStart, seed: number, relief: number, roughness: number, progress?: (fraction: number) => void): { water: number | null } {
  const noise = new Noise2D(seed)
  const warp = new Noise2D(seed + 17)
  const { n, heights } = data
  // Fine octaves make the ground noisy at walking scale: rolling land stops at features of ~8 m; mountains go finer.
  const finest = start === 'mountains' ? 4 : 10
  const octaves = Math.max(3, Math.min(9, Math.round(Math.log2(data.size / finest) - 1)))
  const rough = 0.42 + clamp01(roughness) * 0.18
  // Feature count across the terrain: larger terrains get a few more features, and much bigger
  // ones (relief grows a little too; see generateTerrain), so slopes stay alike at every size.
  const scale = Math.max(1, Math.pow(data.size / 512, 0.25))
  let water: number | null = null
  const phase = (seed % 1000) * 0.0137
  for (let iz = 0; iz < n; iz++) {
    if (progress && iz % 64 === 0) progress(iz / n)
    const v = (iz / (n - 1)) * 2 - 1
    for (let ix = 0; ix < n; ix++) {
      const u = (ix / (n - 1)) * 2 - 1
      // Domain warp: bends straight noise features into natural ones.
      const wu = u + 0.18 * warp.fbm(u * 1.3 * scale, v * 1.3 * scale, 3)
      const wv = v + 0.18 * warp.fbm(u * 1.3 * scale + 5.2, v * 1.3 * scale - 2.1, 3)
      let h = 0
      switch (start) {
        case 'flat':
          h = 0
          break
        case 'hills': {
          // Broad swells with gentler detail on top: walkable slopes, a few steep banks.
          const broad = noise.fbm(wu * 1.1 * scale, wv * 1.1 * scale, 3, 2, 0.45) * 0.5 + 0.5
          const detail = noise.fbm(wu * 4 * scale + 9.1, wv * 4 * scale - 3.3, Math.max(1, octaves - 3), 2, rough - 0.08)
          h = (Math.pow(broad, 1.4) + detail * 0.12) * relief
          break
        }
        case 'mountains': {
          // A few massifs with ridged, snowy tops and broad flanks, over valley floors where forests grow.
          const massif = smoothstep(0.25, 0.85, noise.fbm(wu * 0.6 * scale + 3, wv * 0.6 * scale, 3) * 0.5 + 0.5)
          const ridges = noise.ridged(wu * 0.95 * scale, wv * 0.95 * scale, octaves, 2.0, rough - 0.06)
          const valleys = noise.fbm(wu * 2.2 * scale - 4, wv * 2.2 * scale + 1, 4, 2, 0.45) * 0.5 + 0.5
          h = (Math.pow(massif, 1.4) * 0.62 + Math.pow(ridges, 1.6) * (0.12 + 0.55 * massif) * 0.6 + valleys * 0.04) * relief
          break
        }
        case 'island': {
          const d = Math.hypot(wu, wv * 1.08) + 0.12 * noise.fbm(u * 3, v * 3, 3)
          const land = 1 - smoothstep(0.25, 0.92, d)
          const hills = noise.fbm(wu * 2.2 * scale, wv * 2.2 * scale, octaves, 2, rough) * 0.5 + 0.5
          const peak = noise.ridged(wu * 1.8 + 1.3, wv * 1.8 - 0.7, 5) * smoothstep(0.55, 0.05, d)
          h = (Math.pow(land, 1.3) * (0.35 + 0.65 * hills) + peak * 0.45 * land) * relief - relief * 0.12
          water = 0
          break
        }
        case 'valley': {
          // The river meanders down the middle (along Z); the land rises to ridges on both sides.
          const center = 0.22 * Math.sin(v * Math.PI * 1.15 + phase) + 0.08 * noise.fbm(v * 2.5, phase, 3)
          const across = Math.abs(wu - center)
          const sides = Math.pow(smoothstep(0.05, 0.95, across), 1.4)
          const ridges = noise.ridged(wu * 2 * scale + 4, wv * 2 * scale, octaves - 1, 2, rough) * 0.35
          const hills = noise.fbm(wu * 2.5 * scale, wv * 2.5 * scale, octaves, 2, rough) * 0.12
          const bed = Math.exp(-((Math.abs(u - center) / 0.035) ** 2))
          h = (sides * (0.75 + ridges) + hills * (0.4 + sides) + 0.06) * relief - bed * relief * 0.07
          water = relief * 0.035
          break
        }
      }
      heights[iz * n + ix] = h
    }
  }
  data.touchAll('h')
  return { water }
}

/** How much taller the default land gets on bigger terrains (features grow with the size, see shapeHeights). */
export function reliefGrowth(size: number): number {
  return Math.max(1, Math.pow(size / 512, 0.4))
}

/** Told how far a generation is: 0..1 and what it is doing. */
export type GenerateProgress = (fraction: number, stage: string) => void

/** A complete new terrain: description and data. */
export function generateTerrain(options: GenerateOptions, progress: GenerateProgress = () => {}): { doc: TerrainDoc; data: TerrainData } {
  const size = options.size ?? 512
  const resolution = options.resolution ?? defaultResolution(size)
  const seed = options.seed ?? 1
  const info = START_INFO[options.start]
  const relief = options.relief ?? info.relief * reliefGrowth(size)
  const data = new TerrainData(size, resolution)
  progress(0, 'Shaping the land')
  const { water } = shapeHeights(data, options.start, seed, relief, options.roughness ?? 0.5, (f) => progress(f * 0.1, 'Shaping the land'))
  if (options.start !== 'flat') {
    erodeTerrain(data, undefined, {
      seed,
      droplets: options.start === 'mountains' ? 140 : 70,
      thermal: options.start === 'mountains' ? 4 : 6,
      talus: options.start === 'mountains' ? 44 : 36,
      strength: 0.45,
      progress: (f) => progress(0.1 + f * 0.45, 'Weathering'),
    })
  }
  const [lo, hi] = data.heightBounds()
  const doc = TerrainDocSchema.parse({
    size,
    resolution,
    heightRange: [Math.floor(Math.min(-64, lo - 32)), Math.ceil(Math.max(256, hi + 128))],
    layers: defaultLayers(options.start === 'mountains'),
    scatter: defaultScatter(),
    water: water === null ? { enabled: false, level: 0 } : { enabled: true, level: Math.round(water * 100) / 100 },
    start: `${options.start} (seed ${seed})`,
  })
  finishTerrain(data, doc, seed, options, progress)
  progress(1, 'Done')
  for (const kind of ['h', 'p', 'c', 'o'] as const) data.dirty[kind].clear()
  return { doc, data }
}

/** Paints and plants a terrain by the default rules. */
export function finishTerrain(data: TerrainData, doc: TerrainDoc, seed: number, options: { paint?: boolean; scatter?: boolean } = {}, progress: GenerateProgress = () => {}): void {
  const bounds = data.heightBounds()
  const ctx = ruleContext(data, doc, seed)
  progress(0.6, 'Painting')
  if (options.paint !== false) paintByRules(data, doc, defaultPaintRules(doc, data), null, { seed, context: ctx })
  if (options.scatter !== false) {
    const rules = defaultScatterRules(doc, data)
    progress(0.72, 'Growing grass')
    coverByRules(data, doc, rules, null, { seed, context: ctx })
    progress(0.82, 'Planting trees and rocks')
    const types = new Map(doc.scatter.map((t) => [t.id, t]))
    const requests = rules
      .filter((r) => types.get(r.type)?.kind === 'object')
      .map((r) => ({ type: types.get(r.type)!, density: r.density, where: r }))
    const half = data.half
    placeObjects(data, doc, requests, null, { minX: -half, minZ: -half, maxX: half, maxZ: half, weight: () => 1, seed, context: ctx })
  }
}
