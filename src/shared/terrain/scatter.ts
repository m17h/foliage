/**
 * Placing scattered objects (trees, rocks, props). Candidate spots lie on a
 * world-aligned jittered grid whose cell size follows the density, so
 * painting over the same ground twice never doubles a forest and the same
 * seed always gives the same placement. A spot is used when the brush (or
 * rule) weight beats its random value, it passes the limits, and nothing
 * stands too close (each type's spacing).
 */
import type { ScatterType, TerrainDoc } from './format'
import type { ScatterInstance, TerrainData, TileKey } from './data'
import type { TerrainEdit } from './history'
import { falloffWeight } from './brush'
import { hash2 } from './noise'
import { ruleContext, ruleWeight, type RuleContext, type RuleWhere } from './rules'

/** A spatial hash of objects for fast "anything too close?" checks during one operation. */
export class ObjectGrid {
  private readonly cells = new Map<number, ScatterInstance[]>()

  constructor(readonly cellSize: number) {}

  private key(cx: number, cz: number): number {
    return (cz + 32768) * 65536 + (cx + 32768)
  }

  add(o: ScatterInstance): void {
    const k = this.key(Math.floor(o.x / this.cellSize), Math.floor(o.z / this.cellSize))
    let list = this.cells.get(k)
    if (!list) this.cells.set(k, (list = []))
    list.push(o)
  }

  /** True when an object closer than its required distance exists. */
  blocked(x: number, z: number, type: string, spacing: number, spacingOf: (type: string) => number): boolean {
    const reach = Math.max(spacing, this.cellSize)
    const cx0 = Math.floor((x - reach) / this.cellSize)
    const cx1 = Math.floor((x + reach) / this.cellSize)
    const cz0 = Math.floor((z - reach) / this.cellSize)
    const cz1 = Math.floor((z + reach) / this.cellSize)
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      for (const o of this.cells.get(this.key(cx, cz)) ?? []) {
        const need = o.type === type ? spacing : Math.max(spacing, spacingOf(o.type)) * 0.5
        if ((o.x - x) ** 2 + (o.z - z) ** 2 < need * need) return true
      }
    }
    return false
  }
}

function typeSeed(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  return h >>> 0
}

export interface PlaceRequest {
  type: ScatterType
  /** Objects per 100 m². */
  density: number
  /** Extra conditions (slope, height, layers...). */
  where?: RuleWhere
}

export interface PlaceOptions {
  /** Local-space bounds to consider. */
  minX: number
  minZ: number
  maxX: number
  maxZ: number
  /** Weight 0..1 at a local position (brush falloff x strength, region mask...). */
  weight: (x: number, z: number) => number
  seed?: number
  /** Reuse across dabs of a stroke (rule context: slopes are computed once). */
  context?: RuleContext
}

/** Adds objects; returns how many. Captures the touched tiles in `edit`. */
export function placeObjects(data: TerrainData, doc: TerrainDoc, requests: readonly PlaceRequest[], edit: TerrainEdit | null, options: PlaceOptions): number {
  const seed = options.seed ?? 1
  const spacingById = new Map(doc.scatter.map((t) => [t.id, t.spacing]))
  const spacingOf = (id: string) => spacingById.get(id) ?? 1
  const maxSpacing = Math.max(1, ...doc.scatter.map((t) => t.spacing))
  const grid = new ObjectGrid(Math.max(2, maxSpacing))
  const pad = maxSpacing
  const cx = (options.minX + options.maxX) / 2
  const cz = (options.minZ + options.maxZ) / 2
  const radius = Math.hypot(options.maxX - options.minX, options.maxZ - options.minZ) / 2 + pad
  for (const o of data.objectsNear(cx, cz, radius)) grid.add(o)
  const keys = new Set<TileKey>(data.objectTilesAround(cx, cz, radius))
  edit?.captureObjects(keys)
  const ctx = requests.some((r) => r.where) ? (options.context ?? ruleContext(data, doc, seed)) : null
  let added = 0
  const water = doc.water.enabled ? doc.water.level : null
  for (const [index, request] of requests.entries()) {
    if (!(request.density > 0)) continue
    const type = request.type
    // Several requests for one type (dense forest + a thinner band) get their own candidates.
    const ts = typeSeed(type.id) ^ seed ^ (requests.findIndex((r) => r.type.id === type.id) === index ? 0 : index * 7919)
    // One candidate per cell; the jitter keeps it from looking like a grid.
    const cell = Math.max(0.3, Math.sqrt(100 / request.density))
    const ix0 = Math.floor(options.minX / cell)
    const ix1 = Math.floor(options.maxX / cell)
    const iz0 = Math.floor(options.minZ / cell)
    const iz1 = Math.floor(options.maxZ / cell)
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const x = (ix + 0.1 + 0.8 * hash2(ix, iz, ts)) * cell
        const z = (iz + 0.1 + 0.8 * hash2(ix, iz, ts + 1)) * cell
        if (x < options.minX || x > options.maxX || z < options.minZ || z > options.maxZ || !data.inside(x, z)) continue
        let w = options.weight(x, z)
        if (w <= 0) continue
        // Nothing grows under water (reeds may stand in the shallows).
        if (water !== null && data.heightAt(x, z) < water - (type.source === 'reeds' ? 0.6 : -0.15)) continue
        if (ctx && request.where) {
          const gx = Math.round(data.toGridX(x))
          const gz = Math.round(data.toGridZ(z))
          w *= ruleWeight(ctx, request.where, Math.min(data.n - 1, gx), Math.min(data.n - 1, gz))
        }
        if (w <= hash2(ix, iz, ts + 2)) continue
        if (grid.blocked(x, z, type.id, type.spacing, spacingOf)) continue
        const [s0, s1] = type.scale
        const instance: ScatterInstance = {
          type: type.id,
          x,
          z,
          rot: hash2(ix, iz, ts + 3) * Math.PI * 2,
          scale: s0 + (s1 - s0) * hash2(ix, iz, ts + 4),
        }
        data.addObject(instance)
        grid.add(instance)
        added++
      }
    }
  }
  return added
}

/** The scatter brush: one dab adds objects of the chosen types in its circle. */
export function scatterDab(data: TerrainData, doc: TerrainDoc, edit: TerrainEdit | null, dab: { x: number; z: number; pressure: number }, o: { radius: number; strength: number; falloff: number; requests: readonly PlaceRequest[]; seed?: number; context?: RuleContext }): number {
  return placeObjects(data, doc, o.requests, edit, {
    minX: dab.x - o.radius,
    maxX: dab.x + o.radius,
    minZ: dab.z - o.radius,
    maxZ: dab.z + o.radius,
    seed: o.seed,
    context: o.context,
    weight: (x, z) => falloffWeight(Math.hypot(x - dab.x, z - dab.z) / o.radius, o.falloff) * Math.min(1, o.strength * 1.5) * dab.pressure,
  })
}

/** The eraser: removes objects (of `types`, or any) in the circle, thinning by strength. */
export function eraseObjectsDab(data: TerrainData, edit: TerrainEdit | null, dab: { x: number; z: number; pressure: number }, o: { radius: number; strength: number; falloff: number; types?: ReadonlySet<string> }): number {
  edit?.captureObjects(data.objectTilesAround(dab.x, dab.z, o.radius))
  return data.removeObjects(dab.x, dab.z, o.radius, (item) => {
    if (o.types && !o.types.has(item.type)) return false
    const w = falloffWeight(Math.hypot(item.x - dab.x, item.z - dab.z) / o.radius, o.falloff) * Math.min(1, o.strength * 1.5) * dab.pressure
    return w > hash2(Math.round(item.x * 100), Math.round(item.z * 100), 77)
  })
}

/** Removes every object of the given types (or all) whose position passes `inside`. */
export function clearObjects(data: TerrainData, edit: TerrainEdit | null, inside: (x: number, z: number) => boolean, types?: ReadonlySet<string>): number {
  let count = 0
  for (const [key, list] of data.objects) {
    const kept = list.filter((o) => !((!types || types.has(o.type)) && inside(o.x, o.z)))
    if (kept.length === list.length) continue
    edit?.captureObjects([key])
    count += list.length - kept.length
    data.objects.set(key, kept)
    data.objectsChanged(key)
  }
  return count
}

