/**
 * Draws one frame of the Pixel Studio canvas: background, tiled repeats,
 * the reference underlay, onion skins, the art (crisp, nearest-neighbour),
 * grids and guides, then the overlays (AI highlights, check findings,
 * color usage, selection ants, shape/lasso previews, the brush cursor).
 * Everything is drawn in device pixels so whole zoom levels stay sharp on
 * scaled displays.
 */
import type { Background, Guides } from './studio-store'
import type { Viewport } from './view'

export interface DrawInput {
  width: number
  height: number
  dpr: number
  /** Effective viewport (CSS pixels; zoom already snapped to device pixels). */
  view: Viewport
  docWidth: number
  docHeight: number
  art: CanvasImageSource
  onionBefore: CanvasImageSource[]
  onionAfter: CanvasImageSource[]
  reference: { image: CanvasImageSource; sx: number; sy: number; sw: number; sh: number; x: number; y: number; w: number; h: number; opacity: number } | null
  background: Background
  grid: boolean
  tileGrid: number
  tiled: boolean
  guides: Guides
  mirror: 'x' | 'y' | 'xy' | null
  highlights: { rect: { x: number; y: number; w: number; h: number }; pixels: Uint32Array; t: number }[]
  findings: [number, number][]
  usage: Uint8Array | null
  /** Selection outline segments (document coordinates) and their offset while moving. */
  ants: { segs: readonly [number, number, number, number][]; dx: number; dy: number } | null
  antsPhase: number
  preview: { kind: 'rect'; x: number; y: number; w: number; h: number } | { kind: 'lasso'; points: [number, number][] } | null
  /** Brush footprint under the pointer (document pixels). */
  cursor: { pixels: [number, number][]; erase: boolean; color: string | null } | null
  keyboardCursor: [number, number] | null
  pulse: number
}

const CHECK_A = '#1c1f25'
const CHECK_B = '#262a31'
const BACKGROUNDS: Record<Exclude<Background, 'checker'>, string> = { dark: '#16181c', mid: '#5b6170', light: '#e9ebef' }

let checker: { canvas: HTMLCanvasElement; size: number } | null = null
function checkerTile(size: number): HTMLCanvasElement {
  if (checker?.size === size) return checker.canvas
  const c = document.createElement('canvas')
  c.width = c.height = size * 2
  const g = c.getContext('2d')!
  g.fillStyle = CHECK_A
  g.fillRect(0, 0, size * 2, size * 2)
  g.fillStyle = CHECK_B
  g.fillRect(0, 0, size, size)
  g.fillRect(size, size, size, size)
  checker = { canvas: c, size }
  return c
}

export function drawCanvas(ctx: CanvasRenderingContext2D, d: DrawInput): void {
  const { dpr, view } = d
  const W = d.width * dpr
  const H = d.height * dpr
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, W, H)
  // Document rectangle in device pixels (whole pixels).
  const z = view.zoom * dpr
  const ox = Math.round(view.x * dpr)
  const oy = Math.round(view.y * dpr)
  const dw = Math.round(d.docWidth * z)
  const dh = Math.round(d.docHeight * z)
  const X = (x: number) => ox + Math.round(x * z)
  const Y = (y: number) => oy + Math.round(y * z)

  ctx.imageSmoothingEnabled = false

  const paintBackground = (x: number, y: number, w: number, h: number) => {
    if (d.background === 'checker') {
      // Squares follow the document: 1 doc pixel when magnified enough, else 8 screen pixels.
      const size = Math.max(4, Math.round(z >= 8 ? z : 8 * dpr))
      const pattern = ctx.createPattern(checkerTile(size), 'repeat')!
      pattern.setTransform(new DOMMatrix([1, 0, 0, 1, ox, oy]))
      ctx.fillStyle = pattern
    } else ctx.fillStyle = BACKGROUNDS[d.background]
    ctx.fillRect(x, y, w, h)
  }

  // Tiled repeats around the picture (seamless tiles).
  if (d.tiled) {
    paintBackground(ox - dw, oy - dh, dw * 3, dh * 3)
    ctx.globalAlpha = 0.6
    for (let ty = -1; ty <= 1; ty++) for (let tx = -1; tx <= 1; tx++) if (tx || ty) ctx.drawImage(d.art, ox + tx * dw, oy + ty * dh, dw, dh)
    ctx.globalAlpha = 1
  }
  paintBackground(ox, oy, dw, dh)

  if (d.reference) {
    const r = d.reference
    ctx.save()
    ctx.beginPath()
    ctx.rect(ox, oy, dw, dh)
    ctx.clip()
    ctx.imageSmoothingEnabled = true
    ctx.globalAlpha = r.opacity
    ctx.drawImage(r.image, r.sx, r.sy, r.sw, r.sh, X(r.x), Y(r.y), Math.round(r.w * z), Math.round(r.h * z))
    ctx.restore()
    ctx.imageSmoothingEnabled = false
  }

  ctx.globalAlpha = 0.32
  for (const img of d.onionBefore) ctx.drawImage(img, ox, oy, dw, dh)
  for (const img of d.onionAfter) ctx.drawImage(img, ox, oy, dw, dh)
  ctx.globalAlpha = 1
  ctx.drawImage(d.art, ox, oy, dw, dh)

  // Pixel grid once pixels are big enough to read it; tile grid always.
  ctx.lineWidth = 1
  if (d.grid && z >= 6) {
    ctx.strokeStyle = d.background === 'light' ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.07)'
    ctx.beginPath()
    const x0 = Math.max(0, Math.floor(-ox / z))
    const x1 = Math.min(d.docWidth, Math.ceil((W - ox) / z))
    const y0 = Math.max(0, Math.floor(-oy / z))
    const y1 = Math.min(d.docHeight, Math.ceil((H - oy) / z))
    for (let x = x0; x <= x1; x++) {
      ctx.moveTo(X(x) + 0.5, Math.max(0, oy))
      ctx.lineTo(X(x) + 0.5, Math.min(H, oy + dh))
    }
    for (let y = y0; y <= y1; y++) {
      ctx.moveTo(Math.max(0, ox), Y(y) + 0.5)
      ctx.lineTo(Math.min(W, ox + dw), Y(y) + 0.5)
    }
    ctx.stroke()
  }
  const tile = d.tileGrid > 0 ? d.tileGrid : d.guides === 'topdown' ? 16 : 0
  if (tile > 0 && tile < Math.max(d.docWidth, d.docHeight)) {
    ctx.strokeStyle = 'rgba(110,123,255,0.45)'
    ctx.beginPath()
    for (let x = tile; x < d.docWidth; x += tile) {
      ctx.moveTo(X(x) + 0.5, oy)
      ctx.lineTo(X(x) + 0.5, oy + dh)
    }
    for (let y = tile; y < d.docHeight; y += tile) {
      ctx.moveTo(ox, Y(y) + 0.5)
      ctx.lineTo(ox + dw, Y(y) + 0.5)
    }
    ctx.stroke()
  }
  if (d.guides === 'iso') {
    // 2:1 lines (the isometric pixel-art angle) both ways, every 8 pixels.
    ctx.save()
    ctx.beginPath()
    ctx.rect(ox, oy, dw, dh)
    ctx.clip()
    ctx.strokeStyle = 'rgba(79,168,255,0.28)'
    ctx.beginPath()
    const span = d.docWidth + d.docHeight * 2
    for (let k = -span; k <= span; k += 8) {
      ctx.moveTo(X(k), Y(0))
      ctx.lineTo(X(k + d.docHeight * 2), Y(d.docHeight))
      ctx.moveTo(X(k), Y(0))
      ctx.lineTo(X(k - d.docHeight * 2), Y(d.docHeight))
    }
    ctx.stroke()
    ctx.restore()
  }
  if (d.mirror) {
    ctx.save()
    ctx.setLineDash([4 * dpr, 4 * dpr])
    ctx.strokeStyle = 'rgba(110,123,255,0.9)'
    ctx.beginPath()
    if (d.mirror === 'x' || d.mirror === 'xy') {
      const mx = ox + Math.round((d.docWidth / 2) * z)
      ctx.moveTo(mx + 0.5, oy - 6 * dpr)
      ctx.lineTo(mx + 0.5, oy + dh + 6 * dpr)
    }
    if (d.mirror === 'y' || d.mirror === 'xy') {
      const my = oy + Math.round((d.docHeight / 2) * z)
      ctx.moveTo(ox - 6 * dpr, my + 0.5)
      ctx.lineTo(ox + dw + 6 * dpr, my + 0.5)
    }
    ctx.stroke()
    ctx.restore()
  }

  // Frame of the picture.
  ctx.strokeStyle = 'rgba(255,255,255,0.10)'
  ctx.strokeRect(ox - 0.5, oy - 0.5, dw + 1, dh + 1)

  // Color usage: every pixel of the chosen color, outlined.
  if (d.usage) {
    ctx.fillStyle = 'rgba(79,168,255,0.35)'
    ctx.strokeStyle = 'rgba(79,168,255,0.95)'
    for (let i = 0; i < d.usage.length; i++) {
      if (!d.usage[i]) continue
      const x = i % d.docWidth
      const y = (i - x) / d.docWidth
      ctx.fillRect(X(x), Y(y), X(x + 1) - X(x), Y(y + 1) - Y(y))
    }
  }

  // Changes made by the AI: a soft glow that fades out.
  for (const h of d.highlights) {
    const a = Math.max(0, 1 - h.t)
    if (h.pixels.length) {
      // Exactly the changed pixels glow, fading out.
      ctx.fillStyle = `rgba(132,144,255,${0.55 * a})`
      for (const i of h.pixels) {
        const x = i % d.docWidth
        const y = (i - x) / d.docWidth
        ctx.fillRect(X(x), Y(y), X(x + 1) - X(x), Y(y + 1) - Y(y))
      }
      continue
    }
    ctx.fillStyle = `rgba(110,123,255,${0.28 * a})`
    ctx.strokeStyle = `rgba(132,144,255,${0.9 * a})`
    const x = X(h.rect.x) - 1
    const y = Y(h.rect.y) - 1
    const w = X(h.rect.x + h.rect.w) - X(h.rect.x) + 2
    const hh = Y(h.rect.y + h.rect.h) - Y(h.rect.y) + 2
    ctx.fillRect(x, y, w, hh)
    ctx.lineWidth = Math.max(1, Math.round(1.5 * dpr))
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, hh - 1)
    ctx.lineWidth = 1
  }

  // Findings of the quality checks: rings that pulse gently.
  if (d.findings.length) {
    const r = Math.max(5 * dpr, z * 0.9) + d.pulse * 2 * dpr
    ctx.strokeStyle = 'rgba(242,180,65,0.95)'
    ctx.lineWidth = Math.max(1.5, 1.5 * dpr)
    for (const [x, y] of d.findings) {
      ctx.beginPath()
      ctx.arc(X(x + 0.5), Y(y + 0.5), r, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.lineWidth = 1
  }

  if (d.ants && d.ants.segs.length) {
    const dx = d.ants.dx
    const dy = d.ants.dy
    ctx.beginPath()
    for (const [x0, y0, x1, y1] of d.ants.segs) {
      ctx.moveTo(X(x0 + dx) + 0.5, Y(y0 + dy) + 0.5)
      ctx.lineTo(X(x1 + dx) + 0.5, Y(y1 + dy) + 0.5)
    }
    ctx.strokeStyle = '#000000'
    ctx.setLineDash([])
    ctx.stroke()
    ctx.strokeStyle = '#ffffff'
    ctx.setLineDash([4 * dpr, 4 * dpr])
    ctx.lineDashOffset = -d.antsPhase * dpr
    ctx.stroke()
    ctx.setLineDash([])
  }

  if (d.preview) {
    ctx.strokeStyle = 'rgba(255,255,255,0.95)'
    ctx.setLineDash([4 * dpr, 3 * dpr])
    ctx.beginPath()
    if (d.preview.kind === 'rect') ctx.rect(X(d.preview.x) + 0.5, Y(d.preview.y) + 0.5, X(d.preview.x + d.preview.w) - X(d.preview.x), Y(d.preview.y + d.preview.h) - Y(d.preview.y))
    else d.preview.points.forEach(([x, y], i) => (i ? ctx.lineTo(X(x + 0.5), Y(y + 0.5)) : ctx.moveTo(X(x + 0.5), Y(y + 0.5))))
    ctx.stroke()
    ctx.setLineDash([])
  }

  if (d.cursor && d.cursor.pixels.length) {
    for (const [x, y] of d.cursor.pixels) {
      if (x < 0 || y < 0 || x >= d.docWidth || y >= d.docHeight) continue
      const px = X(x)
      const py = Y(y)
      const s = X(x + 1) - px
      if (d.cursor.color && !d.cursor.erase) {
        ctx.fillStyle = d.cursor.color
        ctx.globalAlpha = 0.55
        ctx.fillRect(px, py, s, Y(y + 1) - py)
        ctx.globalAlpha = 1
      }
    }
    // One outline around the footprint.
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'
    ctx.beginPath()
    const set = new Set(d.cursor.pixels.map(([x, y]) => `${x},${y}`))
    for (const [x, y] of d.cursor.pixels) {
      if (!set.has(`${x},${y - 1}`)) {
        ctx.moveTo(X(x), Y(y) + 0.5)
        ctx.lineTo(X(x + 1), Y(y) + 0.5)
      }
      if (!set.has(`${x},${y + 1}`)) {
        ctx.moveTo(X(x), Y(y + 1) - 0.5)
        ctx.lineTo(X(x + 1), Y(y + 1) - 0.5)
      }
      if (!set.has(`${x - 1},${y}`)) {
        ctx.moveTo(X(x) + 0.5, Y(y))
        ctx.lineTo(X(x) + 0.5, Y(y + 1))
      }
      if (!set.has(`${x + 1},${y}`)) {
        ctx.moveTo(X(x + 1) - 0.5, Y(y))
        ctx.lineTo(X(x + 1) - 0.5, Y(y + 1))
      }
    }
    // Dark halo under a light line: visible on any color.
    const white = ctx.strokeStyle
    ctx.strokeStyle = 'rgba(0,0,0,0.55)'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.strokeStyle = white
    ctx.lineWidth = 1
    ctx.stroke()
  }

  if (d.keyboardCursor) {
    const [x, y] = d.keyboardCursor
    ctx.strokeStyle = '#6e7bff'
    ctx.lineWidth = Math.max(2, 2 * dpr)
    ctx.strokeRect(X(x) - 1, Y(y) - 1, X(x + 1) - X(x) + 2, Y(y + 1) - Y(y) + 2)
    ctx.lineWidth = 1
  }
}

/** The zoom actually drawn: whole device pixels per document pixel when magnified. */
export function effectiveZoom(zoom: number, dpr: number): number {
  return zoom >= 1 ? Math.max(1, Math.round(zoom * dpr)) / dpr : zoom
}
