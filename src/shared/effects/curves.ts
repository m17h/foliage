/**
 * Curves, gradients and ranges of effect files turned into lookup tables
 * the simulation reads per particle (no allocation per frame), and the one
 * color control: recoloring a whole effect around a chosen color. Pure and
 * unit tested.
 */
import type { Curve, Gradient, Range } from './format'

/** Samples per lookup table (over a particle's life, 0..1). */
export const LUT_SIZE = 32

/** Curve -> LUT_SIZE values. */
export function curveTable(curve: Curve, out = new Float32Array(LUT_SIZE)): Float32Array {
  if (typeof curve === 'number') return out.fill(curve)
  const keys: [number, number][] = isPairs(curve)
    ? [...(curve as [number, number][])].sort((a, b) => a[0] - b[0])
    : (curve as number[]).map((v, i, all) => [all.length === 1 ? 0 : i / (all.length - 1), v])
  for (let i = 0; i < LUT_SIZE; i++) out[i] = sampleKeys(keys, i / (LUT_SIZE - 1))
  return out
}

function isPairs(value: unknown[]): boolean {
  return value.length > 0 && Array.isArray(value[0])
}

function sampleKeys(keys: readonly [number, number][], t: number): number {
  if (keys.length === 0) return 0
  if (t <= keys[0]![0]) return keys[0]![1]
  const last = keys[keys.length - 1]!
  if (t >= last[0]) return last[1]
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]!
    if (t <= b[0]) {
      const a = keys[i - 1]!
      const span = b[0] - a[0]
      const f = span > 0 ? (t - a[0]) / span : 1
      // Smooth between keys so fades never show a kink.
      const s = f * f * (3 - 2 * f)
      return a[1] + (b[1] - a[1]) * s
    }
  }
  return last[1]
}

/** Stops of a gradient: [t, linear r, g, b]. */
export function gradientStops(gradient: Gradient): [number, number, number, number][] {
  const list = typeof gradient === 'string' ? [gradient] : gradient
  const pairs: [number, string][] = isPairs(list as unknown[])
    ? [...(list as [number, string][])].sort((a, b) => a[0] - b[0])
    : (list as string[]).map((c, i, all) => [all.length === 1 ? 0 : i / (all.length - 1), c])
  return pairs.map(([t, hex]) => {
    const [r, g, b] = hexToLinear(hex)
    return [t, r, g, b]
  })
}

/**
 * Gradient -> LUT_SIZE x RGB (linear). `steps` > 0 (pixel art) picks the
 * nearest of at most that many stops instead of blending, so colors stay few.
 */
export function gradientTable(stops: readonly [number, number, number, number][], steps = 0, out = new Float32Array(LUT_SIZE * 3)): Float32Array {
  if (stops.length === 0) return out.fill(1)
  let used = stops
  if (steps > 0 && stops.length > steps) {
    // Keep `steps` stops spread over the gradient.
    used = Array.from({ length: steps }, (_, i) => stops[Math.round((i * (stops.length - 1)) / (steps - 1))]!)
  }
  for (let i = 0; i < LUT_SIZE; i++) {
    const t = i / (LUT_SIZE - 1)
    let r: number, g: number, b: number
    if (steps > 0) {
      // Hold each stop until halfway to the next one.
      let k = 0
      for (let j = 1; j < used.length; j++) if (t >= (used[j - 1]![0] + used[j]![0]) / 2) k = j
      ;[, r, g, b] = used[k]!
    } else {
      ;[r, g, b] = sampleStops(used, t)
    }
    out[i * 3] = r
    out[i * 3 + 1] = g
    out[i * 3 + 2] = b
  }
  return out
}

function sampleStops(stops: readonly [number, number, number, number][], t: number): [number, number, number] {
  const first = stops[0]!
  if (t <= first[0]) return [first[1], first[2], first[3]]
  const last = stops[stops.length - 1]!
  if (t >= last[0]) return [last[1], last[2], last[3]]
  for (let i = 1; i < stops.length; i++) {
    const b = stops[i]!
    if (t <= b[0]) {
      const a = stops[i - 1]!
      const span = b[0] - a[0]
      const f = span > 0 ? (t - a[0]) / span : 1
      return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f]
    }
  }
  return [last[1], last[2], last[3]]
}

/** Reads a lookup table at life fraction t (0..1), linearly. */
export function lut(table: Float32Array, t: number): number {
  const x = (t < 0 ? 0 : t > 1 ? 1 : t) * (LUT_SIZE - 1)
  const i = x | 0
  const f = x - i
  const a = table[i]!
  return i >= LUT_SIZE - 1 ? a : a + (table[i + 1]! - a) * f
}

/** Range -> [min, max]. */
export function rangeOf(range: Range): [number, number] {
  return typeof range === 'number' ? [range, range] : [range[0], range[1]]
}

// --- color ---------------------------------------------------------------------------------

export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h[0]! + h[0]! + h[1]! + h[1]! + h[2]! + h[2]!
  const n = parseInt(h, 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export function rgbToHex(rgb: readonly [number, number, number]): string {
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')
  return `#${c(rgb[0])}${c(rgb[1])}${c(rgb[2])}`
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))

export function hexToLinear(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex)
  return [toLinear(r), toLinear(g), toLinear(b)]
}

export function rgbToHsl([r, g, b]: readonly [number, number, number]): [number, number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [h / 6, s, l]
}

export function hslToRgb([h, s, l]: readonly [number, number, number]): [number, number, number] {
  if (s === 0) return [l, l, l]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hue = (t: number) => {
    let x = t
    if (x < 0) x += 1
    if (x > 1) x -= 1
    if (x < 1 / 6) return p + (q - p) * 6 * x
    if (x < 1 / 2) return q
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6
    return p
  }
  return [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)]
}

/**
 * A recolor from the effect's main color to `target`: for colorful effects
 * hues turn by the same angle and saturation scales (a white-hot core stays
 * white, orange flames turn blue); for gray effects (smoke) colors are tinted.
 */
export function makeRecolor(main: string, target: string | undefined): ((hex: string) => string) | null {
  if (!target || target.toLowerCase() === main.toLowerCase()) return null
  const [mh, ms, ml] = rgbToHsl(hexToRgb(main))
  const [th, ts, tl] = rgbToHsl(hexToRgb(target))
  if (ms < 0.15) {
    // Gray main color: tint by the target, keeping each color's lightness relation to the main color.
    const ratio = ml > 0.02 ? tl / ml : 1
    return (hex) => {
      const [h, s, l] = rgbToHsl(hexToRgb(hex))
      void h
      void s
      const lightness = Math.min(1, l * ratio)
      return rgbToHex(hslToRgb([th, Math.min(1, ts), lightness]))
    }
  }
  const turn = th - mh
  const satScale = ms > 0.01 ? ts / ms : 1
  const lightShift = tl - ml
  return (hex) => {
    const [h, s, l] = rgbToHsl(hexToRgb(hex))
    const nh = (((h + turn) % 1) + 1) % 1
    const ns = Math.min(1, s * satScale)
    // Shift lightness less for very light or dark colors (cores and embers keep their contrast).
    const nl = Math.min(1, Math.max(0, l + lightShift * 4 * l * (1 - l)))
    return rgbToHex(hslToRgb([nh, ns, nl]))
  }
}

/** Applies a recolor to every color of a gradient. */
export function recolorGradient(gradient: Gradient, recolor: ((hex: string) => string) | null): Gradient {
  if (!recolor) return gradient
  if (typeof gradient === 'string') return recolor(gradient)
  if (isPairs(gradient as unknown[])) return (gradient as [number, string][]).map(([t, c]) => [t, recolor(c)] as [number, string])
  return (gradient as string[]).map((c) => recolor(c))
}

/** Seeded random numbers (mulberry32): the same seed plays an effect the same way. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
