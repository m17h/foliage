/**
 * What an `auto` collider fits on a sprite: the drawn body, not the frame
 * around it. Sheets often leave room in each frame (for a sword swing, a
 * jump, a shadow), so the frame can be far bigger than the character: the
 * 2D kit's adventurer is drawn about 1.5 m tall in a 3.9 x 3 m frame.
 *
 *   - 2D kit sprites: the collision the kit declares for the item in that
 *     view (the size `set_up_character` and the kit's objects use).
 *   - Any other sprite: the tight box around its non-transparent pixels in
 *     its rest pose: every frame of its "idle" animation (all directions),
 *     else the frame the sprite shows when not animated. One size for the
 *     whole animation, so the collider does not change from frame to frame.
 *   - Nothing readable (fully transparent, pixels not readable): the frame.
 *
 * Pure apart from reading an image's pixels once (lazily, when an `auto`
 * collider first asks).
 */
import { kitFacts, parseKitSprite } from '@shared/kit2d/catalog'
import type { PixelImage } from '@shared/rig/image'
import type { FrameRect } from '@shared/sprite'

/** A sprite's drawn body in the entity's local space (before scale), as `auto` fits it. */
export interface SpriteFit {
  shape: 'box' | 'capsule' | 'sphere'
  width: number
  height: number
  centerX: number
  centerY: number
}

/** Non-transparent pixels of a frame: frame pixel coordinates (y down), x1 and y1 exclusive. */
export interface OpaqueRect {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** A pixel counts as drawn from this alpha (of 255): faint glows and anti-aliasing fringes do not. */
export const OPAQUE_ALPHA = 16

/** The non-transparent box of each frame (null: the frame is fully transparent). */
export function opaqueRects(pixels: PixelImage, frames: readonly FrameRect[]): (OpaqueRect | null)[] {
  const { width: W, height: H, data } = pixels
  return frames.map((f) => {
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    const right = Math.min(W, f.x + f.width)
    const bottom = Math.min(H, f.y + f.height)
    for (let y = Math.max(0, f.y); y < bottom; y++) {
      const row = y * W
      for (let x = Math.max(0, f.x); x < right; x++) {
        if (data[(row + x) * 4 + 3]! < OPAQUE_ALPHA) continue
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        y1 = y
      }
    }
    return Number.isFinite(x0) ? { x0: x0 - f.x, y0: y0 - f.y, x1: x1 + 1 - f.x, y1: y1 + 1 - f.y } : null
  })
}

/** The 2D kit's declared collision for a kit sprite (`builtin:kit/...`), or null for other images or kit items without one. */
export function kitFit(image: string): SpriteFit | null {
  const kit = parseKitSprite(image)
  const c = kit ? kitFacts(kit).collider : null
  if (!c) return null
  return { shape: c.shape === 'circle' ? 'sphere' : c.shape, width: c.size[0], height: c.size[1], centerX: c.offset[0], centerY: c.offset[1] }
}

/**
 * The box around what `indices` frames draw, in the entity's local space
 * (unflipped): each frame placed with its pivot on the origin, as the quad
 * is (render/sprites quadLayout). Null when none of them draws anything.
 */
export function drawnFit(frames: readonly FrameRect[], indices: readonly number[], rects: readonly (OpaqueRect | null)[], pixelsPerUnit: number): SpriteFit | null {
  const ppu = pixelsPerUnit > 0 ? pixelsPerUnit : 1
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const i of new Set(indices)) {
    const f = frames[i]
    const r = rects[i]
    if (!f || !r) continue
    // Pivot in frame pixels from the left and from the bottom.
    const px = f.pivot[0] * f.width
    const py = f.pivot[1] * f.height
    minX = Math.min(minX, (r.x0 - px) / ppu)
    maxX = Math.max(maxX, (r.x1 - px) / ppu)
    minY = Math.min(minY, (f.height - r.y1 - py) / ppu)
    maxY = Math.max(maxY, (f.height - r.y0 - py) / ppu)
  }
  if (!Number.isFinite(minX)) return null
  return { shape: 'box', width: maxX - minX, height: maxY - minY, centerX: (minX + maxX) / 2, centerY: (minY + maxY) / 2 }
}

/** A fit for a flipped sprite: mirrored around the pivot, as the quad is. */
export function mirrorFit(fit: SpriteFit, flipX: boolean, flipY: boolean): SpriteFit {
  return flipX || flipY ? { ...fit, centerX: flipX ? -fit.centerX : fit.centerX, centerY: flipY ? -fit.centerY : fit.centerY } : fit
}

/** Pixels of a loaded image: raw images as they are; browser images drawn into a canvas once. Null when they cannot be read (no canvas, a cross-origin image). */
export function readPixels(image: { width: number; height: number }): PixelImage | null {
  if ('data' in image && (image as PixelImage).data instanceof Uint8ClampedArray) return image as PixelImage
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(image as CanvasImageSource, 0, 0)
    return { width: image.width, height: image.height, data: ctx.getImageData(0, 0, image.width, image.height).data }
  } catch {
    return null
  }
}

/** The opaque boxes of a sheet's frames, read on first use and kept (the pixels are not). */
export function lazyOpaque(image: { width: number; height: number }, frames: readonly FrameRect[]): () => readonly (OpaqueRect | null)[] | null {
  let source: { width: number; height: number } | null = image
  let rects: readonly (OpaqueRect | null)[] | null | undefined
  return () => {
    if (rects !== undefined) return rects
    const pixels = source ? readPixels(source) : null
    source = null
    rects = pixels ? opaqueRects(pixels, frames) : null
    return rects
  }
}
