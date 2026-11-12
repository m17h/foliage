/** Color conversions for ColorField / ColorPicker. Hex strings are `#rrggbb`. */

export interface Hsv {
  /** 0..360 */
  h: number
  /** 0..1 */
  s: number
  /** 0..1 */
  v: number
}

/** Normalizes `#abc`, `abc`, `#aabbcc`, `aabbcc` (any case) to `#aabbcc`. Returns null if invalid. */
export function normalizeHex(input: string): string | null {
  let text = input.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{3}$/.test(text)) {
    text = text
      .split('')
      .map((c) => c + c)
      .join('')
  }
  return /^[0-9a-f]{6}$/.test(text) ? `#${text}` : null
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = normalizeHex(hex) ?? '#000000'
  return [parseInt(n.slice(1, 3), 16), parseInt(n.slice(3, 5), 16), parseInt(n.slice(5, 7), 16)]
}

export function rgbToHex(r: number, g: number, b: number): string {
  const part = (x: number) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')
  return `#${part(r)}${part(g)}${part(b)}`
}

export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = hexToRgb(hex).map((x) => x / 255) as [number, number, number]
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: max === 0 ? 0 : d / max, v: max }
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const c = v * s
  const hp = (((h % 360) + 360) % 360) / 60
  const x = c * (1 - Math.abs((hp % 2) - 1))
  let rgb: [number, number, number]
  if (hp < 1) rgb = [c, x, 0]
  else if (hp < 2) rgb = [x, c, 0]
  else if (hp < 3) rgb = [0, c, x]
  else if (hp < 4) rgb = [0, x, c]
  else if (hp < 5) rgb = [x, 0, c]
  else rgb = [c, 0, x]
  const m = v - c
  return rgbToHex((rgb[0] + m) * 255, (rgb[1] + m) * 255, (rgb[2] + m) * 255)
}

/** Default preset swatches for the picker. */
export const DEFAULT_COLOR_PRESETS = [
  '#ffffff',
  '#d4d7de',
  '#9aa0ab',
  '#5c6370',
  '#353a43',
  '#1c1f24',
  '#0b0c0e',
  '#8a6a4f',
  '#f25468',
  '#f2834a',
  '#f2c94c',
  '#7fd04a',
  '#3fcfb4',
  '#4c8dff',
  '#8b6cff',
  '#e36bd2',
] as const
