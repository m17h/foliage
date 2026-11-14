/**
 * Color math for pixel art: hex parsing, OKLab (a perceptual space: equal
 * distances look equally different) and ramps that shift hue the way pixel
 * artists do (shadows cooler, highlights warmer).
 */

export type Rgba = [number, number, number, number]

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

export function isHexColor(text: string): boolean {
  return HEX.test(text.trim())
}

/** "#rgb", "#rgba", "#rrggbb" or "#rrggbbaa" to RGBA bytes. Throws on anything else. */
export function parseHex(text: string): Rgba {
  const m = HEX.exec(text.trim())
  if (!m) throw new Error(`"${text}" is not a hex color like #3b8f86.`)
  let h = m[1]!
  if (h.length <= 4) h = [...h].map((c) => c + c).join('')
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16)
  return [n(0), n(2), n(4), h.length === 8 ? n(6) : 255]
}

/** Lowercase "#rrggbb", or "#rrggbbaa" when not opaque. */
export function toHex(c: Rgba | readonly number[]): string {
  const part = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return `#${part(c[0]!)}${part(c[1]!)}${part(c[2]!)}${(c[3] ?? 255) < 255 ? part(c[3]!) : ''}`
}

/** Packs RGBA into one unsigned 32-bit number (r in the high byte). */
export function packRgba(r: number, g: number, b: number, a: number): number {
  return ((r << 24) | (g << 16) | (b << 8) | a) >>> 0
}

export function unpackRgba(v: number): Rgba {
  return [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]
}

// --- OKLab -------------------------------------------------------------------------------

const toLinear = (c: number) => {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const fromLinear = (v: number) => {
  const c = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055
  return Math.max(0, Math.min(255, Math.round(c * 255)))
}

const LINEAR = new Float64Array(256).map((_, i) => toLinear(i))

export type Lab = [number, number, number]

export function rgbToOklab(r: number, g: number, b: number): Lab {
  const lr = LINEAR[r]!
  const lg = LINEAR[g]!
  const lb = LINEAR[b]!
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

export function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ]
}

/** OKLCh: lightness 0..1, chroma, hue in degrees. */
export function rgbToOklch(r: number, g: number, b: number): [number, number, number] {
  const [L, a, bb] = rgbToOklab(r, g, b)
  const h = (Math.atan2(bb, a) * 180) / Math.PI
  return [L, Math.hypot(a, bb), (h + 360) % 360]
}

export function oklchToRgb(L: number, C: number, h: number): [number, number, number] {
  // Reduce chroma until the color fits in sRGB, so ramps never clip into odd hues.
  let c = C
  for (let i = 0; i < 24; i++) {
    const rad = (h * Math.PI) / 180
    const a = c * Math.cos(rad)
    const b = c * Math.sin(rad)
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
    const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    if (lin.every((v) => v >= -0.0005 && v <= 1.0005)) return oklabToRgb(L, a, b)
    c *= 0.88
  }
  return oklabToRgb(L, 0, 0)
}

/** Perceptual distance between two colors (OKLab, alpha counted as a difference too). */
export function colorDistance(a: Rgba | readonly number[], b: Rgba | readonly number[]): number {
  const la = rgbToOklab(a[0]!, a[1]!, a[2]!)
  const lb = rgbToOklab(b[0]!, b[1]!, b[2]!)
  const da = ((a[3] ?? 255) - (b[3] ?? 255)) / 255
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2], da * 0.5)
}

/** Relative luminance-ish lightness 0..1 (OKLab L). */
export function lightness(c: Rgba | readonly number[]): number {
  return rgbToOklab(c[0]!, c[1]!, c[2]!)[0]
}

// --- ramps -------------------------------------------------------------------------------

export interface RampOptions {
  /** Number of colors, darkest first (default 5). */
  steps?: number
  /** Index of `base` within the ramp (default the middle). */
  baseIndex?: number
  /** Total hue rotation from darkest to lightest in degrees; shadows go toward blue/purple, highlights toward yellow. Default 30. */
  hueShift?: number
  /** Lightness of the darkest and lightest colors (OKLab L, 0..1). Defaults scale with the base. */
  darkest?: number
  lightest?: number
  /** Chroma multiplier at the ends (shadows and highlights are usually less saturated). Default 0.75. */
  endSaturation?: number
}

/**
 * A ramp around a base color: darker steps rotate the hue toward cool
 * (about 260 degrees, blue/violet), lighter steps toward warm (about 90,
 * yellow), saturation peaks in the middle. Returns RGBA, darkest first.
 */
export function makeRamp(base: Rgba | string, options: RampOptions = {}): Rgba[] {
  const c = typeof base === 'string' ? parseHex(base) : base
  const steps = Math.max(2, Math.min(12, Math.round(options.steps ?? 5)))
  const baseIndex = Math.max(0, Math.min(steps - 1, Math.round(options.baseIndex ?? Math.floor((steps - 1) / 2))))
  const [L, C, H] = rgbToOklch(c[0], c[1], c[2])
  // Steps of roughly equal perceived size: shadows keep their color, highlights stay short of white.
  const darkest = options.darkest ?? Math.max(0.16, L - Math.min(0.42, 0.13 * baseIndex + 0.06))
  const lightest = options.lightest ?? Math.min(0.95, L + Math.min(1 - L - 0.04, 0.12 * (steps - 1 - baseIndex) + 0.04))
  const shift = options.hueShift ?? 30
  const endSat = options.endSaturation ?? 0.6
  const out: Rgba[] = []
  for (let i = 0; i < steps; i++) {
    if (i === baseIndex) {
      out.push([c[0], c[1], c[2], 255])
      continue
    }
    const below = i < baseIndex
    const t = below ? (baseIndex - i) / Math.max(1, baseIndex) : (i - baseIndex) / Math.max(1, steps - 1 - baseIndex)
    const l = below ? L + (darkest - L) * t : L + (lightest - L) * t
    // Rotate toward cool (260) below and warm (85) above along the shorter way.
    const target = below ? 260 : 85
    let delta = ((target - H + 540) % 360) - 180
    const maxShift = (shift / 2) * t
    delta = Math.sign(delta) * Math.min(Math.abs(delta), maxShift)
    // Shadows stay saturated (they only lose a little), highlights desaturate toward the light.
    const chroma = C < 0.02 ? C + (below ? 0.014 : 0.006) * t : below ? C * (1 - 0.12 * t) : C * (1 - (1 - endSat) * t)
    const rgb = oklchToRgb(l, chroma, (H + delta + 360) % 360)
    out.push([rgb[0], rgb[1], rgb[2], 255])
  }
  return out
}

/** Mixes two colors in OKLab (t = 0 gives a, 1 gives b). */
export function mixColors(a: Rgba, b: Rgba, t: number): Rgba {
  const la = rgbToOklab(a[0], a[1], a[2])
  const lb = rgbToOklab(b[0], b[1], b[2])
  const [r, g, bl] = oklabToRgb(la[0] + (lb[0] - la[0]) * t, la[1] + (lb[1] - la[1]) * t, la[2] + (lb[2] - la[2]) * t)
  return [r, g, bl, Math.round(a[3] + (b[3] - a[3]) * t)]
}
