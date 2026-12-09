/**
 * Pure math of 2D layers: where a layer's camera sits (parallax, drift,
 * offset), snapping so pixel art never shimmers while layers scroll, which
 * repeats of a layer cover the view, how 2D light falls off and flickers.
 * No three.js, unit tested under Node.
 */

export interface Rect {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface LayerCameraInput {
  /** The real camera's position (x, y). */
  camera: readonly [number, number]
  /** Where parallax is measured from (the scene camera's start). */
  origin: readonly [number, number]
  parallax: readonly [number, number]
  /** The layer's own offset plus its drift so far. */
  shift: readonly [number, number]
  /** Parallax shown (false: every layer is drawn where it is in the world, for arranging). */
  preview: boolean
}

/**
 * Position of the camera a layer is drawn with. A layer at parallax p seen
 * from camera c shows what a camera at origin + (c - origin) * p would see,
 * moved back by the layer's shift.
 */
export function layerCameraPosition(input: LayerCameraInput, out: [number, number] = [0, 0]): [number, number] {
  const { camera, origin, parallax, shift, preview } = input
  const px = preview ? parallax[0] : 1
  const py = preview ? parallax[1] : 1
  out[0] = origin[0] + (camera[0] - origin[0]) * px - shift[0]
  out[1] = origin[1] + (camera[1] - origin[1]) * py - shift[1]
  return out
}

/**
 * Snaps a camera position to whole device pixels (`step` = world units per
 * device pixel; the compositor passes that for every camera, pixel-perfect
 * or not, never a whole art pixel). Every layer then moves in whole device
 * pixels: with a pixel-perfect camera each art pixel still covers exactly
 * zoom x zoom screen pixels, so art and generated fills keep their pixel
 * widths while scrolling (no shimmer), nothing is resampled (no blur), and
 * scrolling is as smooth as the screen allows (one device pixel at a time,
 * each layer by its own parallax). Sprites and tiles snap their corners to
 * device pixels too (sprites/assets.ts SNAP_CHUNK).
 */
export function snapPosition(value: number, step: number): number {
  if (!(step > 0) || !Number.isFinite(step)) return value
  return Math.round(value / step) * step
}

/** Wraps a drift offset into one repeat period (keeps numbers small and the repeat seamless). */
export function wrapShift(value: number, period: number): number {
  if (!(period > 0)) return value
  const r = value % period
  return r < 0 ? r + period : r
}

/**
 * Offsets (multiples of the period) at which a repeating layer's contents
 * must be drawn so copies cover the view. `content` is where the contents
 * are (as drawn for offset 0), `view` what the camera sees.
 */
export function repeatOffsets(content: Rect, view: Rect, period: readonly [number, number], mode: 'none' | 'x' | 'y' | 'both', limit = 16): [number, number][] {
  const range = (cmin: number, cmax: number, vmin: number, vmax: number, p: number, on: boolean): number[] => {
    if (!on || !(p > 1e-6)) return [0]
    const from = Math.ceil((vmin - cmax) / p - 1e-9)
    const to = Math.floor((vmax - cmin) / p + 1e-9)
    if (to < from) return [0]
    const out: number[] = []
    for (let k = from; k <= to && out.length < limit; k++) out.push(k * p)
    return out
  }
  const xs = range(content.minX, content.maxX, view.minX, view.maxX, period[0], mode === 'x' || mode === 'both')
  const ys = range(content.minY, content.maxY, view.minY, view.maxY, period[1], mode === 'y' || mode === 'both')
  const out: [number, number][] = []
  for (const y of ys) for (const x of xs) if (out.length < limit * 2) out.push([x, y])
  return out
}

/**
 * How much of a 2D light reaches distance `q` (0 at the light, 1 at its
 * range): 1 at the middle, 0 at the range, falling like real light (bright
 * near, a long faint reach) with a smooth end. `softness` 0 is a wide,
 * crisp pool; 1 a small bright core with a gentle glow around it. Mirrors
 * the light shader.
 */
export function lightFalloff(q: number, softness: number): number {
  if (q >= 1) return 0
  const s = Math.min(1, Math.max(0, softness))
  const w = 1 - q * q
  return (w * w) / (1 + (2 + 10 * s) * q * q)
}

/** Flame-like flicker multiplier (1 steady) for a light at time `t` seconds; `seed` keeps lights apart. Mirrors nothing: computed on the CPU. */
export function flickerAt(t: number, amount: number, seed: number): number {
  if (!(amount > 0)) return 1
  const a = Math.sin(t * 7.3 + seed * 1.7) * 0.5 + Math.sin(t * 13.1 + seed * 3.1) * 0.3 + Math.sin(t * 23.7 + seed * 0.7) * 0.2
  return Math.max(0, 1 - amount * 0.35 * (0.5 + 0.5 * a))
}

/** Bands a light amount into `bands` steps (0 = smooth). 0 stays 0. */
export function bandLight(f: number, bands: number): number {
  if (!(bands > 0) || f <= 0) return f
  return Math.ceil(f * bands - 1e-6) / bands
}

/** A small stable number for a string (light flicker seeds). */
export function hashString(value: string): number {
  let h = 2166136261
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619)
  return ((h >>> 0) % 1000) / 10
}

/** sRGB hex to linear RGB (0..1). */
export function hexToLinear(hex: string): [number, number, number] {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const n = Number.parseInt(h, 16)
  const toLinear = (c: number) => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  }
  return [toLinear((n >> 16) & 255), toLinear((n >> 8) & 255), toLinear(n & 255)]
}
