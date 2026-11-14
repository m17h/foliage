/**
 * Things pixel artists draw on purpose rather than let a render decide,
 * applied to a shaded frame from screen positions the editor computes from
 * the skeleton (pure here):
 *
 *  - Eyes: direction-aware marks from the head's orientation: both eyes
 *    facing the viewer, the near one in profile, none from behind; only
 *    where the head itself is visible (a raised arm hides them).
 *  - Lines: blades, staffs, bows and limbs thinner than two pixels drawn as
 *    one continuous pixel-perfect line between their projected ends,
 *    instead of the broken fragments sampling leaves; depth-tested against
 *    the frame so a sword behind the body stays behind it.
 *  - Smears: the classic arc between the previous and the current blade on
 *    a fast swing, under the blade, in its light tone.
 */
import { linePoints, pixelPerfect } from '../pixel/raster'
import type { BakePalette } from './palette'
import type { Cells } from './resolve'
import type { ShadedFrame } from './shade'

export const KIND_EYE = 5
export const KIND_STROKE = 6
export const KIND_SMEAR = 7

export interface EyeMark {
  /** Frame pixels (fractional). */
  x: number
  y: number
}

export interface StrokeMark {
  x0: number
  y0: number
  x1: number
  y1: number
  /** Meters from the camera plane at each end (same measure as cells.depth). */
  d0: number
  d1: number
  /** Color class and part (1-based ids). */
  cls: number
  part: number
}

export interface FrameOverlay {
  eyes?: EyeMark[]
  strokes?: StrokeMark[]
  /** Smear polygons (frame pixels) with the class whose light tone fills them. */
  smears?: { points: [number, number][]; cls: number }[]
}

export interface OverlayOptions {
  /** Part ids that count as the head (eyes only land on them). */
  headParts: Uint8Array
  /** Palette value of the eye color. */
  eye: number
  /** 1: one pixel per eye; 2: two pixels tall. */
  eyeSize: 1 | 2
}

export function applyOverlay(frame: ShadedFrame, cells: Cells, overlay: FrameOverlay, palette: BakePalette, options: OverlayOptions): void {
  const { width: w, height: h } = frame
  const B = palette.bands
  const set = (i: number, value: number, kind: number, cls: number, part: number) => {
    frame.pixels[i] = value
    frame.kind[i] = kind
    frame.cls[i] = cls
    frame.part[i] = part
    frame.normal[i * 4] = 128
    frame.normal[i * 4 + 1] = 128
    frame.normal[i * 4 + 2] = 255
    frame.normal[i * 4 + 3] = 255
  }
  for (const smear of overlay.smears ?? []) {
    const ramp = palette.ramps[smear.cls - 1]
    if (!ramp) continue
    fillPolygon(smear.points, w, h, (i) => {
      if (frame.kind[i] && frame.kind[i] !== 2) return
      set(i, ramp[B + 1]!, KIND_SMEAR, smear.cls, frame.part[i]!)
    })
  }
  for (const s of overlay.strokes ?? []) {
    const ramp = palette.ramps[s.cls - 1]
    if (!ramp) continue
    const pts = pixelPerfect(linePoints(Math.floor(s.x0), Math.floor(s.y0), Math.floor(s.x1), Math.floor(s.y1)))
    const n = Math.max(1, pts.length - 1)
    pts.forEach(([x, y], k) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return
      const i = y * w + x
      const d = s.d0 + ((s.d1 - s.d0) * k) / n
      // Behind something nearer (the body in front of a sword on the back): hidden.
      if (cells.cls[i] && cells.depth[i]! > 0 && cells.depth[i]! < d - 0.03 && frame.kind[i] !== 2) return
      set(i, ramp[Math.max(1, B - (overlay.smears?.length ? 1 : 0))]!, KIND_STROKE, s.cls, s.part)
    })
  }
  const eyes = (overlay.eyes ?? []).map((e) => ({ x: Math.floor(e.x), y: Math.floor(e.y) }))
  // Two eyes always one pixel apart at least (they would merge into a blot).
  if (eyes.length === 2 && eyes[0]!.y === eyes[1]!.y && Math.abs(eyes[0]!.x - eyes[1]!.x) < 2) {
    const [a, b] = eyes[0]!.x <= eyes[1]!.x ? [eyes[0]!, eyes[1]!] : [eyes[1]!, eyes[0]!]
    b.x = a.x + 2
  }
  for (const e of eyes) {
    for (let k = 0; k < options.eyeSize; k++) {
      const y = e.y + k
      if (e.x < 0 || y < 0 || e.x >= w || y >= h) continue
      const i = y * w + e.x
      if (!options.headParts[cells.part[i]!] || !cells.cls[i] || frame.kind[i] === 2) continue
      set(i, options.eye, KIND_EYE, frame.cls[i]!, frame.part[i]!)
    }
  }
}

/** Even-odd scanline fill of a polygon in pixel space (pixel centers). */
export function fillPolygon(points: readonly [number, number][], w: number, h: number, plot: (i: number) => void): void {
  if (points.length < 3) return
  let minY = Infinity
  let maxY = -Infinity
  for (const [, y] of points) {
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(h - 1, Math.ceil(maxY)); y++) {
    const cy = y + 0.5
    const xs: number[] = []
    for (let k = 0; k < points.length; k++) {
      const [x0, y0] = points[k]!
      const [x1, y1] = points[(k + 1) % points.length]!
      if ((y0 <= cy && y1 > cy) || (y1 <= cy && y0 > cy)) xs.push(x0 + ((cy - y0) / (y1 - y0)) * (x1 - x0))
    }
    xs.sort((a, b) => a - b)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.max(0, Math.ceil(xs[k]! - 0.5)); x <= Math.min(w - 1, Math.floor(xs[k + 1]! - 0.5)); x++) plot(y * w + x)
    }
  }
}

/**
 * Smear between two consecutive positions of a blade (base and tip, frame
 * pixels) when the tip moved more than `share` of the blade's length: the
 * quad swept by the blade, which pixel artists draw on fast swings.
 */
export function smearBetween(prev: { x0: number; y0: number; x1: number; y1: number }, cur: { x0: number; y0: number; x1: number; y1: number }, options: { share?: number; seconds?: number; minRate?: number; from?: number } = {}): [number, number][] | null {
  const length = Math.hypot(cur.x1 - cur.x0, cur.y1 - cur.y0)
  const moved = Math.hypot(cur.x1 - prev.x1, cur.y1 - prev.y1)
  if (length < 3 || moved < length * (options.share ?? 0.3)) return null
  // Only fast swings (blade lengths per second), not a slow wind-up between sparse drawings.
  if (options.seconds && moved / length / options.seconds < (options.minRate ?? 5)) return null
  // The outer part of the blade sweeps: the arc hugs the tip, as drawn smears do.
  const f = options.from ?? 0.45
  const at = (b: { x0: number; y0: number; x1: number; y1: number }): [number, number] => [b.x0 + (b.x1 - b.x0) * f, b.y0 + (b.y1 - b.y0) * f]
  return [at(prev), [prev.x1, prev.y1], [cur.x1, cur.y1], at(cur)]
}
