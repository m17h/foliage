/** A short fingerprint of an atlas's pictures and layout (the atlas test ties the art to ATLAS_VERSION with it). */
import type { TileAtlas } from './atlas'

export function atlasFingerprint(atlas: TileAtlas): string {
  let h = 0x811c9dc5
  const p = atlas.pixels
  for (let i = 0; i < p.length; i += 4) h = Math.imul(h ^ (p[i]! | (p[i + 1]! << 8) | (p[i + 2]! << 16) | (p[i + 3]! << 24)), 16777619)
  h = Math.imul(h ^ atlas.width, 16777619)
  h = Math.imul(h ^ atlas.height, 16777619)
  h = Math.imul(h ^ atlas.pics.length, 16777619)
  return (h >>> 0).toString(16).padStart(8, '0')
}
