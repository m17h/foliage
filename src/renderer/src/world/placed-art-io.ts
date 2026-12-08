/**
 * The file side of placing art (rules in `placed-art.ts`): which file a dropped
 * image is placed as (its sprite sheet, or a pixel sheet written for the
 * scene's pixel scale), how big a sprite file shows, and how much of its frame
 * is drawn. Used by the viewport's placing (`placeAssets`) and `replaceImageOf`.
 */
import type { SceneDoc } from '@shared/scene'
import { DEFAULT_PIXELS_PER_UNIT, isImagePath, isSpriteSheetPath, serializeSpriteSheet, sheetFrames } from '@shared/sprite'
import { bridge } from '@/lib/bridge'
import { getFileIndex } from '@/panels/assets/file-index'
import { fileVersion, loadAlphaMask, loadImage, readSheet } from '@/panels/sprites/sprite-assets'
import { basename, dirname, normalizePath, resolveFrom, sheetPathForImage } from '@/panels/sprites/sheet-model'
import { projectStore } from '@/store/project'
import { fitsPixelScale, pixelSheetFor, scenePixelsPerUnit, type SpriteMeasure } from './placed-art'

const isPlainImage = (path: string) => isImagePath(path) && !path.startsWith('builtin:')

function projectFiles(): ReadonlySet<string> {
  return new Set(getFileIndex(projectStore.getState().files).byPath.keys())
}

/** A sheet beside an image that shows it: `<name>.sprite.json` first, then any other sheet in its folder (read). */
async function sheetBeside(image: string, files: ReadonlySet<string>): Promise<string | null> {
  const named = sheetPathForImage(image)
  const folder = dirname(image)
  const candidates = [named, ...[...files].filter((p) => p !== named && isSpriteSheetPath(p) && dirname(p) === folder).slice(0, 24)]
  for (const path of candidates) {
    if (!files.has(path)) continue
    const read = await readSheet(path)
    if (read.ok && resolveFrom(path, read.sheet.image) === image) return path
  }
  return null
}

/** The sheet named after an image, when the project has one (no reading: for the live drop preview). */
export function previewSpritePath(path: string): string {
  if (!isPlainImage(path)) return path
  const named = sheetPathForImage(normalizePath(path))
  return projectFiles().has(named) ? named : path
}

const writing = new Map<string, Promise<string>>()

/**
 * The file an image is placed as: the sprite sheet beside it when there is one (its frames and
 * animations); in a scene with a pixel scale, a new pixel sheet at that scale written beside it
 * (`grass.png` -> `grass.sprite.json`); else the image itself. Other files are placed as they are.
 */
export async function spriteForPlacing(path: string, doc: SceneDoc | null): Promise<string> {
  if (!isPlainImage(path)) return path
  const image = normalizePath(path)
  const files = projectFiles()
  const existing = await sheetBeside(image, files).catch(() => null)
  if (existing) return existing
  const ppu = scenePixelsPerUnit(doc)
  if (!doc || ppu === null) return path
  const size = await loadImage(image, fileVersion(image)).catch(() => null)
  if (!size || !fitsPixelScale(size.height, doc, ppu)) return path
  const key = `${image}|${ppu}`
  let pending = writing.get(key)
  if (!pending) {
    pending = (async () => {
      const target = sheetPathForImage(image, files)
      const wrote = await bridge.invoke('project:writeFile', target, serializeSpriteSheet(pixelSheetFor(basename(image), ppu)))
      return wrote.ok ? target : path
    })().catch(() => path)
    writing.set(key, pending)
    void pending.finally(() => setTimeout(() => writing.delete(key), 2000))
  }
  return pending
}

/** How a sprite file shows: its first frame's size at scale 1, its pixel scale and filter (null: not known). */
export async function measureSprite(path: string): Promise<SpriteMeasure | null> {
  if (!path || path.startsWith('builtin:')) return null
  try {
    if (isImagePath(path)) {
      const image = await loadImage(path, fileVersion(path))
      return { width: image.width / DEFAULT_PIXELS_PER_UNIT, height: image.height / DEFAULT_PIXELS_PER_UNIT, pixelsPerUnit: DEFAULT_PIXELS_PER_UNIT, filter: 'smooth', animated: false }
    }
    if (!isSpriteSheetPath(path)) return null
    const read = await readSheet(path)
    if (!read.ok) return null
    const imagePath = resolveFrom(path, read.sheet.image)
    const image = await loadImage(imagePath, fileVersion(imagePath))
    const frame = sheetFrames(read.sheet, image.width, image.height)[0]
    if (!frame) return null
    const ppu = read.sheet.pixelsPerUnit
    return { width: frame.width / ppu, height: frame.height / ppu, pixelsPerUnit: ppu, filter: read.sheet.filter, animated: Object.keys(read.sheet.animations).length > 0 }
  } catch {
    return null
  }
}

/** Share of a sprite file's first frame that is drawn (0..1; null: not known). */
export async function spriteCoverage(path: string): Promise<number | null> {
  try {
    let imagePath = path
    let rect: { x: number; y: number; width: number; height: number } | null = null
    if (isSpriteSheetPath(path)) {
      const read = await readSheet(path)
      if (!read.ok) return null
      imagePath = resolveFrom(path, read.sheet.image)
      const mask = await loadAlphaMask(imagePath, fileVersion(imagePath))
      rect = sheetFrames(read.sheet, mask.width, mask.height)[0] ?? null
      return rect ? coverageOf(mask, rect) : null
    }
    if (!isPlainImage(path)) return null
    const mask = await loadAlphaMask(imagePath, fileVersion(imagePath))
    return coverageOf(mask, { x: 0, y: 0, width: mask.width, height: mask.height })
  } catch {
    return null
  }
}

function coverageOf(mask: { width: number; height: number; data: Uint8Array }, rect: { x: number; y: number; width: number; height: number }): number | null {
  const x0 = Math.max(0, rect.x)
  const y0 = Math.max(0, rect.y)
  const x1 = Math.min(mask.width, rect.x + rect.width)
  const y1 = Math.min(mask.height, rect.y + rect.height)
  const area = (x1 - x0) * (y1 - y0)
  if (area <= 0) return null
  // Large images: every few pixels is enough.
  const step = Math.max(1, Math.floor(Math.sqrt(area / 40000)))
  let drawn = 0
  let seen = 0
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      seen++
      if (mask.data[y * mask.width + x]) drawn++
    }
  }
  return seen ? drawn / seen : null
}
