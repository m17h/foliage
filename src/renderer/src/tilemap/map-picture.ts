/**
 * Pictures of a tilemap for the AI and for previews: the map as the game
 * draws it, with cell coordinates in the margins, a grid and the marked
 * places, so positions can be read off the picture.
 */
import type { TilemapDoc } from '@shared/tilemap/format'
import type { TilemapData } from '@shared/tilemap/data'
import { MapResolver } from '@shared/tilemap/autotile'
import { builtinAtlas } from '@shared/tilemap/art/atlas'
import { renderMap } from '@shared/tilemap/render'

export interface MapPicture {
  canvas: HTMLCanvasElement
  caption: string
}

const PLACE_COLORS: Record<string, string> = {
  'player-start': '#ffffff',
  building: '#ffcf4a',
  door: '#ffcf4a',
  enemy: '#ff5a5a',
  chest: '#d68cff',
  item: '#d68cff',
  exit: '#7cf0ff',
}

export function drawMapPicture(doc: TilemapDoc, data: TilemapData, options: { region?: { x: number; y: number; w: number; h: number }; maxSize?: number; grid?: boolean; places?: boolean; marks?: [number, number][]; resolver?: MapResolver } = {}): MapPicture {
  const region = options.region ?? { x: 0, y: 0, w: doc.size[0], h: doc.size[1] }
  const atlas = builtinAtlas(doc.look, doc.view)
  const max = options.maxSize ?? 1100
  const cell = Math.max(1, Math.min(atlas.tile, Math.floor(max / Math.max(region.w, region.h))))
  const resolver = options.resolver ?? new MapResolver(doc, { atlases: [atlas] })
  const img = renderMap(doc, data, resolver, { region, cell, background: [24, 26, 31] })
  const margin = options.grid === false ? 0 : 28
  const canvas = document.createElement('canvas')
  canvas.width = img.width + margin
  canvas.height = img.height + margin
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#15171c'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), margin, margin)
  let caption = `${region.w} x ${region.h} cells from ${region.x},${region.y}; ${cell} px per cell`
  if (margin) {
    // Grid every `step` cells, labels in the margins.
    const steps = [1, 2, 4, 5, 8, 10, 16, 20, 32, 50, 64, 100, 128, 256, 512]
    const step = steps.find((s) => (Math.max(region.w, region.h) / s) <= 16 && s * cell >= 24) ?? 512
    ctx.font = '10px ui-monospace, Consolas, monospace'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'
    ctx.lineWidth = 1
    const first = (v: number) => Math.ceil(v / step) * step
    for (let x = first(region.x); x <= region.x + region.w; x += step) {
      const px = margin + (x - region.x) * cell + 0.5
      ctx.beginPath()
      ctx.moveTo(px, margin)
      ctx.lineTo(px, canvas.height)
      ctx.stroke()
      ctx.fillStyle = '#c9ccd6'
      ctx.fillText(String(x), Math.min(canvas.width - 10, px), margin / 2)
    }
    ctx.textAlign = 'right'
    for (let y = first(region.y); y <= region.y + region.h; y += step) {
      const py = margin + (y - region.y) * cell + 0.5
      ctx.beginPath()
      ctx.moveTo(margin, py)
      ctx.lineTo(canvas.width, py)
      ctx.stroke()
      ctx.fillStyle = '#c9ccd6'
      ctx.fillText(String(y), margin - 3, Math.min(canvas.height - 6, py))
    }
    caption += `; grid every ${step} cells, x along the top, y down the left`
  }
  if (options.places !== false && doc.places.length) {
    ctx.font = 'bold 10px ui-sans-serif, system-ui, sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'bottom'
    for (const p of doc.places) {
      if (p.x < region.x - 1 || p.y < region.y - 1 || p.x > region.x + region.w || p.y > region.y + region.h) continue
      const color = PLACE_COLORS[p.kind] ?? '#9fe08a'
      const px = margin + (p.x - region.x) * cell
      const py = margin + (p.y - region.y) * cell
      ctx.strokeStyle = color
      ctx.lineWidth = 2
      if (p.w || p.h) ctx.strokeRect(px + 1, py + 1, (p.w ?? 1) * cell - 2, (p.h ?? 1) * cell - 2)
      else {
        ctx.beginPath()
        ctx.arc(px + cell / 2, py + cell / 2, Math.max(3, cell * 0.4), 0, Math.PI * 2)
        ctx.stroke()
      }
      if (cell >= 3 || p.kind === 'player-start' || p.kind === 'building') {
        const label = p.kind === 'player-start' ? 'START' : p.kind === 'building' ? (p.tags?.[0] ?? 'building') : p.kind === 'prop' ? (p.tags?.[0] ?? 'prop') : p.kind
        ctx.fillStyle = 'rgba(0,0,0,0.6)'
        const w = ctx.measureText(label).width
        ctx.fillRect(px, py - 12, w + 4, 12)
        ctx.fillStyle = color
        ctx.fillText(label, px + 2, py)
      }
    }
    caption += '; marked places outlined (yellow buildings, red enemies, white START)'
  }
  for (const [x, y] of options.marks ?? []) {
    ctx.strokeStyle = '#ff3df2'
    ctx.lineWidth = 2
    ctx.strokeRect(margin + (x - region.x) * cell, margin + (y - region.y) * cell, cell, cell)
  }
  return { canvas, caption }
}
