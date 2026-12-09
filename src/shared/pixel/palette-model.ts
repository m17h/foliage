/**
 * What helpers need to know about a palette: each color's ramp and position
 * in it, so "one step darker" means the artist's chosen shadow color, not a
 * computed one. Ramps come from the document; colors in no ramp are grouped
 * into inferred ramps by hue and chroma.
 */
import { rgbToOklch, type Rgba } from './color'

export interface PaletteModel {
  /** RGBA per pixel value (index 0 unused). */
  colors: (Rgba | null)[]
  /** Ramps as pixel values, darkest first. */
  ramps: number[][]
  rampOf: Int16Array
  posOf: Int16Array
  /** 1 for colors in a ramp the document defines (0 for inferred ramps). */
  explicit: Uint8Array
  /** True when the document defines any ramps. */
  hasExplicit: boolean
  /** 1 for colors of ramps that cycle (color cycling): their 1 px bands are drawn on purpose. */
  cycling: Uint8Array
  /** OKLab lightness per value. */
  light: Float32Array
  /** The darkest color of the palette (outline fallback). */
  darkest: number
  /** A value `steps` darker (negative = lighter) along its ramp, clamped to the ramp. */
  shift(value: number, steps: number): number
  /** Darkest color of the value's ramp. */
  rampDarkest(value: number): number
}

export function buildPaletteModel(palette: readonly Rgba[], ramps: readonly { colors: readonly number[]; cycle?: { on: boolean } }[] = []): PaletteModel {
  const n = palette.length
  const colors: (Rgba | null)[] = [null, ...palette]
  const light = new Float32Array(256)
  const lch = palette.map((c) => rgbToOklch(c[0], c[1], c[2]))
  lch.forEach((v, i) => (light[i + 1] = v[0]))
  const rampOf = new Int16Array(256).fill(-1)
  const posOf = new Int16Array(256).fill(-1)
  const list: number[][] = []
  const explicit = new Uint8Array(256)
  const cycling = new Uint8Array(256)
  for (const r of ramps) if (r.cycle?.on) for (const v of r.colors) if (v >= 1 && v <= 255) cycling[v] = 1
  for (const r of ramps) {
    const vals = r.colors.filter((v) => v >= 1 && v <= n && rampOf[v] === -1)
    if (!vals.length) continue
    vals.sort((a, b) => light[a]! - light[b]!)
    vals.forEach((v, i) => {
      rampOf[v] = list.length
      posOf[v] = i
      explicit[v] = 1
    })
    list.push(vals)
  }
  const hasExplicit = list.length > 0
  // Infer ramps for the rest: grays together, others by hue proximity.
  const rest: number[] = []
  for (let v = 1; v <= n; v++) if (rampOf[v] === -1 && palette[v - 1]![3] > 0) rest.push(v)
  const groups: number[][] = []
  for (const v of rest.sort((a, b) => light[a]! - light[b]!)) {
    const [, c, h] = lch[v - 1]!
    const gray = c < 0.035
    let placed = false
    for (const g of groups) {
      const [, c0, h0] = lch[g[g.length - 1]! - 1]!
      const gray0 = c0 < 0.035
      const dh = Math.abs(((h - h0 + 540) % 360) - 180)
      if ((gray && gray0) || (!gray && !gray0 && dh < 38)) {
        g.push(v)
        placed = true
        break
      }
    }
    if (!placed) groups.push([v])
  }
  for (const g of groups) {
    g.forEach((v, i) => {
      rampOf[v] = list.length
      posOf[v] = i
    })
    list.push(g)
  }
  let darkest = 0
  for (let v = 1; v <= n; v++) if (palette[v - 1]![3] > 0 && (!darkest || light[v]! < light[darkest]!)) darkest = v
  return {
    colors,
    ramps: list,
    cycling,
    rampOf,
    posOf,
    explicit,
    hasExplicit,
    light,
    darkest,
    shift(value, steps) {
      const r = rampOf[value]!
      if (r < 0) return value
      const ramp = list[r]!
      const p = Math.max(0, Math.min(ramp.length - 1, posOf[value]! - Math.round(steps)))
      return ramp[p]!
    },
    rampDarkest(value) {
      const r = rampOf[value]!
      return r < 0 ? darkest : list[r]![0]!
    },
  }
}
