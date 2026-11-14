/** A 3 x 5 pixel font for labels and coordinates in previews (digits, letters, a few signs). */
import type { Rgba8 } from './compose'

const GLYPHS: Record<string, string> = {
  '0': '111101101101111', '1': '010110010010111', '2': '111001111100111', '3': '111001111001111', '4': '101101111001001',
  '5': '111100111001111', '6': '111100111101111', '7': '111001010010010', '8': '111101111101111', '9': '111101111001111',
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
  F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010',
  K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010',
  P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010',
  Z: '111001010100111', '.': '000000000000010', ',': '000000000010100', ':': '000010000010000', '-': '000000111000000',
  '+': '000010111010000', '/': '001001010100100', '(': '010100100100010', ')': '010001001001010', '#': '101111101111101',
  '%': '101001010100101', '=': '000111000111000', '>': '100010001010100', '<': '001010100010001', '_': '000000000000111',
  ' ': '000000000000000', '?': '111001010000010', '!': '010010010000010', "'": '010010000000000', '*': '000101010101000',
}

export const FONT_HEIGHT = 5
export const FONT_ADVANCE = 4

export function textWidth(text: string, scale = 1): number {
  return Math.max(0, text.length * FONT_ADVANCE * scale - scale)
}

/** Draws text with its top-left at (x, y) in an RGBA color. */
export function drawText(img: Rgba8, text: string, x: number, y: number, color: [number, number, number, number], scale = 1): void {
  let cx = x
  for (const ch of text.toUpperCase()) {
    const g = GLYPHS[ch] ?? GLYPHS['?']!
    for (let gy = 0; gy < 5; gy++) {
      for (let gx = 0; gx < 3; gx++) {
        if (g[gy * 3 + gx] !== '1') continue
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const px = cx + gx * scale + sx
            const py = y + gy * scale + sy
            if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue
            const o = (py * img.width + px) * 4
            img.data[o] = color[0]
            img.data[o + 1] = color[1]
            img.data[o + 2] = color[2]
            img.data[o + 3] = color[3]
          }
        }
      }
    }
    cx += FONT_ADVANCE * scale
  }
}
