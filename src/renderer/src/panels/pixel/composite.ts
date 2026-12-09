/**
 * Keeps a document frame composited at its real size (one canvas pixel per
 * document pixel) for the Pixel Studio canvas, previews and onion skins.
 * Changes recomposite only their dirty rectangles, through the pixel
 * library's own compositor (`compositeCel`: palette, layer opacity and
 * blend modes exactly as exported), so a 256 x 256 document with many
 * layers stays fast while drawing.
 */
import { compositeCel, newImage } from '@shared/pixel/compose'
import { paletteLut, type PixelDoc } from '@shared/pixel/format'
import type { Rect } from '@shared/pixel/raster'

export interface CompositeOptions {
  /** Tint mixed into every pixel (onion skins): rgb and strength 0..1. */
  tint?: [number, number, number, number]
  /** Only this layer (isolate) instead of every visible layer. */
  only?: string | null
  /** Shows each palette value as another one (the color cycling preview, cycle-preview.ts). */
  valueMap?: Uint8Array | null
}

const luts = new WeakMap<PixelDoc['palette'], Uint32Array>()
function lutOf(doc: PixelDoc, valueMap?: Uint8Array | null): Uint32Array {
  let lut = luts.get(doc.palette)
  if (!lut) luts.set(doc.palette, (lut = paletteLut(doc.palette)))
  if (!valueMap) return lut
  const mapped = new Uint32Array(lut.length)
  for (let v = 0; v < lut.length; v++) mapped[v] = lut[valueMap[v] ?? v] ?? lut[v]!
  return mapped
}

/** RGBA of a rectangle of one frame (visible layers, bottom to top). */
export function composeRect(doc: PixelDoc, frame: number, rect: Rect, options: CompositeOptions = {}): Uint8ClampedArray<ArrayBuffer> {
  const out = newImage(rect.w, rect.h)
  const lut = lutOf(doc, options.valueMap)
  const full = rect.x === 0 && rect.y === 0 && rect.w === doc.width && rect.h === doc.height
  const piece = full ? null : new Uint8Array(rect.w * rect.h)
  for (const layer of doc.layers) {
    if (options.only ? layer.id !== options.only : !layer.visible || layer.opacity <= 0) continue
    const cel = doc.cels[layer.id]?.[frame]
    if (!cel) continue
    let src = cel
    if (piece) {
      for (let y = 0; y < rect.h; y++) piece.set(cel.subarray((rect.y + y) * doc.width + rect.x, (rect.y + y) * doc.width + rect.x + rect.w), y * rect.w)
      src = piece
    }
    compositeCel(out, src, rect.w, rect.h, lut, options.only ? 1 : layer.opacity, options.only ? 'normal' : layer.blend, 0, 0, options.tint)
  }
  return out.data as Uint8ClampedArray<ArrayBuffer>
}

/** A frame composited into a canvas of the document's size. */
export class FrameComposite {
  readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private doc: PixelDoc | null = null
  private frame = -1
  private key = ''

  constructor(private readonly options: CompositeOptions = {}) {
    this.canvas = document.createElement('canvas')
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: false })!
  }

  get width(): number {
    return this.canvas.width
  }

  get height(): number {
    return this.canvas.height
  }

  /** Recomposes everything (new document, frame or layer setup). */
  full(doc: PixelDoc, frame: number, options?: CompositeOptions): void {
    if (options) Object.assign(this.options, options)
    this.doc = doc
    this.frame = frame
    this.key = `${frame}`
    if (this.canvas.width !== doc.width || this.canvas.height !== doc.height) {
      this.canvas.width = doc.width
      this.canvas.height = doc.height
    }
    if (frame < 0 || frame >= doc.frames.length) {
      this.ctx.clearRect(0, 0, doc.width, doc.height)
      return
    }
    this.put(doc, { x: 0, y: 0, w: doc.width, h: doc.height })
  }

  /** Recomposes the rectangles that changed. */
  update(doc: PixelDoc, rects: readonly Rect[]): void {
    if (!this.doc || doc.width !== this.doc.width || doc.height !== this.doc.height) return this.full(doc, this.frame)
    this.doc = doc
    for (const r of rects) {
      const x = Math.max(0, r.x)
      const y = Math.max(0, r.y)
      const w = Math.min(doc.width, r.x + r.w) - x
      const h = Math.min(doc.height, r.y + r.h) - y
      if (w > 0 && h > 0) this.put(doc, { x, y, w, h })
    }
  }

  get current(): { doc: PixelDoc | null; frame: number; key: string } {
    return { doc: this.doc, frame: this.frame, key: this.key }
  }

  private put(doc: PixelDoc, rect: Rect): void {
    const data = composeRect(doc, this.frame, rect, this.options)
    this.ctx.putImageData(new ImageData(data, rect.w, rect.h), rect.x, rect.y)
  }
}

/** Topmost visible palette value at a pixel of a frame (the color picker), 0 when empty. */
export function valueAt(doc: PixelDoc, frame: number, x: number, y: number, layerId?: string | null): number {
  if (x < 0 || y < 0 || x >= doc.width || y >= doc.height) return 0
  const i = y * doc.width + x
  if (layerId) return doc.cels[layerId]?.[frame]?.[i] ?? 0
  for (let k = doc.layers.length - 1; k >= 0; k--) {
    const layer = doc.layers[k]!
    if (!layer.visible || layer.opacity <= 0) continue
    const v = doc.cels[layer.id]?.[frame]?.[i]
    if (v) return v
  }
  return 0
}

/** Values of every visible layer merged (topmost drawn pixel wins), for fills and the wand with "all layers". */
export function mergedValues(doc: PixelDoc, frame: number): Uint8Array {
  const out = new Uint8Array(doc.width * doc.height)
  for (const layer of doc.layers) {
    if (!layer.visible || layer.opacity <= 0) continue
    const cel = doc.cels[layer.id]?.[frame]
    if (!cel) continue
    for (let i = 0; i < cel.length; i++) if (cel[i]) out[i] = cel[i]!
  }
  return out
}
