/**
 * Which project files are palettes and which are particle pictures: every
 * pixel art document has a palette, but one drawn as a particle (kept next to
 * the effects, or used as a part's picture) is a picture, and the Palette
 * rows do not offer it. Pure and unit tested.
 */
import { isPaletteFile } from '@shared/effects/picture'

const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

/**
 * Whether a project file is a particle picture rather than a palette: a pixel art document in an
 * `effects` folder or next to an effect file (where "Draw your own…" and "Edit a copy" put them), or
 * one an effect draws its particles with.
 */
export function isParticlePicture(path: string, effectPaths: readonly string[], usedPictures: ReadonlySet<string> = new Set()): boolean {
  const lower = path.toLowerCase()
  if (!lower.endsWith('.pixel.json')) return false
  if (usedPictures.has(path)) return true
  if (lower.split('/').slice(0, -1).includes('effects')) return true
  const folder = folderOf(path)
  return effectPaths.some((e) => folderOf(e) === folder)
}

/** The project's palettes (pixel styles first, then pixel art documents), without particle pictures. */
export function projectPalettes(paths: readonly string[], effectPaths: readonly string[], usedPictures: ReadonlySet<string> = new Set()): string[] {
  return paths
    .filter((p) => isPaletteFile(p) && !isParticlePicture(p, effectPaths, usedPictures))
    .sort((a, b) => Number(b.endsWith('.pixelstyle.json')) - Number(a.endsWith('.pixelstyle.json')) || a.localeCompare(b))
}
