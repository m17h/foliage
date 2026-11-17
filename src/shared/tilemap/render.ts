/**
 * A tilemap drawn on the CPU into an RGBA image: map pictures for the AI
 * (tilemap_view), previews of starting maps and checks in tests. The same
 * pictures as the game draws (autotile.ts), composited back to front with
 * the above slot last.
 */
import { CHUNK, type TilemapDoc } from './format'
import type { TilemapData } from './data'
import { chunkQuads, frameOf, variationColor, type MapResolver, type Quad } from './autotile'

export interface MapImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

export interface RenderOptions {
  /** Cells to draw (default: the whole map). */
  region?: { x: number; y: number; w: number; h: number }
  /** Output pixels per cell (default: the look's tile size). */
  cell?: number
  /** Animation time in seconds. */
  time?: number
  /** Background color behind empty cells. */
  background?: [number, number, number]
  /** Layers to leave out (by index). */
  hide?: ReadonlySet<number>
}

export function renderMap(doc: TilemapDoc, data: TilemapData, resolver: MapResolver, options: RenderOptions = {}): MapImage {
  const region = options.region ?? { x: 0, y: 0, w: data.width, h: data.height }
  const atlas0 = resolver.source.atlases[0]!
  const cellPx = Math.max(1, Math.round(options.cell ?? atlas0.tile))
  const W = Math.max(1, region.w * cellPx)
  const H = Math.max(1, region.h * cellPx)
  const out = new Uint8ClampedArray(W * H * 4)
  const bg = options.background ?? [21, 23, 28]
  for (let i = 0; i < out.length; i += 4) {
    out[i] = bg[0]
    out[i + 1] = bg[1]
    out[i + 2] = bg[2]
    out[i + 3] = 255
  }
  const time = options.time ?? 0
  const quads: { q: Quad; layer: number }[] = []
  const pad = 4
  const cx0 = Math.max(0, Math.floor((region.x - pad) / CHUNK))
  const cy0 = Math.max(0, Math.floor((region.y - pad) / CHUNK))
  const cx1 = Math.min(data.chunksX - 1, Math.floor((region.x + region.w + pad) / CHUNK))
  const cy1 = Math.min(data.chunksY - 1, Math.floor((region.y + region.h + pad) / CHUNK))
  doc.layers.forEach((layer, li) => {
    if (!layer.visible || options.hide?.has(li)) return
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      for (const q of chunkQuads(doc, data, resolver, li, cx, cy, [])) quads.push({ q, layer: li })
    }
  })
  // Back to front: below slot by layer, then the above slot by layer.
  const slotOf = (q: Quad, layer: number) => (q.slot === 1 || doc.layers[layer]!.slot === 'above' ? 1 : 0)
  quads.sort((a, b) => slotOf(a.q, a.layer) - slotOf(b.q, b.layer) || a.layer - b.layer || (a.q.slot === 1 && b.q.slot === 1 ? a.q.y + a.q.h - (b.q.y + b.q.h) : 0))
  for (const { q, layer } of quads) {
    const atlas = resolver.source.atlases[q.atlas]
    const pic = atlas?.pics[q.pic]
    if (!atlas || !pic) continue
    const slot = atlas.slots[frameOf(pic, time)]!
    const opacity = doc.layers[layer]!.opacity
    const sx0 = slot.x + q.u0 * slot.w
    const sy0 = slot.y + q.v0 * slot.h
    const sw = (q.u1 - q.u0) * slot.w
    const sh = (q.v1 - q.v0) * slot.h
    const dx0 = Math.round((q.x - region.x) * cellPx)
    const dy0 = Math.round((q.y - region.y) * cellPx)
    const dw = Math.round(q.w * cellPx)
    const dh = Math.round(q.h * cellPx)
    for (let y = Math.max(0, dy0); y < Math.min(H, dy0 + dh); y++) {
      const sy = Math.floor(sy0 + ((y - dy0 + 0.5) / dh) * sh)
      for (let x = Math.max(0, dx0); x < Math.min(W, dx0 + dw); x++) {
        const sx = Math.floor(sx0 + ((x - dx0 + 0.5) / dw) * sw)
        const si = (sy * atlas.width + sx) * 4
        const a = (atlas.pixels[si + 3]! / 255) * opacity
        if (a <= 0) continue
        const o = (y * W + x) * 4
        let s = q.light
        if (q.shade) {
          // Bilinear between the corners (top-left, top-right, bottom-left, bottom-right).
          const fx = (x - dx0 + 0.5) / dw
          const fy = (y - dy0 + 0.5) / dh
          const top = q.shade[0] + (q.shade[1] - q.shade[0]) * fx
          const bottom = q.shade[2] + (q.shade[3] - q.shade[2]) * fx
          s = top + (bottom - top) * fy
        }
        const [kr, kg, kb] = q.vary > 0 && !q.shade ? variationColor(q.vary, doc.seed, q.x + ((x - dx0 + 0.5) / dw) * q.w, q.y + ((y - dy0 + 0.5) / dh) * q.h) : [s, s, s]
        out[o] = out[o]! * (1 - a) + Math.min(255, atlas.pixels[si]! * kr) * a
        out[o + 1] = out[o + 1]! * (1 - a) + Math.min(255, atlas.pixels[si + 1]! * kg) * a
        out[o + 2] = out[o + 2]! * (1 - a) + Math.min(255, atlas.pixels[si + 2]! * kb) * a
      }
    }
  }
  return { width: W, height: H, data: out }
}
