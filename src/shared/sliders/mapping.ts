/**
 * How a slider's value becomes a target's value (see SLIDER_MAPS in
 * format.ts). Pure functions, shared by the editor (which writes the
 * results into the real settings) and the running game (which applies them
 * live), so both always agree.
 */
import { normalizeHex, sliderRange, type Slider, type SliderCurve, type SliderTarget, type SliderValue, type TargetValue } from './format'

// --- colors ------------------------------------------------------------------------------

export type Rgb = [number, number, number]

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
export const isHexColor = (value: unknown): value is string => typeof value === 'string' && HEX.test(value)

export function hexToRgb(hex: string): Rgb {
  const h = normalizeHex(hex)
  return [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255]
}

export function rgbToHex([r, g, b]: Rgb): string {
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')
  return `#${c(r)}${c(g)}${c(b)}`
}

/** Hue in degrees (0-360), saturation and value 0-1. */
export function rgbToHsv([r, g, b]: Rgb): [number, number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d > 1e-9) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return [h, max <= 0 ? 0 : d / max, max]
}

export function hsvToRgb([h, s, v]: [number, number, number]): Rgb {
  const hh = (((h % 360) + 360) % 360) / 60
  const c = v * s
  const x = c * (1 - Math.abs((hh % 2) - 1))
  const m = v - c
  const [r, g, b] = hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x] : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x]
  return [r + m, g + m, b + m]
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)

/** Mixes two colors in linear light (what mixing light looks like). */
export function mixColors(a: string, b: string, t: number): string {
  const x = hexToRgb(a).map(toLinear)
  const y = hexToRgb(b).map(toLinear)
  return rgbToHex(x.map((v, i) => toSrgb(v + (y[i]! - v) * t)) as Rgb)
}

/** The base color with its hue set to `degrees`; colors without saturation get `amount`. */
export function setHue(base: string, degrees: number, amount = 0.5): string {
  const [, s, v] = rgbToHsv(hexToRgb(base))
  return rgbToHex(hsvToRgb([degrees, Math.max(s, amount), v]))
}

export function shiftHue(base: string, degrees: number): string {
  const [h, s, v] = rgbToHsv(hexToRgb(base))
  return rgbToHex(hsvToRgb([h + degrees, s, v]))
}

export function scaleSaturation(base: string, factor: number): string {
  const [h, s, v] = rgbToHsv(hexToRgb(base))
  return rgbToHex(hsvToRgb([h, Math.min(1, Math.max(0, s * factor)), v]))
}

export function scaleBrightness(base: string, factor: number): string {
  return rgbToHex(hexToRgb(base).map((c) => c * Math.max(0, factor)) as Rgb)
}

// --- travel ------------------------------------------------------------------------------

export function applyCurve(t: number, curve: SliderCurve | undefined): number {
  const x = Math.min(1, Math.max(0, t))
  switch (curve) {
    case 'smooth':
      return x * x * (3 - 2 * x)
    case 'easeIn':
      return x * x
    case 'easeOut':
      return 1 - (1 - x) * (1 - x)
    default:
      return x
  }
}

/** Where the slider is, 0 (min) to 1 (max); choices count their options, switches are 0 or 1. */
export function sliderPosition(slider: Pick<Slider, 'kind' | 'min' | 'max' | 'options'>, value: SliderValue): number {
  if (slider.kind === 'switch') return value === true ? 1 : 0
  if (slider.kind === 'choice') {
    const options = slider.options ?? []
    const i = options.indexOf(String(value))
    return options.length > 1 && i >= 0 ? i / (options.length - 1) : 0
  }
  if (slider.kind === 'number' && typeof value === 'number') {
    const [min, max] = sliderRange(slider)
    return (value - min) / (max - min)
  }
  return 0
}

function lerpValue(a: TargetValue, b: TargetValue, t: number): TargetValue {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t
  if (isHexColor(a) && isHexColor(b)) return mixColors(a, b, t)
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return a.map((v, i) => v + (b[i]! - v) * t)
  return t < 0.5 ? a : b
}

/** The operand a target gets from the slider: its value, or the point between `to[0]` and `to[1]`. A number slider switched off (`toggle`) gives its off value. */
export function operandFor(slider: Pick<Slider, 'kind' | 'min' | 'max' | 'options' | 'toggle'>, value: SliderValue, target: Pick<SliderTarget, 'to' | 'curve'>): TargetValue {
  if (slider.kind === 'number' && slider.toggle && !slider.toggle.on) value = slider.toggle.offValue ?? sliderRange(slider)[0]
  const to = target.to
  if (to && !Array.isArray(to)) {
    // Choice -> value table.
    const key = String(value)
    return Object.hasOwn(to, key) ? to[key]! : null
  }
  if (slider.kind === 'number' && typeof value === 'number') {
    const t = applyCurve(sliderPosition(slider, value), target.curve)
    if (to) return lerpValue(to[0], to[1], t)
    if (!target.curve || target.curve === 'linear') return value
    const [min, max] = sliderRange(slider)
    return min + (max - min) * t
  }
  if (to) return lerpValue(to[0], to[1], sliderPosition(slider, value))
  return value
}

// --- mapping -----------------------------------------------------------------------------

function numberOp(base: TargetValue, operand: number, op: (a: number, b: number) => number): TargetValue {
  if (typeof base === 'number') return op(base, operand)
  if (Array.isArray(base)) return base.map((v) => op(v, operand))
  return null
}

/**
 * The value a target takes for a slider value, from its value before the
 * slider (`base`). Null when the mapping does not fit the setting (a hue on
 * a number); the caller reports that.
 */
export function mapTargetValue(
  slider: Pick<Slider, 'kind' | 'min' | 'max' | 'options' | 'toggle'>,
  value: SliderValue,
  target: Pick<SliderTarget, 'map' | 'to' | 'curve' | 'amount'>,
  base: TargetValue,
): TargetValue {
  const operand = operandFor(slider, value, target)
  if (operand === null) return null
  switch (target.map) {
    case 'set':
    case 'blend':
      // A number slider driving a color without `to`: a gray of that brightness is unlikely to be wanted, so refuse.
      if (isHexColor(base) && typeof operand === 'number') return null
      return operand
    case 'multiply':
      if (isHexColor(base)) {
        if (isHexColor(operand)) {
          const a = hexToRgb(base)
          const b = hexToRgb(operand)
          return rgbToHex([a[0] * b[0], a[1] * b[1], a[2] * b[2]])
        }
        return typeof operand === 'number' ? scaleBrightness(base, operand) : null
      }
      return typeof operand === 'number' ? numberOp(base, operand, (a, b) => a * b) : null
    case 'add':
      return typeof operand === 'number' ? numberOp(base, operand, (a, b) => a + b) : null
    case 'hue':
      return isHexColor(base) && typeof operand === 'number' ? setHue(base, operand, target.amount ?? 0.5) : null
    case 'hueShift':
      return isHexColor(base) && typeof operand === 'number' ? shiftHue(base, operand) : null
    case 'saturation':
      return isHexColor(base) && typeof operand === 'number' ? scaleSaturation(base, operand) : null
    case 'brightness':
      return isHexColor(base) && typeof operand === 'number' ? scaleBrightness(base, operand) : null
  }
}

/** Rounds what a mapping produced to sensible precision (no 0.30000000000000004 in files). */
export function tidyValue(value: TargetValue): TargetValue {
  const round = (n: number) => (Number.isInteger(n) ? n : Number(n.toPrecision(6)))
  if (typeof value === 'number') return round(value)
  if (Array.isArray(value)) return value.map(round)
  return value
}

/**
 * The slider value at which a target shows `current` (for "Make a slider
 * for this": the slider starts where the setting is). Only simple cases;
 * null otherwise.
 */
export function invertTargetValue(
  slider: Pick<Slider, 'kind' | 'min' | 'max' | 'options'>,
  target: Pick<SliderTarget, 'map' | 'to'>,
  base: TargetValue,
  current: TargetValue,
): number | null {
  if (slider.kind !== 'number' || typeof current !== 'number') return null
  const [min, max] = sliderRange(slider)
  if (target.to && Array.isArray(target.to) && typeof target.to[0] === 'number' && typeof target.to[1] === 'number') {
    const [a, b] = target.to as [number, number]
    const operand = target.map === 'multiply' && typeof base === 'number' && base !== 0 ? current / base : target.map === 'add' && typeof base === 'number' ? current - base : current
    return b === a ? null : min + ((operand - a) / (b - a)) * (max - min)
  }
  if (target.map === 'set' || target.map === 'blend') return current
  if (target.map === 'multiply' && typeof base === 'number' && base !== 0) return current / base
  if (target.map === 'add' && typeof base === 'number') return current - base
  return null
}

/**
 * The two ends a number follows a slider between, so that it has its value
 * `now` where the slider is (`t`, 0..1) and stays in a sane range at both
 * ends: the slider's travel spans about the value itself (half the
 * setting's range when it has one and the value is 0), inside the setting's limits.
 */
export function endsAround(now: number, t: number, info: { min?: number; max?: number } | null): [number, number] {
  const lo = info?.min ?? -Infinity
  const hi = info?.max ?? Infinity
  const range = Number.isFinite(lo) && Number.isFinite(hi) ? hi - lo : Infinity
  let span = Math.abs(now) > 1e-9 ? Math.abs(now) : Number.isFinite(range) ? range / 2 : 1
  if (Number.isFinite(range)) span = Math.min(span, range)
  let a = now - span * t
  let b = now + span * (1 - t)
  // Inside the limits, keeping `now` at t.
  if (a < lo) {
    a = lo
    if (t > 0) b = now + ((now - a) * (1 - t)) / t
  }
  if (b > hi) {
    b = hi
    if (t < 1) a = now - ((b - now) * t) / (1 - t)
  }
  return [tidyNumber(Math.max(lo, a)), tidyNumber(Math.min(hi, b))]
}


const tidyNumber = (n: number) => Number(n.toPrecision(6))
