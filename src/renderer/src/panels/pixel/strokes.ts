/**
 * What the drawing tools do to a cel, as pure functions: which pixels a
 * stroke, a shape or a fill covers ("coverage", 1 = touched), and how the
 * ink of the tool turns covered pixels into new values. The canvas keeps
 * the cel as it was when the gesture began and re-renders the whole stroke
 * from it on every pointer move, so pixel-perfect corner removal, shape
 * previews and the shading brush (one step per pixel per stroke) are exact.
 *
 * Built on the pixel library's raster primitives (`@shared/pixel/raster`),
 * the same ones the AI's drawing operations use.
 */
import {
  Pen,
  createRaster,
  ditherThreshold,
  drawEllipse,
  drawRect,
  floodRegion,
  linePoints,
  pixelPerfect,
  type DitherPattern,
  type Point,
} from '@shared/pixel/raster'
import type { PaletteModel } from '@shared/pixel/palette-model'

export type Mirror = 'x' | 'y' | 'xy' | null

export interface BrushOptions {
  /** Brush size in pixels (1..64). */
  size: number
  shape: 'square' | 'round'
  /** Mirror across the canvas center. */
  mirror: Mirror
}

const pen = (width: number, height: number, b: BrushOptions) => {
  const raster = createRaster(width, height)
  return new Pen(raster, {
    color: 1,
    size: b.size,
    shape: b.shape,
    mirrorX: b.mirror === 'x' || b.mirror === 'xy' ? width / 2 : null,
    mirrorY: b.mirror === 'y' || b.mirror === 'xy' ? height / 2 : null,
  })
}

/** Joins sampled pointer positions into a continuous run of pixels (no repeated joints). */
export function connectPoints(points: readonly Point[]): Point[] {
  const out: Point[] = []
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!
    if (i === 0) {
      out.push([Math.round(p[0]), Math.round(p[1])])
      continue
    }
    const seg = linePoints(points[i - 1]![0], points[i - 1]![1], p[0], p[1])
    seg.shift()
    out.push(...seg)
  }
  return out
}

/** Pixels a freehand stroke through `points` covers. `perfect` removes L-shaped corners (1 px brushes). */
export function strokeCoverage(width: number, height: number, points: readonly Point[], brush: BrushOptions & { perfect: boolean }): Uint8Array {
  let path = connectPoints(points)
  if (brush.perfect && brush.size === 1) path = pixelPerfect(path)
  const p = pen(width, height, brush)
  for (const [x, y] of path) p.dab(x, y)
  return p.raster.data
}

export type ShapeKind = 'line' | 'rect' | 'ellipse'

/** Directions a constrained line snaps to: flat, pixel-art 2:1 and 1:2 (isometric), diagonal, upright. */
const LINE_DIRECTIONS: Point[] = [[1, 0], [2, 1], [1, 1], [1, 2], [0, 1]]

/**
 * With Shift held: lines snap to clean pixel-art angles (0°, 2:1, 45°, 1:2,
 * 90°) and boxes become squares (circles for the ellipse).
 */
export function constrainEnd(kind: ShapeKind, a: Point, b: Point): Point {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  if (kind !== 'line') {
    const side = Math.max(Math.abs(dx), Math.abs(dy))
    return [a[0] + side * (dx < 0 ? -1 : 1), a[1] + side * (dy < 0 ? -1 : 1)]
  }
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (!ax && !ay) return [b[0], b[1]]
  let best = LINE_DIRECTIONS[0]!
  let bestError = Infinity
  const angle = Math.atan2(ay, ax)
  for (const d of LINE_DIRECTIONS) {
    const error = Math.abs(Math.atan2(d[1], d[0]) - angle)
    if (error < bestError) {
      bestError = error
      best = d
    }
  }
  // Whole repeats of the step pattern, as long as the pointer's projection along the direction.
  const length = (ax * best[0] + ay * best[1]) / (best[0] * best[0] + best[1] * best[1])
  const k = Math.max(0, Math.round(length))
  return [a[0] + k * best[0] * (dx < 0 ? -1 : 1), a[1] + k * best[1] * (dy < 0 ? -1 : 1)]
}

/** The box a rectangle / ellipse drag spans (inclusive of both corner pixels); `fromCenter` grows it around `a`. */
export function shapeBox(a: Point, b: Point, fromCenter = false): { x: number; y: number; w: number; h: number } {
  if (fromCenter) {
    const rx = Math.abs(b[0] - a[0])
    const ry = Math.abs(b[1] - a[1])
    return { x: a[0] - rx, y: a[1] - ry, w: rx * 2 + 1, h: ry * 2 + 1 }
  }
  const x = Math.min(a[0], b[0])
  const y = Math.min(a[1], b[1])
  return { x, y, w: Math.abs(b[0] - a[0]) + 1, h: Math.abs(b[1] - a[1]) + 1 }
}

export interface ShapeOptions extends BrushOptions {
  fill: boolean
  fromCenter?: boolean
  /** Lines: pixel-perfect (no doubled corners). */
  perfect?: boolean
}

/** Pixels a line, rectangle or ellipse from `a` to `b` covers. */
export function shapeCoverage(width: number, height: number, kind: ShapeKind, a: Point, b: Point, o: ShapeOptions): Uint8Array {
  const p = pen(width, height, o)
  if (kind === 'line') {
    let pts = linePoints(a[0], a[1], b[0], b[1])
    if (o.perfect !== false && o.size === 1) pts = pixelPerfect(pts)
    for (const [x, y] of pts) p.dab(x, y)
    return p.raster.data
  }
  const box = shapeBox(a, b, o.fromCenter)
  if (kind === 'rect') drawRect(p, box.x, box.y, box.w, box.h, o.fill)
  else drawEllipse(p, box.x, box.y, box.w, box.h, o.fill)
  return p.raster.data
}

/**
 * Pixels a fill from (x, y) covers, judged on `source` (the cel, or the
 * merged picture with "sample all layers"): the connected area of the same
 * value, or every pixel of that value with `contiguous` off.
 */
export function fillCoverage(source: Uint8Array, width: number, height: number, x: number, y: number, o: { contiguous: boolean; diagonal?: boolean }): Uint8Array {
  if (x < 0 || y < 0 || x >= width || y >= height) return new Uint8Array(width * height)
  if (o.contiguous) return floodRegion({ width, height, data: source }, x, y, o.diagonal)
  const target = source[y * width + x]!
  const out = new Uint8Array(width * height)
  for (let i = 0; i < source.length; i++) if (source[i] === target) out[i] = 1
  return out
}

export type Ink = 'paint' | 'erase' | 'shade' | 'dither'

export interface InkOptions {
  ink: Ink
  /** Palette value painted (paint) or the dither's first color. */
  color: number
  /** Dither: the second color (null leaves those pixels alone). */
  secondary?: number | null
  /** Shading: the palette's ramps; steps > 0 darker, < 0 lighter. */
  model?: PaletteModel
  steps?: number
  pattern?: DitherPattern
  /** Only change pixels that are already drawn. */
  lockAlpha?: boolean
  /** Only inside the selection. */
  mask?: Uint8Array | null
}

/**
 * New cel values from `base` with the ink applied where `coverage` is set.
 * Returns `base` itself when nothing changes.
 */
export function applyInk(base: Uint8Array, coverage: Uint8Array, width: number, o: InkOptions): Uint8Array {
  let out: Uint8Array | null = null
  for (let i = 0; i < coverage.length; i++) {
    if (!coverage[i]) continue
    if (o.mask && !o.mask[i]) continue
    const old = base[i]!
    if (o.lockAlpha && !old) continue
    let v: number
    switch (o.ink) {
      case 'erase':
        v = 0
        break
      case 'shade':
        if (!old || !o.model) continue
        v = o.model.shift(old, o.steps ?? 1)
        break
      case 'dither': {
        const x = i % width
        const y = (i - x) / width
        const first = ditherThreshold(o.pattern ?? 'checker', x, y) < 0.5
        if (first) v = o.color
        else if (o.secondary === null || o.secondary === undefined) continue
        else v = o.secondary
        break
      }
      default:
        v = o.color
    }
    if (v === old) continue
    out ??= base.slice()
    out[i] = v
  }
  return out ?? base
}

/** Bounding box of covered pixels, or null when none. */
export function coverageBounds(coverage: Uint8Array, width: number): { x: number; y: number; w: number; h: number } | null {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -1
  let y1 = -1
  for (let i = 0; i < coverage.length; i++) {
    if (!coverage[i]) continue
    const x = i % width
    const y = (i - x) / width
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/**
 * Updates the gesture's base cel after someone else (the AI) changed the
 * cel mid-stroke: their pixels are taken where our stroke has not drawn, so
 * re-rendering the stroke keeps their work.
 */
export function rebaseCel(base: Uint8Array, theirs: Uint8Array | null, ours: Uint8Array, rect: { x: number; y: number; w: number; h: number }, width: number): Uint8Array {
  let out: Uint8Array | null = null
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      const i = y * width + x
      if (ours[i]) continue
      const v = theirs ? theirs[i]! : 0
      if (v === base[i]) continue
      out ??= base.slice()
      out[i] = v
    }
  }
  return out ?? base
}
