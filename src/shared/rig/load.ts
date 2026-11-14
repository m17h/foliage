/**
 * Loading a layered character with everything it needs: the rig file, the
 * animation sets it uses and the pixels of every part source. File access is
 * passed in, so the same code runs in the game, the editor and tests.
 */
import { isSpriteSheetPath, parseSpriteSheet, sheetFrames, frameIndex } from '../sprite'
import type { RigImageLookup } from './compose'
import { isRigPath, parseRig, parseRigAnims, rigSources, sourceKey, type RigAnimation, type RigDoc, type RigSource } from './format'
import { cropImage, type PixelImage } from './image'
import { resolveAnimations, type AnimationSource } from './sets'

export interface RigLoadIO {
  /** Text of a project file; rejects when it cannot be read. */
  readText(path: string): Promise<string>
  /** Pixels of a project image; rejects when it cannot be read or decoded. */
  readImage(path: string): Promise<PixelImage>
}

export interface LoadedRig {
  path: string
  rig: RigDoc
  /** Own and shared animations, resolved. */
  animations: Record<string, RigAnimation>
  /** Pixels per source key (see `sourceKey`). */
  images: Map<string, PixelImage>
  lookup: RigImageLookup
  /** Every project file the character was built from (for reloading when one changes). */
  files: string[]
  /** Things that are wrong but do not stop the character from showing. */
  warnings: string[]
}

/** Normalises a project-relative path; null when it leaves the project. */
export function normalizeRigPath(path: string): string | null {
  const out: string[] = []
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!out.length) return null
      out.pop()
    } else out.push(part)
  }
  return out.join('/')
}

/** A path written in a file, resolved against that file's folder. */
export function resolveFrom(file: string, relative: string): string | null {
  if (relative.startsWith('/')) return normalizeRigPath(relative)
  const slash = file.lastIndexOf('/')
  return normalizeRigPath((slash >= 0 ? file.slice(0, slash + 1) : '') + relative)
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Loads the pixels of every source of `rig` (paths relative to `path`). Missing images are warnings. */
export async function loadRigImages(path: string, rig: RigDoc, io: RigLoadIO, warnings: string[], files: Set<string>): Promise<Map<string, PixelImage>> {
  const images = new Map<string, PixelImage>()
  const imageCache = new Map<string, Promise<PixelImage | null>>()
  const readImage = (file: string) => {
    let p = imageCache.get(file)
    if (!p) {
      files.add(file)
      p = io.readImage(file).catch((error) => {
        warnings.push(`image "${file}" could not be loaded (${message(error)})`)
        return null
      })
      imageCache.set(file, p)
    }
    return p
  }
  const load = async (source: RigSource): Promise<PixelImage | null> => {
    if (typeof source === 'string' || !('sheet' in source)) {
      const rel = typeof source === 'string' ? source : source.image
      const file = resolveFrom(path, rel)
      if (!file) {
        warnings.push(`image "${rel}" is outside the project`)
        return null
      }
      if (isSpriteSheetPath(file)) return load({ sheet: rel, frame: 0 })
      const image = await readImage(file)
      if (!image || typeof source === 'string' || !source.rect) return image
      const [x, y, w, h] = source.rect
      return cropImage(image, x, y, w, h)
    }
    const sheetFile = resolveFrom(path, source.sheet)
    if (!sheetFile) {
      warnings.push(`sprite sheet "${source.sheet}" is outside the project`)
      return null
    }
    files.add(sheetFile)
    let text: string
    try {
      text = await io.readText(sheetFile)
    } catch (error) {
      warnings.push(`sprite sheet "${sheetFile}" could not be read (${message(error)})`)
      return null
    }
    const parsed = parseSpriteSheet(text)
    if (!parsed.ok) {
      warnings.push(`sprite sheet "${sheetFile}" is not valid: ${parsed.error}`)
      return null
    }
    const imageFile = resolveFrom(sheetFile, parsed.sheet.image)
    const image = imageFile ? await readImage(imageFile) : null
    if (!image) return null
    const frames = sheetFrames(parsed.sheet, image.width, image.height)
    const index = frameIndex(parsed.sheet, source.frame, frames.length)
    if (index < 0) {
      warnings.push(`sprite sheet "${sheetFile}" has no frame ${JSON.stringify(source.frame)}`)
      return null
    }
    const f = frames[index]!
    return cropImage(image, f.x, f.y, f.width, f.height)
  }
  await Promise.all(
    rigSources(rig).map(async (source) => {
      const image = await load(source)
      if (image) images.set(sourceKey(source), image)
    }),
  )
  return images
}

/** Reads the animation sets a rig uses. */
export async function loadRigSets(path: string, rig: RigDoc, io: RigLoadIO, warnings: string[], files: Set<string>, depth = 0): Promise<Record<string, RigAnimation>> {
  const sets = new Map<string, AnimationSource>()
  await Promise.all(
    rig.use.map(async (ref) => {
      const file = resolveFrom(path, ref.file)
      if (!file || file === path) {
        warnings.push(`animation set "${ref.file}" ${file ? 'is this character itself' : 'is outside the project'}`)
        return
      }
      files.add(file)
      let text: string
      try {
        text = await io.readText(file)
      } catch (error) {
        warnings.push(`animation set "${ref.file}" could not be read (${message(error)})`)
        return
      }
      if (isRigPath(file)) {
        const parsed = parseRig(text)
        if (!parsed.ok) return void warnings.push(`animation set "${ref.file}" is not valid: ${parsed.error}`)
        // Another character's animations, including the sets it uses itself (two levels at most).
        const own = depth < 1 ? await loadRigSets(file, parsed.rig, io, warnings, files, depth + 1) : parsed.rig.animations
        sets.set(ref.file, { animations: own })
      } else {
        const parsed = parseRigAnims(text)
        if (!parsed.ok) return void warnings.push(`animation set "${ref.file}" is not valid: ${parsed.error}`)
        sets.set(ref.file, { animations: parsed.set.animations })
      }
    }),
  )
  return resolveAnimations(rig, (ref) => sets.get(ref.file) ?? null)
}

/** Loads a rig file (or the given text of it) with its sets and images. Rejects only when the rig itself cannot be read or parsed. */
export async function loadRig(path: string, io: RigLoadIO, options: { text?: string; rig?: RigDoc } = {}): Promise<LoadedRig> {
  const files = new Set<string>([path])
  const warnings: string[] = []
  let rig = options.rig
  if (!rig) {
    const text = options.text ?? (await io.readText(path))
    const parsed = parseRig(text)
    if (!parsed.ok) throw new Error(parsed.error)
    rig = parsed.rig
    warnings.push(...parsed.warnings)
  }
  const [images, animations] = await Promise.all([loadRigImages(path, rig, io, warnings, files), loadRigSets(path, rig, io, warnings, files)])
  return { path, rig, animations, images, lookup: (source) => images.get(sourceKey(source)) ?? null, files: [...files], warnings }
}
