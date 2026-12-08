/**
 * CPU copies of sprite textures' alpha, so picking can ignore transparent
 * pixels (click through the empty corners of a sprite to what is behind).
 * Read back lazily on the first pick that hits a texture and cached per
 * texture (one byte per texel); a reloaded image is a new texture.
 */
import type { Texture } from 'three'

interface Mask {
  width: number
  height: number
  alpha: Uint8Array
  flipY: boolean
}

const masks = new WeakMap<Texture, Mask | null>()
let canvas: HTMLCanvasElement | null = null

/** Largest texture read back (bigger ones are treated as opaque). */
const MAX_TEXELS = 4096 * 4096

function readMask(texture: Texture): Mask | null {
  const image = texture.image as (CanvasImageSource & { width: number; height: number; data?: unknown }) | null
  // Data textures (placeholders) and missing images count as opaque.
  if (!image || image.data !== undefined || !(image.width > 0) || !(image.height > 0)) return null
  if (image.width * image.height > MAX_TEXELS || typeof document === 'undefined') return null
  try {
    canvas ??= document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.clearRect(0, 0, image.width, image.height)
    ctx.drawImage(image, 0, 0)
    const rgba = ctx.getImageData(0, 0, image.width, image.height).data
    const alpha = new Uint8Array(image.width * image.height)
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]!
    // Free the canvas memory; the mask is all we keep.
    canvas.width = 1
    canvas.height = 1
    return { width: image.width, height: image.height, alpha, flipY: texture.flipY }
  } catch {
    // Tainted or undecodable: treat as opaque.
    return null
  }
}

/**
 * Gives a texture its alpha mask without reading it back (pixels a caller already has; tests in Node,
 * which has no canvas). `alpha`: one byte per texel, top row first.
 */
export function rememberAlphaMask(texture: Texture, mask: { width: number; height: number; alpha: Uint8Array; flipY?: boolean }): void {
  masks.set(texture, { width: mask.width, height: mask.height, alpha: mask.alpha, flipY: mask.flipY ?? texture.flipY })
}

/**
 * Alpha (0..1) of `texture` at texture coordinates (u, v), nearest texel.
 * Returns 1 when the texture cannot be read (placeholders, huge images).
 */
export function alphaAt(texture: Texture, u: number, v: number): number {
  let mask = masks.get(texture)
  if (mask === undefined) {
    mask = readMask(texture)
    masks.set(texture, mask)
  }
  if (!mask) return 1
  return sampleMask(mask.alpha, mask.width, mask.height, u, v, mask.flipY) / 255
}

/** Nearest-texel lookup in a top-down alpha array; `flipY` textures have v = 0 at the bottom row. Pure, for tests. */
export function sampleMask(alpha: ArrayLike<number>, width: number, height: number, u: number, v: number, flipY: boolean): number {
  const x = Math.min(width - 1, Math.max(0, Math.floor(u * width)))
  const row = flipY ? (1 - v) * height : v * height
  const y = Math.min(height - 1, Math.max(0, Math.floor(row)))
  return alpha[y * width + x] ?? 255
}
