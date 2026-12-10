/**
 * Light from glowing tiles: wall torches and lava give 2D light by
 * themselves, so a side-view cave lit by painted torches is not black.
 *
 * Cheap at any map size: tiles are gathered per chunk (32 x 32 cells) and
 * merged per 4 x 4 cells of the same kind into one light (a lava pool is a
 * few soft lights, not one per cell). Only changed chunks are gathered again.
 * The 2D renderer adds these lights like glowing sprites and keeps only as
 * many as the quality allows, nearest the view's middle first.
 *
 * The map's `tileLight` (0..3, default 1) scales them; 0 turns them off. Its
 * `tileLightReach` (0.5..3, default 1) scales how far they reach.
 * They show where the scene uses 2D light (lit layers), like light objects.
 */
import { CHUNK, type TilemapDoc } from './format'
import { chunkOf, type ChunkKey, type TilemapData } from './data'
import { builtinTerrain } from './terrains'

/** How a glowing material lights: color (sRGB hex), strength in 2D light units per light, range (cells), flicker. */
export interface TileGlow {
  color: string
  intensity: number
  range: number
  flicker: number
}

/**
 * Built-in materials that give light. A torch tile matches the kit's torch object (#ff9a3c, range 5.5):
 * a little stronger than its 0.7, because that light sits higher on the wall and lights more of it.
 */
export const GLOWING_MATERIALS: Readonly<Record<string, TileGlow>> = {
  fire: { color: '#ff9a3c', intensity: 1, range: 5, flicker: 0.6 },
  lava: { color: '#ff6a24', intensity: 0.4, range: 3.5, flicker: 0.15 },
}

/** One light of a chunk, in the map's own coordinates (x right, y up; a cell (cx, cy) spans x cx..cx+1, y -cy-1..-cy). */
export interface TileLight {
  x: number
  y: number
  /** sRGB hex. */
  color: string
  /** 2D light units, before the map's `tileLight`. */
  intensity: number
  /** Meters (cells). */
  range: number
  flicker: number
}

/** Cells per side merged into one light. */
export const LIGHT_MERGE = 4
const MAX_GROWTH = 2.5

export const DEFAULT_TILE_LIGHT = 1

/** A map's `tileLight` (how strongly torch and lava tiles light; 0: off). */
export function tileLightOf(doc: Pick<TilemapDoc, 'tileLight'>): number {
  return doc.tileLight ?? DEFAULT_TILE_LIGHT
}

/** A map's `tileLightReach` (how far torch and lava tiles light, times the usual). */
export function tileLightReachOf(doc: Pick<TilemapDoc, 'tileLightReach'>): number {
  return doc.tileLightReach ?? 1
}

/** The glow of each terrain value the map uses (index k-1 for cell value k), or null for none. */
export function terrainGlows(doc: Pick<TilemapDoc, 'terrains'>): (TileGlow | null)[] {
  return doc.terrains.map((t) => {
    const spec = builtinTerrain(t.source ?? t.id)
    return (spec && GLOWING_MATERIALS[spec.material]) ?? null
  })
}

/** The lights of one chunk (visible layers only); [] when it has no glowing tiles. */
export function chunkLights(doc: TilemapDoc, data: TilemapData, key: ChunkKey, glows: readonly (TileGlow | null)[] = terrainGlows(doc)): TileLight[] {
  if (!glows.some(Boolean)) return []
  const [kx, ky] = chunkOf(key)
  const per = CHUNK / LIGHT_MERGE
  // Per merge cell and glow kind: count and summed position.
  const sums = new Map<number, { glow: TileGlow; n: number; x: number; y: number }>()
  doc.layers.forEach((layer, li) => {
    if (!layer.visible || !(layer.opacity > 0)) return
    const cells = data.layers[li]?.get(key)
    if (!cells) return
    for (let i = 0; i < cells.length; i++) {
      const v = cells[i]!
      if (v === 0 || v > 255) continue
      const glow = glows[v - 1]
      if (!glow) continue
      const lx = i % CHUNK
      const ly = (i / CHUNK) | 0
      const slot = (((ly / LIGHT_MERGE) | 0) * per + ((lx / LIGHT_MERGE) | 0)) * 8 + Object.values(GLOWING_MATERIALS).indexOf(glow)
      let s = sums.get(slot)
      if (!s) sums.set(slot, (s = { glow, n: 0, x: 0, y: 0 }))
      s.n++
      s.x += kx * CHUNK + lx + 0.5
      s.y += -(ky * CHUNK + ly) - 0.5
    }
  })
  const reach = tileLightReachOf(doc)
  const out: TileLight[] = []
  for (const { glow, n, x, y } of sums.values()) {
    const growth = Math.min(MAX_GROWTH, Math.sqrt(n))
    out.push({ x: x / n, y: y / n, color: glow.color, intensity: glow.intensity * growth, range: (glow.range + (growth - 1)) * reach, flicker: glow.flicker })
  }
  return out
}

/** Every chunk key holding cells on any layer. */
export function chunkKeysOf(data: TilemapData): Set<ChunkKey> {
  const keys = new Set<ChunkKey>()
  for (const layer of data.layers) for (const key of layer.keys()) keys.add(key)
  return keys
}
