/**
 * Texture setup for sprite sheets.
 *
 *   pixel   nearest filtering, no mipmaps, the image as is. Frames are sampled
 *           with a hair of inset so nearest lookups never land on the
 *           neighbouring frame; nothing can bleed.
 *   smooth  linear filtering with mipmaps. Mipmaps average neighbouring
 *           texels, so on a sheet with several frames every frame is copied
 *           into a padded atlas whose gutters repeat the frame's edge texels
 *           (clean for the first mip levels), and frames are sampled half a
 *           texel inside their edges.
 *
 * Color images are sRGB; normal maps are linear data. Canvas work needs a DOM;
 * without one (tests) images are used as they are.
 */
import {
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  NearestFilter,
  NoColorSpace,
  SRGBColorSpace,
  Texture,
} from 'three'
import type { FrameRect, SpriteFilter } from '@shared/sprite'
import { frameUv, PIXEL_INSET, SMOOTH_INSET, type FrameUv } from './math'

/** Anything with a size that three can upload (image, canvas, bitmap) or a stand-in in tests. */
export interface SpriteImage {
  readonly width: number
  readonly height: number
}

/** Gutter around each frame of a repacked smooth sheet, in texels. Keeps mip levels 0-2 clean. */
export const ATLAS_PADDING = 4
/** Largest atlas side created by repacking; bigger sheets are used as they are. */
export const MAX_ATLAS_SIZE = 4096
/** Passes of alpha dilation (how many texels colors spread into transparent areas). */
const DILATE_PASSES = 4

export interface AtlasPlacement {
  /** Top-left of the frame's texels in the atlas (inside its gutter). */
  x: number
  y: number
}

export interface AtlasPlan {
  width: number
  height: number
  placements: AtlasPlacement[]
}

/**
 * Packs frames into rows ("shelves") with `padding` texels around each one.
 * Returns null when the atlas would exceed `maxSize`. Pure, for tests.
 */
export function planPaddedAtlas(frames: readonly Pick<FrameRect, 'width' | 'height'>[], padding: number, maxSize = MAX_ATLAS_SIZE): AtlasPlan | null {
  if (frames.length === 0) return { width: 1, height: 1, placements: [] }
  let area = 0
  let widest = 0
  for (const f of frames) {
    area += (f.width + 2 * padding) * (f.height + 2 * padding)
    widest = Math.max(widest, f.width + 2 * padding)
  }
  const rowWidth = Math.min(maxSize, Math.max(widest, Math.ceil(Math.sqrt(area))))
  if (widest > maxSize) return null
  const placements: AtlasPlacement[] = []
  let x = 0
  let y = 0
  let rowHeight = 0
  let width = 0
  for (const f of frames) {
    const w = f.width + 2 * padding
    const h = f.height + 2 * padding
    if (x + w > rowWidth) {
      x = 0
      y += rowHeight
      rowHeight = 0
    }
    placements.push({ x: x + padding, y: y + padding })
    x += w
    width = Math.max(width, x)
    rowHeight = Math.max(rowHeight, h)
  }
  const height = y + rowHeight
  if (height > maxSize) return null
  return { width, height, placements }
}

export interface PreparedSheet {
  /** Color texture. */
  texture: Texture
  /** Normal map texture with the same layout, or null. */
  normalTexture: Texture | null
  /** Texture coordinates of every frame in `texture`. */
  uvs: FrameUv[]
}

/** Files of images the browser has not unpacked yet, and their pixels once it did. */
const files = new WeakMap<object, Blob>()
const decoded = new WeakMap<object, ImageBitmap>()

/** Remembers the file an image came from, so that it can be unpacked off the page's own thread. */
export function rememberFile(image: object, file: Blob): void {
  files.set(image, file)
}

/**
 * Unpacks images before they are drawn into a sheet. A big picture takes 50 to 100 ms, and the browser would do
 * it at the first use, in the middle of a frame of the game.
 */
export async function unpack(images: readonly (SpriteImage | null)[]): Promise<void> {
  if (typeof createImageBitmap !== 'function') return
  await Promise.all(images.map(async (image) => {
    const file = image && files.get(image)
    if (!file) return
    files.delete(image)
    // What cannot be (a drawing without a size of its own) is drawn as it is.
    const bitmap = await createImageBitmap(file).catch(() => null)
    if (bitmap && bitmap.width === image.width && bitmap.height === image.height) decoded.set(image, bitmap)
  }))
}

/** The unpacked pixels are not needed any more. */
export function forgetUnpacked(images: readonly (SpriteImage | null)[]): void {
  for (const image of images) {
    if (!image) continue
    decoded.get(image)?.close()
    decoded.delete(image)
  }
}

function canvasAvailable(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function'
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

/** Copies a frame into the atlas and repeats its edge texels into the gutter around it. */
function blitPadded(ctx: CanvasRenderingContext2D, image: CanvasImageSource, f: FrameRect, at: AtlasPlacement, pad: number): void {
  const { x: sx, y: sy, width: w, height: h } = f
  const { x: dx, y: dy } = at
  ctx.drawImage(image, sx, sy, w, h, dx, dy, w, h)
  if (pad <= 0) return
  // Edges: stretch the outermost row/column of texels over the gutter.
  ctx.drawImage(image, sx, sy, w, 1, dx, dy - pad, w, pad)
  ctx.drawImage(image, sx, sy + h - 1, w, 1, dx, dy + h, w, pad)
  ctx.drawImage(image, sx, sy, 1, h, dx - pad, dy, pad, h)
  ctx.drawImage(image, sx + w - 1, sy, 1, h, dx + w, dy, pad, h)
  // Corners.
  ctx.drawImage(image, sx, sy, 1, 1, dx - pad, dy - pad, pad, pad)
  ctx.drawImage(image, sx + w - 1, sy, 1, 1, dx + w, dy - pad, pad, pad)
  ctx.drawImage(image, sx, sy + h - 1, 1, 1, dx - pad, dy + h, pad, pad)
  ctx.drawImage(image, sx + w - 1, sy + h - 1, 1, 1, dx + w, dy + h, pad, pad)
}

/**
 * Gives fully transparent texels the average color of their visible
 * neighbours, a few texels deep, leaving alpha untouched. Pure on the pixel
 * array (RGBA, row-major), for tests.
 */
export function dilateAlpha(data: Uint8ClampedArray, width: number, height: number, passes = DILATE_PASSES): void {
  const filled = new Uint8Array(width * height)
  for (let i = 0; i < width * height; i++) filled[i] = data[i * 4 + 3]! > 0 ? 1 : 0
  const next: number[] = []
  for (let pass = 0; pass < passes; pass++) {
    next.length = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        if (filled[i]) continue
        let r = 0
        let g = 0
        let b = 0
        let n = 0
        for (let oy = -1; oy <= 1; oy++) {
          const yy = y + oy
          if (yy < 0 || yy >= height) continue
          for (let ox = -1; ox <= 1; ox++) {
            const xx = x + ox
            if ((ox === 0 && oy === 0) || xx < 0 || xx >= width) continue
            const j = yy * width + xx
            if (!filled[j]) continue
            r += data[j * 4]!
            g += data[j * 4 + 1]!
            b += data[j * 4 + 2]!
            n++
          }
        }
        if (n === 0) continue
        data[i * 4] = r / n
        data[i * 4 + 1] = g / n
        data[i * 4 + 2] = b / n
        next.push(i)
      }
    }
    if (next.length === 0) break
    for (const i of next) filled[i] = 1
  }
}

function configure(texture: Texture, filter: SpriteFilter, normal: boolean): Texture {
  texture.colorSpace = normal ? NoColorSpace : SRGBColorSpace
  texture.wrapS = ClampToEdgeWrapping
  texture.wrapT = ClampToEdgeWrapping
  if (filter === 'pixel') {
    texture.magFilter = NearestFilter
    texture.minFilter = NearestFilter
    texture.generateMipmaps = false
  } else {
    texture.magFilter = LinearFilter
    texture.minFilter = LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.anisotropy = 4
  }
  texture.needsUpdate = true
  return texture
}

/** Builds the textures and frame UVs for a loaded sheet image (and optional normal map of the same size). */
export function prepareSheet(image: SpriteImage, normal: SpriteImage | null, frames: readonly FrameRect[], filter: SpriteFilter): PreparedSheet {
  const { width, height } = image
  if (filter === 'pixel' || !canvasAvailable()) {
    const inset = filter === 'pixel' ? PIXEL_INSET : SMOOTH_INSET
    return {
      texture: configure(new Texture(image as never), filter, false),
      normalTexture: normal ? configure(new Texture(normal as never), filter, true) : null,
      uvs: frames.map((f) => frameUv(f, width, height, inset)),
    }
  }

  // Smooth: a single frame covering the image needs no atlas, only dilation.
  const whole = frames.length === 1 && frames[0]!.x === 0 && frames[0]!.y === 0 && frames[0]!.width === width && frames[0]!.height === height
  const plan = whole ? null : planPaddedAtlas(frames, ATLAS_PADDING)
  const build = (source: SpriteImage, isNormal: boolean): HTMLCanvasElement | null => {
    try {
      const canvas = plan ? makeCanvas(plan.width, plan.height) : makeCanvas(width, height)
      // (In memory, not on the graphics card: that rounds see-through colors otherwise.)
      const ctx = canvas.getContext('2d', { willReadFrequently: !isNormal })
      if (!ctx) return null
      const drawn = decoded.get(source) ?? source
      ctx.imageSmoothingEnabled = false
      if (plan) frames.forEach((f, i) => blitPadded(ctx, drawn as CanvasImageSource, f, plan.placements[i]!, ATLAS_PADDING))
      else ctx.drawImage(drawn as CanvasImageSource, 0, 0)
      return canvas
    } catch {
      return null
    }
  }
  const color = build(image, false)
  if (!color) {
    return {
      texture: configure(new Texture(image as never), filter, false),
      normalTexture: normal ? configure(new Texture(normal as never), filter, true) : null,
      uvs: frames.map((f) => frameUv(f, width, height, SMOOTH_INSET)),
    }
  }
  const normalCanvas = normal ? build(normal, true) : null
  const uvs = plan
    ? frames.map((f, i) => frameUv({ ...plan.placements[i]!, width: f.width, height: f.height }, plan.width, plan.height, SMOOTH_INSET))
    : frames.map((f) => frameUv(f, width, height, SMOOTH_INSET))
  return {
    texture: configure(new Texture(color), filter, false),
    normalTexture: normalCanvas ? configure(new Texture(normalCanvas), filter, true) : null,
    uvs,
  }
}
