/**
 * Plain RGBA pixel images used by the rig composer. Pure (no DOM): the
 * renderer decodes images into these, tests build them by hand.
 */

export interface PixelImage {
  readonly width: number
  readonly height: number
  /** RGBA, row-major, top row first, not premultiplied. */
  readonly data: Uint8ClampedArray
}

export function createImage(width: number, height: number): PixelImage {
  return { width, height, data: new Uint8ClampedArray(Math.max(0, width * height * 4)) }
}

export function cloneImage(image: PixelImage): PixelImage {
  return { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) }
}

/** Copies a rectangle of an image (clipped to the image). */
export function cropImage(image: PixelImage, x: number, y: number, width: number, height: number): PixelImage {
  const out = createImage(width, height)
  for (let j = 0; j < height; j++) {
    const sy = y + j
    if (sy < 0 || sy >= image.height) continue
    for (let i = 0; i < width; i++) {
      const sx = x + i
      if (sx < 0 || sx >= image.width) continue
      const s = (sy * image.width + sx) * 4
      const d = (j * width + i) * 4
      out.data[d] = image.data[s]!
      out.data[d + 1] = image.data[s + 1]!
      out.data[d + 2] = image.data[s + 2]!
      out.data[d + 3] = image.data[s + 3]!
    }
  }
  return out
}

/** "#rrggbb" / "#rgb" -> [r, g, b]. */
export function parseHex(hex: string): [number, number, number] {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const n = parseInt(h, 16)
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [255, 255, 255]
}

/** FNV-1a hash of an image's pixels (dedupe of identical frames). */
export function hashImage(image: PixelImage, seed = 0x811c9dc5): number {
  let h = seed >>> 0
  const d = image.data
  for (let i = 0; i < d.length; i++) {
    h ^= d[i]!
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

export function sameImage(a: PixelImage, b: PixelImage): boolean {
  if (a.width !== b.width || a.height !== b.height) return false
  const x = a.data
  const y = b.data
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
  return true
}

/** Bounding box of pixels with alpha > 0, or null when the image is empty. */
export function opaqueBounds(image: PixelImage): { x: number; y: number; width: number; height: number } | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (image.data[(y * image.width + x) * 4 + 3]! === 0) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

/** Draws `src` over `dst` at (dx, dy) with source-over alpha blending. */
export function blendOver(dst: PixelImage, src: PixelImage, dx: number, dy: number): void {
  for (let y = 0; y < src.height; y++) {
    const ty = dy + y
    if (ty < 0 || ty >= dst.height) continue
    for (let x = 0; x < src.width; x++) {
      const tx = dx + x
      if (tx < 0 || tx >= dst.width) continue
      const s = (y * src.width + x) * 4
      const a = src.data[s + 3]!
      if (a === 0) continue
      const d = (ty * dst.width + tx) * 4
      blendPixel(dst.data, d, src.data[s]!, src.data[s + 1]!, src.data[s + 2]!, a)
    }
  }
}

/** Source-over of one colour onto `data` at byte offset `d`. */
export function blendPixel(data: Uint8ClampedArray, d: number, r: number, g: number, b: number, a: number): void {
  if (a >= 255) {
    data[d] = r
    data[d + 1] = g
    data[d + 2] = b
    data[d + 3] = 255
    return
  }
  const da = data[d + 3]!
  if (da === 0) {
    data[d] = r
    data[d + 1] = g
    data[d + 2] = b
    data[d + 3] = a
    return
  }
  const sa = a / 255
  const dA = da / 255
  const outA = sa + dA * (1 - sa)
  data[d] = Math.round((r * sa + data[d]! * dA * (1 - sa)) / outA)
  data[d + 1] = Math.round((g * sa + data[d + 1]! * dA * (1 - sa)) / outA)
  data[d + 2] = Math.round((b * sa + data[d + 2]! * dA * (1 - sa)) / outA)
  data[d + 3] = Math.round(outA * 255)
}

/** Nearest-neighbour enlargement by a whole factor (contact sheets). */
export function upscale(image: PixelImage, factor: number): PixelImage {
  const f = Math.max(1, Math.floor(factor))
  const out = createImage(image.width * f, image.height * f)
  for (let y = 0; y < out.height; y++) {
    const sy = Math.floor(y / f)
    for (let x = 0; x < out.width; x++) {
      const s = (sy * image.width + Math.floor(x / f)) * 4
      const d = (y * out.width + x) * 4
      out.data[d] = image.data[s]!
      out.data[d + 1] = image.data[s + 1]!
      out.data[d + 2] = image.data[s + 2]!
      out.data[d + 3] = image.data[s + 3]!
    }
  }
  return out
}

/** Fills a rectangle with a colour (clipped). */
export function fillRect(image: PixelImage, x: number, y: number, width: number, height: number, rgba: readonly [number, number, number, number]): void {
  for (let j = Math.max(0, y); j < Math.min(image.height, y + height); j++) {
    for (let i = Math.max(0, x); i < Math.min(image.width, x + width); i++) {
      const d = (j * image.width + i) * 4
      if (rgba[3] >= 255) {
        image.data[d] = rgba[0]
        image.data[d + 1] = rgba[1]
        image.data[d + 2] = rgba[2]
        image.data[d + 3] = 255
      } else blendPixel(image.data, d, rgba[0], rgba[1], rgba[2], rgba[3])
    }
  }
}
