/**
 * The Quality ground cover is drawn at, in this page (the editor's viewport
 * or the running game): set by WorldLook whenever the scene's or the
 * player's Quality changes; scatter views read the cap and regrow when it
 * changes (see shared/terrain/density.ts).
 */
import { COVER_DENSITY_CAP } from '@shared/terrain/density'
import type { Quality } from '@shared/look/schema'

let quality: Quality = 'medium'
let version = 0

/** 1 at medium and high, 0 at low: terrain water draws its cheaper waves (read by its shader). */
export const waterDetailUniform = { value: 1 }

export function setScatterQuality(next: Quality): void {
  if (next === quality) return
  quality = next
  version++
  waterDetailUniform.value = next === 'low' ? 0 : 1
}

/** How far detailed tree, bush and rock models are drawn, as a share of the usual distance: Low switches to the simple ones sooner. */
export function scatterLodScale(): number {
  return quality === 'low' ? 0.55 : 1
}

/** Pixels per side of the terrain's ground textures: 256 at Low (a quarter of the memory and making time), else 512. */
export function groundTextureSize(): number {
  return quality === 'low' ? 256 : 512
}

/** The most ground cover drawn now, as a multiple of what is painted. */
export function coverDensityCap(): number {
  return COVER_DENSITY_CAP[quality]
}

/** Changes whenever the cap does. */
export function scatterQualityVersion(): number {
  return version
}
