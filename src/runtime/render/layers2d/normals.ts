/**
 * Normal maps made from the art itself, so pixel art gets shaped 2D light
 * without anyone drawing one: the art is treated as a soft pillow (higher
 * away from its transparent edges) with a little relief from its brightness,
 * one normal per art pixel (crisp, like the art). Also the art's average
 * color (the light a glowing sprite gives off).
 *
 * `normalsFromPixels` is pure (unit tested); the texture helpers read the
 * pixels of a sprite texture once and cache the result per texture.
 */
import { DataTexture, NearestFilter, NoColorSpace, RGBAFormat, UnsignedByteType, type Texture } from 'three'

export interface Pixels {
  /** RGBA, rows bottom to top (texture v order). */
  data: Uint8ClampedArray | Uint8Array
  width: number
  height: number
}

/** How far (in pixels) the pillow rises from an edge before it is flat on top. */
const PILLOW = 3

/**
 * Normals (RGBA bytes, rows bottom to top, xyz * 0.5 + 0.5) for art pixels.
 * Transparent pixels face the viewer.
 */
export function normalsFromPixels(pixels: Pixels, strength = 1): Uint8Array {
  const { data, width: w, height: h } = pixels
  const n = w * h
  const inside = new Uint8Array(n)
  for (let i = 0; i < n; i++) inside[i] = data[i * 4 + 3]! >= 128 ? 1 : 0
  // Chamfer distance to the nearest transparent pixel (or the image edge), capped.
  const dist = new Float32Array(n)
  const far = PILLOW + 1
  for (let i = 0; i < n; i++) dist[i] = inside[i] ? far : 0
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : dist[y * w + x]!)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!inside[i]) continue
      dist[i] = Math.min(dist[i]!, at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414)
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      if (!inside[i]) continue
      dist[i] = Math.min(dist[i]!, at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414)
    }
  }
  // Height: pillow plus a little relief from brightness.
  const height = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    if (!inside[i]) continue
    const t = Math.min(1, dist[i]! / PILLOW)
    const pillow = Math.sin((t * Math.PI) / 2)
    const r = data[i * 4]!
    const g = data[i * 4 + 1]!
    const b = data[i * 4 + 2]!
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
    height[i] = pillow * 1.6 + lum * 0.55
  }
  const out = new Uint8Array(n * 4)
  const hAt = (x: number, y: number, fallback: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return 0
    const i = y * w + x
    return inside[i] ? height[i]! : Math.min(fallback, 0)
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      let nx = 0
      let ny = 0
      if (inside[i]) {
        const c = height[i]!
        nx = -(hAt(x + 1, y, c) - hAt(x - 1, y, c)) * 0.5 * strength
        ny = -(hAt(x, y + 1, c) - hAt(x, y - 1, c)) * 0.5 * strength
      }
      const len = Math.hypot(nx, ny, 1)
      out[i * 4] = Math.round(((nx / len) * 0.5 + 0.5) * 255)
      out[i * 4 + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255)
      out[i * 4 + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255)
      out[i * 4 + 3] = 255
    }
  }
  return out
}

/** Average color (0..1, display values) of the art's opaque pixels, brightened toward its lighter half. */
export function averageColor(pixels: Pixels): [number, number, number] {
  const { data, width, height } = pixels
  let r = 0
  let g = 0
  let b = 0
  let count = 0
  for (let i = 0; i < width * height; i++) {
    if (data[i * 4 + 3]! < 128) continue
    const pr = data[i * 4]!
    const pg = data[i * 4 + 1]!
    const pb = data[i * 4 + 2]!
    // Lighter pixels count more: a glow is the color of the light parts.
    const w = 0.25 + (Math.max(pr, pg, pb) / 255) ** 2
    r += pr * w
    g += pg * w
    b += pb * w
    count += w
  }
  if (count === 0) return [1, 1, 1]
  const out: [number, number, number] = [r / count / 255, g / count / 255, b / count / 255]
  const max = Math.max(...out)
  return max > 0 ? (out.map((c) => Math.min(1, (c / max) * 0.6 + c * 0.4)) as [number, number, number]) : [1, 1, 1]
}

type Source = { width: number; height: number } & CanvasImageSource

/** Pixels of a sprite texture in texture order (rows bottom to top), or null when they cannot be read. */
export function texturePixels(texture: Texture): Pixels | null {
  const image = texture.image as (Source & { data?: ArrayLike<number> }) | null
  if (!image || !image.width || !image.height) return null
  const width = image.width
  const height = image.height
  if (image.data) {
    const data = new Uint8ClampedArray(image.data as ArrayLike<number>)
    return { data: texture.flipY ? flipRows(data, width, height) : data, width, height }
  }
  if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') return null
  try {
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height })
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
    if (!ctx) return null
    ctx.drawImage(image, 0, 0)
    const rows = ctx.getImageData(0, 0, width, height).data
    // Canvas rows run top to bottom; textures uploaded with flipY have v = 0 at the bottom.
    return { data: texture.flipY ? flipRows(rows, width, height) : rows, width, height }
  } catch {
    return null
  }
}

function flipRows(data: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length)
  const row = width * 4
  for (let y = 0; y < height; y++) out.set(data.subarray(y * row, y * row + row), (height - 1 - y) * row)
  return out
}

const normalCache = new WeakMap<Texture, Texture | null>()
const colorCache = new WeakMap<Texture, [number, number, number]>()

/** A normal map made from a sprite texture's art (cached; null when its pixels cannot be read). */
export function generatedNormalTexture(texture: Texture): Texture | null {
  if (normalCache.has(texture)) return normalCache.get(texture)!
  const pixels = texturePixels(texture)
  let result: Texture | null = null
  if (pixels) {
    const data = normalsFromPixels(pixels)
    const normal = new DataTexture(data, pixels.width, pixels.height, RGBAFormat, UnsignedByteType)
    normal.colorSpace = NoColorSpace
    normal.magFilter = NearestFilter
    normal.minFilter = NearestFilter
    normal.generateMipmaps = false
    normal.flipY = false
    normal.needsUpdate = true
    result = normal
    texture.addEventListener('dispose', () => normal.dispose())
  }
  normalCache.set(texture, result)
  return result
}

/** The art's glow color (display values, 0..1), cached per texture. */
export function textureGlowColor(texture: Texture): [number, number, number] {
  const cached = colorCache.get(texture)
  if (cached) return cached
  const pixels = texturePixels(texture)
  const color = pixels ? averageColor(pixels) : ([1, 0.85, 0.6] as [number, number, number])
  colorCache.set(texture, color)
  return color
}
