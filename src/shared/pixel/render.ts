/**
 * Preview images of pixel art for people and vision models: crisp integer
 * upscales with optional pixel grid and coordinates in the margin (so a
 * model can name exact pixels), checkerboard or flat backgrounds, labelled
 * frame strips, onion skins, before/after comparisons and an "in context"
 * view at 1x/2x/3x on a mid-tone background next to the upscale.
 *
 * Everything returns RGBA; callers encode PNG. Sizes stay within `maxSize`
 * (default 1024) by choosing the scale.
 */
import { blit, exportCycles, flattenFrame, newImage, type FlattenOptions, type Rgba8 } from './compose'
import { applyCyclesToRgba, cycleMatches, cyclePeriod } from '../color-cycle'
import { parseHex } from './color'
import { FONT_ADVANCE, drawText, textWidth } from './font'
import type { PixelDoc } from './format'
import type { RgbaImage } from './png'
import type { Rect } from './raster'

type C4 = [number, number, number, number]

const LABEL: C4 = [230, 232, 240, 255]
const DIM: C4 = [150, 154, 170, 255]
const PANEL_BG: C4 = [30, 32, 40, 255]

export function fill(img: Rgba8, color: C4, rect?: Rect): void {
  const x0 = Math.max(0, rect?.x ?? 0)
  const y0 = Math.max(0, rect?.y ?? 0)
  const x1 = Math.min(img.width, rect ? rect.x + rect.w : img.width)
  const y1 = Math.min(img.height, rect ? rect.y + rect.h : img.height)
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * img.width + x) * 4
      img.data[o] = color[0]
      img.data[o + 1] = color[1]
      img.data[o + 2] = color[2]
      img.data[o + 3] = color[3]
    }
  }
}

/** Alpha-blends `src` over `dst` at (x, y), each source pixel drawn as a `scale` x `scale` block. */
export function drawScaled(dst: Rgba8, src: RgbaImage, x: number, y: number, scale: number, opacity = 1): void {
  for (let sy = 0; sy < src.height; sy++) {
    for (let sx = 0; sx < src.width; sx++) {
      const s = (sy * src.width + sx) * 4
      const a = (src.data[s + 3]! / 255) * opacity
      if (a <= 0) continue
      for (let by = 0; by < scale; by++) {
        const ty = y + sy * scale + by
        if (ty < 0 || ty >= dst.height) continue
        for (let bx = 0; bx < scale; bx++) {
          const tx = x + sx * scale + bx
          if (tx < 0 || tx >= dst.width) continue
          const o = (ty * dst.width + tx) * 4
          const da = dst.data[o + 3]! / 255
          const oa = a + da * (1 - a)
          for (let c = 0; c < 3; c++) dst.data[o + c] = oa ? (src.data[s + c]! * a + dst.data[o + c]! * da * (1 - a)) / oa : 0
          dst.data[o + 3] = oa * 255
        }
      }
    }
  }
}

export type PreviewBackground = 'checker' | 'dark' | 'light' | 'mid' | string

function bgColors(bg: PreviewBackground): [C4, C4] {
  if (bg === 'checker') return [[58, 60, 70, 255], [72, 74, 86, 255]]
  if (bg === 'dark') return [[24, 25, 32, 255], [24, 25, 32, 255]]
  if (bg === 'light') return [[214, 216, 224, 255], [214, 216, 224, 255]]
  if (bg === 'mid') return [[92, 96, 112, 255], [92, 96, 112, 255]]
  const c = parseHex(bg)
  return [c, c]
}

function drawBackground(img: Rgba8, rect: Rect, bg: PreviewBackground, cell: number): void {
  const [a, b] = bgColors(bg)
  if (a === b || a.join() === b.join()) return fill(img, a, rect)
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue
      const c = (Math.floor((x - rect.x) / cell) + Math.floor((y - rect.y) / cell)) % 2 ? b : a
      const o = (y * img.width + x) * 4
      img.data[o] = c[0]
      img.data[o + 1] = c[1]
      img.data[o + 2] = c[2]
      img.data[o + 3] = 255
    }
  }
}

export interface PanelOptions {
  scale: number
  grid?: boolean
  coords?: boolean
  background?: PreviewBackground
  /** Coordinates of the first pixel (for regions), so labels show document coordinates. */
  origin?: [number, number]
  /** Label above the panel. */
  label?: string
}

/** Margin used for coordinates at a scale. */
function coordMargin(scale: number, coords: boolean): number {
  return coords ? (scale >= 10 ? 14 : 12) : 0
}

/** One upscaled image with optional grid and coordinate labels. */
export function renderPanel(src: RgbaImage, options: PanelOptions): Rgba8 {
  const s = Math.max(1, Math.floor(options.scale))
  const margin = coordMargin(s, !!options.coords)
  const labelH = options.label ? 9 : 0
  const w = src.width * s + margin + 2
  const h = src.height * s + margin + labelH + 2
  const img = newImage(Math.max(w, options.label ? textWidth(options.label) + 4 : 0), h)
  fill(img, PANEL_BG)
  if (options.label) drawText(img, options.label, 1, 1, LABEL)
  const ox = margin + 1
  const oy = margin + labelH + 1
  drawBackground(img, { x: ox, y: oy, w: src.width * s, h: src.height * s }, options.background ?? 'checker', Math.max(4, s))
  drawScaled(img, src, ox, oy, s)
  const [x0, y0] = options.origin ?? [0, 0]
  if (options.grid && s >= 4) {
    for (let py = 0; py <= src.height; py++) {
      const major = (py + y0) % 8 === 0
      if (s < 8 && !major) continue
      for (let x = 0; x < src.width * s; x++) blendPixel(img, ox + x, oy + py * s - (py === src.height ? 1 : 0), [0, 0, 0, major ? 110 : 45])
    }
    for (let px = 0; px <= src.width; px++) {
      const major = (px + x0) % 8 === 0
      if (s < 8 && !major) continue
      for (let y = 0; y < src.height * s; y++) blendPixel(img, ox + px * s - (px === src.width ? 1 : 0), oy + y, [0, 0, 0, major ? 110 : 45])
    }
  }
  if (options.coords) {
    // Label every pixel when there is room, otherwise every 2, 4 or 8.
    const room = (n: number) => n * s >= textWidth(String(Math.max(src.width, src.height) + Math.max(x0, y0))) + 3
    const every = [1, 2, 4, 8, 16, 32].find(room) ?? 64
    for (let px = 0; px < src.width; px++) {
      const v = px + x0
      if (v % every) continue
      const t = String(v)
      drawText(img, t, ox + px * s + Math.floor((s - textWidth(t)) / 2), labelH + 1 + Math.max(0, margin - 7), v % 8 === 0 ? LABEL : DIM)
    }
    for (let py = 0; py < src.height; py++) {
      const v = py + y0
      // Rows need only the font height, so they can be labelled more often than columns.
      if (v % (s >= 7 ? 1 : every)) continue
      const t = String(v)
      drawText(img, t, Math.max(0, margin - textWidth(t) - 1), oy + py * s + Math.floor((s - 5) / 2), v % 8 === 0 ? LABEL : DIM)
    }
  }
  return img
}

function blendPixel(img: Rgba8, x: number, y: number, c: C4): void {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return
  const o = (y * img.width + x) * 4
  const a = c[3] / 255
  img.data[o] = img.data[o]! * (1 - a) + c[0] * a
  img.data[o + 1] = img.data[o + 1]! * (1 - a) + c[1] * a
  img.data[o + 2] = img.data[o + 2]! * (1 - a) + c[2] * a
}

/** Lays panels out in rows (wrapping at `maxWidth`) on a dark background. */
export function layoutPanels(panels: Rgba8[], options: { gap?: number; maxWidth?: number; title?: string } = {}): Rgba8 {
  const gap = options.gap ?? 6
  const maxWidth = options.maxWidth ?? 1024
  const rows: Rgba8[][] = [[]]
  let rowW = 0
  for (const p of panels) {
    if (rows[rows.length - 1]!.length && rowW + gap + p.width > maxWidth) {
      rows.push([])
      rowW = 0
    }
    rows[rows.length - 1]!.push(p)
    rowW += (rowW ? gap : 0) + p.width
  }
  const titleH = options.title ? 10 : 0
  const width = Math.max(textWidth(options.title ?? '') + 4, ...rows.map((r) => r.reduce((s, p) => s + p.width, 0) + gap * Math.max(0, r.length - 1))) + gap * 2
  const height = titleH + rows.reduce((s, r) => s + Math.max(...r.map((p) => p.height)), 0) + gap * (rows.length + 1)
  const img = newImage(width, height)
  fill(img, [20, 21, 27, 255])
  if (options.title) drawText(img, options.title, gap, 3, LABEL)
  let y = gap + titleH
  for (const r of rows) {
    let x = gap
    for (const p of r) {
      blit(img, p, x, y)
      x += p.width + gap
    }
    y += Math.max(...r.map((p) => p.height)) + gap
  }
  return img
}

/** Largest integer scale at which `count` panels of w x h fit in about `maxSize` (in columns). */
export function fitScale(w: number, h: number, count: number, maxSize: number, coords: boolean): number {
  for (let s = 32; s > 1; s--) {
    const pw = w * s + coordMargin(s, coords) + 10
    const ph = h * s + coordMargin(s, coords) + 20
    const cols = Math.max(1, Math.floor(maxSize / pw))
    const rows = Math.ceil(count / cols)
    if (pw <= maxSize && rows * ph <= maxSize) return s
  }
  return 1
}

function crop(img: Rgba8, rect: Rect): Rgba8 {
  const out = newImage(Math.max(1, rect.w), Math.max(1, rect.h))
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const sx = rect.x + x
      const sy = rect.y + y
      if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue
      const s = (sy * img.width + sx) * 4
      const o = (y * out.width + x) * 4
      for (let c = 0; c < 4; c++) out.data[o + c] = img.data[s + c]!
    }
  }
  return out
}

export type PreviewMode = 'frame' | 'frames' | 'onion' | 'compare' | 'context' | 'layers' | 'tiles' | 'cycles'

export interface PreviewRequest {
  mode: PreviewMode
  /** Frames to show (default: the first frame for single views, every frame of the range for strips). */
  frames?: number[]
  layers?: string[]
  region?: Rect
  scale?: number
  grid?: boolean
  coords?: boolean
  background?: PreviewBackground
  maxSize?: number
  /** For `compare`: the document before the change. */
  before?: PixelDoc
  /** Optional reference image shown beside the art. */
  reference?: RgbaImage | null
  title?: string
}

/** Renders a preview of a document as RGBA. */
export function renderPreview(doc: PixelDoc, req: PreviewRequest): Rgba8 {
  const maxSize = Math.max(128, Math.min(2048, req.maxSize ?? 1024))
  const flat: FlattenOptions = req.layers ? { layers: req.layers, includeHidden: true } : {}
  const region = req.region ?? { x: 0, y: 0, w: doc.width, h: doc.height }
  const frameImg = (d: PixelDoc, f: number, opts: FlattenOptions = flat) => crop(flattenFrame(d, Math.min(d.frames.length - 1, Math.max(0, f)), opts), region)
  const origin: [number, number] = [region.x, region.y]
  const frames = (req.frames?.length ? req.frames : req.mode === 'frames' || req.mode === 'onion' ? doc.frames.map((_, i) => i) : [0])
    .filter((f) => f >= 0 && f < doc.frames.length)
  const bg = req.background ?? 'checker'
  const coords = req.coords ?? (req.mode === 'frame' || req.mode === 'compare')
  const grid = req.grid ?? coords
  switch (req.mode) {
    case 'frames': {
      const scale = req.scale ?? fitScale(region.w, region.h, frames.length, maxSize, false)
      const panels = frames.map((f) => renderPanel(frameImg(doc, f), { scale, background: bg, label: `F${f} ${doc.frames[f]!.duration}MS`, grid, origin, coords: false }))
      return layoutPanels(panels, { maxWidth: maxSize, title: req.title })
    }
    case 'onion': {
      // How animators use onion skin: each frame drawn solid over a red ghost of the frame
      // before it (the last frame's ghost is the first frame, so loops can be checked), plus
      // the pixels that change between the first two frames.
      const shown = frames.slice(0, 12)
      const scale = req.scale ?? fitScale(region.w, region.h, shown.length + 1, maxSize, false)
      const tinted = (img: Rgba8, tint: [number, number, number]) => {
        const out = newImage(img.width, img.height)
        for (let p = 0; p < img.data.length; p += 4) {
          if (!img.data[p + 3]) continue
          out.data[p] = img.data[p]! * 0.35 + tint[0] * 0.65
          out.data[p + 1] = img.data[p + 1]! * 0.35 + tint[1] * 0.65
          out.data[p + 2] = img.data[p + 2]! * 0.35 + tint[2] * 0.65
          out.data[p + 3] = 255
        }
        return out
      }
      // Step sizes: how many pixels changed since the frame before (the motion review reads them; a step far
      // bigger than the rest is a missing in-between).
      const changedPx = (a: Rgba8, b: Rgba8) => {
        let c = 0
        for (let p = 0; p < a.data.length; p += 4) if (a.data[p] !== b.data[p] || a.data[p + 1] !== b.data[p + 1] || a.data[p + 2] !== b.data[p + 2] || a.data[p + 3] !== b.data[p + 3]) c++
        return c
      }
      const panels: Rgba8[] = shown.map((f, i) => {
        const prev = shown[(i - 1 + shown.length) % shown.length]!
        const img = newImage(region.w, region.h)
        const before = frameImg(doc, prev)
        const now = frameImg(doc, f)
        if (shown.length > 1) drawScaled(img, tinted(before, [255, 60, 60]), 0, 0, 1, 0.55)
        drawScaled(img, now, 0, 0, 1)
        return renderPanel(img, { scale, background: 'dark', label: shown.length > 1 ? `F${f} OVER F${prev} ${changedPx(before, now)}PX` : `F${f}`, origin })
      })
      if (shown.length > 1) {
        const a = frameImg(doc, shown[0]!)
        const b = frameImg(doc, shown[1]!)
        const diff = newImage(region.w, region.h)
        blit(diff, b, 0, 0)
        for (let p = 0; p < a.data.length; p += 4) {
          const same = a.data[p] === b.data[p] && a.data[p + 1] === b.data[p + 1] && a.data[p + 2] === b.data[p + 2] && a.data[p + 3] === b.data[p + 3]
          if (same) {
            if (diff.data[p + 3]) diff.data[p + 3] = 90
          } else {
            diff.data[p] = 255
            diff.data[p + 1] = 40
            diff.data[p + 2] = 200
            diff.data[p + 3] = 255
          }
        }
        panels.push(renderPanel(diff, { scale, background: 'dark', label: `CHANGED F${shown[0]}>F${shown[1]}`, origin }))
      }
      return layoutPanels(panels, { maxWidth: maxSize, title: req.title ?? 'ONION: RED = PREVIOUS FRAME, PX = PIXELS CHANGED' })
    }
    case 'compare': {
      const f = frames[0] ?? 0
      const before = req.before ? frameImg(req.before, Math.min(f, req.before.frames.length - 1)) : newImage(region.w, region.h)
      const after = frameImg(doc, f)
      const scale = req.scale ?? fitScale(region.w, region.h, 2, maxSize, coords)
      return layoutPanels([
        renderPanel(before, { scale, background: bg, label: 'BEFORE', grid, coords, origin }),
        renderPanel(after, { scale, background: bg, label: 'AFTER', grid, coords, origin }),
      ], { maxWidth: maxSize * 2 + 40, title: req.title })
    }
    case 'context': {
      // Readability at game size: 1x, 2x and 3x on mid-tone and dark, plus the upscale.
      const f = frames[0] ?? 0
      const img = frameImg(doc, f)
      const small = (s: number, b: PreviewBackground, label: string) => renderPanel(img, { scale: s, background: b, label })
      const big = renderPanel(img, { scale: req.scale ?? fitScale(region.w, region.h, 2, maxSize, coords), background: bg, grid, coords, origin, label: `F${f} UPSCALED` })
      const smalls = layoutPanels([small(1, 'mid', '1X'), small(2, 'mid', '2X'), small(3, 'mid', '3X'), small(1, 'dark', '1X'), small(2, 'light', '2X')], { maxWidth: Math.max(240, maxSize - big.width - 20) })
      const panels = [big, smalls]
      if (req.reference) panels.push(renderPanel(req.reference as Rgba8, { scale: Math.max(1, Math.floor(big.height / Math.max(1, req.reference.height))), background: 'dark', label: 'REFERENCE' }))
      return layoutPanels(panels, { maxWidth: maxSize + 400, title: req.title })
    }
    case 'tiles': {
      // Seamless check: the frame (or region) repeated 3 x 3, upscaled and at 1x.
      const f = frames[0] ?? 0
      const img = frameImg(doc, f)
      const tiled = newImage(img.width * 3, img.height * 3)
      for (let ty = 0; ty < 3; ty++) for (let tx = 0; tx < 3; tx++) blit(tiled, img, tx * img.width, ty * img.height)
      const scale = req.scale ?? fitScale(tiled.width, tiled.height, 1, maxSize - 60, false)
      return layoutPanels([renderPanel(tiled, { scale, background: bg, label: `F${f} TILED 3X3`, grid: req.grid ?? false }), renderPanel(tiled, { scale: 1, background: 'mid', label: '1X' })], { maxWidth: maxSize + 200, title: req.title })
    }
    case 'cycles': {
      // Color cycling (ramps marked to cycle): the frame at successive whole steps of every cycle,
      // and which pixels cycle at all (magenta), so a flow can be judged without playing it.
      const f = frames[0] ?? 0
      const cycles = exportCycles(doc).filter((c) => c.on)
      const img = frameImg(doc, f)
      if (!cycles.length) {
        const scale = req.scale ?? fitScale(region.w, region.h, 1, maxSize, false)
        return layoutPanels([renderPanel(img, { scale, background: bg, label: `F${f}`, origin })], { maxWidth: maxSize, title: req.title ?? 'NO RAMP CYCLES COLORS' })
      }
      const steps = Math.max(2, Math.min(8, Math.max(...cycles.map(cyclePeriod))))
      const scale = req.scale ?? fitScale(region.w, region.h, steps + 1, maxSize, false)
      const panels: Rgba8[] = []
      for (let k = 0; k < steps; k++) {
        const shown = newImage(img.width, img.height)
        shown.data.set(img.data)
        applyCyclesToRgba(shown.data, cycles.map((c) => ({ ...c, speed: 1, unevenness: 0, smooth: false })), k + 0.5)
        panels.push(renderPanel(shown, { scale, background: bg, label: `STEP ${k}`, origin }))
      }
      const mask = newImage(img.width, img.height)
      mask.data.set(img.data)
      let count = 0
      for (let p = 0; p < mask.data.length; p += 4) {
        if (!mask.data[p + 3]) continue
        if (cycleMatches(cycles, img.data[p]!, img.data[p + 1]!, img.data[p + 2]!)) {
          count++
          mask.data.set([255, 0, 255, 255], p)
        } else mask.data[p + 3] = 70
      }
      panels.push(renderPanel(mask, { scale, background: 'dark', label: `CYCLING ${count}PX`, origin }))
      const names = cycles.map((c) => `${c.name ?? 'CYCLE'} ${c.colors.length}C ${c.speed}/S ${c.mode === 'loop' ? 'LOOP' : 'BACK+FORTH'}`).join(' · ')
      return layoutPanels(panels, { maxWidth: maxSize, title: req.title ?? `CYCLES: ${names}`.toUpperCase() })
    }
    case 'layers': {
      const f = frames[0] ?? 0
      const shown = doc.layers.filter((l) => !req.layers || req.layers.includes(l.id))
      const scale = req.scale ?? fitScale(region.w, region.h, shown.length + 1, maxSize, false)
      const panels = [renderPanel(frameImg(doc, f), { scale, background: bg, label: 'ALL', origin })]
      for (const layer of shown) {
        panels.push(renderPanel(frameImg(doc, f, { layers: [layer.id], includeHidden: true }), { scale, background: bg, label: `${layer.id} ${layer.name}`.slice(0, Math.floor((region.w * scale) / FONT_ADVANCE) + 8), origin }))
      }
      return layoutPanels(panels, { maxWidth: maxSize, title: req.title })
    }
    default: {
      const f = frames[0] ?? 0
      const img = frameImg(doc, f)
      const scale = req.scale ?? fitScale(region.w, region.h, req.reference ? 2 : 1, maxSize, coords)
      const panels = [renderPanel(img, { scale, background: bg, grid, coords, origin, label: `F${f}` })]
      if (req.reference) {
        const rs = Math.max(1, Math.floor((region.h * scale) / Math.max(1, req.reference.height)))
        panels.push(renderPanel(req.reference as Rgba8, { scale: rs, background: 'dark', label: 'REFERENCE' }))
      }
      return layoutPanels(panels, { maxWidth: maxSize * 2, title: req.title })
    }
  }
}

/** Scales an image down by an integer factor until it fits `maxSize` (keeps crisp pixels where possible). */
export function fitImage(img: Rgba8, maxSize: number): Rgba8 {
  const longest = Math.max(img.width, img.height)
  if (longest <= maxSize) return img
  const f = Math.ceil(longest / maxSize)
  const out = newImage(Math.ceil(img.width / f), Math.ceil(img.height / f))
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const s = (Math.min(img.height - 1, y * f) * img.width + Math.min(img.width - 1, x * f)) * 4
      const o = (y * out.width + x) * 4
      for (let c = 0; c < 4; c++) out.data[o + c] = img.data[s + c]!
    }
  }
  return out
}

/** Outlines a rectangle (in panel pixels) with a 1 px colored frame. */
function strokeRect(img: Rgba8, x: number, y: number, w: number, h: number, c: C4): void {
  for (let i = 0; i < w; i++) {
    blendPixel(img, x + i, y, c)
    blendPixel(img, x + i, y + h - 1, c)
  }
  for (let j = 0; j < h; j++) {
    blendPixel(img, x, y + j, c)
    blendPixel(img, x + w - 1, y + j, c)
  }
}

export interface ReferenceCompareInput {
  /** The drawing at canvas size. */
  art: RgbaImage
  /** The reference mapped to the canvas at `scale` pixels per canvas pixel (`referenceToCanvas(img, placement, w, h, scale)`). */
  referenceFine: RgbaImage
  /** Per canvas pixel error 0..1 and ranked regions (from `compareToReference`). */
  errorMap?: Float32Array
  regions?: { rank: number; rect: Rect }[]
  scale: number
  title?: string
  background?: PreviewBackground
}

/**
 * Reference and drawing side by side at the same scale, the drawing over
 * the reference at half opacity, and a heat map of differences with the
 * ranked regions boxed and numbered (in canvas coordinates on the margin).
 */
export function renderReferenceCompare(input: ReferenceCompareInput): Rgba8 {
  const { art, scale } = input
  const s = Math.max(1, Math.floor(scale))
  const bg = input.background ?? 'checker'
  const refPanel = (() => {
    // The fine reference is already at display resolution: draw it 1:1 inside a panel with coordinates.
    const p = renderPanel(newImage(art.width, art.height), { scale: s, background: bg, coords: true, label: 'REFERENCE' })
    const margin = coordMargin(s, true)
    drawScaled(p, input.referenceFine, margin + 1, margin + 9 + 1, 1)
    return p
  })()
  const artPanel = renderPanel(art, { scale: s, background: bg, coords: true, grid: s >= 8, label: 'DRAWING' })
  const overlay = (() => {
    const p = renderPanel(newImage(art.width, art.height), { scale: s, background: 'dark', coords: true, label: 'OVERLAY 50%' })
    const margin = coordMargin(s, true)
    drawScaled(p, input.referenceFine, margin + 1, margin + 10, 1)
    drawScaled(p, art, margin + 1, margin + 10, s, 0.5)
    return p
  })()
  const panels = [refPanel, artPanel, overlay]
  if (input.errorMap) {
    const heat = newImage(art.width, art.height)
    for (let i = 0; i < input.errorMap.length; i++) {
      const e = input.errorMap[i]!
      const o = i * 4
      const a = art.data[o + 3]! ? 0.35 : 0
      // Gray drawing underneath, error in red/yellow on top.
      const g = (0.3 * art.data[o]! + 0.59 * art.data[o + 1]! + 0.11 * art.data[o + 2]!) * 0.5
      heat.data[o] = Math.min(255, g * a * 2 + e * 255)
      heat.data[o + 1] = Math.min(255, g * a * 2 + Math.max(0, e - 0.5) * 2 * 220)
      heat.data[o + 2] = g * a * 2
      heat.data[o + 3] = Math.max(art.data[o + 3]! ? 255 : 0, e > 0.02 ? 255 : 0)
    }
    const p = renderPanel(heat, { scale: s, background: 'dark', coords: true, label: 'DIFFERENCES' })
    const margin = coordMargin(s, true)
    for (const r of input.regions ?? []) {
      const x = margin + 1 + r.rect.x * s
      const y = margin + 10 + r.rect.y * s
      strokeRect(p, x, y, r.rect.w * s, r.rect.h * s, [80, 220, 255, 255])
      fill(p, [80, 220, 255, 255], { x: x + 1, y: y + 1, w: textWidth(String(r.rank)) + 2, h: 7 })
      drawText(p, String(r.rank), x + 2, y + 2, [10, 12, 20, 255])
    }
    panels.push(p)
  }
  return layoutPanels(panels, { maxWidth: Math.max(1024, (art.width * s + 30) * 2 + 20), title: input.title })
}
