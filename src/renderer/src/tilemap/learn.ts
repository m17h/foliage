/**
 * Tilemaps in Make and Find: pictures drawn from real generated maps (the
 * engine's own tiles), and the openers "Make it" uses.
 */
import { generateMap, STARTS, type StartId } from '@shared/tilemap/generate'
import { MapResolver } from '@shared/tilemap/autotile'
import { builtinAtlas, builtinAtlasReady } from '@shared/tilemap/art/atlas'
import { requestBuiltinAtlas } from '@runtime/tilemap/atlas-cache'
import { renderMap } from '@shared/tilemap/render'
import { registerDrawnPreview } from '@/learn/Preview'
import { registerOpener } from '@/learn/run'
import { sceneStore } from '@/store/scene'
import { useEditorStore } from '@/store/editor'
import { toast } from '@/components/ui'
import { newTilemap } from './NewTilemapDialog'
import { sceneTilemaps } from './actions'
import { tileTools } from './painter'

const pictures = new Map<string, HTMLCanvasElement | null>()

/** A starting map drawn once at `cell` pixels per tile (cached). */
function mapPicture(start: StartId, cell: number, region?: { x: number; y: number; w: number; h: number }): HTMLCanvasElement | null {
  const key = `${start}|${cell}|${region ? Object.values(region).join(',') : ''}`
  if (pictures.has(key)) return pictures.get(key)!
  // The classic atlas comes from a worker or an earlier session; until then, no picture (asked again next frame).
  if (!builtinAtlasReady('classic', STARTS.find((s) => s.id === start)?.view ?? 'top')) {
    void requestBuiltinAtlas('classic', STARTS.find((s) => s.id === start)?.view ?? 'top')
    return null
  }
  let canvas: HTMLCanvasElement | null = null
  try {
    const { doc, data } = generateMap({ start, seed: 4, look: 'classic' })
    const img = renderMap(doc, data, new MapResolver(doc, { atlases: [builtinAtlas('classic', doc.view)] }), { cell, region, background: [24, 26, 31] })
    canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
  } catch {
    canvas = null
  }
  pictures.set(key, canvas)
  return canvas
}

/** Slowly pans a big picture inside the 240 x 135 preview. */
function pan(ctx: CanvasRenderingContext2D, pic: HTMLCanvasElement | null, t: number, scale = 1): void {
  ctx.fillStyle = '#181a1f'
  ctx.fillRect(0, 0, 240, 135)
  if (!pic) return
  ctx.imageSmoothingEnabled = false
  const w = pic.width * scale
  const h = pic.height * scale
  const k = (Math.sin(t * 0.25) + 1) / 2
  ctx.drawImage(pic, -Math.max(0, w - 240) * k, -Math.max(0, h - 135) * (1 - k), w, h)
}

registerDrawnPreview('tilemap', (ctx, t) => pan(ctx, mapPicture('village', 16, { x: 38, y: 30, w: 40, h: 26 }), t, 0.5))
registerDrawnPreview('tilemap-starts', (ctx, t) => {
  // Four starting maps side by side, whole.
  ctx.fillStyle = '#181a1f'
  ctx.fillRect(0, 0, 240, 135)
  ctx.imageSmoothingEnabled = false
  const starts: StartId[] = ['village', 'forest', 'dungeon', 'island']
  starts.forEach((s, i) => {
    const pic = mapPicture(s, 1)
    if (!pic) return
    const x = (i % 2) * 120 + 2
    const y = Math.floor(i / 2) * 67 + 2
    const k = Math.min(116 / pic.width, 63 / pic.height)
    ctx.drawImage(pic, x + (116 - pic.width * k) / 2, y + (63 - pic.height * k) / 2, pic.width * k, pic.height * k)
  })
  void t
})
registerDrawnPreview('tilemap-paint', (ctx, t) => {
  pan(ctx, mapPicture('meadow', 16, { x: 30, y: 26, w: 30, h: 17 }), 0, 0.5)
  // The painter's square following a stroke.
  const x = 40 + ((t * 30) % 150)
  const y = 60 + Math.sin(t * 2) * 18
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 1.5
  ctx.strokeRect(Math.round(x / 8) * 8 + 0.5, Math.round(y / 8) * 8 + 0.5, 24, 24)
})
registerDrawnPreview('tilemap-side', (ctx, t) => pan(ctx, mapPicture('hills', 8), t, 0.6))
registerDrawnPreview('tilemap-bigger', (ctx, t) => {
  ctx.fillStyle = '#181a1f'
  ctx.fillRect(0, 0, 240, 135)
  const pic = mapPicture('meadow', 2)
  if (!pic) return
  ctx.imageSmoothingEnabled = false
  const grow = 0.55 + 0.45 * ((Math.sin(t * 0.8) + 1) / 2)
  const w = 200 * grow
  const h = w * (pic.height / pic.width)
  ctx.drawImage(pic, (240 - w) / 2, (135 - h) / 2, w, h)
  ctx.strokeStyle = 'rgba(255,255,255,.6)'
  ctx.setLineDash([4, 3])
  ctx.strokeRect((240 - 200) / 2 + 0.5, (135 - 200 * (pic.height / pic.width)) / 2 + 0.5, 200, 200 * (pic.height / pic.width))
  ctx.setLineDash([])
})

/** "Make it" for the painter: the scene's tile map selected with the brush out, or a new one. */
registerOpener('tilemap-painter', () => {
  const maps = sceneTilemaps()
  if (!maps.length) {
    newTilemap()
    return
  }
  const id = maps[0]!.entity.id
  useEditorStore.getState().setViewMode('2d')
  sceneStore.getState().select(id)
  tileTools.getState().setTool(id, 'paint')
})

/** "Show me" for light from torch and lava tiles: its strength is in the Tilemap section. */
registerOpener('tilemap-light', () => {
  const maps = sceneTilemaps()
  if (!maps.length) {
    newTilemap()
    return
  }
  sceneStore.getState().select(maps[0]!.entity.id)
  toast('Tile light', { description: 'In the Tilemap section: More › Tile light. It shows where the scene uses 2D light (a cave or night look).' })
})

/** "Make it" for a bigger map: its size is in the Tilemap section. */
registerOpener('tilemap-size', () => {
  const maps = sceneTilemaps()
  if (!maps.length) {
    newTilemap()
    return
  }
  sceneStore.getState().select(maps[0]!.entity.id)
  toast('Map size', { description: 'In the Tilemap section: More › Size. Grow it to the right and down, then paint the new space (or ask the AI to fill it).' })
})
