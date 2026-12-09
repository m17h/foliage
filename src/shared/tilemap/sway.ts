/**
 * Plants in tile maps that move with the wind (a map's `sway` setting, off
 * unless the map has it; new maps get it): grass tufts, flowers, reeds,
 * crops, bushes and trees lean and bend where things walk through them like
 * swaying sprites (shared/sway.ts), vines and chains swing from their top,
 * and tall grass ground ripples (its frames follow the gusts per cell instead
 * of all changing at once). Which tiles are plants comes from the terrain:
 * its kind, material and art, so every built-in plant is covered.
 */
import { z } from 'zod'
import type { SwayAnchor } from '../sway'
import type { TerrainSpec } from './terrains'

export const TileSwaySchema = z.object({
  /** How far plants move: 0 still .. 1 normal .. 2 a lot. */
  amount: z.number().min(0).max(2).default(1),
  /** How much things walking through push plants aside: 0 not at all .. 1 fully. */
  touch: z.number().min(0).max(1).default(0.7),
})
export type TileSway = z.infer<typeof TileSwaySchema>

export const DEFAULT_TILE_SWAY: TileSway = TileSwaySchema.parse({})

/** How a terrain's pictures move: bending like a sprite (`anchor`, `amount` before the map's), or a `ripple` of its frames. */
export type TerrainSwayKind = { kind: 'bend'; anchor: SwayAnchor; amount: number; stiffness: number } | { kind: 'ripple' }

const PLANT_MATERIALS = /^(grass|leaf|leaf-light|leaf-dark|reed|wheat|pine|flower(-[a-z]+)?)$/

/** How a terrain's pictures sway, or null when they stay still (ground, walls, rocks, water, fallen leaves). */
export function terrainSway(spec: TerrainSpec): TerrainSwayKind | null {
  const art = spec.art ?? spec.id
  const hanging = art === 'vines' || art === 'chain' || /\bhanging\b/.test(spec.words ?? '')
  if (spec.kind === 'ground') {
    // Tall grass and the like: whole cells, so they ripple through their frames instead of bending.
    return spec.material === 'grass' && (spec.frames ?? 1) > 1 ? { kind: 'ripple' } : null
  }
  if (spec.kind !== 'decor' && spec.kind !== 'object') return null
  if (hanging) return { kind: 'bend', anchor: 'top', amount: spec.material === 'iron' ? 0.5 : 0.9, stiffness: spec.material === 'iron' ? 0.55 : 0.3 }
  // Things lying flat on the ground or floating on water do not lean.
  if (spec.surface === 'water' || /fallen|lily|pads/i.test(spec.name)) return null
  if (!PLANT_MATERIALS.test(spec.material)) return null
  // Trees bend at the crown; small plants a lot.
  const tall = (spec.footprint?.[1] ?? 1) > 2
  if (spec.kind === 'object') return { kind: 'bend', anchor: 'bottom', amount: tall ? 0.3 : 0.55, stiffness: tall ? 0.25 : 0.45 }
  return { kind: 'bend', anchor: 'bottom', amount: 0.6, stiffness: 0.5 }
}
