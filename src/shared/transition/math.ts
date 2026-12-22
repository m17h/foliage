/**
 * The arithmetic of scene transitions, shared by the game (runtime/transition)
 * and the editor's previews: how far the view is covered at a moment, and how
 * covered each cell of the view is for a kind. A "cell" is one art pixel in
 * pixel-art scenes (so every edge is whole art pixels) and a small block of
 * screen pixels for the dissolve elsewhere.
 *
 * Coverage `p`: 0 the view shows, 1 the view is the color. Going out it rises
 * 0 → 1; coming in it falls 1 → 0. At 1 every kind covers the whole view, so a
 * scene that is still being built never shows. Pure and unit tested.
 */
import type { TransitionEase, TransitionKind } from './format'

export type TransitionPhase = 'out' | 'in'

/** A CSS cubic-bezier curve as a function of t (0..1). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by
  const x = (s: number) => ((ax * s + bx) * s + cx) * s
  const y = (s: number) => ((ay * s + by) * s + cy) * s
  const dx = (s: number) => (3 * ax * s + 2 * bx) * s + cx
  return (t: number) => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    // Newton first, bisection when the slope is flat.
    let s = t
    for (let i = 0; i < 8; i++) {
      const e = x(s) - t
      if (Math.abs(e) < 1e-6) return y(s)
      const d = dx(s)
      if (Math.abs(d) < 1e-6) break
      s -= e / d
    }
    let lo = 0
    let hi = 1
    s = t
    for (let i = 0; i < 40; i++) {
      const v = x(s)
      if (Math.abs(v - t) < 1e-6) break
      if (v < t) lo = s
      else hi = s
      s = (lo + hi) / 2
    }
    return y(s)
  }
}

const EASE_IN = cubicBezier(0.42, 0, 1, 1)
const EASE_OUT = cubicBezier(0, 0, 0.58, 1)
const EASE_IN_OUT = cubicBezier(0.42, 0, 0.58, 1)
/** "Steps": the cover moves in this many even steps (old consoles faded like this). */
export const TRANSITION_STEPS = 5

/** The CSS timing function of an ease for a phase (the fade is a CSS transition, as it always was). */
export function cssEasing(ease: TransitionEase, phase: TransitionPhase): string {
  switch (ease) {
    case 'linear':
      return 'linear'
    case 'both':
      return 'ease-in-out'
    case 'steps':
      return `steps(${TRANSITION_STEPS}, end)`
    default:
      return phase === 'out' ? 'ease-in' : 'ease-out'
  }
}

/** Coverage at time `t` (0..1) of a phase: out 0 → 1, in 1 → 0, eased as the CSS fade is. */
export function coverAt(ease: TransitionEase, phase: TransitionPhase, t: number): number {
  const k = Math.min(1, Math.max(0, t))
  let e: number
  switch (ease) {
    case 'linear':
      e = k
      break
    case 'both':
      e = EASE_IN_OUT(k)
      break
    case 'steps':
      e = k >= 1 ? 1 : Math.floor(k * TRANSITION_STEPS) / TRANSITION_STEPS
      break
    default:
      e = phase === 'out' ? EASE_IN(k) : EASE_OUT(k)
  }
  return phase === 'out' ? e : 1 - e
}

// --- patterns ---------------------------------------------------------------------------------

const BAYER8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57,
  25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
]

/** Ordered-dither threshold of a cell (0..1, never exactly 0 or 1): the classic pixel-art pattern. */
export function bayer(x: number, y: number): number {
  return (BAYER8[((y & 7) << 3) | (x & 7)]! + 0.5) / 64
}

/** Interleaved gradient noise (0..1): an even, grainy pattern without clumps, for smooth (non-pixel) views. */
export function grain(x: number, y: number): number {
  const v = 52.9829189 * ((0.06711056 * x + 0.00583715 * y) % 1)
  return Math.min(0.999, Math.max(0.001, v - Math.floor(v)))
}

// --- masks ------------------------------------------------------------------------------------

export interface MaskLayout {
  /** The view in cells. */
  w: number
  h: number
  /** Iris centre, in cells. */
  px: number
  py: number
  /** Wipe and shutter: screen degrees clockwise from right. */
  angle: number
  soft: boolean
  /** Pixel art: soft edges are dithered, the dissolve is the ordered pattern. */
  pixel: boolean
}

/** Stripes of a shutter across the view. */
export const SHUTTER_STRIPES = 8

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/**
 * The coverage (0..1) of each cell for a kind at coverage `p`: 1 covered, 0
 * clear, in between on a soft edge. Fade and pixelate cover evenly (one value
 * for every cell), the others by shape. Constants are worked out once per frame.
 */
export function maskFor(kind: TransitionKind, phase: TransitionPhase, p: number, L: MaskLayout): (x: number, y: number) => number {
  const q = clamp01(p)
  switch (kind) {
    case 'dissolve': {
      const threshold = L.pixel ? bayer : grain
      return (x, y) => (q >= 1 ? 1 : q <= 0 ? 0 : threshold(x, y) < q ? 1 : 0)
    }
    case 'iris': {
      const band = L.soft ? Math.max(2, Math.min(L.w, L.h) * 0.06) : 0
      const far = Math.max(Math.hypot(L.px, L.py), Math.hypot(L.w - L.px, L.py), Math.hypot(L.px, L.h - L.py), Math.hypot(L.w - L.px, L.h - L.py))
      const r = (1 - q) * (far + band + 1) - band
      return (x, y) => {
        const d = Math.hypot(x + 0.5 - L.px, y + 0.5 - L.py)
        return band > 0 ? clamp01((d - r) / band) : d > r ? 1 : 0
      }
    }
    case 'wipe':
    case 'shutter': {
      const a = (L.angle * Math.PI) / 180
      const dx = Math.cos(a)
      const dy = Math.sin(a)
      const corners = [0, L.w * dx, L.h * dy, L.w * dx + L.h * dy]
      const min = Math.min(...corners)
      const extent = Math.max(1e-6, Math.max(...corners) - min)
      if (kind === 'wipe') {
        const band = L.soft ? 0.2 : 0
        const e = phase === 'out' ? q * (1 + band) : (1 - q) * (1 + band) - band
        return (x, y) => {
          const s = ((x + 0.5) * dx + (y + 0.5) * dy - min) / extent
          const v = phase === 'out' ? e - s : s - e
          return band > 0 ? clamp01(v / band) : v > 0 ? 1 : 0
        }
      }
      // Whole cells per stripe, so pixel art's stripes are whole art pixels.
      const stripe = Math.max(2, Math.round(extent / SHUTTER_STRIPES))
      const cover = shutterCover(phase, q, L.soft)
      return (x, y) => {
        const s = (x + 0.5) * dx + (y + 0.5) * dy - min
        return cover((s - Math.floor(s / stripe) * stripe) / stripe)
      }
    }
    default:
      return () => q
  }
}

/** A shutter's coverage across one stripe (`local` 0..1 from its start): each stripe fills from its start side, and empties onward. */
export function shutterCover(phase: TransitionPhase, p: number, soft: boolean): (local: number) => number {
  const band = soft ? 0.35 : 0
  const q = clamp01(p)
  const e = phase === 'out' ? q * (1 + band) : (1 - q) * (1 + band) - band
  return (local) => {
    const v = phase === 'out' ? e - local : local - e
    return band > 0 ? clamp01(v / band) : v > 0 ? 1 : 0
  }
}

/** A picture transition: the coverage of a place whose brightness in the picture is `value` (0 dark, covered first .. 1). */
export function pictureCover(p: number, band: number): (value: number) => number {
  const q = clamp01(p)
  if (q >= 1) return () => 1
  if (q <= 0) return () => 0
  const e = q * (1 + band)
  return (value) => (band > 0 ? clamp01((e - value) / band) : value < q ? 1 : 0)
}

/**
 * The brightness of RGBA pixels, spread evenly from 0 to 1 by how much of the picture is darker, so any
 * picture (dim, washed out, mostly one shade) covers the view at an even pace.
 */
export function maskBrightness(rgba: Uint8ClampedArray | Uint8Array): Float32Array {
  const n = rgba.length >> 2
  const levels = new Uint16Array(n)
  const count = new Uint32Array(1024)
  for (let i = 0; i < n; i++) {
    const l = Math.min(1023, Math.round((0.2126 * rgba[i * 4]! + 0.7152 * rgba[i * 4 + 1]! + 0.0722 * rgba[i * 4 + 2]!) * (1023 / 255)))
    levels[i] = l
    count[l]!++
  }
  const place = new Float32Array(1024)
  let below = 0
  for (let l = 0; l < 1024; l++) {
    place[l] = n ? (below + count[l]! / 2) / n : 0
    below += count[l]!
  }
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = place[levels[i]!]!
  return out
}

/** Whether a cell is covered, given its coverage: soft edges in pixel art are dithered (whole art pixels, never see-through). */
export function covered(value: number, x: number, y: number): boolean {
  return value >= 1 || (value > 0 && value > bayer(x, y))
}

/** Pixelate: the size of a block (screen pixels; whole art pixels in pixel art) at coverage p, for a view `height` pixels tall. */
export function pixelateBlock(p: number, height: number, artPixel: number): number {
  const q = clamp01(p)
  const cell = Math.max(1, Math.round(artPixel))
  const largest = Math.max(cell * 2, height / 12)
  const size = 1 + (largest / cell - 1) * Math.pow(q, 1.5)
  return Math.max(1, Math.round(size)) * cell
}

/** Pixelate: how much of the color is over the blocks at coverage p (all of it at 1, none in the first half). */
export function pixelateTint(p: number): number {
  const t = clamp01((p - 0.45) / 0.55)
  return t * t * (3 - 2 * t)
}
