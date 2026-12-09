/**
 * The effect gallery (scripts/effect-gallery.mjs, through the dev hooks): several
 * effects' contact sheets on one image for review, each effect a band with its
 * name, its 3D sheet (the game's bloom, a dusk and a light background) and its
 * 2D pixel art sheet (a typical pixels per unit, dark and light), optionally a
 * top-down 2D sheet too. Drawn by the same stage as view_effect and the
 * workbench, so the gallery shows what games and Claude see.
 */
import type { EffectDoc } from '@shared/effects/format'
import { renderContactSheet, stageLook } from './stage'
import { sheetTimes, stageMotionKind, SWING_SPEED, type StageMotion } from './stage-time'
import { editorPictures } from './pictures'

export interface GalleryOptions {
  /** Pixels of one moment (default 150). */
  cell?: number
  /** Art pixels per meter of the 2D sheet (default 16). */
  pixelsPerUnit?: number
  /** Add a top-down 2D sheet (a fake height) after the side view. */
  top?: boolean
  /** Moments per sheet at most (default 6). */
  moments?: number
}

const HEADER = 26

/** Effects that show only while they move travel a line (a trail of their path, per-meter parts) or swing (a blade), as view_effect shows them. */
function motionOf(doc: EffectDoc): StageMotion | null {
  const kind = stageMotionKind(doc)
  if (kind === 'swing') return { path: 'swing', speed: SWING_SPEED, span: 0 }
  return kind ? { path: 'line', speed: 8, span: Math.max(2, doc.extent * 2) } : null
}

/** One image with a band per effect: name and notes, then its sheets side by side. */
export async function renderGallery(entries: readonly { id: string; doc: EffectDoc }[], options: GalleryOptions = {}): Promise<HTMLCanvasElement> {
  const cell = options.cell ?? 150
  const ppu = options.pixelsPerUnit ?? 16
  const bands: { id: string; doc: EffectDoc; sheets: HTMLCanvasElement[] }[] = []
  for (const { id, doc } of entries) {
    await editorPictures.load(doc)
    const all = sheetTimes(doc)
    const n = Math.min(options.moments ?? 6, all.length)
    // Evenly picked from the stage's own moments (denser around bursts).
    const times = Array.from({ length: n }, (_, i) => all[Math.round((i * (all.length - 1)) / Math.max(1, n - 1))]!)
    const motion = motionOf(doc)
    // A moving effect is followed by the camera, so it is seen at the size of a still one.
    const follow = motion?.path === 'line'
    const sheets = [
      renderContactSheet(doc, { times, cell, backgrounds: ['dusk', 'light'], look: stageLook(null), motion, follow }),
      renderContactSheet(doc, { times, cell, backgrounds: ['dark', 'light'], pixel: true, pixelsPerUnit: ppu, motion, follow, plane2d: 'side' }),
    ]
    if (options.top) sheets.push(renderContactSheet(doc, { times, cell, backgrounds: ['neutral'], pixel: true, pixelsPerUnit: ppu, motion, follow, plane2d: 'top' }))
    bands.push({ id, doc, sheets })
  }
  const gap = 10
  const width = Math.max(1, ...bands.map((b) => b.sheets.reduce((w, s) => w + s.width + gap, 0)))
  const height = bands.reduce((h, b) => h + HEADER + Math.max(...b.sheets.map((s) => s.height)) + gap, 0)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.max(1, height)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#101216'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  let y = 0
  for (const band of bands) {
    const { doc } = band
    ctx.fillStyle = '#e8eaf0'
    ctx.font = 'bold 15px system-ui, sans-serif'
    ctx.fillText(`${doc.name}  (builtin:${band.id})`, 8, y + 18)
    ctx.fillStyle = '#9aa1ad'
    ctx.font = '12px system-ui, sans-serif'
    const notes = [doc.loop ? `loops ${doc.duration} s` : `once, ${doc.duration} s`, `${doc.extent} m across`, `${doc.emitters.length} parts`, doc.impact ? 'impact' : '', `3D bloom | 2D pixel art ${ppu} px/m${options.top ? ' | top-down' : ''}`].filter(Boolean)
    ctx.fillText(notes.join(' · '), 360, y + 18)
    let x = 0
    for (const sheet of band.sheets) {
      ctx.drawImage(sheet, x, y + HEADER)
      x += sheet.width + gap
    }
    y += HEADER + Math.max(...band.sheets.map((s) => s.height)) + gap
  }
  return canvas
}
