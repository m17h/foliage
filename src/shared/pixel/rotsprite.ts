/**
 * Turning, scaling and placing pixel art on a pixel grid: the one rotation
 * of the engine (Pixel Studio, paint scripts, part animation and layered
 * characters all use it; `rotateArt` in transform.ts wraps it for indexed art).
 *
 * Pixel art cannot be rotated like a photo: filtering smears it and plain
 * nearest-neighbour sampling drops and doubles pixels, which breaks lines.
 * The `clean` method is a RotSprite-style rotation: the part is enlarged 8x
 * with Scale2x three times (which keeps edges and diagonals as shapes rather
 * than staircases), the enlarged image is sampled under each destination
 * pixel at 4 x 4 points, and the colour seen most often wins. Every result
 * pixel is one of the part's own colours, lines keep a single-pixel weight,
 * and turns of 0, 90, 180 and 270 degrees are exact copies.
 *
 * Results carry, per destination pixel, the index of the source pixel it
 * shows, so normal maps follow the colour pixels exactly.
 */
/** RGBA, row-major, not premultiplied (a decoded PNG, a layered character's part). */
export interface PixelImage {
  readonly width: number
  readonly height: number
  readonly data: Uint8ClampedArray
}

export type RotationMethod = 'clean' | 'nearest' | 'smooth'

/** A part drawn on the frame grid: pixels relative to the frame's top-left at (x, y). */
export interface Raster {
  x: number
  y: number
  width: number
  height: number
  /** Source pixel index (y * width + x of the part image) per pixel, -1 where nothing is drawn. Null for `smooth`. */
  index: Int32Array | null
  /** RGBA of the drawn pixels. */
  color: Uint8ClampedArray
}

/** 2 x 2 linear map (part pixels -> frame pixels), y down: [a, b, c, d] maps (x, y) to (a x + b y, c x + d y). */
export type Mat2 = [number, number, number, number]

export function rotation(degrees: number): Mat2 {
  const r = (degrees * Math.PI) / 180
  const c = Math.cos(r)
  const s = Math.sin(r)
  // y down: positive angles turn clockwise on screen.
  return [c, -s, s, c]
}

export function multiply(m: Mat2, n: Mat2): Mat2 {
  return [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3]]
}

export function apply(m: Mat2, x: number, y: number): [number, number] {
  return [m[0] * x + m[1] * y, m[2] * x + m[3] * y]
}

function invert(m: Mat2): Mat2 | null {
  const det = m[0] * m[3] - m[1] * m[2]
  if (Math.abs(det) < 1e-9) return null
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det]
}

/** The map is a whole-pixel permutation (0/90/180/270 degrees with flips, unit scale). */
function exact(m: Mat2): boolean {
  const near = (v: number, t: number) => Math.abs(v - t) < 1e-6
  const unit = (v: number) => near(v, 1) || near(v, -1)
  return (near(m[1], 0) && near(m[2], 0) && unit(m[0]) && unit(m[3])) || (near(m[0], 0) && near(m[3], 0) && unit(m[1]) && unit(m[2]))
}

// --- Scale2x x3 --------------------------------------------------------------------------

/** Enlarged index maps, cached per image object. */
const scale8Cache = new WeakMap<PixelImage, Int32Array>()

/** Packed RGBA of each pixel, 0 for fully transparent ones (all transparent pixels compare equal). */
function packed(image: PixelImage): Uint32Array {
  const out = new Uint32Array(image.width * image.height)
  const d = image.data
  for (let i = 0; i < out.length; i++) {
    const a = d[i * 4 + 3]!
    out[i] = a === 0 ? 0 : ((d[i * 4]! << 24) | (d[i * 4 + 1]! << 16) | (d[i * 4 + 2]! << 8) | a) >>> 0
  }
  return out
}

/**
 * One Scale2x (EPX) pass over an index map: each pixel becomes 2 x 2, and a
 * corner takes the neighbours' colour where two neighbours agree, which
 * rounds staircases into diagonals.
 */
function scale2x(src: Int32Array, w: number, h: number, colors: Uint32Array): Int32Array {
  const out = new Int32Array(w * 2 * h * 2)
  const ow = w * 2
  const col = (i: number) => (i < 0 ? 0 : colors[i]!)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = src[y * w + x]!
      const a = y > 0 ? src[(y - 1) * w + x]! : -1
      const b = x < w - 1 ? src[y * w + x + 1]! : -1
      const c = x > 0 ? src[y * w + x - 1]! : -1
      const d = y < h - 1 ? src[(y + 1) * w + x]! : -1
      const A = col(a)
      const B = col(b)
      const C = col(c)
      const D = col(d)
      let e0 = p
      let e1 = p
      let e2 = p
      let e3 = p
      if (A !== D && C !== B) {
        if (C === A) e0 = a
        if (A === B) e1 = b
        if (D === C) e2 = c
        if (B === D) e3 = d
      }
      const o = y * 2 * ow + x * 2
      out[o] = e0
      out[o + 1] = e1
      out[o + ow] = e2
      out[o + ow + 1] = e3
    }
  }
  return out
}

/** The image enlarged 8x (Scale2x three times) as source-pixel indices (-1 transparent). */
export function scale8x(image: PixelImage): Int32Array {
  const cached = scale8Cache.get(image)
  if (cached) return cached
  const colors = packed(image)
  let map: Int32Array = new Int32Array(image.width * image.height)
  for (let i = 0; i < map.length; i++) map[i] = colors[i] === 0 ? -1 : i
  let w = image.width
  let h = image.height
  for (let pass = 0; pass < 3; pass++) {
    map = scale2x(map, w, h, colors)
    w *= 2
    h *= 2
  }
  scale8Cache.set(image, map)
  return map
}

// --- transform ------------------------------------------------------------------------------

export interface TransformInput {
  image: PixelImage
  /** Pivot in the part image (continuous coordinates). */
  pivot: [number, number]
  /** Where the pivot lands on the frame (continuous coordinates; snapped by the caller). */
  at: [number, number]
  /** Part pixels -> frame pixels. */
  matrix: Mat2
  method: RotationMethod
}

/** Tuning of the `clean` rotation: how many of the 16 samples must be opaque for a pixel to be drawn. */
export const rasterTuning = { opaqueMin: 5 }

const EMPTY = new Uint32Array(0)
const packedCache = new WeakMap<PixelImage, Uint32Array>()
function packedColors(image: PixelImage): Uint32Array {
  let p = packedCache.get(image)
  if (!p) packedCache.set(image, (p = packed(image)))
  return p
}

const SUB = 4
const SUB_OFFSETS = Array.from({ length: SUB }, (_, k) => (k + 0.5) / SUB - 0.5)
/** Sub-samples ordered from the centre outwards: ties go to the colour seen nearest the pixel's centre. */
const SUB_ORDER = (() => {
  const list: [number, number][] = []
  for (let j = 0; j < SUB; j++) for (let i = 0; i < SUB; i++) list.push([SUB_OFFSETS[i]!, SUB_OFFSETS[j]!])
  return list.sort((p, q) => Math.hypot(p[0], p[1]) - Math.hypot(q[0], q[1]))
})()

/** Draws a transformed part image on the frame grid. Null when nothing would be drawn. */
export function transformImage(input: TransformInput): Raster | null {
  const { image, pivot, at, matrix, method } = input
  const inv = invert(matrix)
  if (!inv || image.width === 0 || image.height === 0) return null
  // Bounding box of the transformed image.
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [cx, cy] of [[0, 0], [image.width, 0], [0, image.height], [image.width, image.height]] as const) {
    const [tx, ty] = apply(matrix, cx - pivot[0], cy - pivot[1])
    minX = Math.min(minX, tx + at[0])
    maxX = Math.max(maxX, tx + at[0])
    minY = Math.min(minY, ty + at[1])
    maxY = Math.max(maxY, ty + at[1])
  }
  const x0 = Math.floor(minX + 1e-6)
  const y0 = Math.floor(minY + 1e-6)
  const width = Math.max(0, Math.ceil(maxX - 1e-6) - x0)
  const height = Math.max(0, Math.ceil(maxY - 1e-6) - y0)
  if (width === 0 || height === 0) return null
  const color = new Uint8ClampedArray(width * height * 4)
  const sw = image.width
  const sh = image.height
  const src = image.data

  if (method === 'smooth') {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const qx = x0 + x + 0.5 - at[0]
        const qy = y0 + y + 0.5 - at[1]
        const sx = inv[0] * qx + inv[1] * qy + pivot[0] - 0.5
        const sy = inv[2] * qx + inv[3] * qy + pivot[1] - 0.5
        bilinear(src, sw, sh, sx, sy, color, (y * width + x) * 4)
      }
    }
    return { x: x0, y: y0, width, height, index: null, color }
  }

  const index = new Int32Array(width * height).fill(-1)
  const nearest = method === 'nearest' || exact(matrix)
  const big = nearest ? null : scale8x(image)
  const bw = sw * 8
  const bh = sh * 8
  const votes = new Uint32Array(SUB * SUB)
  const counts = new Int32Array(SUB * SUB)
  const reps = new Int32Array(SUB * SUB)
  const colors = big ? packedColors(image) : EMPTY
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const qx = x0 + x + 0.5 - at[0]
      const qy = y0 + y + 0.5 - at[1]
      let found = -1
      if (big === null) {
        const sx = Math.floor(inv[0] * qx + inv[1] * qy + pivot[0] + 1e-7)
        const sy = Math.floor(inv[2] * qx + inv[3] * qy + pivot[1] + 1e-7)
        if (sx >= 0 && sy >= 0 && sx < sw && sy < sh) found = src[(sy * sw + sx) * 4 + 3]! > 0 ? sy * sw + sx : -1
      } else {
        // 4 x 4 samples of the 8x image under this pixel, counted by colour. The pixel is drawn
        // when enough samples are opaque (Scale2x rounds corners, which would otherwise thin
        // small parts) and shows the opaque colour seen most often (ties: nearest the centre).
        let n = 0
        let opaque = 0
        for (const [ox, oy] of SUB_ORDER) {
          const px = qx + ox
          const py = qy + oy
          const bx = Math.floor((inv[0] * px + inv[1] * py + pivot[0]) * 8)
          const by = Math.floor((inv[2] * px + inv[3] * py + pivot[1]) * 8)
          const v = bx >= 0 && by >= 0 && bx < bw && by < bh ? big[by * bw + bx]! : -1
          if (v < 0) continue
          opaque++
          const c = colors[v]!
          let k = 0
          while (k < n && votes[k] !== c) k++
          if (k === n) {
            votes[n] = c
            counts[n] = 0
            reps[n] = v
            n++
          }
          counts[k]!++
        }
        if (opaque >= rasterTuning.opaqueMin && n > 0) {
          let best = 0
          for (let k = 1; k < n; k++) if (counts[k]! > counts[best]!) best = k
          found = reps[best]!
        }
      }
      if (found >= 0) {
        const o = y * width + x
        index[o] = found
        color[o * 4] = src[found * 4]!
        color[o * 4 + 1] = src[found * 4 + 1]!
        color[o * 4 + 2] = src[found * 4 + 2]!
        color[o * 4 + 3] = src[found * 4 + 3]!
      }
    }
  }
  return { x: x0, y: y0, width, height, index, color }
}

/** Bilinear sample with premultiplied alpha into `out` at byte offset `o`. */
function bilinear(src: Uint8ClampedArray, w: number, h: number, x: number, y: number, out: Uint8ClampedArray, o: number): void {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = x - x0
  const fy = y - y0
  let r = 0
  let g = 0
  let b = 0
  let a = 0
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 2; i++) {
      const xx = x0 + i
      const yy = y0 + j
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
      const weight = (i ? fx : 1 - fx) * (j ? fy : 1 - fy)
      const s = (yy * w + xx) * 4
      const sa = (src[s + 3]! / 255) * weight
      r += src[s]! * sa
      g += src[s + 1]! * sa
      b += src[s + 2]! * sa
      a += sa
    }
  }
  if (a <= 0.002) return
  out[o] = r / a
  out[o + 1] = g / a
  out[o + 2] = b / a
  out[o + 3] = a * 255
}
