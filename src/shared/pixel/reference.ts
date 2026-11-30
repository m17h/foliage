/**
 * Reference-driven drawing: turn a picture (a painting, a sketch, an AI
 * "pixel style" image) into a faithful, well-made pixel sprite, and measure
 * how close a drawing is to its reference so an agent can fix it in a loop.
 *
 * - `removeBackground`: a flat or near-flat backdrop touching the borders
 *   becomes transparent (AI images and scans usually have one).
 * - `detectPixelGrid` / `recoverPixelArt`: pixel art drawn big (AI "pixel
 *   art", resized exports: uneven, drifting, blurred, noisy grids) back to
 *   its real pixels, with the doubtful ones listed (see grid-recovery.ts).
 * - `referenceToCanvas`: resamples a reference (with its crop and
 *   placement) into canvas space, at canvas resolution or finer.
 * - `autoPixelize`: the automatic first pass (grid recovery or a
 *   feature-preserving downscale, palette reduction, clean-up).
 * - `compareToReference`: a perceptual score (0..100) and a ranked list of
 *   the regions that differ most, each with what is wrong and by how much,
 *   tolerant of what pixel art must change (fewer colors, simplified detail).
 */
import { rgbToOklab, type Lab, type Rgba } from './color'
import { newImage, type Rgba8 } from './compose'
import { fixJaggies, removeAntiAliasing, removeStrays } from './effects'
import type { PixelReference } from './format'
import { cellRect, fitPixelGrid, mergeNearColors, removeCellBackground, sampleCells, type DetectOptions, type GridFit } from './grid-recovery'
import { buildPaletteModel } from './palette-model'
import type { RgbaImage } from './png'
import { extractPalette, imageToPixelArt, indexedToRgba, snapToPalette } from './quantize'
import type { Raster, Rect } from './raster'

// --- background --------------------------------------------------------------------------------

export interface RemoveBackgroundOptions {
  /** Perceptual (OKLab) distance from the backdrop color still taken as backdrop; default: from how much the border varies. */
  tolerance?: number
  /**
   * Areas in the backdrop color that the flood from the border can't reach
   * (between legs, inside a handle, but also a face in shadow): `remove`
   * them too (default) or `keep` them in the subject.
   */
  enclosed?: 'remove' | 'keep'
}

/**
 * Makes the backdrop transparent: the dominant border color, flood-filled
 * from the borders with a perceptual tolerance. Images that already have
 * transparent borders are returned unchanged. Without a given tolerance it
 * follows how much the backdrop itself varies along the border, so a dark
 * outline on a dark backdrop stays.
 */
export function removeBackground(img: RgbaImage, options: number | RemoveBackgroundOptions = {}): { image: Rgba8; removed: number; color: Rgba | null; kept: number } {
  const opts: RemoveBackgroundOptions = typeof options === 'number' ? { tolerance: options } : options
  const { width: w, height: h, data } = img
  const out = newImage(w, h)
  out.data.set(data)
  const border: number[] = []
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x)
  for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1)
  const transparent = border.filter((i) => data[i * 4 + 3]! < 128).length
  if (transparent > border.length * 0.5) return { image: out, removed: 0, color: null, kept: 0 }
  // Dominant border color (quantized buckets), and how uniform the border is.
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>()
  for (const i of border) {
    const k = ((data[i * 4]! >> 4) << 8) | ((data[i * 4 + 1]! >> 4) << 4) | (data[i * 4 + 2]! >> 4)
    const e = buckets.get(k) ?? { n: 0, r: 0, g: 0, b: 0 }
    e.n++
    e.r += data[i * 4]!
    e.g += data[i * 4 + 1]!
    e.b += data[i * 4 + 2]!
    buckets.set(k, e)
  }
  const top = [...buckets.values()].sort((a, b) => b.n - a.n)[0]!
  if (top.n < border.length * 0.35) return { image: out, removed: 0, color: null, kept: 0 }
  const bg: Lab = rgbToOklab(Math.round(top.r / top.n), Math.round(top.g / top.n), Math.round(top.b / top.n))
  const dist = (i: number) => {
    const l = lab(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!)
    return Math.hypot(l[0] - bg[0], l[1] - bg[1], l[2] - bg[2])
  }
  let tolerance = opts.tolerance ?? 0.06
  if (opts.tolerance === undefined && opts.enclosed === 'keep') {
    // The backdrop's own spread along the border (grain, a gradient) sets the tolerance.
    const spread = border.map(dist).filter((d) => d < 0.1).sort((a, b) => a - b)
    const p90 = spread[Math.floor(spread.length * 0.9)] ?? 0
    tolerance = Math.max(0.025, Math.min(0.08, p90 * 1.5 + 0.012))
  }
  const near = (i: number) => dist(i) < tolerance
  const seen = new Uint8Array(w * h)
  const stack = border.filter(near)
  for (const i of stack) seen[i] = 1
  let removed = 0
  while (stack.length) {
    const i = stack.pop()!
    out.data[i * 4 + 3] = 0
    removed++
    const x = i % w
    const y = (i - x) / w
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx
      const ny = y + dy
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
      const j = ny * w + nx
      if (seen[j]) continue
      seen[j] = 1
      if (near(j)) stack.push(j)
    }
  }
  // Backdrop enclosed by the subject (between legs, inside a handle): regions of the same
  // color not reached from the border, if they are not tiny (eyes and glints stay).
  const strict = (i: number) => dist(i) < tolerance * 0.75
  const minRegion = Math.max(8, Math.round(w * h * 0.0003))
  let kept = 0
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !strict(start)) continue
    const region = [start]
    seen[start] = 1
    for (let k = 0; k < region.length; k++) {
      const i = region[k]!
      const x = i % w
      const y = (i - x) / w
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const j = ny * w + nx
        if (seen[j] || !strict(j)) continue
        seen[j] = 1
        region.push(j)
      }
    }
    if (region.length < minRegion) continue
    if (opts.enclosed === 'keep') {
      kept++
      continue
    }
    for (const i of region) out.data[i * 4 + 3] = 0
    removed += region.length
  }
  return { image: out, removed, color: [Math.round(top.r / top.n), Math.round(top.g / top.n), Math.round(top.b / top.n), 255], kept }
}

// --- fake pixel art ---------------------------------------------------------------------------------

export interface PixelGrid {
  /** Size of one art pixel in image pixels (may be fractional after resizing). */
  cellW: number
  cellH: number
  /** Image position of the first full cell's left / top edge. */
  offsetX: number
  offsetY: number
  /** Art size in cells (the whole image, margins included). */
  columns: number
  rows: number
  /** 0..1; above about 0.5 the image really is upscaled pixel art. */
  confidence: number
  /** The fitted grid lines (they follow drift and uneven cells); cells are cut along them. */
  fit?: GridFit
}

function toPixelGrid(fit: GridFit): PixelGrid {
  const offset = (ax: GridFit['x']) => {
    const first = ax.lines[1] ?? 0
    return first - ax.cell * Math.ceil(first / ax.cell - 0.01)
  }
  return {
    cellW: fit.x.cell,
    cellH: fit.y.cell,
    offsetX: offset(fit.x),
    offsetY: offset(fit.y),
    columns: fit.columns,
    rows: fit.rows,
    confidence: fit.confidence,
    fit,
  }
}

/**
 * Detects the hidden grid of upscaled pixel art (AI "pixel art", resized
 * exports): drifting, uneven, blurred and noisy grids included. Returns
 * null for images that are not pixel art (or are already 1:1). With
 * `cell` the size of one art pixel is given (a person's correction) and a
 * grid is always returned.
 */
export function detectPixelGrid(img: RgbaImage, options: DetectOptions = {}): PixelGrid | null {
  const fit = fitPixelGrid(img, options)
  return fit ? toPixelGrid(fit) : null
}

/** Image rectangle of cell (cx, cy) of a grid. */
export function gridCellRect(grid: PixelGrid, cx: number, cy: number): Rect {
  if (grid.fit) {
    const r = cellRect(grid.fit, cx, cy)
    return { x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 }
  }
  return { x: grid.offsetX + cx * grid.cellW, y: grid.offsetY + cy * grid.cellH, w: grid.cellW, h: grid.cellH }
}

/** Samples one color per grid cell (the dominant color of the cell's central area). */
export function recoverPixelGrid(img: RgbaImage, grid: PixelGrid): Rgba8 {
  if (grid.fit) {
    const cells = sampleCells(img, grid.fit).image
    mergeNearColors(cells)
    return cells
  }
  const out = newImage(Math.max(1, grid.columns), Math.max(1, grid.rows))
  for (let cy = 0; cy < out.height; cy++) {
    for (let cx = 0; cx < out.width; cx++) {
      const x0 = grid.offsetX + cx * grid.cellW
      const y0 = grid.offsetY + cy * grid.cellH
      // Central half of the cell avoids blurred borders.
      const xs = Math.floor(x0 + grid.cellW * 0.25)
      const xe = Math.max(xs + 1, Math.ceil(x0 + grid.cellW * 0.75))
      const ys = Math.floor(y0 + grid.cellH * 0.25)
      const ye = Math.max(ys + 1, Math.ceil(y0 + grid.cellH * 0.75))
      const counts = new Map<number, number>()
      let alpha = 0
      let n = 0
      for (let y = ys; y < ye; y++) {
        for (let x = xs; x < xe; x++) {
          if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue
          const i = (y * img.width + x) * 4
          n++
          alpha += img.data[i + 3]!
          if (img.data[i + 3]! < 128) continue
          const key = ((img.data[i]! >> 2) << 12) | ((img.data[i + 1]! >> 2) << 6) | (img.data[i + 2]! >> 2)
          counts.set(key, (counts.get(key) ?? 0) + 1)
        }
      }
      const o = (cy * out.width + cx) * 4
      if (!n || alpha / n < 128 || !counts.size) continue
      const key = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0]
      out.data[o] = ((key >> 12) & 63) * 4 + 2
      out.data[o + 1] = ((key >> 6) & 63) * 4 + 2
      out.data[o + 2] = (key & 63) * 4 + 2
      out.data[o + 3] = 255
    }
  }
  return out
}

/** A pixel of recovered art worth a second look, and why. */
export interface DoubtfulPixel {
  x: number
  y: number
  /** `mixed`: the cell held more than one color (a detail smaller than a pixel, or off the grid); `backdrop`: in the backdrop color but kept (enclosed, or behind a one-pixel gap). */
  why: 'mixed' | 'backdrop'
}

export interface PixelArtRecovery {
  grid: PixelGrid
  /** The art, one pixel per art pixel, cropped to the subject (backdrop transparent when removed). */
  image: Rgba8
  /** Where `image` sits in the whole grid, in cells. */
  crop: Rect
  /** The same crop in image pixels (for placing the reference). */
  sourceRect: Rect
  /** 0..1 per pixel of `image`: how much of the cell agreed with its color. */
  confidence: Float32Array
  /** Pixels of `image` worth a second look (most doubtful first). */
  doubtful: DoubtfulPixel[]
  /**
   * Backdrop cells made transparent, its color, and the areas in the
   * backdrop color that were kept (in `image` pixels; some may be holes).
   */
  background: { removed: number; color: Rgba | null; kept: { rect: Rect; pixels: number }[] }
  colors: number
}

export interface RecoverPixelArtOptions extends DetectOptions {
  /** Make a flat backdrop transparent (default true). */
  removeBackground?: boolean
  /** A cell is doubtful below this share of agreeing pixels (default 0.55: about half of it is another color). */
  doubtfulBelow?: number
}

/**
 * Turns pixel art drawn big into real pixel art: finds the grid, takes each
 * cell's color, merges colors that differ only by noise, removes the
 * backdrop (keeping enclosed areas and outlines), crops to the subject and
 * lists the pixels worth checking. Null when the image does not look like
 * pixel art drawn big (unless `cell` is given).
 */
export function recoverPixelArt(img: RgbaImage, options: RecoverPixelArtOptions = {}): PixelArtRecovery | null {
  const fit = fitPixelGrid(img, options)
  if (!fit) return null
  const grid = toPixelGrid(fit)
  const cells = sampleCells(img, fit)
  const full = cells.image
  const colors = mergeNearColors(full).length
  let background: PixelArtRecovery['background'] = { removed: 0, color: null, kept: [] }
  let keptAreas: number[][] = []
  if (options.removeBackground !== false) {
    const bg = removeCellBackground(full)
    background = { removed: bg.count, color: bg.color, kept: [] }
    keptAreas = bg.kept
  }
  const box = alphaBounds(full) ?? { x: 0, y: 0, w: full.width, h: full.height }
  const image = cropImage(full, box)
  const confidence = new Float32Array(box.w * box.h)
  const doubtful: (DoubtfulPixel & { c: number })[] = []
  const limit = options.doubtfulBelow ?? 0.55
  // Small backdrop-colored bits are doubtful pixels; bigger areas (a face in shadow) are listed
  // as areas, not pixel by pixel.
  const keptSet = new Set(keptAreas.filter((a) => a.length <= 6).flat())
  for (const area of keptAreas) {
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -1
    let y1 = -1
    for (const i of area) {
      const x = (i % full.width) - box.x
      const y = Math.floor(i / full.width) - box.y
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
    }
    background.kept.push({ rect: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, pixels: area.length })
  }
  for (let y = 0; y < box.h; y++) {
    for (let x = 0; x < box.w; x++) {
      const i = (box.y + y) * full.width + box.x + x
      const c = cells.confidence[i]!
      confidence[y * box.w + x] = c
      if (!full.data[i * 4 + 3]) continue
      if (keptSet.has(i)) doubtful.push({ x, y, why: 'backdrop', c: 0.5 })
      else if (c < limit) doubtful.push({ x, y, why: 'mixed', c })
    }
  }
  doubtful.sort((a, b) => a.c - b.c)
  const r0 = cellRect(fit, box.x, box.y)
  const r1 = cellRect(fit, box.x + box.w - 1, box.y + box.h - 1)
  return {
    grid,
    image,
    crop: box,
    sourceRect: { x: r0.x0, y: r0.y0, w: r1.x1 - r0.x0, h: r1.y1 - r0.y0 },
    confidence,
    doubtful: doubtful.map(({ x, y, why }) => ({ x, y, why })),
    background,
    colors,
  }
}

/** "(3,4) (5,4) ..." of the first `max` doubtful pixels, offset to canvas coordinates. */
export function describeDoubtful(doubtful: readonly DoubtfulPixel[], ox = 0, oy = 0, max = 40): string {
  const shown = doubtful.slice(0, max).map((d) => `(${d.x + ox},${d.y + oy})`).join(' ')
  return doubtful.length > max ? `${shown} and ${doubtful.length - max} more` : shown
}

// --- mapping a reference onto the canvas -----------------------------------------------------------

export type ReferencePlacement = Pick<PixelReference, 'crop' | 'x' | 'y' | 'width' | 'height'>

/** Placement that fits the whole image inside the canvas, centered and bottom-aligned, keeping its aspect. */
export function fitPlacement(img: { width: number; height: number }, canvasW: number, canvasH: number, crop: Rect | null = null, margin = 1): ReferencePlacement {
  const cw = crop?.w ?? img.width
  const ch = crop?.h ?? img.height
  const s = Math.min((canvasW - 2 * margin) / cw, (canvasH - 2 * margin) / ch)
  const width = Math.max(1, cw * s)
  const height = Math.max(1, ch * s)
  return { crop, x: (canvasW - width) / 2, y: canvasH - height - margin, width, height }
}

/**
 * The reference as it lands on the canvas, `factor` output pixels per
 * canvas pixel (1 = canvas resolution), by area averaging. Outside the
 * placement is transparent.
 */
export function referenceToCanvas(img: RgbaImage, placement: ReferencePlacement, canvasW: number, canvasH: number, factor = 1): Rgba8 {
  const f = Math.max(1, Math.round(factor))
  const out = newImage(canvasW * f, canvasH * f)
  const crop = placement.crop ?? { x: 0, y: 0, w: img.width, h: img.height }
  const sx = crop.w / placement.width / f
  const sy = crop.h / placement.height / f
  for (let y = 0; y < out.height; y++) {
    const cy = y / f - placement.y
    if (cy < 0 || cy >= placement.height) continue
    const iy0 = crop.y + cy * f * sy
    for (let x = 0; x < out.width; x++) {
      const cx = x / f - placement.x
      if (cx < 0 || cx >= placement.width) continue
      const ix0 = crop.x + cx * f * sx
      // Average the source area this output pixel covers (at least one source pixel).
      const xa = Math.floor(ix0)
      const xb = Math.max(xa + 1, Math.ceil(ix0 + sx))
      const ya = Math.floor(iy0)
      const yb = Math.max(ya + 1, Math.ceil(iy0 + sy))
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let n = 0
      for (let yy = ya; yy < yb; yy++) {
        if (yy < 0 || yy >= img.height) continue
        for (let xx = xa; xx < xb; xx++) {
          if (xx < 0 || xx >= img.width) continue
          const i = (yy * img.width + xx) * 4
          const al = img.data[i + 3]!
          r += img.data[i]! * al
          g += img.data[i + 1]! * al
          b += img.data[i + 2]! * al
          a += al
          n++
        }
      }
      if (!n) continue
      const o = (y * out.width + x) * 4
      if (a) {
        out.data[o] = r / a
        out.data[o + 1] = g / a
        out.data[o + 2] = b / a
      }
      out.data[o + 3] = a / n
    }
  }
  return out
}

// --- the automatic first pass ----------------------------------------------------------------------

export interface AutoPixelizeOptions {
  width: number
  height: number
  /** Palette to use (RGBA); when omitted, `colors` colors are extracted from the reference. */
  palette?: Rgba[]
  ramps?: { colors: number[] }[]
  colors?: number
  /** Remove a flat backdrop first (default true). */
  removeBackground?: boolean
  /** Placement of the reference on the canvas (default: fit, bottom-aligned). */
  placement?: ReferencePlacement
  /**
   * Pixel art drawn big: the size of one art pixel in image pixels, when
   * the automatic guess is wrong; `false` never treats the reference as
   * pixel art (always the downscale).
   */
  pixelSize?: number | false
}

export interface AutoPixelizeResult {
  raster: Raster
  palette: Rgba[]
  placement: ReferencePlacement
  /** Set when the reference was upscaled pixel art and its grid was recovered. */
  grid: PixelGrid | null
  /** The recovered pixel art (when the reference was pixel art drawn big). */
  recovery: PixelArtRecovery | null
  /** Pixels worth a second look, in canvas coordinates (mixed cells, backdrop-colored areas kept). */
  doubtful: DoubtfulPixel[]
  /** The reference after background removal (and grid recovery), for comparisons. */
  source: Rgba8
  notes: string[]
}

export function autoPixelize(img: RgbaImage, options: AutoPixelizeOptions): AutoPixelizeResult {
  const notes: string[] = []
  const recovery = options.pixelSize === false ? null : recoverPixelArt(img, { cell: options.pixelSize || undefined, removeBackground: options.removeBackground !== false })
  if (recovery && recovery.image.width >= 4 && recovery.image.height >= 4) return placeRecovered(recovery, options, notes)
  let source: Rgba8 = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }
  if (options.removeBackground !== false) {
    // Areas in the backdrop color inside the subject (a face in shadow) stay: erasing a hole by
    // hand is quicker than redrawing a lost face.
    const bg = removeBackground(source, { enclosed: 'keep' })
    if (bg.removed) {
      source = bg.image
      notes.push(`Removed a flat background (${bg.removed} px)${bg.kept ? `; kept ${bg.kept} area${bg.kept === 1 ? '' : 's'} of that color inside the subject (erase if they are holes)` : ''}.`)
    }
  }
  const art: Rgba8 = source
  // Crop to content so the subject fills the canvas.
  const box = alphaBounds(art)
  const crop = options.placement ? options.placement.crop : box && (box.w < art.width || box.h < art.height) ? box : null
  const placement = options.placement ?? fitPlacement(art, options.width, options.height, crop)
  const targetW = Math.max(1, Math.round(placement.width))
  const targetH = Math.max(1, Math.round(placement.height))
  const cropped = crop ? cropImage(art, crop) : art
  const palette = options.palette?.length ? options.palette : extractPalette(cropped, options.colors ?? 16)
  const small = imageToPixelArt(cropped, { width: targetW, height: targetH, palette }).raster
  const raster = blank(options.width, options.height)
  stamp(raster, small, Math.round(placement.x), Math.round(placement.y))
  const model = buildPaletteModel(palette, options.ramps)
  removeAntiAliasing(raster, model)
  removeStrays(raster, { model, mode: 'noise' })
  fixJaggies(raster)
  return { raster, palette, placement, grid: null, recovery: null, doubtful: [], source, notes }
}

function blank(width: number, height: number): Raster {
  return { width, height, data: new Uint8Array(width * height) }
}

function stamp(raster: Raster, small: Raster, ox: number, oy: number): void {
  for (let y = 0; y < small.height; y++) {
    for (let x = 0; x < small.width; x++) {
      const tx = x + ox
      const ty = y + oy
      if (tx >= 0 && ty >= 0 && tx < raster.width && ty < raster.height && small.data[y * small.width + x]) raster.data[ty * raster.width + tx] = small.data[y * small.width + x]!
    }
  }
}

/** Recovered pixel art onto the canvas: 1:1 when it fits (no clean-up: the pixels are the artist's), else scaled down. */
function placeRecovered(recovery: PixelArtRecovery, options: AutoPixelizeOptions, notes: string[]): AutoPixelizeResult {
  const art = recovery.image
  const { grid } = recovery
  notes.push(`The reference is pixel art drawn big: ${art.width}x${art.height} pixels of about ${grid.cellW.toFixed(1)}x${grid.cellH.toFixed(1)} image px each (sure: ${Math.round(grid.confidence * 100)}%).`)
  const kept = recovery.background.kept
  if (recovery.background.removed) notes.push(`Removed its flat background${kept.length ? `; kept ${kept.length} area${kept.length === 1 ? '' : 's'} of the backdrop color inside the subject (erase any that are holes): ${kept.slice(0, 6).map((k) => `x ${k.rect.x}-${k.rect.x + k.rect.w - 1}, y ${k.rect.y}-${k.rect.y + k.rect.h - 1} (${k.pixels} px)`).join('; ')}` : ''}.`)
  const fits = art.width <= options.width && art.height <= options.height
  const placement: ReferencePlacement = options.placement
    ? { ...options.placement, crop: null }
    : fits
      ? { crop: null, x: Math.floor((options.width - art.width) / 2), y: options.height - art.height, width: art.width, height: art.height }
      : fitPlacement(art, options.width, options.height, null)
  const targetW = Math.max(1, Math.round(placement.width))
  const targetH = Math.max(1, Math.round(placement.height))
  const palette = options.palette?.length ? options.palette : extractPalette(art, options.colors ?? Math.min(64, Math.max(16, recovery.colors)))
  const oneToOne = Math.abs(art.width - targetW) <= 1 && Math.abs(art.height - targetH) <= 1
  const raster = blank(options.width, options.height)
  const ox = Math.round(placement.x)
  const oy = Math.round(placement.y)
  let doubtful: DoubtfulPixel[] = []
  if (oneToOne) {
    stamp(raster, snapToPalette(art, palette), ox, oy)
    notes.push('Kept the recovered pixels 1:1.')
    doubtful = recovery.doubtful.map((d) => ({ ...d, x: d.x + ox, y: d.y + oy })).filter((d) => d.x >= 0 && d.y >= 0 && d.x < options.width && d.y < options.height)
  } else {
    stamp(raster, imageToPixelArt(art, { width: targetW, height: targetH, palette }).raster, ox, oy)
    notes.push(`The canvas is smaller than the sprite (${art.width}x${art.height}), so it was scaled down to ${targetW}x${targetH}; resize the canvas to keep every pixel.`)
    const model = buildPaletteModel(palette, options.ramps)
    removeAntiAliasing(raster, model)
    removeStrays(raster, { model, mode: 'noise' })
  }
  // Placement in terms of the original image (the stored reference is the original file).
  return { raster, palette, placement: { ...placement, crop: recovery.sourceRect }, grid, recovery, doubtful, source: art, notes }
}

export function alphaBounds(img: RgbaImage): Rect | null {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (img.data[(y * img.width + x) * 4 + 3]! < 128) continue
    x0 = Math.min(x0, x)
    y0 = Math.min(y0, y)
    x1 = Math.max(x1, x)
    y1 = Math.max(y1, y)
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

export function cropImage(img: RgbaImage, rect: Rect): Rgba8 {
  const out = newImage(rect.w, rect.h)
  for (let y = 0; y < rect.h; y++) for (let x = 0; x < rect.w; x++) {
    const sx = rect.x + x
    const sy = rect.y + y
    if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue
    const s = (sy * img.width + sx) * 4
    const o = (y * rect.w + x) * 4
    for (let c = 0; c < 4; c++) out.data[o + c] = img.data[s + c]!
  }
  return out
}

// --- comparing -------------------------------------------------------------------------------------

export interface DiffRegion {
  /** Rank, 1 = worst. */
  rank: number
  rect: Rect
  kind: 'missing-shape' | 'extra-shape' | 'too-dark' | 'too-light' | 'wrong-color' | 'missing-detail' | 'extra-detail'
  /** 0..1 share of the error budget this region carries. */
  weight: number
  message: string
}

export interface ReferenceComparison {
  /** 0..100: overall match (90+ is a faithful sprite; below 60 the subject reads differently). */
  score: number
  silhouette: number
  tone: number
  detail: number
  regions: DiffRegion[]
  /** Per canvas pixel error 0..1 (for heat maps). */
  errorMap: Float32Array
  /** What the score could reach at this size with a perfect drawing (detail finer than a canvas pixel is lost). */
  ceiling: number
  /** A canvas size that would hold the reference's detail better, when this one loses a lot. */
  suggestedSize: [number, number] | null
}

const LAB_CACHE = new Map<number, Lab>()
function lab(r: number, g: number, b: number): Lab {
  const key = (r << 16) | (g << 8) | b
  let v = LAB_CACHE.get(key)
  if (!v) {
    v = rgbToOklab(r, g, b)
    if (LAB_CACHE.size > 200_000) LAB_CACHE.clear()
    LAB_CACHE.set(key, v)
  }
  return v
}

/** 3x3 box blur of OKLab values with alpha weighting (the "tone" a pixel cluster reads as). */
function toneField(img: RgbaImage, ignore?: Uint8Array): { L: Float32Array; A: Float32Array; B: Float32Array; alpha: Float32Array } {
  const { width: w, height: h, data } = img
  const L = new Float32Array(w * h)
  const A = new Float32Array(w * h)
  const B = new Float32Array(w * h)
  const alpha = new Float32Array(w * h)
  const raw: (Lab | null)[] = []
  for (let i = 0; i < w * h; i++) raw.push(data[i * 4 + 3]! >= 128 && !ignore?.[i] ? lab(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!) : null)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let l = 0
    let a = 0
    let b = 0
    let n = 0
    let wsum = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx
      const yy = y + dy
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
      const wt = dx === 0 && dy === 0 ? 2 : 1
      wsum += wt
      const v = raw[yy * w + xx]
      if (!v) continue
      l += v[0] * wt
      a += v[1] * wt
      b += v[2] * wt
      n += wt
    }
    const i = y * w + x
    alpha[i] = n / wsum
    if (n) {
      L[i] = l / n
      A[i] = a / n
      B[i] = b / n
    }
  }
  return { L, A, B, alpha }
}

function edges(L: Float32Array, alpha: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h)
  const at = (x: number, y: number) => {
    const xx = Math.max(0, Math.min(w - 1, x))
    const yy = Math.max(0, Math.min(h - 1, y))
    const i = yy * w + xx
    return alpha[i]! > 0.5 ? L[i]! : 0
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const gx = at(x + 1, y) - at(x - 1, y)
    const gy = at(x, y + 1) - at(x, y - 1)
    out[y * w + x] = Math.hypot(gx, gy)
  }
  return out
}

function dilateMax(v: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx
      const yy = y + dy
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) m = Math.max(m, v[yy * w + xx]!)
    }
    out[y * w + x] = m
  }
  return out
}

/**
 * Compares the drawing (RGBA at canvas size) with the reference mapped to
 * canvas resolution (`referenceToCanvas(..., 1)`). Optional `palette`
 * makes color differences that the palette cannot avoid free.
 */
export function compareToReference(art: RgbaImage, ref: RgbaImage, options: { palette?: Rgba[]; ramps?: readonly { colors: readonly number[] }[]; regionCount?: number } = {}): ReferenceComparison {
  const w = art.width
  const h = art.height
  if (ref.width !== w || ref.height !== h) throw new Error('Reference and art must be the same size (map the reference to the canvas first).')
  const tr = toneField(ref)
  // Silhouette: hard alpha, tolerant of 1 px (a pixel of outline around the shape is normal).
  const artA = new Uint8Array(w * h)
  const refA = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) {
    artA[i] = art.data[i * 4 + 3]! >= 128 ? 1 : 0
    refA[i] = ref.data[i * 4 + 3]! >= 110 ? 1 : 0
  }
  const near = (m: Uint8Array, x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (Math.abs(dx) + Math.abs(dy) > 1) continue
      const xx = x + dx
      const yy = y + dy
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && m[yy * w + xx]) return true
    }
    return false
  }
  const missing = new Float32Array(w * h)
  const extra = new Float32Array(w * h)
  let union = 0
  let inter = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    if (artA[i] || refA[i]) union++
    if (artA[i] && refA[i]) inter++
    if (refA[i] && !artA[i] && !near(artA, x, y)) missing[i] = 1
    else if (refA[i] && !artA[i]) missing[i] = 0.35
    if (artA[i] && !refA[i] && !near(refA, x, y)) extra[i] = 1
    else if (artA[i] && !refA[i]) extra[i] = 0.15
  }
  const iou = union ? inter / union : 1
  // Pixel art outlines its shapes; references rarely do. Dark pixels on the drawing's rim are
  // its outline: they are not judged as tone, and edges along the silhouette are left to the
  // silhouette measure.
  const rim = new Uint8Array(w * h)
  const outlinePx = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    const edgeOf = (m: Uint8Array) => m[i] && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
      const xx = x + dx!
      const yy = y + dy!
      return xx < 0 || yy < 0 || xx >= w || yy >= h || !m[yy * w + xx]
    })
    if (edgeOf(artA) || edgeOf(refA)) rim[i] = 1
    if (edgeOf(artA)) {
      const o = i * 4
      if (lab(art.data[o]!, art.data[o + 1]!, art.data[o + 2]!)[0] < 0.42) outlinePx[i] = 1
    }
  }
  const nearRim = dilateMax(Float32Array.from(rim), w, h)
  const ta = toneField(art, outlinePx)
  // Shading is pixel-art craft: a pixel of the same material (ramp) as the reference's tone,
  // one step lighter or darker, is not an error.
  const model = options.palette?.length ? buildPaletteModel(options.palette, options.ramps) : null
  const palLabs = (options.palette ?? []).map((c) => lab(c[0], c[1], c[2]))
  const nearestIndex = (l: Lab) => {
    let best = 0
    let bestD = Infinity
    palLabs.forEach((q, k) => {
      const d = (q[0] - l[0]) ** 2 + (q[1] - l[1]) ** 2 + (q[2] - l[2]) ** 2
      if (d < bestD) {
        bestD = d
        best = k + 1
      }
    })
    return best
  }
  for (let i = 0; i < w * h; i++) if (outlinePx[i] && extra[i]! < 1) extra[i] = 0
  // Palette floor: how far each reference tone is from the nearest palette color (unavoidable).
  const palLab = (options.palette ?? []).map((c) => lab(c[0], c[1], c[2]))
  const tone = new Float32Array(w * h)
  const dl = new Float32Array(w * h)
  let toneSum = 0
  let toneN = 0
  for (let i = 0; i < w * h; i++) {
    if (!(ta.alpha[i]! > 0.5 && tr.alpha[i]! > 0.5) || outlinePx[i]) continue
    const d = Math.hypot(ta.L[i]! - tr.L[i]!, (ta.A[i]! - tr.A[i]!) * 1.2, (ta.B[i]! - tr.B[i]!) * 1.2)
    let floor = 0
    if (palLab.length) {
      floor = Infinity
      for (const p of palLab) floor = Math.min(floor, Math.hypot(p[0] - tr.L[i]!, p[1] - tr.A[i]!, p[2] - tr.B[i]!))
      floor *= 0.6
    }
    // Pixel art simplifies: differences under ~0.05 are expected.
    let slack = 0
    if (model) {
      const o = i * 4
      const va = nearestIndex(lab(art.data[o]!, art.data[o + 1]!, art.data[o + 2]!))
      const vr = nearestIndex([tr.L[i]!, tr.A[i]!, tr.B[i]!])
      if (va && vr && model.rampOf[va] === model.rampOf[vr] && model.rampOf[va]! >= 0 && Math.abs(model.posOf[va]! - model.posOf[vr]!) <= 1) {
        slack = Math.abs(model.light[va]! - model.light[vr]!) + 0.02
      }
    }
    const e = Math.max(0, d - floor - 0.03 - slack)
    tone[i] = Math.min(1, e / 0.2)
    dl[i] = ta.L[i]! - tr.L[i]!
    toneSum += tone[i]!
    toneN++
  }
  const toneScore = toneN ? 1 - toneSum / toneN : 1
  // Detail: strong reference edges the art lacks (within 1 px), and art edges where the reference is smooth.
  const ea = edges(ta.L, ta.alpha, w, h)
  const er = edges(tr.L, tr.alpha, w, h)
  const eaD = dilateMax(ea, w, h)
  const erD = dilateMax(er, w, h)
  const missDetail = new Float32Array(w * h)
  const extraDetail = new Float32Array(w * h)
  let detailSum = 0
  let detailN = 0
  for (let i = 0; i < w * h; i++) {
    if (!(tr.alpha[i]! > 0.5 || ta.alpha[i]! > 0.5) || nearRim[i]) continue
    const md = Math.max(0, er[i]! - eaD[i]! - 0.04)
    const xd = Math.max(0, ea[i]! - erD[i]! - 0.12)
    missDetail[i] = Math.min(1, md / 0.3)
    extraDetail[i] = Math.min(1, xd / 0.4) * 0.6
    detailSum += missDetail[i]! + extraDetail[i]!
    detailN++
  }
  const detailScore = detailN ? Math.max(0, 1 - (detailSum / detailN) * 1.6) : 1
  // Silhouette counts most (it is what reads first), then tone, then detail; squared so the
  // last points are hard to get, as they are for a person matching a reference.
  const score = Math.round((iou ** 2 * 0.4 + toneScore ** 2 * 0.35 + detailScore ** 2 * 0.25) * 1000) / 10
  const errorMap = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) errorMap[i] = Math.min(1, missing[i]! + extra[i]! + tone[i]! + missDetail[i]! + extraDetail[i]!)

  // Regions: cells of about 1/8 of the canvas, grouped while their dominant problem agrees.
  const cell = Math.max(2, Math.round(Math.max(w, h) / 10))
  const cw = Math.ceil(w / cell)
  const ch = Math.ceil(h / cell)
  type CellErr = { kind: DiffRegion['kind']; mass: number; dark: number; n: number; px: number }
  const cells: (CellErr | null)[] = []
  let total = 0
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    const sums: Record<DiffRegion['kind'], number> = { 'missing-shape': 0, 'extra-shape': 0, 'too-dark': 0, 'too-light': 0, 'wrong-color': 0, 'missing-detail': 0, 'extra-detail': 0 }
    let dark = 0
    let n = 0
    for (let y = cy * cell; y < Math.min(h, (cy + 1) * cell); y++) for (let x = cx * cell; x < Math.min(w, (cx + 1) * cell); x++) {
      const i = y * w + x
      sums['missing-shape'] += missing[i]! * 1.2
      sums['extra-shape'] += extra[i]!
      if (tone[i]! > 0) {
        const lightPart = Math.abs(dl[i]!) / 0.25
        if (lightPart > tone[i]! * 0.6) sums[dl[i]! < 0 ? 'too-dark' : 'too-light'] += tone[i]!
        else sums['wrong-color'] += tone[i]!
        dark += dl[i]!
        n++
      }
      sums['missing-detail'] += missDetail[i]!
      sums['extra-detail'] += extraDetail[i]!
    }
    const [kind, mass] = (Object.entries(sums) as [DiffRegion['kind'], number][]).sort((a, b) => b[1] - a[1])[0]!
    total += Object.values(sums).reduce((s, v) => s + v, 0)
    cells.push(mass > 0.6 ? { kind, mass, dark, n, px: 0 } : null)
  }
  const seen = new Uint8Array(cells.length)
  const groups: { kind: DiffRegion['kind']; mass: number; x0: number; y0: number; x1: number; y1: number; dark: number; n: number }[] = []
  for (let k = 0; k < cells.length; k++) {
    const c = cells[k]
    if (!c || seen[k]) continue
    const g = { kind: c.kind, mass: 0, x0: Infinity, y0: Infinity, x1: -1, y1: -1, dark: 0, n: 0 }
    const stack = [k]
    seen[k] = 1
    while (stack.length) {
      const j = stack.pop()!
      const cj = cells[j]!
      g.mass += cj.mass
      g.dark += cj.dark
      g.n += cj.n
      const cx = j % cw
      const cy = (j - cx) / cw
      g.x0 = Math.min(g.x0, cx)
      g.y0 = Math.min(g.y0, cy)
      g.x1 = Math.max(g.x1, cx)
      g.y1 = Math.max(g.y1, cy)
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = cx + dx
        const ny = cy + dy
        if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue
        const q = ny * cw + nx
        if (seen[q] || !cells[q] || cells[q]!.kind !== c.kind) continue
        seen[q] = 1
        stack.push(q)
      }
    }
    groups.push(g)
  }
  groups.sort((a, b) => b.mass - a.mass)
  const regions: DiffRegion[] = groups.slice(0, options.regionCount ?? 6).map((g, i) => {
    const rect = { x: g.x0 * cell, y: g.y0 * cell, w: Math.min(w, (g.x1 + 1) * cell) - g.x0 * cell, h: Math.min(h, (g.y1 + 1) * cell) - g.y0 * cell }
    const where = `x ${rect.x}-${rect.x + rect.w - 1}, y ${rect.y}-${rect.y + rect.h - 1}`
    const avgDl = g.n ? g.dark / g.n : 0
    const messages: Record<DiffRegion['kind'], string> = {
      'missing-shape': `The reference has shape at ${where} where the drawing is empty (about ${Math.round(g.mass / 1.2)} px). Extend the silhouette there.`,
      'extra-shape': `The drawing has pixels at ${where} where the reference is empty (about ${Math.round(g.mass)} px). Trim the silhouette.`,
      'too-dark': `Too dark at ${where} (lightness ${avgDl.toFixed(2)} below the reference). Use a lighter step of that ramp or add a highlight.`,
      'too-light': `Too light at ${where} (+${avgDl.toFixed(2)} lightness). Use a darker step or add shadow.`,
      'wrong-color': `Different hue or saturation at ${where}. Check which palette color the reference area reads as and use that ramp.`,
      'missing-detail': `The reference has a visible edge or feature at ${where} the drawing lacks (a line, a fold, an eye...). Add it with a contrasting step, 1 px wide.`,
      'extra-detail': `The drawing has edges at ${where} where the reference is smooth (noise, extra lines). Simplify.`,
    }
    return { rank: i + 1, rect, kind: g.kind, weight: total ? Math.round((g.mass / total) * 100) / 100 : 0, message: messages[g.kind] }
  })
  return { score, silhouette: Math.round(iou * 100), tone: Math.round(toneScore * 100), detail: Math.round(detailScore * 100), regions, errorMap, ceiling: 100, suggestedSize: null }
}

/**
 * What a drawing can score at this canvas size: the reference itself,
 * reduced to canvas pixels and snapped to the palette, compared like a
 * drawing. Also tries a 1.5x canvas and suggests it when that holds clearly
 * more of the reference. `lostShare` is how much of the score the size costs.
 */
export function detailCeiling(img: RgbaImage, placement: ReferencePlacement, canvasW: number, canvasH: number, palette?: Rgba[]): { ceiling: number; suggestedSize: [number, number] | null; lostShare: number } {
  const at = (w: number, h: number, pl: ReferencePlacement) => {
    const ref = referenceToCanvas(img, pl, w, h, 1)
    const pal = palette?.length ? palette : extractPalette(ref, 24)
    const best = indexedToRgba(snapToPalette(ref, pal), pal)
    return compareToReference(best, ref, { palette: pal }).score
  }
  const ceiling = at(canvasW, canvasH, placement)
  let suggested: [number, number] | null = null
  if (ceiling < 88) {
    const f = 1.5
    const big = at(Math.round(canvasW * f), Math.round(canvasH * f), { ...placement, x: placement.x * f, y: placement.y * f, width: placement.width * f, height: placement.height * f })
    if (big > ceiling + 4) suggested = [Math.round(canvasW * f), Math.round(canvasH * f)]
  }
  return { ceiling, suggestedSize: suggested, lostShare: Math.max(0, (100 - ceiling) / 100) }
}

/** RGBA of an indexed drawing (helper for comparisons of rasters). */
export function rasterRgba(r: Raster, palette: Rgba[]): Rgba8 {
  return indexedToRgba(r, palette)
}
