/**
 * Pictures for the Make screen and Find's answers about splats, drawn by the
 * engine's own code (soft overlapping blobs, the way a splat is made).
 */
import { registerDrawnPreview } from '@/learn/Preview'

type Ctx = CanvasRenderingContext2D
const W = 240, H = 135

function rand(seed: number): () => number {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)
}

function backdrop(ctx: Ctx, top: string, bottom: string): void {
  const g = ctx.createLinearGradient(0, 0, 0, H)
  g.addColorStop(0, top)
  g.addColorStop(1, bottom)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
}

/** A soft coloured blob. */
function blob(ctx: Ctx, x: number, y: number, rx: number, ry: number, angle: number, color: [number, number, number], alpha: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.scale(rx, ry)
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  const [r, gg, b] = color
  g.addColorStop(0, `rgba(${r},${gg},${b},${alpha})`)
  g.addColorStop(1, `rgba(${r},${gg},${b},0)`)
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(0, 0, 1, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

/** A splat landscape: hills, a tree line and a ruin, all blobs, slowly drifting into focus. */
function landscape(ctx: Ctx, t: number, seed = 3, focus = 1): void {
  backdrop(ctx, '#3f5f86', '#c9b48e')
  const r = rand(seed)
  const sharp = 0.55 + 0.45 * focus
  for (let i = 0; i < 260; i++) {
    const x = r() * W, layer = r()
    const ground = 92 + 18 * Math.sin(x * 0.03 + seed) + layer * 30
    const tone = 0.7 + 0.3 * r()
    blob(ctx, x, ground + r() * 10, 10 * sharp + 6, 4 * sharp + 2, (r() - 0.5) * 0.6, [Math.round(70 * tone), Math.round(110 * tone + 20 * layer), Math.round(55 * tone)], 0.75)
  }
  for (let i = 0; i < 70; i++) {
    const x = 20 + r() * 90, y = 62 + r() * 22
    blob(ctx, x, y, 6 * sharp + 2, 9 * sharp + 3, 0, [Math.round(40 + 30 * r()), Math.round(80 + 40 * r()), 50], 0.8)
  }
  for (let i = 0; i < 60; i++) {
    const x = 150 + r() * 40, y = 60 + r() * 35
    blob(ctx, x, y, 5 * sharp + 1.5, 3.5 * sharp + 1.5, (r() - 0.5) * 0.3, [Math.round(150 + 40 * r()), Math.round(140 + 30 * r()), 120], 0.85)
  }
  // A little light drifting over it.
  blob(ctx, (t * 18) % (W + 80) - 40, 40, 70, 30, 0, [255, 236, 200], 0.12)
}

registerDrawnPreview('splat-world', (ctx, t) => landscape(ctx, t, 3, 1))

registerDrawnPreview('splat-photos', (ctx, t) => {
  landscape(ctx, t, 5, 0.5 + 0.5 * Math.sin(t * 0.8) ** 2)
  // Photos taken around it.
  for (let k = 0; k < 5; k++) {
    const a = t * 0.5 + (k / 5) * Math.PI * 2
    const x = W / 2 + Math.cos(a) * 96, y = 70 + Math.sin(a) * 34
    ctx.fillStyle = 'rgba(245,245,250,0.92)'
    ctx.fillRect(x - 11, y - 8, 22, 16)
    ctx.fillStyle = '#4e6f94'
    ctx.fillRect(x - 9, y - 6, 18, 12)
  }
})

registerDrawnPreview('splat-scene', (ctx, t) => {
  // Left: shapes as the scene has them; right: the same as soft splats.
  backdrop(ctx, '#2b3646', '#1a2029')
  ctx.fillStyle = '#5c6b7d'
  ctx.beginPath()
  ctx.moveTo(10, 110); ctx.lineTo(110, 110); ctx.lineTo(95, 90); ctx.lineTo(25, 90); ctx.fill()
  ctx.fillStyle = '#c98a4b'
  ctx.fillRect(40, 62, 24, 28)
  ctx.fillStyle = '#e4b15e'
  ctx.beginPath(); ctx.moveTo(36, 62); ctx.lineTo(52, 48); ctx.lineTo(68, 62); ctx.fill()
  ctx.fillStyle = '#4f9a5b'
  ctx.beginPath(); ctx.arc(86, 74, 12, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#8fa3bf'
  ctx.beginPath(); ctx.moveTo(114, 70); ctx.lineTo(126, 70); ctx.lineTo(126, 64); ctx.lineTo(136, 73); ctx.lineTo(126, 82); ctx.lineTo(126, 76); ctx.lineTo(114, 76); ctx.fill()
  const r = rand(9)
  const pulse = 0.85 + 0.15 * Math.sin(t * 2)
  for (let i = 0; i < 120; i++) blob(ctx, 140 + r() * 92, 92 + r() * 18, 7, 3, 0, [92, 107, 125], 0.7)
  for (let i = 0; i < 60; i++) blob(ctx, 168 + r() * 24, 64 + r() * 26, 4 * pulse, 4, 0, [201, 138, 75], 0.8)
  for (let i = 0; i < 30; i++) blob(ctx, 165 + r() * 30, 50 + r() * 12, 4, 3, 0, [228, 177, 94], 0.8)
  for (let i = 0; i < 40; i++) blob(ctx, 206 + Math.cos(r() * 6.28) * 10 * r(), 74 + Math.sin(r() * 6.28) * 10 * r(), 4, 4, 0, [79, 154, 91], 0.8)
})

registerDrawnPreview('splat-prompt', (ctx, t) => {
  landscape(ctx, t, 11, Math.min(1, (t % 6) / 3))
  ctx.fillStyle = 'rgba(16,18,24,0.78)'
  ctx.fillRect(16, 12, 150, 22)
  ctx.fillStyle = '#e8ecf3'
  ctx.font = '600 11px system-ui, sans-serif'
  const text = 'A ruined tower on green hills'
  ctx.fillText(text.slice(0, Math.min(text.length, Math.floor((t % 6) * 12))), 24, 27)
})

registerDrawnPreview('splat-walk', (ctx, t) => {
  landscape(ctx, t, 3, 1)
  // A little hero walking across it.
  const x = 40 + ((t * 22) % 160), y = 100 - 6 * Math.sin(x * 0.03 + 3)
  ctx.fillStyle = 'rgba(0,0,0,0.3)'
  ctx.beginPath(); ctx.ellipse(x, y + 12, 7, 2.5, 0, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#3a6ea5'
  ctx.fillRect(x - 4, y - 6, 8, 14)
  ctx.fillStyle = '#f1d2b4'
  ctx.beginPath(); ctx.arc(x, y - 10, 4, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#b0302f'
  ctx.fillRect(x - 5, y - 5, 2, 12)
})
