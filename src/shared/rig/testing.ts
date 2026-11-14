/**
 * Helpers for rig tests and benches: drawing small part images by hand and
 * reading/writing PNG files with node:zlib. Not used by the app.
 */
import { createImage, parseHex, type PixelImage } from './image'

/** Draws an image from rows of characters; each character maps to a colour ('.' transparent). */
export function art(rows: string[], palette: Record<string, string>): PixelImage {
  const height = rows.length
  const width = Math.max(...rows.map((r) => r.length))
  const img = createImage(width, height)
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]!
      if (ch === '.' || ch === ' ') continue
      const hex = palette[ch]
      if (!hex) throw new Error(`no colour for "${ch}"`)
      const [r, g, b] = parseHex(hex)
      const o = (y * width + x) * 4
      img.data[o] = r
      img.data[o + 1] = g
      img.data[o + 2] = b
      img.data[o + 3] = 255
    }
  })
  return img
}

/** Rows of characters back from an image (for readable expectations); unknown colours become '?'. */
export function rows(image: PixelImage, palette: Record<string, string>): string[] {
  const back = new Map(Object.entries(palette).map(([ch, hex]) => [parseHex(hex).join(','), ch]))
  const out: string[] = []
  for (let y = 0; y < image.height; y++) {
    let line = ''
    for (let x = 0; x < image.width; x++) {
      const o = (y * image.width + x) * 4
      if (image.data[o + 3] === 0) line += '.'
      else line += back.get(`${image.data[o]},${image.data[o + 1]},${image.data[o + 2]}`) ?? '?'
    }
    out.push(line)
  }
  return out
}

/** Number of opaque pixels. */
export function opaqueCount(image: PixelImage): number {
  let n = 0
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i]! > 0) n++
  return n
}
