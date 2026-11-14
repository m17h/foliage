/**
 * Layered characters for editor UI (inspector preview, asset drops, the rig
 * store and agent tools): reading rigs, their sets and part pixels from the
 * open project, and composing them into a sheet the sprite UI can show.
 */
import { RigComposer, type ComposedSheet } from '@shared/rig/compose'
import { restPose } from '@shared/rig/evaluate'
import { cropImage, opaqueBounds } from '@shared/rig/image'
import { defaultView, rigForView } from '@shared/rig/views'
import { loadRig, type LoadedRig, type RigLoadIO } from '@shared/rig/load'
import type { PixelImage } from '@shared/rig/image'
import { parseRig } from '@shared/rig/format'
import { SpriteSheetSchema, sheetFrames, type FrameRect, type SpriteSheet } from '@shared/sprite'
import { projectFileUrl, readProjectText } from './project-files'

/** Pixels of a decoded image. */
export async function bitmapPixels(bitmap: ImageBitmap): Promise<PixelImage> {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('canvas unavailable')
  ctx.drawImage(bitmap, 0, 0)
  return { width: bitmap.width, height: bitmap.height, data: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data }
}

/** Project file access for rigs; `version` busts caches after a file changed. */
export function projectRigIO(version: () => string = () => String(Date.now())): RigLoadIO {
  return {
    async readText(path) {
      const text = await readProjectText(path)
      if (text === null) throw new Error('file not found')
      return text
    },
    async readImage(path) {
      const response = await fetch(projectFileUrl(path, version()), { cache: 'no-store' })
      if (!response.ok) throw new Error('file not found')
      return bitmapPixels(await createImageBitmap(await response.blob()))
    },
  }
}

/** Animation names of a rig (own and shared). Empty when it cannot be read. */
export async function rigAnimationNames(path: string): Promise<string[]> {
  try {
    const loaded = await loadRig(path, projectRigIO())
    return Object.keys(loaded.animations)
  } catch {
    const text = await readProjectText(path)
    const parsed = text ? parseRig(text) : null
    return parsed?.ok ? Object.keys(parsed.rig.animations) : []
  }
}

/** A composed character as the sprite UI sees a sheet. */
export interface EditorRigSheet {
  loaded: LoadedRig
  composed: ComposedSheet
  sheet: SpriteSheet
  bitmap: ImageBitmap
  frames: FrameRect[]
}

/** The sprite sheet settings of a composed character. */
export function composedSpriteSheet(path: string, composed: ComposedSheet): SpriteSheet {
  const animations: SpriteSheet['animations'] = {}
  for (const [name, clip] of Object.entries(composed.clips)) animations[name] = { frames: clip.frames, fps: clip.fps, loop: clip.loop }
  return SpriteSheetSchema.parse({
    image: path.slice(path.lastIndexOf('/') + 1),
    pixelsPerUnit: composed.pixelsPerUnit,
    filter: composed.smooth ? 'smooth' : 'pixel',
    pivot: composed.pivot,
    frames: { type: 'grid', frameWidth: composed.frameWidth, frameHeight: composed.frameHeight, count: composed.frameCount },
    animations,
    ...(composed.directions.length ? { directions: composed.directions, mirror: Object.keys(composed.mirror).length ? composed.mirror : undefined } : {}),
  })
}

const thumbs = new Map<string, Promise<ImageBitmap>>()

/**
 * The character at rest (facing its default direction), cropped to its
 * pixels: thumbnails in Assets and the image picker. Composes one frame,
 * not the animations. Cached per path and version.
 */
export function rigThumbnail(path: string, version: string): Promise<ImageBitmap> {
  const key = `${path}|${version}`
  let p = thumbs.get(key)
  if (!p) {
    p = (async () => {
      const loaded = await loadRig(path, projectRigIO(() => version))
      const rig = loaded.rig.views && Object.keys(loaded.rig.views).length ? rigForView(loaded.rig, defaultView(loaded.rig)) : loaded.rig
      const image = new RigComposer(loaded.lookup).compose(rig, restPose(rig), { normals: false }).color
      const b = opaqueBounds(image) ?? { x: 0, y: 0, width: image.width, height: image.height }
      const crop = cropImage(image, b.x, b.y, Math.max(1, b.width), Math.max(1, b.height))
      return createImageBitmap(new ImageData(new Uint8ClampedArray(crop.data), crop.width, crop.height))
    })()
    p.catch(() => thumbs.delete(key))
    if (thumbs.size > 200) thumbs.delete(thumbs.keys().next().value as string)
    thumbs.set(key, p)
  }
  return p
}

const cache = new Map<string, Promise<EditorRigSheet>>()

/** Loads and composes a character for editor previews (cached per path and version). */
export function composeForEditor(path: string, version: string): Promise<EditorRigSheet> {
  const key = `${path}|${version}`
  let p = cache.get(key)
  if (!p) {
    p = (async () => {
      const loaded = await loadRig(path, projectRigIO(() => version))
      const composed = new RigComposer(loaded.lookup).composeSheet(loaded.rig, loaded.animations)
      const sheet = composedSpriteSheet(path, composed)
      const image = composed.image
      const bitmap = await createImageBitmap(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height))
      return { loaded, composed, sheet, bitmap, frames: sheetFrames(sheet, image.width, image.height) }
    })()
    p.catch(() => cache.delete(key))
    if (cache.size > 16) cache.delete(cache.keys().next().value as string)
    cache.set(key, p)
  }
  return p
}
