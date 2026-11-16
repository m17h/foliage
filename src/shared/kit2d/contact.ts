/**
 * Contact sheets of the 2D kit: every item's still (or its first frames)
 * on a background with its id under it, so a person or the AI can see the
 * whole kit at once. Pure: returns RGBA pixels (encode with `encodePng`).
 */
import { drawText } from '../pixel/font'
import { createImage, type PixelImage } from '../rig/image'
import type { KitItemDef, KitSheet } from './item'
import type { KitLookId, KitView } from './looks'

export interface ContactOptions {
  look: KitLookId
  view: KitView
  /** Background: a color or a tiled pattern function. */
  background?: [number, number, number] | ((x: number, y: number) => [number, number, number])
  /** Whole-pixel zoom (default 2 for classic, 1 for rich). */
  zoom?: number
  /** Width of the sheet in pixels before zoom (default 960). */
  width?: number
  /** Frames per item (animated items show their first frames side by side). */
  frames?: number
  labels?: boolean
  title?: string
}

/** Lays out sheets in rows (bottoms aligned per row) and draws ids under them. */
export function contactSheet(items: readonly { def: KitItemDef; sheet: KitSheet }[], o: ContactOptions): PixelImage {
  const zoom = o.zoom ?? (o.look === 'classic' ? 2 : 1)
  const maxW = (o.width ?? 960)
  const pad = 6
  const labelH = o.labels === false ? 0 : 9
  const titleH = o.title ? 14 : 0
  const frames = Math.max(1, o.frames ?? 1)
  // Plan rows.
  type Cell = { def: KitItemDef; sheet: KitSheet; w: number; h: number; x: number; n: number }
  const rows: { cells: Cell[]; h: number }[] = []
  let row: { cells: Cell[]; h: number } = { cells: [], h: 0 }
  let x = pad
  for (const it of items) {
    const n = Math.min(frames, it.sheet.sheet.frames?.type === 'grid' ? (it.sheet.sheet.frames.count ?? 1) : 1)
    const w = Math.max(it.sheet.frame.width * n + (n - 1) * 2, it.def.id.length * 4) + pad
    if (x + w > maxW && row.cells.length) {
      rows.push(row)
      row = { cells: [], h: 0 }
      x = pad
    }
    row.cells.push({ ...it, w, h: it.sheet.frame.height, x, n })
    row.h = Math.max(row.h, it.sheet.frame.height + labelH + pad)
    x += w
  }
  if (row.cells.length) rows.push(row)
  const height = titleH + pad + rows.reduce((s, r) => s + r.h, 0)
  const base = createImage(maxW, height)
  const bg = o.background ?? [58, 94, 52]
  for (let yy = 0; yy < height; yy++) {
    for (let xx = 0; xx < maxW; xx++) {
      const c = typeof bg === 'function' ? bg(xx, yy) : bg
      const i = (yy * maxW + xx) * 4
      base.data[i] = c[0]
      base.data[i + 1] = c[1]
      base.data[i + 2] = c[2]
      base.data[i + 3] = 255
    }
  }
  if (o.title) drawText(base as never, o.title, pad, 4, [255, 255, 255, 255])
  let y = titleH + pad
  for (const r of rows) {
    for (const c of r.cells) {
      const fw = c.sheet.frame.width
      const fh = c.sheet.frame.height
      const top = y + (r.h - labelH - pad) - fh
      const cols = Math.max(1, Math.floor(c.sheet.image.width / fw))
      for (let k = 0; k < c.n; k++) {
        const sx = (k % cols) * fw
        const sy = Math.floor(k / cols) * fh
        over(base, c.sheet.image, sx, sy, fw, fh, c.x + k * (fw + 2), top)
      }
      if (labelH) drawText(base as never, c.def.id, c.x, y + r.h - labelH - pad + 2, [255, 255, 255, 230])
    }
    y += r.h
  }
  return zoom > 1 ? scaleImage(base, zoom) : base
}

function over(into: PixelImage, src: PixelImage, sx: number, sy: number, w: number, h: number, dx: number, dy: number): void {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = ((sy + y) * src.width + sx + x) * 4
      const a = src.data[s + 3]!
      if (!a) continue
      const X = dx + x
      const Y = dy + y
      if (X < 0 || Y < 0 || X >= into.width || Y >= into.height) continue
      const d = (Y * into.width + X) * 4
      // Soft parts (ground shadows) blend over what is below.
      const t = a / 255
      into.data[d] = Math.round(src.data[s]! * t + into.data[d]! * (1 - t))
      into.data[d + 1] = Math.round(src.data[s + 1]! * t + into.data[d + 1]! * (1 - t))
      into.data[d + 2] = Math.round(src.data[s + 2]! * t + into.data[d + 2]! * (1 - t))
      into.data[d + 3] = 255
    }
  }
}

export function scaleImage(img: PixelImage, k: number): PixelImage {
  const out = createImage(img.width * k, img.height * k)
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const s = (Math.floor(y / k) * img.width + Math.floor(x / k)) * 4
      const d = (y * out.width + x) * 4
      out.data[d] = img.data[s]!
      out.data[d + 1] = img.data[s + 1]!
      out.data[d + 2] = img.data[s + 2]!
      out.data[d + 3] = img.data[s + 3]!
    }
  }
  return out
}

/** A soft grass background (two greens in a checker of 16 px tiles with speckles) for previews. */
export function grassBackground(tile = 16): (x: number, y: number) => [number, number, number] {
  return (x, y) => {
    const t = (Math.floor(x / tile) + Math.floor(y / tile)) % 2
    const h = ((x * 73856093) ^ (y * 19349663)) >>> 0
    const speck = h % 97 === 0
    if (speck) return [124, 176, 80]
    return t ? [92, 152, 66] : [98, 160, 70]
  }
}
