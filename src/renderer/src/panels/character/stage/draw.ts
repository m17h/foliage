/**
 * Canvas helpers for the character stage: composed frames as canvases
 * (cached per frame object), tinted copies for onion skin, the backgrounds
 * and the selection edge drawn along pixel borders.
 */
import type { PixelImage } from '@shared/rig/image'

const canvases = new WeakMap<PixelImage, HTMLCanvasElement>()
const tinted = new WeakMap<PixelImage, Map<string, HTMLCanvasElement>>()

/** The image as a canvas, made once per image object. */
export function imageCanvas(image: PixelImage): HTMLCanvasElement {
  let c = canvases.get(image)
  if (!c) {
    c = document.createElement('canvas')
    c.width = Math.max(1, image.width)
    c.height = Math.max(1, image.height)
    const ctx = c.getContext('2d')!
    if (image.width && image.height) ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
    canvases.set(image, c)
  }
  return c
}

/** The image recoloured to one colour (keeping its alpha), for onion skins. */
export function tintedCanvas(image: PixelImage, color: string): HTMLCanvasElement {
  let byColor = tinted.get(image)
  if (!byColor) tinted.set(image, (byColor = new Map()))
  let c = byColor.get(color)
  if (!c) {
    c = document.createElement('canvas')
    c.width = Math.max(1, image.width)
    c.height = Math.max(1, image.height)
    const ctx = c.getContext('2d')!
    ctx.drawImage(imageCanvas(image), 0, 0)
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillStyle = color
    ctx.fillRect(0, 0, c.width, c.height)
    byColor.set(color, c)
  }
  return c
}

export const STAGE_BACKGROUNDS = {
  checker: { label: 'Clear', a: '#1c1f25', b: '#25282f' },
  dark: { label: 'Dark', a: '#0c0d10', b: '#0c0d10' },
  light: { label: 'Light', a: '#d9dce3', b: '#d9dce3' },
  grass: { label: 'Grass', a: '#2f4a3a', b: '#2f4a3a' },
} as const

/** Fills a rectangle with a background (checker squares of `cell` device pixels). */
export function fillBackground(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, kind: keyof typeof STAGE_BACKGROUNDS, cell: number): void {
  const bg = STAGE_BACKGROUNDS[kind]
  ctx.fillStyle = bg.a
  ctx.fillRect(x, y, w, h)
  if (bg.a === bg.b) return
  ctx.fillStyle = bg.b
  const c = Math.max(4, cell)
  for (let yy = 0; yy * c < h; yy++) for (let xx = (yy % 2); xx * c < w; xx += 2) ctx.fillRect(x + xx * c, y + yy * c, Math.min(c, w - xx * c), Math.min(c, h - yy * c))
}

/**
 * Outline along the border of the pixels whose owner is in `owners` (part
 * index + 1), at `zoom` device pixels per art pixel from (`ox`, `oy`).
 */
export function strokeOwnerEdge(ctx: CanvasRenderingContext2D, owner: Int16Array, width: number, height: number, owners: ReadonlySet<number>, ox: number, oy: number, zoom: number): void {
  if (!owners.size) return
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && owners.has(owner[y * width + x]!)
  const seg = (x1: number, y1: number, x2: number, y2: number) => {
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2, y2)
  }
  ctx.beginPath()
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!inside(x, y)) continue
      const px = ox + x * zoom
      const py = oy + y * zoom
      if (!inside(x, y - 1)) seg(px, py + 0.5, px + zoom, py + 0.5)
      if (!inside(x, y + 1)) seg(px, py + zoom - 0.5, px + zoom, py + zoom - 0.5)
      if (!inside(x - 1, y)) seg(px + 0.5, py, px + 0.5, py + zoom)
      if (!inside(x + 1, y)) seg(px + zoom - 0.5, py, px + zoom - 0.5, py + zoom)
    }
  }
  ctx.stroke()
}

/** A diagonal hatch pattern (for invented pixels). */
let hatch: CanvasPattern | null = null
export function hatchPattern(ctx: CanvasRenderingContext2D): CanvasPattern | string {
  if (hatch) return hatch
  const c = document.createElement('canvas')
  c.width = c.height = 6
  const g = c.getContext('2d')!
  g.strokeStyle = 'rgba(240, 85, 200, 0.7)'
  g.lineWidth = 1.5
  g.beginPath()
  g.moveTo(0, 6)
  g.lineTo(6, 0)
  g.stroke()
  hatch = ctx.createPattern(c, 'repeat')
  return hatch ?? 'rgba(240, 85, 200, 0.4)'
}

/**
 * Bend weights of a flexing part as a see-through overlay of the frame: warm
 * where the picture curves with the part across the joint, clear where it
 * moves with its own part.
 */
export function flexWeightCanvas(owner: Int16Array, width: number, height: number, ownerIndex: number, weightAt: (x: number, y: number) => number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(width, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (owner[i] !== ownerIndex) continue
      const w = Math.max(0, Math.min(1, weightAt(x + 0.5, y + 0.5)))
      img.data[i * 4] = 255
      img.data[i * 4 + 1] = Math.round(190 - 110 * w)
      img.data[i * 4 + 2] = 60
      img.data[i * 4 + 3] = Math.round(25 + 165 * w)
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}
