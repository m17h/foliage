/**
 * Loading project images as straight RGBA for the pixel tools (references,
 * imports). PNGs are decoded exactly with our own decoder; other formats
 * (JPEG, WebP, GIF first frame) go through the browser.
 */
import { decodePng, isPng, type RgbaImage } from '@shared/pixel/png'
import { readProjectBytes } from './pixel-sync'

const cache = new Map<string, { key: string; image: RgbaImage }>()

export async function decodeImageBytes(bytes: Uint8Array): Promise<RgbaImage> {
  if (isPng(bytes)) return decodePng(bytes)
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('The image could not be decoded.')
  ctx.drawImage(bitmap, 0, 0)
  const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
  bitmap.close()
  return { width: canvas.width, height: canvas.height, data: new Uint8ClampedArray(data) }
}

/** A project image as RGBA (cached until the file changes). Throws a readable error. */
export async function loadProjectImage(path: string): Promise<RgbaImage> {
  const bytes = await readProjectBytes(path)
  if (!bytes) throw new Error(`The image ${path} does not exist in the project.`)
  let h = 0x811c9dc5
  for (let i = 0; i < bytes.length; i += 7) h = Math.imul(h ^ bytes[i]!, 0x01000193)
  const key = `${bytes.length}:${h >>> 0}`
  const hit = cache.get(path)
  if (hit?.key === key) return hit.image
  let image: RgbaImage
  try {
    image = await decodeImageBytes(bytes)
  } catch (err) {
    throw new Error(`${path} could not be read as an image: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (image.width * image.height > 16_000_000) throw new Error(`${path} is too large (${image.width}x${image.height}); use an image of at most 16 megapixels.`)
  cache.set(path, { key, image })
  if (cache.size > 24) cache.delete(cache.keys().next().value!)
  return image
}
