/**
 * The tile colors: one adapter onto the 2D kit's looks (src/shared/kit2d/looks.ts),
 * so tiles and the props standing on them come from the same ramps.
 * Ramps run darkest first: [line, shadows..., base, light].
 */
import { KIT_LOOKS, lookRamp, type KitLook } from '../kit2d/looks'
import { parseHex } from '../pixel/color'
import type { TilemapLook } from './format'

export type Rgba = [number, number, number, number]

export interface TileLook {
  id: TilemapLook
  /** Pixels per tile side (= pixels per world unit). */
  tile: number
  /** Index of the base tone in a ramp. */
  base: number
  /** Tones per ramp. */
  steps: number
  outline: 'dark' | 'selective'
  outlineColor: Rgba
  /** Ramp of a kit material, darkest first. */
  ramp(material: string): Rgba[]
}

const cache = new Map<string, Rgba[]>()

export function tileLook(id: TilemapLook): TileLook {
  const kit: KitLook = KIT_LOOKS[id]
  const steps = kit.bands + 2
  const oc = parseHex(kit.outlineColor)
  return {
    id,
    tile: kit.pixelsPerUnit,
    base: kit.base,
    steps,
    outline: kit.outline,
    outlineColor: [oc[0], oc[1], oc[2], 255],
    ramp(material: string): Rgba[] {
      const key = `${id}|${material}`
      let r = cache.get(key)
      if (!r) {
        r = lookRamp(kit, material).map((h) => {
          const c = parseHex(h)
          return [c[0], c[1], c[2], 255] as Rgba
        })
        cache.set(key, r)
      }
      return r
    },
  }
}
