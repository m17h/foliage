/**
 * Indexed rasters and the drawing primitives that act on them.
 *
 * A `Raster` is one cel: palette indices, 0 = transparent. Drawing goes
 * through a `Pen` (color, brush size and shape, mirror axes, selection mask,
 * alpha lock), so every primitive respects the same options.
 *
 * Shapes follow pixel-art conventions: lines are Bresenham with an optional
 * pixel-perfect pass (no L-shaped doubles), ellipses come from their bounding
 * box (Zingl's algorithm, so even sizes are symmetric), polygons fill by the
 * even-odd rule and include their edges.
 */

export interface Raster {
  width: number
  height: number
  data: Uint8Array
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export type Point = [number, number]

export function createRaster(width: number, height: number, data?: Uint8Array): Raster {
  return { width, height, data: data ?? new Uint8Array(width * height) }
}

export function cloneRaster(r: Raster): Raster {
  return { width: r.width, height: r.height, data: r.data.slice() }
}

export function inBounds(r: Raster, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < r.width && y < r.height
}

export function getPixel(r: Raster, x: number, y: number): number {
  return inBounds(r, x, y) ? r.data[y * r.width + x]! : 0
}

export function setPixel(r: Raster, x: number, y: number, v: number): void {
  if (inBounds(r, x, y)) r.data[y * r.width + x] = v
}

/** Clips a rectangle to the raster; null when nothing remains. */
export function clipRect(r: { width: number; height: number }, rect: Rect): Rect | null {
  const x0 = Math.max(0, Math.floor(rect.x))
  const y0 = Math.max(0, Math.floor(rect.y))
  const x1 = Math.min(r.width, Math.floor(rect.x + rect.w))
  const y1 = Math.min(r.height, Math.floor(rect.y + rect.h))
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
}

/** Bounding box of non-transparent pixels; null when empty. */
export function contentBounds(r: Raster): Rect | null {
  let x0 = r.width
  let y0 = r.height
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < r.height; y++) {
    for (let x = 0; x < r.width; x++) {
      if (!r.data[y * r.width + x]) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

// --- pen ------------------------------------------------------------------------------------

export interface PenOptions {
  /** Palette index to paint (0 erases). */
  color: number
  /** Brush size in pixels (default 1). */
  size?: number
  /** Brush shape for sizes above 1 (default square). */
  shape?: 'square' | 'round'
  /** Mirror every dab across a vertical axis at this x (e.g. width / 2), a horizontal axis at this y, or both. */
  mirrorX?: number | null
  mirrorY?: number | null
  /** Only paint where the mask is non-zero (same size as the raster). */
  mask?: Uint8Array | null
  /** Only paint over pixels that are already drawn (keep the silhouette). */
  lockAlpha?: boolean
  /** Only paint into empty pixels (draw behind existing art). */
  behind?: boolean
}

/** Applies dabs to a raster with the pen's options. */
export class Pen {
  readonly size: number
  private readonly offsets: Point[]
  changed = 0

  constructor(readonly raster: Raster, readonly options: PenOptions) {
    this.size = Math.max(1, Math.min(64, Math.round(options.size ?? 1)))
    this.offsets = brushOffsets(this.size, options.shape ?? 'square')
  }

  /** Writes one pixel with mask/lock rules (no brush, no mirror). */
  put(x: number, y: number, v = this.options.color): void {
    const r = this.raster
    if (x < 0 || y < 0 || x >= r.width || y >= r.height) return
    const i = y * r.width + x
    const o = this.options
    if (o.mask && !o.mask[i]) return
    if (o.lockAlpha && !r.data[i]) return
    if (o.behind && r.data[i]) return
    if (r.data[i] !== v) {
      r.data[i] = v
      this.changed++
    }
  }

  /** One dab of the brush at (x, y) plus its mirrored copies. */
  dab(x: number, y: number): void {
    const xs = [x]
    const ys = [y]
    const { mirrorX, mirrorY } = this.options
    const offset = this.size - 1
    if (mirrorX !== null && mirrorX !== undefined) xs.push(Math.round(2 * mirrorX - x - 1 - offset))
    if (mirrorY !== null && mirrorY !== undefined) ys.push(Math.round(2 * mirrorY - y - 1 - offset))
    for (const px of xs) for (const py of ys) for (const [dx, dy] of this.offsets) this.put(px + dx, py + dy)
  }

  /** Mirrored single pixels (used by filled shapes, which do not need the brush). */
  plot(x: number, y: number, v = this.options.color): void {
    const { mirrorX, mirrorY } = this.options
    this.put(x, y, v)
    const hasX = mirrorX !== null && mirrorX !== undefined
    const hasY = mirrorY !== null && mirrorY !== undefined
    const mx = hasX ? Math.round(2 * mirrorX! - x - 1) : x
    const my = hasY ? Math.round(2 * mirrorY! - y - 1) : y
    if (hasX) this.put(mx, y, v)
    if (hasY) this.put(x, my, v)
    if (hasX && hasY) this.put(mx, my, v)
  }
}

function brushOffsets(size: number, shape: 'square' | 'round'): Point[] {
  const out: Point[] = []
  const r = size / 2
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      if (shape === 'round' && size > 2) {
        const cx = dx + 0.5 - r
        const cy = dy + 0.5 - r
        if (cx * cx + cy * cy > r * r + 0.25) continue
      }
      out.push([dx, dy])
    }
  }
  return out
}

// --- lines ------------------------------------------------------------------------------------

/** Pixels of a Bresenham line, endpoints included. */
export function linePoints(x0: number, y0: number, x1: number, y1: number): Point[] {
  x0 = Math.round(x0)
  y0 = Math.round(y0)
  x1 = Math.round(x1)
  y1 = Math.round(y1)
  const out: Point[] = []
  const dx = Math.abs(x1 - x0)
  const dy = -Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1
  const sy = y0 < y1 ? 1 : -1
  let err = dx + dy
  for (let guard = 0; guard < 100_000; guard++) {
    out.push([x0, y0])
    if (x0 === x1 && y0 === y1) break
    const e2 = 2 * err
    if (e2 >= dy) {
      err += dy
      x0 += sx
    }
    if (e2 <= dx) {
      err += dx
      y0 += sy
    }
  }
  return out
}

/** Removes L-shaped corners from a run of points (the "pixel perfect" stroke rule). */
export function pixelPerfect(points: Point[]): Point[] {
  if (points.length < 3) return points.slice()
  const out: Point[] = [points[0]!]
  for (let i = 1; i < points.length - 1; i++) {
    const prev = out[out.length - 1]!
    const cur = points[i]!
    const next = points[i + 1]!
    const corner = (prev[0] === cur[0] || prev[1] === cur[1]) && (next[0] === cur[0] || next[1] === cur[1]) &&
      prev[0] !== next[0] && prev[1] !== next[1]
    if (!corner) out.push(cur)
  }
  out.push(points[points.length - 1]!)
  return out
}

export function drawLine(pen: Pen, x0: number, y0: number, x1: number, y1: number, perfect = true): void {
  let pts = linePoints(x0, y0, x1, y1)
  if (perfect && pen.size === 1) pts = pixelPerfect(pts)
  for (const [x, y] of pts) pen.dab(x, y)
}

/** Connected strokes through the points; `closed` joins the last point to the first. */
export function drawPolyline(pen: Pen, points: Point[], closed = false, perfect = true): void {
  if (!points.length) return
  const all: Point[] = []
  const list = closed ? [...points, points[0]!] : points
  for (let i = 0; i < list.length - 1; i++) {
    const seg = linePoints(list[i]![0], list[i]![1], list[i + 1]![0], list[i + 1]![1])
    if (i > 0) seg.shift()
    all.push(...seg)
  }
  if (list.length === 1) all.push(list[0]!)
  const pts = perfect && pen.size === 1 ? pixelPerfect(all) : all
  for (const [x, y] of pts) pen.dab(x, y)
}

// --- rectangles and ellipses ------------------------------------------------------------------------

export function drawRect(pen: Pen, x: number, y: number, w: number, h: number, fill: boolean): void {
  x = Math.round(x)
  y = Math.round(y)
  w = Math.round(w)
  h = Math.round(h)
  if (w <= 0 || h <= 0) return
  if (fill) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) pen.plot(x + i, y + j)
    return
  }
  drawPolyline(pen, [[x, y], [x + w - 1, y], [x + w - 1, y + h - 1], [x, y + h - 1]], true, false)
}

/**
 * Pixels on the outline of the ellipse inscribed in the box (x0,y0)-(x1,y1),
 * inclusive (Alois Zingl's algorithm). Works for even and odd sizes.
 */
export function ellipseOutline(x0: number, y0: number, x1: number, y1: number): Point[] {
  x0 = Math.round(x0)
  y0 = Math.round(y0)
  x1 = Math.round(x1)
  y1 = Math.round(y1)
  if (x0 > x1) [x0, x1] = [x1, x0]
  if (y0 > y1) [y0, y1] = [y1, y0]
  const out: Point[] = []
  let a = Math.abs(x1 - x0)
  const b = Math.abs(y1 - y0)
  let b1 = b & 1
  let dx = 4 * (1 - a) * b * b
  let dy = 4 * (b1 + 1) * a * a
  let err = dx + dy + b1 * a * a
  y0 += (b + 1) >> 1
  y1 = y0 - b1
  a *= 8 * a
  b1 = 8 * b * b
  do {
    out.push([x1, y0], [x0, y0], [x0, y1], [x1, y1])
    const e2 = 2 * err
    if (e2 <= dy) {
      y0++
      y1--
      err += dy += a
    }
    if (e2 >= dx || 2 * err > dy) {
      x0++
      x1--
      err += dx += b1
    }
  } while (x0 <= x1)
  while (y0 - y1 < b) {
    out.push([x0 - 1, y0], [x1 + 1, y0++], [x0 - 1, y1], [x1 + 1, y1--])
  }
  const seen = new Set<number>()
  return out.filter(([x, y]) => {
    const k = (y + 50_000) * 100_000 + x + 50_000
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

export function drawEllipse(pen: Pen, x: number, y: number, w: number, h: number, fill: boolean): void {
  if (w <= 0 || h <= 0) return
  const pts = ellipseOutline(x, y, x + w - 1, y + h - 1)
  if (!fill) {
    for (const [px, py] of pts) pen.dab(px, py)
    return
  }
  const rows = new Map<number, [number, number]>()
  for (const [px, py] of pts) {
    const span = rows.get(py)
    if (!span) rows.set(py, [px, px])
    else {
      span[0] = Math.min(span[0], px)
      span[1] = Math.max(span[1], px)
    }
  }
  for (const [py, [a, b]] of rows) for (let px = a; px <= b; px++) pen.plot(px, py)
}

/** Circle centered on pixel (cx, cy) with radius r (diameter 2r + 1). */
export function drawCircle(pen: Pen, cx: number, cy: number, r: number, fill: boolean): void {
  const rr = Math.max(0, Math.round(r))
  drawEllipse(pen, Math.round(cx) - rr, Math.round(cy) - rr, 2 * rr + 1, 2 * rr + 1, fill)
}

// --- polygons ---------------------------------------------------------------------------------

/** Fills a polygon (even-odd rule, pixel centers) and draws its edges so thin parts never vanish. */
export function drawPolygon(pen: Pen, points: Point[], fill: boolean): void {
  if (points.length < 2) return
  if (fill && points.length >= 3) {
    let minY = Infinity
    let maxY = -Infinity
    for (const [, y] of points) {
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
    for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(pen.raster.height - 1, Math.ceil(maxY)); y++) {
      const cy = y + 0.5
      const xs: number[] = []
      for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i]!
        const [bx, by] = points[(i + 1) % points.length]!
        const pay = ay + 0.5
        const pby = by + 0.5
        if ((pay <= cy && pby > cy) || (pby <= cy && pay > cy)) xs.push(ax + 0.5 + ((cy - pay) / (pby - pay)) * (bx - ax))
      }
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.ceil(xs[k]! - 0.5); x <= Math.floor(xs[k + 1]! - 0.5); x++) pen.plot(x, y)
      }
    }
  }
  drawPolyline(pen, points, true, !fill)
}

// --- fills ------------------------------------------------------------------------------------

/** Flood fill from (x, y): every connected pixel with the same value (4-connected unless `diagonal`). */
export function floodFill(pen: Pen, x: number, y: number, diagonal = false): void {
  const r = pen.raster
  x = Math.round(x)
  y = Math.round(y)
  if (!inBounds(r, x, y)) return
  const region = floodRegion(r, x, y, diagonal)
  for (let i = 0; i < region.length; i++) if (region[i]) pen.plot(i % r.width, Math.floor(i / r.width))
}

/** Mask of the pixels connected to (x, y) with its value. */
export function floodRegion(r: Raster, x: number, y: number, diagonal = false): Uint8Array {
  const mask = new Uint8Array(r.width * r.height)
  if (!inBounds(r, x, y)) return mask
  const target = r.data[y * r.width + x]!
  const stack = [y * r.width + x]
  mask[stack[0]!] = 1
  const w = r.width
  while (stack.length) {
    const i = stack.pop()!
    const px = i % w
    const py = (i - px) / w
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || (!diagonal && dx && dy)) continue
        const nx = px + dx
        const ny = py + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= r.height) continue
        const j = ny * w + nx
        if (mask[j] || r.data[j] !== target) continue
        mask[j] = 1
        stack.push(j)
      }
    }
  }
  return mask
}

/** Replaces every pixel of value `from` (inside the pen's mask). */
export function replaceColor(pen: Pen, from: number, to: number): void {
  const r = pen.raster
  for (let i = 0; i < r.data.length; i++) if (r.data[i] === from) pen.put(i % r.width, Math.floor(i / r.width), to)
}

// --- dithering ------------------------------------------------------------------------------------

export const DITHER_PATTERNS = ['checker', 'bayer2', 'bayer4', 'lines-h', 'lines-v', 'diagonal', 'sparse'] as const
export type DitherPattern = (typeof DITHER_PATTERNS)[number]

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]

/** Threshold 0..1 of a dither pattern at a pixel: the second color shows where `amount` exceeds it. */
export function ditherThreshold(pattern: DitherPattern, x: number, y: number): number {
  const mx = ((x % 4) + 4) % 4
  const my = ((y % 4) + 4) % 4
  switch (pattern) {
    case 'checker': return (x + y) % 2 === 0 ? 0.25 : 0.75
    case 'bayer2': return ([0, 2, 3, 1][(y % 2 + 2) % 2 * 2 + (x % 2 + 2) % 2]! + 0.5) / 4
    case 'lines-h': return (y % 2 + 2) % 2 === 0 ? 0.25 : 0.75
    case 'lines-v': return (x % 2 + 2) % 2 === 0 ? 0.25 : 0.75
    case 'diagonal': return ((((x + y) % 4) + 4) % 4 + 0.5) / 4
    case 'sparse': return mx === 0 && my === 0 ? 0.1 : mx === 2 && my === 2 ? 0.3 : 0.9
    default: return (BAYER4[my * 4 + mx]! + 0.5) / 16
  }
}

/**
 * Dithered blend between colors a and b over a rectangle. `amount` is the
 * share of b: a number, or a gradient [start, end] along `direction`.
 */
export function ditherRect(pen: Pen, rect: Rect, a: number, b: number, pattern: DitherPattern, amount: number | [number, number], direction: 'x' | 'y' = 'y'): void {
  const clip = clipRect(pen.raster, rect)
  if (!clip) return
  for (let y = clip.y; y < clip.y + clip.h; y++) {
    for (let x = clip.x; x < clip.x + clip.w; x++) {
      let t: number
      if (typeof amount === 'number') t = amount
      else {
        const span = direction === 'x' ? clip.w : clip.h
        const pos = direction === 'x' ? x - clip.x : y - clip.y
        t = amount[0] + (amount[1] - amount[0]) * (span <= 1 ? 0 : pos / (span - 1))
      }
      pen.plot(x, y, t > ditherThreshold(pattern, x, y) ? b : a)
    }
  }
}

// --- masks ---------------------------------------------------------------------------------------

export function maskFromRect(width: number, height: number, rect: Rect): Uint8Array {
  const mask = new Uint8Array(width * height)
  const clip = clipRect({ width, height }, rect)
  if (!clip) return mask
  for (let y = clip.y; y < clip.y + clip.h; y++) mask.fill(1, y * width + clip.x, y * width + clip.x + clip.w)
  return mask
}

/** Mask of pixels whose value is in `values` (global "select color"). */
export function maskFromColors(r: Raster, values: readonly number[]): Uint8Array {
  const set = new Set(values)
  return r.data.map((v) => (set.has(v) ? 1 : 0))
}

/** Mask of every drawn pixel. */
export function maskFromAlpha(r: Raster): Uint8Array {
  return r.data.map((v) => (v ? 1 : 0))
}

export function invertMask(mask: Uint8Array): Uint8Array {
  return mask.map((v) => (v ? 0 : 1))
}

export function combineMasks(a: Uint8Array, b: Uint8Array, op: 'add' | 'subtract' | 'intersect'): Uint8Array {
  return a.map((v, i) => (op === 'add' ? (v || b[i] ? 1 : 0) : op === 'subtract' ? (v && !b[i] ? 1 : 0) : v && b[i] ? 1 : 0))
}

/** Grows (positive) or shrinks (negative) a mask by whole pixels (4-connected). */
export function growMask(mask: Uint8Array, width: number, height: number, amount: number): Uint8Array {
  let cur = mask
  const grow = amount > 0
  for (let step = 0; step < Math.abs(amount); step++) {
    const next = cur.slice()
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        if (!!cur[i] === grow) continue
        const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
          const nx = x + dx!
          const ny = y + dy!
          const inside = nx >= 0 && ny >= 0 && nx < width && ny < height
          return grow ? inside && cur[ny * width + nx] : !inside || !cur[ny * width + nx]
        })
        if (n) next[i] = grow ? 1 : 0
      }
    }
    cur = next
  }
  return cur
}

export function maskBounds(mask: Uint8Array, width: number): Rect | null {
  return contentBounds({ width, height: mask.length / width, data: mask })
}

// --- regions ----------------------------------------------------------------------------------------

/** Copy of a rectangle (pixels outside the raster read as transparent). */
export function extract(r: Raster, rect: Rect, mask?: Uint8Array | null): Raster {
  const out = createRaster(Math.max(1, Math.round(rect.w)), Math.max(1, Math.round(rect.h)))
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const sx = rect.x + x
      const sy = rect.y + y
      if (!inBounds(r, sx, sy)) continue
      if (mask && !mask[sy * r.width + sx]) continue
      out.data[y * out.width + x] = r.data[sy * r.width + sx]!
    }
  }
  return out
}

/** Pastes `src` with its top-left at (x, y). Transparent source pixels are skipped unless `opaque`. */
export function paste(pen: Pen, src: Raster, x: number, y: number, opaque = false): void {
  for (let sy = 0; sy < src.height; sy++) {
    for (let sx = 0; sx < src.width; sx++) {
      const v = src.data[sy * src.width + sx]!
      if (!v && !opaque) continue
      pen.put(Math.round(x) + sx, Math.round(y) + sy, v)
    }
  }
}

export function clearRect(r: Raster, rect: Rect, mask?: Uint8Array | null): number {
  const clip = clipRect(r, rect)
  if (!clip) return 0
  let n = 0
  for (let y = clip.y; y < clip.y + clip.h; y++) {
    for (let x = clip.x; x < clip.x + clip.w; x++) {
      const i = y * r.width + x
      if (mask && !mask[i]) continue
      if (r.data[i]) {
        r.data[i] = 0
        n++
      }
    }
  }
  return n
}

export function flipRaster(src: Raster, axis: 'x' | 'y'): Raster {
  const out = createRaster(src.width, src.height)
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const sx = axis === 'x' ? src.width - 1 - x : x
      const sy = axis === 'y' ? src.height - 1 - y : y
      out.data[y * out.width + x] = src.data[sy * src.width + sx]!
    }
  }
  return out
}

/** Rotates by quarter turns clockwise (1, 2 or 3). */
export function rotateRaster90(src: Raster, turns: number): Raster {
  const t = ((Math.round(turns) % 4) + 4) % 4
  if (t === 0) return cloneRaster(src)
  const w = t === 2 ? src.width : src.height
  const h = t === 2 ? src.height : src.width
  const out = createRaster(w, h)
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      let nx: number
      let ny: number
      if (t === 1) {
        nx = src.height - 1 - y
        ny = x
      } else if (t === 2) {
        nx = src.width - 1 - x
        ny = src.height - 1 - y
      } else {
        nx = y
        ny = src.width - 1 - x
      }
      out.data[ny * w + nx] = src.data[y * src.width + x]!
    }
  }
  return out
}

/** Moves every pixel by (dx, dy); pixels leaving one side come back on the other when `wrap`. */
export function shiftRaster(src: Raster, dx: number, dy: number, wrap: boolean): Raster {
  const out = createRaster(src.width, src.height)
  dx = Math.round(dx)
  dy = Math.round(dy)
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      let nx = x + dx
      let ny = y + dy
      if (wrap) {
        nx = ((nx % src.width) + src.width) % src.width
        ny = ((ny % src.height) + src.height) % src.height
      } else if (nx < 0 || ny < 0 || nx >= src.width || ny >= src.height) continue
      out.data[ny * out.width + nx] = src.data[y * src.width + x]!
    }
  }
  return out
}

/** Integer nearest-neighbor scale (factor >= 1). */
export function scaleRasterInt(src: Raster, factor: number): Raster {
  const f = Math.max(1, Math.round(factor))
  const out = createRaster(src.width * f, src.height * f)
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) out.data[y * out.width + x] = src.data[Math.floor(y / f) * src.width + Math.floor(x / f)]!
  }
  return out
}

/** Counts pixels per value. */
export function histogram(r: Raster, mask?: Uint8Array | null): Uint32Array {
  const counts = new Uint32Array(256)
  for (let i = 0; i < r.data.length; i++) if (!mask || mask[i]) counts[r.data[i]!]!++
  return counts
}
