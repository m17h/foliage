/**
 * Contact sheets: frames side by side, enlarged by a whole factor (crisp
 * pixels), each labelled, on a plain background, optionally with an onion
 * skin of the previous frame and the part pivots and bones drawn over.
 * What an agent (or a person) looks at to judge an animation in one image.
 */
import { blendPixel, createImage, fillRect, parseHex, type PixelImage } from './image'
import type { PlacedPart } from './compose'

// 3 x 5 pixel font: digits, letters (upper case), a few signs.
const GLYPHS: Record<string, string> = {
  '0': '111101101101111', '1': '010110010010111', '2': '111001111100111', '3': '111001111001111', '4': '101101111001001',
  '5': '111100111001111', '6': '111100111101111', '7': '111001010010010', '8': '111101111101111', '9': '111101111001111',
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
  F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010',
  K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010',
  P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010',
  Z: '111001010100111', ' ': '000000000000000', '-': '000000111000000', '.': '000000000000010', ':': '000010000010000',
  '/': '001001010100100', '!': '010010010000010', '_': '000000000000111', '#': '101111101111101', '>': '100010001010100',
  '(': '010100100100010', ')': '010001001001010', '+': '000010111010000', '*': '000101010101000', '@': '010101111100011',
}

export type Rgba = [number, number, number, number]

/** Draws text with the built-in 3 x 5 font, `scale` screen pixels per font pixel. Returns the width drawn. */
export function drawText(image: PixelImage, text: string, x: number, y: number, rgba: Rgba, scale = 1): number {
  let cx = x
  for (const ch of text.toUpperCase()) {
    const glyph = GLYPHS[ch] ?? GLYPHS['#']!
    for (let gy = 0; gy < 5; gy++) for (let gx = 0; gx < 3; gx++) if (glyph[gy * 3 + gx] === '1') fillRect(image, cx + gx * scale, y + gy * scale, scale, scale, rgba)
    cx += 4 * scale
  }
  return cx - x
}

export function textWidth(text: string, scale = 1): number {
  return text.length * 4 * scale
}

function line(image: PixelImage, x0: number, y0: number, x1: number, y1: number, rgba: Rgba): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1)
  for (let s = 0; s <= steps; s++) {
    const x = Math.round(x0 + ((x1 - x0) * s) / steps)
    const y = Math.round(y0 + ((y1 - y0) * s) / steps)
    if (x >= 0 && y >= 0 && x < image.width && y < image.height) blendPixel(image.data, (y * image.width + x) * 4, rgba[0], rgba[1], rgba[2], rgba[3])
  }
}

export interface ContactFrame {
  image: PixelImage
  label?: string
  /** Part placements, for the pivots and bones overlay. */
  parts?: Record<string, PlacedPart>
  /** Parent of each part, for bones. */
  parents?: Record<string, string | null>
}

export interface ContactOptions {
  /** Screen pixels per art pixel (whole number). Default: fits frames to about 160 px. */
  scale?: number
  /** Frames per row. Default: all in one row up to 8. */
  columns?: number
  /** Background colour of each cell. Default a neutral mid grey that shows dark outlines and light art. */
  background?: string
  /** Draw the previous frame faintly under each frame. */
  onion?: boolean
  /** Draw pivots (dots) and bones (lines from parent pivot to child pivot). */
  bones?: boolean
  /** Title drawn above the frames. */
  title?: string
  /** Draw a 1-art-pixel grid line every this many pixels (e.g. 8); 0 none. */
  grid?: number
  /** A horizontal guide at this art pixel row (the ground line). */
  ground?: number
}

const LABEL_H = 9

/** Renders frames into one labelled contact sheet image. */
export function contactSheet(frames: readonly ContactFrame[], options: ContactOptions = {}): PixelImage {
  const fw = Math.max(1, ...frames.map((f) => f.image.width))
  const fh = Math.max(1, ...frames.map((f) => f.image.height))
  const scale = Math.max(1, Math.floor(options.scale ?? Math.max(1, Math.floor(160 / Math.max(fw, fh)))))
  const columns = Math.max(1, Math.min(frames.length || 1, options.columns ?? Math.min(8, frames.length || 1)))
  const rows = Math.max(1, Math.ceil(frames.length / columns))
  const pad = 4
  const cellW = fw * scale
  const cellH = fh * scale
  const titleH = options.title ? 12 : 0
  const out = createImage(pad + columns * (cellW + pad), pad + titleH + rows * (cellH + LABEL_H + pad))
  fillRect(out, 0, 0, out.width, out.height, [24, 25, 30, 255])
  const bg = parseHex(options.background ?? '#6b6f7a')
  if (options.title) drawText(out, options.title, pad, pad, [235, 235, 240, 255], 1)
  frames.forEach((frame, i) => {
    const cx = pad + (i % columns) * (cellW + pad)
    const cy = pad + titleH + Math.floor(i / columns) * (cellH + LABEL_H + pad)
    fillRect(out, cx, cy, cellW, cellH, [bg[0], bg[1], bg[2], 255])
    if (options.grid && options.grid > 0) {
      for (let g = options.grid; g < fw; g += options.grid) fillRect(out, cx + g * scale, cy, 1, cellH, [0, 0, 0, 40])
      for (let g = options.grid; g < fh; g += options.grid) fillRect(out, cx, cy + g * scale, cellW, 1, [0, 0, 0, 40])
    }
    if (options.ground !== undefined) fillRect(out, cx, cy + options.ground * scale, cellW, 1, [255, 255, 255, 70])
    const draw = (img: PixelImage, alpha: number, tint: [number, number, number] | null) => {
      for (let y = 0; y < img.height; y++) {
        for (let x = 0; x < img.width; x++) {
          const s = (y * img.width + x) * 4
          const a = img.data[s + 3]!
          if (!a) continue
          const r = tint ? tint[0] : img.data[s]!
          const g = tint ? tint[1] : img.data[s + 1]!
          const b = tint ? tint[2] : img.data[s + 2]!
          fillRect(out, cx + x * scale, cy + y * scale, scale, scale, [r, g, b, Math.round(a * alpha)])
        }
      }
    }
    if (options.onion && frames.length > 1) {
      const prev = frames[(i - 1 + frames.length) % frames.length]!
      draw(prev.image, 0.35, [120, 200, 255])
    }
    draw(frame.image, 1, null)
    if (options.bones && frame.parts) {
      const px = (v: number) => cx + Math.round(v * scale)
      const py = (v: number) => cy + Math.round(v * scale)
      for (const [name, p] of Object.entries(frame.parts)) {
        const parent = frame.parents?.[name]
        const pp = parent ? frame.parts[parent] : undefined
        if (pp) line(out, px(pp.pivot[0]), py(pp.pivot[1]), px(p.pivot[0]), py(p.pivot[1]), [255, 210, 60, 200])
      }
      for (const p of Object.values(frame.parts)) {
        fillRect(out, px(p.pivot[0]) - 1, py(p.pivot[1]) - 1, 3, 3, [255, 60, 60, 255])
        for (const pt of Object.values(p.points)) fillRect(out, px(pt[0]) - 1, py(pt[1]) - 1, 3, 3, [60, 220, 255, 255])
      }
    }
    if (frame.label) drawText(out, frame.label.slice(0, Math.max(1, Math.floor(cellW / 4))), cx, cy + cellH + 2, [200, 202, 210, 255], 1)
  })
  return out
}
