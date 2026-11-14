/**
 * Map pictures of a terrain with what makes them readable: a coordinate
 * grid labelled in world meters (X across, Z down; north is up), a scale
 * bar and a legend. The agent's `terrain_view` returns these, so it can
 * place things by coordinates and check its work.
 */
import { renderTerrainMap, type MapKind } from '@shared/terrain/maps'
import { layerSwatch } from '@runtime/terrain/layer-materials'
import type { OpenTerrain } from './store'

export function layerColors(terrain: OpenTerrain): string[] {
  return terrain.doc.layers.map((l) => layerSwatch(l.material))
}

function niceStep(span: number, lines = 6): number {
  const raw = span / lines
  const p = 10 ** Math.floor(Math.log10(raw))
  for (const m of [1, 2, 5, 10]) if (m * p >= raw) return m * p
  return 10 * p
}

export interface MapPicture {
  canvas: HTMLCanvasElement
  /** One line describing what the picture shows. */
  caption: string
}

/**
 * Draws a terrain map. `origin`: the terrain entity's world position.
 * `region` (world meters) zooms on a part.
 */
export function drawTerrainMap(terrain: OpenTerrain, kind: MapKind, origin: readonly [number, number, number], options: { size?: number; region?: { minX: number; minZ: number; maxX: number; maxZ: number } } = {}): MapPicture {
  const { data, doc } = terrain
  const [ox, oy, oz] = origin
  const local = options.region ? { minX: options.region.minX - ox, minZ: options.region.minZ - oz, maxX: options.region.maxX - ox, maxZ: options.region.maxZ - oz } : undefined
  const map = renderTerrainMap(data, doc, { kind, size: options.size ?? 768, layerColors: layerColors(terrain), region: local })
  const margin = { left: 44, top: 22, right: 12, bottom: 56 }
  const canvas = document.createElement('canvas')
  canvas.width = map.width + margin.left + margin.right
  canvas.height = map.height + margin.top + margin.bottom
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#16181d'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const image = new ImageData(new Uint8ClampedArray(map.data), map.width, map.height)
  ctx.putImageData(image, margin.left, margin.top)
  const region = local ?? { minX: -data.half, minZ: -data.half, maxX: data.half, maxZ: data.half }
  const toPx = (x: number) => margin.left + (x - region.minX) / map.metersPerPixel
  const toPy = (z: number) => margin.top + (z - region.minZ) / map.metersPerPixel
  // Grid in world coordinates.
  const step = niceStep(Math.max(region.maxX - region.minX, region.maxZ - region.minZ))
  ctx.font = '11px ui-monospace, Consolas, monospace'
  ctx.textBaseline = 'middle'
  ctx.strokeStyle = 'rgba(255,255,255,0.28)'
  ctx.fillStyle = '#c8ccd4'
  ctx.lineWidth = 1
  const wx0 = Math.ceil((region.minX + ox) / step) * step
  for (let wx = wx0; wx <= region.maxX + ox + 1e-6; wx += step) {
    const px = Math.round(toPx(wx - ox)) + 0.5
    ctx.beginPath()
    ctx.moveTo(px, margin.top)
    ctx.lineTo(px, margin.top + map.height)
    ctx.stroke()
    ctx.textAlign = 'center'
    ctx.fillText(String(Math.round(wx)), px, margin.top + map.height + 9)
  }
  const wz0 = Math.ceil((region.minZ + oz) / step) * step
  for (let wz = wz0; wz <= region.maxZ + oz + 1e-6; wz += step) {
    const py = Math.round(toPy(wz - oz)) + 0.5
    ctx.beginPath()
    ctx.moveTo(margin.left, py)
    ctx.lineTo(margin.left + map.width, py)
    ctx.stroke()
    ctx.textAlign = 'right'
    ctx.fillText(String(Math.round(wz)), margin.left - 5, py)
  }
  ctx.textAlign = 'left'
  ctx.fillText('x →', margin.left + map.width - 26, margin.top + map.height + 21)
  ctx.fillText('z ↓   north ↑', 4, 10)
  // Scale bar.
  const bar = niceStep(region.maxX - region.minX, 4)
  const barPx = bar / map.metersPerPixel
  const by = canvas.height - 14
  ctx.fillStyle = '#e8eaee'
  ctx.fillRect(margin.left, by - 2, barPx, 4)
  ctx.fillText(`${bar} m`, margin.left + barPx + 6, by)
  // Legend.
  let lx = margin.left + barPx + 60
  const [lo, hi] = map.range
  const legend: [string, string][] =
    kind === 'height'
      ? [['#3e6e3e', `${Math.round(lo + oy)} m`], ['#aa9660', ''], ['#fafafc', `${Math.round(hi + oy)} m`]]
      : kind === 'paint'
        ? doc.layers.map((l, i) => [layerColors(terrain)[i]!, l.id] as [string, string])
        : [['#184622', 'trees'], ['#cdc8be', 'rocks'], ['#96d25a', 'grass/flowers']]
  for (const [color, text] of legend) {
    ctx.fillStyle = color
    ctx.fillRect(lx, by - 5, 10, 10)
    ctx.fillStyle = '#c8ccd4'
    ctx.fillText(text, lx + 14, by)
    lx += 22 + ctx.measureText(text).width
    if (lx > canvas.width - 40) break
  }
  const water = doc.water.enabled ? `, water at ${Math.round((doc.water.level + oy) * 10) / 10} m` : ''
  const caption = `${kind} map of ${terrain.path}: world x ${Math.round(region.minX + ox)}..${Math.round(region.maxX + ox)}, z ${Math.round(region.minZ + oz)}..${Math.round(region.maxZ + oz)} (north up), ${Math.round(map.metersPerPixel * 100) / 100} m per pixel, heights ${Math.round(lo + oy)}..${Math.round(hi + oy)} m, contour lines every ${map.contour} m (darker every ${map.contour * 5} m)${water}, grid every ${step} m.`
  return { canvas, caption }
}

/** PNG base64 of a canvas. */
export function canvasPngBase64(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '')
}
