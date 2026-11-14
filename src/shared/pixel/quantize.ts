/**
 * Palettes from images and images onto palettes, in OKLab (perceptual).
 *
 * - `extractPalette`: median cut for a good start, refined by weighted
 *   k-means over the image's distinct colors. Deterministic.
 * - `snapToPalette`: nearest palette color per pixel, optionally with
 *   ordered (Bayer) or error-diffusion (Floyd-Steinberg) dithering.
 * - `imageToPixelArt`: downscale a picture into readable pixel art.
 *
 * All functions work on plain RGBA buffers, so they also serve tools that
 * produce RGBA (3D renders, imported images).
 */
import { rgbToOklab, type Lab, type Rgba } from './color'
import { ditherThreshold, type DitherPattern, createRaster, type Raster } from './raster'
import { downscaleMode } from './transform'
import type { RgbaImage } from './png'

interface ColorBin {
  rgb: [number, number, number]
  lab: Lab
  count: number
}

function collectColors(img: RgbaImage, alphaThreshold: number): ColorBin[] {
  const map = new Map<number, ColorBin>()
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3]! < alphaThreshold) continue
    const key = (d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!
    const bin = map.get(key)
    if (bin) bin.count++
    else map.set(key, { rgb: [d[i]!, d[i + 1]!, d[i + 2]!], lab: rgbToOklab(d[i]!, d[i + 1]!, d[i + 2]!), count: 1 })
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.lab[0] - b.lab[0])
}

function medianCut(bins: ColorBin[], k: number): Lab[] {
  const boxes: ColorBin[][] = [bins]
  while (boxes.length < k) {
    let pick = -1
    let pickAxis = 0
    let pickScore = 0
    boxes.forEach((box, i) => {
      if (box.length < 2) return
      for (let axis = 0; axis < 3; axis++) {
        let lo = Infinity
        let hi = -Infinity
        let weight = 0
        for (const b of box) {
          lo = Math.min(lo, b.lab[axis]!)
          hi = Math.max(hi, b.lab[axis]!)
          weight += b.count
        }
        const score = (hi - lo) * Math.sqrt(weight) * (axis === 0 ? 1.2 : 1)
        if (score > pickScore) {
          pickScore = score
          pick = i
          pickAxis = axis
        }
      }
    })
    if (pick < 0) break
    const box = boxes[pick]!.slice().sort((a, b) => a.lab[pickAxis]! - b.lab[pickAxis]!)
    const total = box.reduce((s, b) => s + b.count, 0)
    let acc = 0
    let split = 1
    for (let i = 0; i < box.length - 1; i++) {
      acc += box[i]!.count
      if (acc >= total / 2) {
        split = i + 1
        break
      }
    }
    boxes.splice(pick, 1, box.slice(0, split), box.slice(split))
  }
  return boxes.map((box) => {
    const w = box.reduce((s, b) => s + b.count, 0)
    return [0, 1, 2].map((a) => box.reduce((s, b) => s + b.lab[a]! * b.count, 0) / w) as Lab
  })
}

function labToRgb(lab: Lab): [number, number, number] {
  const l = (lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2]) ** 3
  const m = (lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2]) ** 3
  const s = (lab[0] - 0.0894841775 * lab[1] - 1.291485548 * lab[2]) ** 3
  const f = (v: number) => {
    const c = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055
    return Math.max(0, Math.min(255, Math.round(c * 255)))
  }
  return [
    f(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    f(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    f(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ]
}

const dist2 = (a: Lab, b: Lab) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2

/**
 * Up to `count` colors that represent the image well, darkest first.
 * Pixels with alpha below `alphaThreshold` (default 128) are ignored.
 */
export function extractPalette(img: RgbaImage, count: number, options: { alphaThreshold?: number; iterations?: number } = {}): Rgba[] {
  const k = Math.max(1, Math.min(255, Math.round(count)))
  const bins = collectColors(img, options.alphaThreshold ?? 128)
  if (!bins.length) return []
  if (bins.length <= k) return bins.map((b) => [...b.rgb, 255] as Rgba).sort((a, b) => rgbToOklab(a[0], a[1], a[2])[0] - rgbToOklab(b[0], b[1], b[2])[0])
  let centers = medianCut(bins, k)
  const assign = new Int32Array(bins.length)
  for (let iter = 0; iter < (options.iterations ?? 12); iter++) {
    let moved = 0
    bins.forEach((b, i) => {
      let best = 0
      let bestD = Infinity
      centers.forEach((c, j) => {
        const d = dist2(b.lab, c)
        if (d < bestD) {
          bestD = d
          best = j
        }
      })
      if (assign[i] !== best) moved++
      assign[i] = best
    })
    const sums = centers.map(() => [0, 0, 0, 0])
    bins.forEach((b, i) => {
      const s = sums[assign[i]!]!
      s[0]! += b.lab[0] * b.count
      s[1]! += b.lab[1] * b.count
      s[2]! += b.lab[2] * b.count
      s[3]! += b.count
    })
    centers = centers.map((c, j) => (sums[j]![3]! ? [sums[j]![0]! / sums[j]![3]!, sums[j]![1]! / sums[j]![3]!, sums[j]![2]! / sums[j]![3]!] as Lab : c))
    if (iter > 0 && moved === 0) break
  }
  // Snap each center to the closest real image color: palettes of actual pixels stay crisp.
  const out = centers.map((c) => {
    let best = bins[0]!
    let bestD = Infinity
    for (const b of bins) {
      const d = dist2(b.lab, c)
      if (d < bestD) {
        bestD = d
        best = b
      }
    }
    return bestD < 0.0004 ? best.rgb : labToRgb(c)
  })
  // Colors a viewer cannot tell apart are one color (paper grain, compression noise).
  const kept: Rgba[] = []
  for (const rgb of out) {
    const lab = rgbToOklab(rgb[0], rgb[1], rgb[2])
    if (kept.some((k) => dist2(rgbToOklab(k[0], k[1], k[2]), lab) < 0.03 * 0.03)) continue
    kept.push([rgb[0], rgb[1], rgb[2], 255])
  }
  return kept.sort((a, b) => rgbToOklab(a[0], a[1], a[2])[0] - rgbToOklab(b[0], b[1], b[2])[0])
}

export type DitherMode = 'none' | 'ordered' | 'diffusion'

export interface SnapOptions {
  dither?: DitherMode
  /** 0..1 strength of dithering (default 0.5 ordered, 0.75 diffusion). */
  ditherStrength?: number
  pattern?: DitherPattern
  /** Pixels with alpha below this become transparent (default 128). */
  alphaThreshold?: number
}

/**
 * Maps RGBA pixels to palette indices (1-based; 0 = transparent).
 * `palette[i]` is pixel value i + 1.
 */
export function snapToPalette(img: RgbaImage, palette: readonly Rgba[], options: SnapOptions = {}): Raster {
  const out = createRaster(img.width, img.height)
  if (!palette.length) return out
  const labs = palette.map((c) => rgbToOklab(c[0], c[1], c[2]))
  const threshold = options.alphaThreshold ?? 128
  const mode = options.dither ?? 'none'
  const cache = new Map<number, number>()
  const nearest = (lab: Lab): number => {
    let best = 0
    let bestD = Infinity
    for (let j = 0; j < labs.length; j++) {
      const d = dist2(lab, labs[j]!)
      if (d < bestD) {
        bestD = d
        best = j
      }
    }
    return best
  }
  const d = img.data
  if (mode === 'diffusion') {
    const strength = options.ditherStrength ?? 0.75
    const err = new Float32Array(img.width * img.height * 3)
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const p = y * img.width + x
        if (d[p * 4 + 3]! < threshold) continue
        const base = rgbToOklab(d[p * 4]!, d[p * 4 + 1]!, d[p * 4 + 2]!)
        const lab: Lab = [base[0] + err[p * 3]!, base[1] + err[p * 3 + 1]!, base[2] + err[p * 3 + 2]!]
        const j = nearest(lab)
        out.data[p] = j + 1
        const e = [0, 1, 2].map((a) => (lab[a]! - labs[j]![a]!) * strength)
        const spread = (dx: number, dy: number, w: number) => {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || nx >= img.width || ny >= img.height) return
          const q = ny * img.width + nx
          if (d[q * 4 + 3]! < threshold) return
          for (let a = 0; a < 3; a++) err[q * 3 + a]! += e[a]! * w
        }
        spread(1, 0, 7 / 16)
        spread(-1, 1, 3 / 16)
        spread(0, 1, 5 / 16)
        spread(1, 1, 1 / 16)
      }
    }
    return out
  }
  const strength = options.ditherStrength ?? 0.5
  for (let p = 0; p < img.width * img.height; p++) {
    if (d[p * 4 + 3]! < threshold) continue
    const key = (d[p * 4]! << 16) | (d[p * 4 + 1]! << 8) | d[p * 4 + 2]!
    const lab = rgbToOklab(d[p * 4]!, d[p * 4 + 1]!, d[p * 4 + 2]!)
    if (mode === 'ordered') {
      // Pick between the two nearest colors by the pattern threshold.
      let a = 0
      let b = 0
      let da = Infinity
      let db = Infinity
      for (let j = 0; j < labs.length; j++) {
        const dd = dist2(lab, labs[j]!)
        if (dd < da) {
          b = a
          db = da
          a = j
          da = dd
        } else if (dd < db) {
          b = j
          db = dd
        }
      }
      const ra = Math.sqrt(da)
      const rb = Math.sqrt(db)
      const t = rb === Infinity ? 0 : (ra / (ra + rb)) * 2 * strength
      const x = p % img.width
      const y = Math.floor(p / img.width)
      out.data[p] = (t > ditherThreshold(options.pattern ?? 'bayer4', x, y) ? b : a) + 1
      continue
    }
    let j = cache.get(key)
    if (j === undefined) {
      j = nearest(lab)
      cache.set(key, j)
    }
    out.data[p] = j + 1
  }
  return out
}

export interface PixelizeOptions {
  /** Target size in pixels. */
  width: number
  height: number
  /** Palette to use; when omitted one with `colors` colors is extracted. */
  palette?: readonly Rgba[]
  colors?: number
  dither?: DitherMode
  /** How strongly dark, contrasting details (lines, eyes) win when shrinking (0..3, default 1.5). */
  detail?: number
}

/**
 * Turns a picture into pixel art of the given size: quantize at full size
 * (so colors are decided before detail is lost), then shrink by weighted
 * majority, favouring dark, high-contrast colors so lines and small features
 * stay readable. Returns indexed pixels and the palette they use.
 */
export function imageToPixelArt(img: RgbaImage, options: PixelizeOptions): { raster: Raster; palette: Rgba[] } {
  const palette = options.palette?.length ? options.palette.slice() : extractPalette(img, options.colors ?? 16)
  const full = snapToPalette(img, palette, { dither: 'none' })
  const detail = options.detail ?? 1.5
  const lums = palette.map((c) => rgbToOklab(c[0], c[1], c[2])[0])
  const mean = lums.reduce((s, l) => s + l, 0) / Math.max(1, lums.length)
  const weights = new Float32Array(256).fill(1)
  weights[0] = 1
  palette.forEach((_, i) => {
    // Darker than average and contrasting: weigh more.
    weights[i + 1] = 1 + detail * Math.max(0, mean - lums[i]!) * 2
  })
  // Transparent blocks: majority of alpha decides.
  const shrunk = downscaleMode(full, Math.max(1, Math.round(options.width)), Math.max(1, Math.round(options.height)), weights)
  const alpha = downscaleMode(full.data.some((v) => v === 0) ? { ...full, data: full.data.map((v) => (v ? 1 : 0)) } : full, shrunk.width, shrunk.height)
  if (full.data.some((v) => v === 0)) for (let i = 0; i < shrunk.data.length; i++) if (!alpha.data[i]) shrunk.data[i] = 0
  let raster = shrunk
  if (options.dither && options.dither !== 'none') {
    // Re-snap a box-filtered small image with dithering instead.
    const small = boxDownscale(img, shrunk.width, shrunk.height)
    raster = snapToPalette(small, palette, { dither: options.dither })
  }
  return { raster, palette: palette.slice() }
}

/** Average-color downscale of RGBA (alpha-weighted). */
export function boxDownscale(img: RgbaImage, w: number, h: number): RgbaImage {
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * img.height) / h)
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.height) / h))
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * img.width) / w)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.width) / w))
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let n = 0
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * img.width + xx) * 4
          const al = img.data[i + 3]!
          r += img.data[i]! * al
          g += img.data[i + 1]! * al
          b += img.data[i + 2]! * al
          a += al
          n++
        }
      }
      const o = (y * w + x) * 4
      if (a > 0) {
        out[o] = r / a
        out[o + 1] = g / a
        out[o + 2] = b / a
      }
      out[o + 3] = a / n
    }
  }
  return { width: w, height: h, data: out }
}

/** Indexed pixels to RGBA with a palette (`palette[i]` is value i + 1). */
export function indexedToRgba(r: Raster, palette: readonly Rgba[]): RgbaImage & { data: Uint8ClampedArray } {
  const out = new Uint8ClampedArray(r.width * r.height * 4)
  for (let i = 0; i < r.data.length; i++) {
    const v = r.data[i]!
    if (!v) continue
    const c = palette[v - 1]
    if (!c) continue
    out[i * 4] = c[0]
    out[i * 4 + 1] = c[1]
    out[i * 4 + 2] = c[2]
    out[i * 4 + 3] = c[3]
  }
  return { width: r.width, height: r.height, data: out }
}
