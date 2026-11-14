/**
 * Pictures of bakes for people and the agent: contact sheets (rows =
 * directions, columns = drawings, at real size and enlarged on a plain
 * background), and before/after strips. Pure on RGBA buffers.
 */
import { encodePng } from '@shared/pixel/png'
import { bytesToBase64 } from '@shared/pixel/base64'

export interface Picture {
  width: number
  height: number
  data: Uint8Array
}

export function newPicture(width: number, height: number, background: [number, number, number] | null): Picture {
  const data = new Uint8Array(width * height * 4)
  if (background) for (let i = 0; i < data.length; i += 4) data.set([background[0], background[1], background[2], 255], i)
  return { width, height, data }
}

/** Draws an RGBA image (alpha 0 or 255) scaled by an integer factor. */
export function drawScaled(dst: Picture, src: { width: number; height: number; data: Uint8Array }, x0: number, y0: number, scale: number): void {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const i = (y * src.width + x) * 4
      if (src.data[i + 3]! < 128) continue
      for (let sy = 0; sy < scale; sy++) {
        const yy = y0 + y * scale + sy
        if (yy < 0 || yy >= dst.height) continue
        for (let sx = 0; sx < scale; sx++) {
          const xx = x0 + x * scale + sx
          if (xx < 0 || xx >= dst.width) continue
          dst.data.set([src.data[i]!, src.data[i + 1]!, src.data[i + 2]!, 255], (yy * dst.width + xx) * 4)
        }
      }
    }
  }
}

function fillRect(dst: Picture, x0: number, y0: number, w: number, h: number, c: [number, number, number]): void {
  for (let y = Math.max(0, y0); y < Math.min(dst.height, y0 + h); y++) for (let x = Math.max(0, x0); x < Math.min(dst.width, x0 + w); x++) dst.data.set([c[0], c[1], c[2], 255], (y * dst.width + x) * 4)
}

export interface SheetRow {
  frames: Uint8Array[]
}

/**
 * Contact sheet: each row a sequence (a direction), drawings left to right,
 * first at real size (a strip along the top), then enlarged by `scale`.
 */
export function contactSheet(rows: readonly SheetRow[], frameWidth: number, frameHeight: number, options: { scale?: number; background?: [number, number, number]; gap?: number } = {}): Picture {
  const scale = options.scale ?? 4
  const gap = options.gap ?? 2
  const bg = options.background ?? [46, 50, 60]
  const cols = Math.max(1, ...rows.map((r) => r.frames.length))
  const realH = rows.length * (frameHeight + gap) + gap
  const bigW = cols * (frameWidth * scale + gap * scale) + gap * scale
  const bigH = rows.length * (frameHeight * scale + gap * scale) + gap * scale
  const width = Math.max(bigW, cols * (frameWidth + gap) + gap)
  const pic = newPicture(width, realH + bigH + gap * 4, bg)
  rows.forEach((row, r) => {
    row.frames.forEach((f, c) => {
      drawScaled(pic, { width: frameWidth, height: frameHeight, data: f }, gap + c * (frameWidth + gap), gap + r * (frameHeight + gap), 1)
    })
  })
  const top = realH + gap * 4
  rows.forEach((row, r) => {
    row.frames.forEach((f, c) => {
      const x = gap * scale + c * (frameWidth * scale + gap * scale)
      const y = top + r * (frameHeight * scale + gap * scale)
      fillRect(pic, x, y, frameWidth * scale, frameHeight * scale, [bg[0] + 8, bg[1] + 8, bg[2] + 10])
      drawScaled(pic, { width: frameWidth, height: frameHeight, data: f }, x, y, scale)
    })
  })
  return pic
}

/** Stacks pictures vertically with a gap (before/after comparisons). */
export function stack(pictures: readonly Picture[], gap = 8, background: [number, number, number] = [30, 32, 40]): Picture {
  const width = Math.max(...pictures.map((p) => p.width))
  const height = pictures.reduce((n, p) => n + p.height, 0) + gap * (pictures.length - 1)
  const out = newPicture(width, height, background)
  let y = 0
  for (const p of pictures) {
    for (let row = 0; row < p.height; row++) out.data.set(p.data.subarray(row * p.width * 4, (row + 1) * p.width * 4), ((y + row) * width) * 4)
    y += p.height + gap
  }
  return out
}

export function pictureBase64(pic: Picture): string {
  return bytesToBase64(encodePng(pic, { level: 6 }))
}

export function pictureDataUrl(pic: Picture): string {
  return `data:image/png;base64,${pictureBase64(pic)}`
}
