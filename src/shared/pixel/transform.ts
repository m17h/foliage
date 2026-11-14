/**
 * Rotating and scaling pixel art without blur or mixed pixel sizes.
 *
 * Approaches compared on small sprites (see transform.test.ts):
 * - Nearest-neighbor rotation: fast, but breaks 1 px lines into dotted
 *   stair steps and drops single pixels (eyes vanish).
 * - Three-shear (Paeth) rotation: keeps every pixel but skews shapes and
 *   doubles lines at most angles.
 * - RotSprite (Xenowhirl): upscale 8x with Scale2x three times (which
 *   rounds diagonals instead of blocking them), rotate the big image with
 *   nearest-neighbor, sample back down. Lines stay connected and 1 px wide,
 *   features survive. This is what we use, through the engine's one
 *   rotation (rotsprite.ts, shared with layered characters): each output
 *   pixel takes the most common colour of 16 samples of its 8x8 block
 *   (ties go to the centre) and is drawn only when enough of them are
 *   opaque. Compared with 4 centre samples it keeps small features (a sword's
 *   guard, a belt, an eye) attached at every angle.
 *
 * Arbitrary scaling uses the same pipeline (Scale2x up, then sample).
 */
import { createRaster, type Raster } from './raster'
import { rotation, transformImage } from './rotsprite'

/** Scale2x / EPX on indexed pixels: doubles the size, rounding diagonal edges. */
export function scale2x(src: Raster): Raster {
  const { width: w, height: h, data } = src
  const out = createRaster(w * 2, h * 2)
  const W = w * 2
  const at = (x: number, y: number) => data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]!
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = at(x, y)
      const a = at(x, y - 1)
      const b = at(x + 1, y)
      const c = at(x - 1, y)
      const d = at(x, y + 1)
      let e0 = p
      let e1 = p
      let e2 = p
      let e3 = p
      if (a !== d && c !== b) {
        if (c === a) e0 = a
        if (a === b) e1 = b
        if (d === c) e2 = c
        if (b === d) e3 = d
      }
      const o = y * 2 * W + x * 2
      out.data[o] = e0
      out.data[o + 1] = e1
      out.data[o + W] = e2
      out.data[o + W + 1] = e3
    }
  }
  return out
}

/** Scale3x (AdvMAME3x) on indexed pixels. */
export function scale3x(src: Raster): Raster {
  const { width: w, height: h, data } = src
  const out = createRaster(w * 3, h * 3)
  const W = w * 3
  const at = (x: number, y: number) => data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]!
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const A = at(x - 1, y - 1), B = at(x, y - 1), C = at(x + 1, y - 1)
      const D = at(x - 1, y), E = at(x, y), F = at(x + 1, y)
      const G = at(x - 1, y + 1), H = at(x, y + 1), I = at(x + 1, y + 1)
      let e = [E, E, E, E, E, E, E, E, E]
      if (B !== H && D !== F) {
        e = [
          D === B ? D : E,
          (D === B && E !== C) || (B === F && E !== A) ? B : E,
          B === F ? F : E,
          (D === B && E !== G) || (D === H && E !== A) ? D : E,
          E,
          (B === F && E !== I) || (H === F && E !== C) ? F : E,
          D === H ? D : E,
          (D === H && E !== I) || (H === F && E !== G) ? H : E,
          H === F ? F : E,
        ]
      }
      const o = y * 3 * W + x * 3
      for (let k = 0; k < 9; k++) out.data[o + Math.floor(k / 3) * W + (k % 3)] = e[k]!
    }
  }
  return out
}

export interface RotateOptions {
  /** Degrees, clockwise. */
  angle: number
  /** Center of rotation in source pixels (default the image center). */
  center?: [number, number]
  /** Output size (default: grown to fit the rotated image; `same` keeps the source size). */
  fit?: 'grow' | 'same'
  method?: 'rotsprite' | 'nearest'
}

/** Rotates indexed art by any angle with RotSprite (default) or nearest-neighbor. */
export function rotateArt(src: Raster, options: RotateOptions): Raster {
  const rad = (options.angle * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const cx = options.center?.[0] ?? src.width / 2
  const cy = options.center?.[1] ?? src.height / 2
  let ow = src.width
  let oh = src.height
  let ox = 0
  let oy = 0
  if (options.fit !== 'same') {
    const corners: [number, number][] = [[0, 0], [src.width, 0], [0, src.height], [src.width, src.height]]
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const [x, y] of corners) {
      const rx = cx + (x - cx) * cos - (y - cy) * sin
      const ry = cy + (x - cx) * sin + (y - cy) * cos
      minX = Math.min(minX, rx)
      minY = Math.min(minY, ry)
      maxX = Math.max(maxX, rx)
      maxY = Math.max(maxY, ry)
    }
    ow = Math.ceil(maxX - minX - 1e-6)
    oh = Math.ceil(maxY - minY - 1e-6)
    ox = Math.round(minX)
    oy = Math.round(minY)
  }
  const out = createRaster(Math.max(1, ow), Math.max(1, oh))
  if (options.method === 'nearest') {
    for (let y = 0; y < out.height; y++) {
      for (let x = 0; x < out.width; x++) {
        const px = x + ox + 0.5 - cx
        const py = y + oy + 0.5 - cy
        const sx = Math.floor(cx + px * cos + py * sin)
        const sy = Math.floor(cy - px * sin + py * cos)
        if (sx >= 0 && sy >= 0 && sx < src.width && sy < src.height) out.data[y * out.width + x] = src.data[sy * src.width + sx]!
      }
    }
    return out
  }
  // Palette indices as colours (0 is transparent): the shared RotSprite returns, per pixel, the source pixel it shows.
  const rgba = new Uint8ClampedArray(src.width * src.height * 4)
  for (let i = 0; i < src.data.length; i++) {
    const v = src.data[i]!
    if (!v) continue
    rgba[i * 4] = v
    rgba[i * 4 + 3] = 255
  }
  const placed = transformImage({ image: { width: src.width, height: src.height, data: rgba }, pivot: [cx, cy], at: [cx - ox, cy - oy], matrix: rotation(options.angle), method: 'clean' })
  if (!placed?.index) return out
  for (let y = 0; y < placed.height; y++) {
    const ty = placed.y + y
    if (ty < 0 || ty >= out.height) continue
    for (let x = 0; x < placed.width; x++) {
      const tx = placed.x + x
      const from = placed.index[y * placed.width + x]!
      if (from >= 0 && tx >= 0 && tx < out.width) out.data[ty * out.width + tx] = src.data[from]!
    }
  }
  return out
}

/** Scales indexed art by any factor (or to a size) keeping single-size pixels. */
export function scaleArt(src: Raster, sx: number, sy = sx): Raster {
  const w = Math.max(1, Math.round(src.width * sx))
  const h = Math.max(1, Math.round(src.height * sy))
  const intX = Number.isInteger(sx) && sx >= 1
  const intY = Number.isInteger(sy) && sy >= 1
  const out = createRaster(w, h)
  if (intX && intY) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.data[y * w + x] = src.data[Math.floor(y / sy) * src.width + Math.floor(x / sx)]!
    return out
  }
  if (sx < 1 && sy < 1) return downscaleMode(src, w, h)
  const big = scale2x(scale2x(scale2x(src)))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const fx = Math.floor(((x + 0.5) / w) * big.width)
      const fy = Math.floor(((y + 0.5) / h) * big.height)
      out.data[y * w + x] = big.data[Math.min(big.height - 1, fy) * big.width + Math.min(big.width - 1, fx)]!
    }
  }
  return out
}

/**
 * Downscale by majority per block. `weights` (optional, per value) favour
 * important colors such as outlines so thin dark lines survive.
 */
export function downscaleMode(src: Raster, w: number, h: number, weights?: Float32Array): Raster {
  const out = createRaster(w, h)
  const counts = new Float32Array(256)
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * src.height) / h)
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.height) / h))
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * src.width) / w)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.width) / w))
      counts.fill(0)
      let total = 0
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const v = src.data[yy * src.width + xx]!
          counts[v]! += weights ? weights[v]! : 1
          total++
        }
      }
      // Transparent only when most of the block is empty.
      const empty = counts[0]!
      counts[0] = 0
      let best = 0
      let bestCount = 0
      for (let v = 1; v < 256; v++) if (counts[v]! > bestCount) {
        best = v
        bestCount = counts[v]!
      }
      out.data[y * w + x] = empty / Math.max(1, total) > 0.5 && !weights ? 0 : empty > bestCount * 1.5 ? 0 : best
    }
  }
  return out
}
