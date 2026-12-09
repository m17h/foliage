/**
 * Document operations: the JSON command set that the live store, the future
 * Pixel Studio screen and the agent tools all go through.
 *
 * `applyPixelOps(doc, ops)` is pure: it returns a new document that shares
 * every untouched cel with the old one (cheap undo history), a summary per
 * operation, and exactly which cels changed and where (for canvases that
 * redraw only dirty rectangles). It validates everything and throws a
 * readable error without changing anything when an operation is wrong.
 *
 * Three families, all in one union:
 * - draw: pixels, line, polyline, rect, ellipse, circle, polygon, fill,
 *   replace, grid (text rows), erase, copy/move, flip, rotate (90° steps or
 *   any angle with RotSprite), scale, shift (with wrap), dither.
 * - fix: outline, shade, removeStrays, fixJaggies, removeAntiAliasing, remap.
 * - structure: layers, frames, animations, palette and ramps, canvas size,
 *   pivot, light, export settings, notes, reference image.
 */
import { makeRamp, parseHex, toHex, isHexColor, type Rgba } from './color'
import {
  BLEND_MODES,
  GRID_KEEP,
  GRID_TRANSPARENT,
  PIXEL_LIMITS,
  assignKeys,
  newId,
  rampCycle,
  validatePixelDoc,
  type BlendMode,
  type PixelDoc,
  type PixelLayer,
  type Ramp,
  type RampCycle,
} from './format'
import { outline, shade, removeStrays, fixJaggies, removeAntiAliasing, type OutlineColor } from './effects'
import { buildPaletteModel } from './palette-model'
import { ensureRampsFor, polishRampsNeeded, polishRaster, tuneRampColors } from './polish'
import { cleanupRaster } from './craft'
import { builtinPalette, missingRampMessage } from './palettes'
import { didYouMean } from '../nearest'
import {
  Pen,
  clearRect,
  clipRect,
  createRaster,
  ditherRect,
  drawCircle,
  drawEllipse,
  drawLine,
  drawPolygon,
  drawPolyline,
  drawRect,
  extract,
  flipRaster,
  floodFill,
  maskFromColors,
  maskFromRect,
  paste,
  replaceColor,
  rotateRaster90,
  shiftRaster,
  type DitherPattern,
  type Point,
  type Raster,
  type Rect,
} from './raster'
import { applyGrid, parseGrid } from './textgrid'
import { rotateArt, scaleArt } from './transform'
import { colorDistance } from './color'

export type ColorRef = number | string
export type FrameSel = number | number[] | 'all' | { from: number; to: number } | string

export interface PaintOptions {
  /** Brush size for strokes (default 1). */
  size?: number
  shape?: 'square' | 'round'
  /** Mirror across the canvas center: "x" (left/right), "y" (up/down) or "xy". */
  mirror?: 'x' | 'y' | 'xy'
  /** Only paint over drawn pixels. */
  lockAlpha?: boolean
  /** Only paint into empty pixels. */
  behind?: boolean
  /** Limit to a rectangle and/or to pixels currently of these colors. */
  within?: { rect?: Rect; colors?: ColorRef[] }
}

export type DrawOp =
  | ({ op: 'pixels'; points: Point[]; color: ColorRef } & PaintOptions)
  | ({ op: 'line'; from: Point; to: Point; color: ColorRef; perfect?: boolean } & PaintOptions)
  | ({ op: 'polyline'; points: Point[]; color: ColorRef; closed?: boolean } & PaintOptions)
  | ({ op: 'rect'; x: number; y: number; w: number; h: number; color: ColorRef; fill?: boolean } & PaintOptions)
  | ({ op: 'ellipse'; x: number; y: number; w: number; h: number; color: ColorRef; fill?: boolean } & PaintOptions)
  | ({ op: 'circle'; cx: number; cy: number; r: number; color: ColorRef; fill?: boolean } & PaintOptions)
  | ({ op: 'polygon'; points: Point[]; color: ColorRef; fill?: boolean } & PaintOptions)
  | ({ op: 'fill'; x: number; y: number; color: ColorRef; diagonal?: boolean; global?: boolean } & PaintOptions)
  | ({ op: 'replace'; from: ColorRef; to: ColorRef } & PaintOptions)
  | ({ op: 'grid'; x?: number; y?: number; rows: string[] } & PaintOptions)
  | { op: 'erase'; rect?: Rect; colors?: ColorRef[] }
  | { op: 'copy' | 'move'; rect: Rect; to: Point; fromFrame?: number; fromLayer?: string; flip?: 'x' | 'y' }
  | { op: 'flip'; axis: 'x' | 'y'; rect?: Rect }
  | { op: 'rotate'; turns?: number; angle?: number; rect?: Rect; method?: 'rotsprite' | 'nearest' }
  | { op: 'scale'; factor: number | [number, number]; rect?: Rect; anchor?: 'center' | 'bottom' | 'topleft' }
  | { op: 'shift'; dx: number; dy: number; wrap?: boolean }
  | ({ op: 'dither'; rect: Rect; colors: [ColorRef, ColorRef]; pattern?: DitherPattern; amount: number | [number, number]; direction?: 'x' | 'y' } & PaintOptions)

export type FixOp =
  | { op: 'outline'; color?: ColorRef | 'auto' | 'selective'; where?: 'outside' | 'inside'; corners?: boolean; within?: { rect?: Rect } }
  | { op: 'shade'; light?: [number, number]; strength?: number; by?: 'parts' | 'whole'; bevel?: number; dither?: boolean; highlights?: boolean; shadows?: boolean; skip?: ColorRef[]; within?: { rect?: Rect; colors?: ColorRef[] } }
  | { op: 'removeStrays'; mode?: 'noise' | 'all'; keep?: ColorRef[] }
  | { op: 'fixJaggies'; colors?: ColorRef[] }
  | { op: 'removeAntiAliasing' }
  | { op: 'remap'; map: Record<string, ColorRef> }
  | { op: 'polish'; light?: [number, number]; outline?: 'auto' | 'selective' | 'dark' | 'keep' | 'none'; strength?: number; highlights?: boolean; reflected?: boolean; occlusion?: boolean; flatten?: boolean; minCluster?: number; keep?: ColorRef[]; ramps?: boolean }
  | { op: 'cleanup'; keep?: ColorRef[] }

export type StructureOp =
  | { op: 'addLayer'; name: string; above?: string; tags?: string[]; copyOf?: string; opacity?: number; blend?: BlendMode }
  | { op: 'updateLayer'; layer: string; name?: string; visible?: boolean; opacity?: number; blend?: BlendMode; locked?: boolean; tags?: string[] }
  | { op: 'removeLayer'; layer: string }
  | { op: 'moveLayer'; layer: string; index: number }
  | { op: 'mergeDown'; layer: string }
  | { op: 'addFrames'; count?: number; at?: number; copyOf?: number; duration?: number }
  | { op: 'removeFrames'; frames: FrameSel }
  | { op: 'moveFrame'; from: number; to: number }
  | { op: 'setDuration'; frames: FrameSel; duration: number }
  | { op: 'setAnimation'; name: string; from: number; to: number; loop?: boolean; direction?: 'forward' | 'pingpong' }
  | { op: 'removeAnimation'; name: string }
  | { op: 'addColor'; name: string; color: string; key?: string }
  | { op: 'setColor'; color: ColorRef; value?: string; name?: string; key?: string }
  | { op: 'removeColor'; color: ColorRef; replaceWith?: ColorRef }
  | { op: 'moveColor'; color: ColorRef; index: number }
  | { op: 'setRamp'; name: string; colors: ColorRef[] }
  | { op: 'cycleRamp'; name: string; cycle: Partial<RampCycle> | null }
  | { op: 'removeRamp'; name: string }
  | { op: 'addRamp'; name: string; base: string; steps?: number; at?: number; hueShift?: number }
  | { op: 'setPalette'; palette: string | { name: string; color: string; key?: string }[]; ramps?: { name: string; colors: number[] }[]; remap?: 'nearest' | 'index' }
  | { op: 'resize'; width: number; height: number; anchor?: 'center' | 'bottom' | 'top' | 'left' | 'right' | 'topleft' | 'bottomleft' }
  | { op: 'setPivot'; pivot: [number, number] }
  | { op: 'setLight'; light: [number, number] }
  | { op: 'setExport'; pixelsPerUnit?: number; normalMap?: boolean; columns?: number; enabled?: boolean; normal?: { bevel?: number; detail?: number; strength?: number }; image?: string; sheet?: string; imageOnly?: boolean }
  | { op: 'setNotes'; notes: string }
  | { op: 'addReference'; image: string; x?: number; y?: number; width?: number; height?: number; crop?: Rect | null; opacity?: number; frame?: number | null }
  | { op: 'updateReference'; id: string; x?: number; y?: number; width?: number; height?: number; crop?: Rect | null; opacity?: number; visible?: boolean; frame?: number | null }
  | { op: 'removeReference'; id: string }
  | { op: 'tuneRamp'; name: string; hueShift?: number; even?: boolean }

export type PixelOp = DrawOp | FixOp | StructureOp

export const DRAW_OPS = ['pixels', 'line', 'polyline', 'rect', 'ellipse', 'circle', 'polygon', 'fill', 'replace', 'grid', 'erase', 'copy', 'move', 'flip', 'rotate', 'scale', 'shift', 'dither'] as const
export const FIX_OPS = ['outline', 'shade', 'removeStrays', 'fixJaggies', 'removeAntiAliasing', 'remap', 'polish', 'cleanup'] as const
export const STRUCTURE_OPS = ['addLayer', 'updateLayer', 'removeLayer', 'moveLayer', 'mergeDown', 'addFrames', 'removeFrames', 'moveFrame', 'setDuration', 'setAnimation', 'removeAnimation', 'addColor', 'setColor', 'removeColor', 'moveColor', 'setRamp', 'cycleRamp', 'removeRamp', 'addRamp', 'setPalette', 'resize', 'setPivot', 'setLight', 'setExport', 'setNotes', 'addReference', 'updateReference', 'removeReference', 'tuneRamp'] as const

/** Where draw and fix operations apply. */
export interface OpTarget {
  /** Layer id or name (default: the first layer that is not locked). */
  layer?: string
  /** Frames (default 0). */
  frames?: FrameSel
}

/** A changed cel and the rectangle of pixels that differ. */
export interface CelChange {
  layer: string
  frame: number
  rect: Rect
}

export interface OpsResult {
  doc: PixelDoc
  /** One line per operation that changed something. */
  summary: string[]
  /** Cels whose pixels changed (dirty rectangles). */
  cels: CelChange[]
  /** Layers, frames, palette, size or settings changed. */
  structure: boolean
  /** Pixels changed in total. */
  pixels: number
}

// --- references -------------------------------------------------------------------------------

export function paletteLegendShort(doc: PixelDoc): string {
  return doc.palette.map((p, i) => `${i + 1} ${p.name} "${p.key}"`).join(', ')
}

/** A palette value (0 = transparent) from an index, name, grid key or exact hex. */
export function resolveColor(doc: PixelDoc, ref: ColorRef): number {
  if (typeof ref === 'number') {
    if (Number.isInteger(ref) && ref >= 0 && ref <= doc.palette.length) return ref
    throw new Error(`Color ${ref} is not in the palette (1..${doc.palette.length}, 0 = transparent).`)
  }
  const text = ref.trim()
  if (text === GRID_TRANSPARENT || text.toLowerCase() === 'transparent' || text === '0') return 0
  if (/^\d+$/.test(text)) return resolveColor(doc, Number(text))
  const exact = doc.palette.findIndex((p) => p.name === text)
  if (exact >= 0) return exact + 1
  const lower = doc.palette.findIndex((p) => p.name.toLowerCase() === text.toLowerCase())
  if (lower >= 0) return lower + 1
  if ([...text].length === 1 && text !== GRID_KEEP) {
    const key = doc.palette.findIndex((p) => p.key === text)
    if (key >= 0) return key + 1
  }
  if (isHexColor(text)) {
    const c = parseHex(text)
    const hit = doc.palette.findIndex((p) => p.color.every((v, i) => v === c[i]))
    if (hit >= 0) return hit + 1
    throw new Error(`${text} is not in the palette. Add it first (addColor) or use a palette color: ${paletteLegendShort(doc)}.`)
  }
  throw new Error(`Unknown color "${ref}". Palette: ${paletteLegendShort(doc)}; 0 or "transparent" erases.`)
}

export function resolveLayer(doc: PixelDoc, ref: string | undefined): PixelLayer {
  if (ref === undefined) {
    const layer = doc.layers.find((l) => !l.locked) ?? doc.layers[0]!
    return layer
  }
  const text = ref.trim()
  const found = doc.layers.find((l) => l.id === text) ?? doc.layers.find((l) => l.name === text) ??
    doc.layers.find((l) => l.name.toLowerCase() === text.toLowerCase())
  if (!found) throw new Error(`There is no layer "${ref}". Layers: ${doc.layers.map((l) => `${l.id} "${l.name}"`).join(', ')}.`)
  return found
}

export function resolveFrames(doc: PixelDoc, sel: FrameSel | undefined, fallback: number[] = [0]): number[] {
  const n = doc.frames.length
  const check = (f: number) => {
    if (!Number.isInteger(f) || f < 0 || f >= n) throw new Error(`Frame ${f} does not exist (frames 0..${n - 1}).`)
    return f
  }
  if (sel === undefined) return fallback
  if (sel === 'all') return doc.frames.map((_, i) => i)
  if (typeof sel === 'number') return [check(sel)]
  if (Array.isArray(sel)) return [...new Set(sel.map(check))]
  if (typeof sel === 'string') {
    if (/^\d+$/.test(sel)) return [check(Number(sel))]
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(sel)
    if (range) return resolveFrames(doc, { from: Number(range[1]), to: Number(range[2]) })
    const anim = doc.animations.find((a) => a.name === sel) ?? doc.animations.find((a) => a.name.toLowerCase() === sel.toLowerCase())
    if (!anim) throw new Error(`Unknown frames "${sel}". Use a frame number, "all", "2-5", {from,to} or an animation name (${doc.animations.map((a) => a.name).join(', ') || 'none yet'}).`)
    return Array.from({ length: anim.to - anim.from + 1 }, (_, i) => anim.from + i)
  }
  const from = check(Math.min(sel.from, sel.to))
  const to = check(Math.max(sel.from, sel.to))
  return Array.from({ length: to - from + 1 }, (_, i) => from + i)
}

// --- applying ----------------------------------------------------------------------------------

interface Work {
  doc: PixelDoc
  /** Cels cloned during this call (layer \0 frame -> working copy). */
  touched: Map<string, { layer: string; frame: number; before: Uint8Array | null; data: Uint8Array }>
  structure: boolean
  summary: string[]
}

function celFor(work: Work, layerId: string, frame: number): Raster {
  const key = `${layerId}\u0000${frame}`
  let entry = work.touched.get(key)
  if (!entry) {
    const before = work.doc.cels[layerId]?.[frame] ?? null
    entry = { layer: layerId, frame, before, data: before ? before.slice() : new Uint8Array(work.doc.width * work.doc.height) }
    work.touched.set(key, entry)
  }
  return { width: work.doc.width, height: work.doc.height, data: entry.data }
}

/** Writes working copies back into the document. */
function commitCels(work: Work): CelChange[] {
  const changes: CelChange[] = []
  const cels = { ...work.doc.cels }
  const w = work.doc.width
  for (const entry of work.touched.values()) {
    const list = cels[entry.layer]
    if (!list || entry.frame >= list.length) continue
    // Dirty rectangle: pixels that differ from before.
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -1
    let y1 = -1
    let any = false
    for (let i = 0; i < entry.data.length; i++) {
      const before = entry.before ? entry.before[i]! : 0
      if (entry.data[i] === before) continue
      any = true
      const x = i % w
      const y = (i - x) / w
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
    if (!any) continue
    const copy = list === work.doc.cels[entry.layer] ? list.slice() : list
    let empty = true
    for (let i = 0; i < entry.data.length; i++) if (entry.data[i]) {
      empty = false
      break
    }
    copy[entry.frame] = empty ? null : entry.data
    cels[entry.layer] = copy
    changes.push({ layer: entry.layer, frame: entry.frame, rect: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } })
  }
  work.doc = { ...work.doc, cels }
  work.touched.clear()
  return changes
}

function penOptions(doc: PixelDoc, raster: Raster, color: number, o: PaintOptions) {
  let mask: Uint8Array | null = null
  if (o.within?.rect) mask = maskFromRect(doc.width, doc.height, o.within.rect)
  if (o.within?.colors?.length) {
    const byColor = maskFromColors(raster, o.within.colors.map((c) => resolveColor(doc, c)))
    mask = mask ? mask.map((v, i) => (v && byColor[i] ? 1 : 0)) : byColor
  }
  return {
    color,
    size: o.size,
    shape: o.shape,
    mirrorX: o.mirror === 'x' || o.mirror === 'xy' ? doc.width / 2 : null,
    mirrorY: o.mirror === 'y' || o.mirror === 'xy' ? doc.height / 2 : null,
    mask,
    lockAlpha: o.lockAlpha,
    behind: o.behind,
  }
}

const finitePoint = (p: Point) => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v))

/** Applies one draw or fix operation to one cel. Returns pixels changed. */
function drawOnCel(work: Work, layer: PixelLayer, frame: number, op: DrawOp | FixOp): number {
  const doc = work.doc
  const r = celFor(work, layer.id, frame)
  const pen = (color: ColorRef, o: PaintOptions) => new Pen(r, penOptions(doc, r, resolveColor(doc, color), o))
  const model = () => buildPaletteModel(doc.palette.map((p) => p.color), doc.ramps)
  const fullRect: Rect = { x: 0, y: 0, w: doc.width, h: doc.height }
  switch (op.op) {
    case 'pixels': {
      const p = pen(op.color, op)
      for (const pt of op.points) {
        if (!finitePoint(pt)) throw new Error('Points are [x, y] pairs of numbers.')
        p.dab(Math.round(pt[0]), Math.round(pt[1]))
      }
      return p.changed
    }
    case 'line': {
      const p = pen(op.color, op)
      drawLine(p, op.from[0], op.from[1], op.to[0], op.to[1], op.perfect !== false)
      return p.changed
    }
    case 'polyline': {
      const p = pen(op.color, op)
      drawPolyline(p, op.points, op.closed ?? false)
      return p.changed
    }
    case 'rect': {
      const p = pen(op.color, op)
      drawRect(p, op.x, op.y, op.w, op.h, op.fill !== false)
      return p.changed
    }
    case 'ellipse': {
      const p = pen(op.color, op)
      drawEllipse(p, op.x, op.y, op.w, op.h, op.fill !== false)
      return p.changed
    }
    case 'circle': {
      const p = pen(op.color, op)
      drawCircle(p, op.cx, op.cy, op.r, op.fill !== false)
      return p.changed
    }
    case 'polygon': {
      const p = pen(op.color, op)
      drawPolygon(p, op.points, op.fill !== false)
      return p.changed
    }
    case 'fill': {
      const p = pen(op.color, op)
      if (op.global) {
        const x = Math.round(op.x)
        const y = Math.round(op.y)
        if (x < 0 || y < 0 || x >= doc.width || y >= doc.height) throw new Error(`Fill point (${op.x}, ${op.y}) is outside the ${doc.width}x${doc.height} canvas.`)
        replaceColor(p, r.data[y * r.width + x]!, resolveColor(doc, op.color))
      } else floodFill(p, op.x, op.y, op.diagonal)
      return p.changed
    }
    case 'replace': {
      const p = pen(op.to, op)
      replaceColor(p, resolveColor(doc, op.from), resolveColor(doc, op.to))
      return p.changed
    }
    case 'grid': {
      const grid = parseGrid(op.rows, doc.palette)
      const opts = penOptions(doc, r, 0, op)
      if (opts.mirrorX !== null || opts.mirrorY !== null || opts.lockAlpha || opts.behind) {
        // Go through the pen so mirror and locks apply.
        let n = 0
        const x0 = Math.round(op.x ?? 0)
        const y0 = Math.round(op.y ?? 0)
        for (let gy = 0; gy < grid.height; gy++) for (let gx = 0; gx < grid.width; gx++) {
          const v = grid.cells[gy * grid.width + gx]!
          if (v < 0) continue
          const p = new Pen(r, { ...opts, color: v, size: 1 })
          p.plot(x0 + gx, y0 + gy)
          n += p.changed
        }
        return n
      }
      return applyGrid(r, grid, Math.round(op.x ?? 0), Math.round(op.y ?? 0), opts.mask)
    }
    case 'erase': {
      const mask = op.colors?.length ? maskFromColors(r, op.colors.map((c) => resolveColor(doc, c))) : null
      return clearRect(r, op.rect ?? fullRect, mask)
    }
    case 'copy':
    case 'move': {
      const srcLayer = op.fromLayer ? resolveLayer(doc, op.fromLayer) : layer
      const srcFrame = op.fromFrame ?? frame
      resolveFrames(doc, srcFrame)
      const source = srcLayer.id === layer.id && srcFrame === frame ? r : celFor(work, srcLayer.id, srcFrame)
      let piece = extract(source, op.rect)
      if (op.flip) piece = flipRaster(piece, op.flip)
      if (op.op === 'move') clearRect(source, op.rect)
      const before = r.data.slice()
      paste(new Pen(r, { color: 0 }), piece, op.to[0], op.to[1])
      let n = 0
      for (let i = 0; i < before.length; i++) if (before[i] !== r.data[i]) n++
      return n || (op.op === 'move' ? 1 : 0)
    }
    case 'flip':
    case 'rotate':
    case 'scale': {
      const rect = op.rect ? clipRect(r, op.rect) : fullRect
      if (!rect) return 0
      const piece = extract(r, rect)
      let out: Raster
      if (op.op === 'flip') out = flipRaster(piece, op.axis)
      else if (op.op === 'rotate') {
        if (op.angle !== undefined && op.turns !== undefined) throw new Error('Give either turns (quarter turns) or angle (degrees), not both.')
        const angle = op.angle ?? (op.turns ?? 1) * 90
        if (Math.abs(angle % 90) < 1e-9 && op.method !== 'nearest') out = rotateRaster90(piece, Math.round(angle / 90))
        else out = rotateArt(piece, { angle, method: op.method ?? 'rotsprite', fit: 'grow' })
      } else {
        const [sx, sy] = Array.isArray(op.factor) ? op.factor : [op.factor, op.factor]
        if (!(sx! > 0 && sy! > 0 && sx! <= 16 && sy! <= 16)) throw new Error('Scale factors must be between 0 and 16.')
        out = scaleArt(piece, sx!, sy!)
      }
      clearRect(r, rect)
      // Keep the piece centered on its old center (scale can also anchor to the bottom).
      const anchor = op.op === 'scale' ? op.anchor ?? 'center' : 'center'
      const nx = anchor === 'topleft' ? rect.x : Math.round(rect.x + (rect.w - out.width) / 2)
      const ny = anchor === 'topleft' ? rect.y : anchor === 'bottom' ? rect.y + rect.h - out.height : Math.round(rect.y + (rect.h - out.height) / 2)
      const before = r.data.slice()
      paste(new Pen(r, { color: 0 }), out, nx, ny)
      let n = 0
      for (let i = 0; i < before.length; i++) if (before[i] !== r.data[i]) n++
      return Math.max(n, 1)
    }
    case 'shift': {
      const out = shiftRaster(r, op.dx, op.dy, op.wrap ?? false)
      let n = 0
      for (let i = 0; i < out.data.length; i++) if (out.data[i] !== r.data[i]) {
        r.data[i] = out.data[i]!
        n++
      }
      return n
    }
    case 'dither': {
      const p = pen(op.colors[0], op)
      ditherRect(p, op.rect, resolveColor(doc, op.colors[0]), resolveColor(doc, op.colors[1]), op.pattern ?? 'checker', op.amount, op.direction)
      return p.changed
    }
    case 'outline': {
      const color: OutlineColor = op.color === undefined || op.color === 'auto' || op.color === 'selective' ? (op.color ?? 'auto') : resolveColor(doc, op.color)
      return outline(r, model(), { color, where: op.where, corners: op.corners, light: doc.light, mask: op.within?.rect ? maskFromRect(doc.width, doc.height, op.within.rect) : null })
    }
    case 'shade': {
      const m = model()
      let mask = op.within?.rect ? maskFromRect(doc.width, doc.height, op.within.rect) : null
      if (op.within?.colors?.length) {
        const byColor = maskFromColors(r, op.within.colors.map((c) => resolveColor(doc, c)))
        mask = mask ? mask.map((v, i) => (v && byColor[i] ? 1 : 0)) : byColor
      }
      return shade(r, m, { light: op.light ?? doc.light, strength: op.strength, by: op.by, bevel: op.bevel, dither: op.dither, highlights: op.highlights, shadows: op.shadows, skip: op.skip?.map((c) => resolveColor(doc, c)) ?? [m.darkest], mask })
    }
    case 'removeStrays':
      return removeStrays(r, { mode: op.mode, model: model(), ignore: op.keep?.map((c) => resolveColor(doc, c)) })
    case 'fixJaggies':
      return fixJaggies(r, { values: op.colors?.map((c) => resolveColor(doc, c)) })
    case 'removeAntiAliasing':
      return removeAntiAliasing(r, model())
    case 'polish':
      return polishRaster(r, model(), { light: op.light ?? doc.light, outline: op.outline, strength: op.strength, highlights: op.highlights, reflected: op.reflected, occlusion: op.occlusion, flatten: op.flatten, minCluster: op.minCluster, keep: op.keep?.map((c) => resolveColor(doc, c)) }).changed
    case 'cleanup':
      return cleanupRaster(r, model(), { keep: op.keep?.map((c) => resolveColor(doc, c)) })
    case 'remap': {
      const lut = new Uint8Array(256).map((_, i) => i)
      for (const [from, to] of Object.entries(op.map)) lut[resolveColor(doc, /^\d+$/.test(from) ? Number(from) : from)] = resolveColor(doc, to)
      let n = 0
      for (let i = 0; i < r.data.length; i++) {
        const v = lut[r.data[i]!]!
        if (v !== r.data[i]) {
          r.data[i] = v
          n++
        }
      }
      return n
    }
  }
}

function describeDraw(op: DrawOp | FixOp): string {
  switch (op.op) {
    case 'grid': return `grid ${op.rows[0]?.length ?? 0}x${op.rows.length} at (${op.x ?? 0},${op.y ?? 0})`
    case 'rect': case 'ellipse': return `${op.op} ${op.w}x${op.h} at (${op.x},${op.y})`
    case 'line': return `line (${op.from}) to (${op.to})`
    case 'fill': return `${op.global ? 'global ' : ''}fill at (${op.x},${op.y})`
    default: return op.op
  }
}

/** Before polishing: materials whose ramp is too short or jumps hue get a hue-shifted ramp built around them. */
function addPolishRamps(work: Work, layerId: string, frames: number[], keep: number[]): void {
  const doc = work.doc
  const model = buildPaletteModel(doc.palette.map((p) => p.color), doc.ramps)
  const need = new Set<number>()
  for (const f of frames) {
    const cel = doc.cels[layerId]?.[f]
    if (cel) for (const v of polishRampsNeeded({ width: doc.width, height: doc.height, data: cel }, model, keep)) need.add(v)
  }
  if (!need.size) return
  const res = ensureRampsFor(doc.palette, doc.ramps, need, model, { force: need })
  if (!res.added.length && JSON.stringify(res.ramps) === JSON.stringify(doc.ramps)) return
  work.touched.size && commitCels(work)
  const keys = assignKeys(res.palette)
  work.doc = { ...work.doc, palette: res.palette.map((p, i) => ({ name: p.name, color: p.color, key: keys[i]! })), ramps: res.ramps }
  work.structure = true
  work.summary.push(`Polish: built ramps for ${[...need].map((v) => doc.palette[v - 1]?.name ?? v).join(', ')}${res.added.length ? ` (${res.added.length} new colors)` : ''}.`)
}

const isStructure = (op: PixelOp): op is StructureOp => (STRUCTURE_OPS as readonly string[]).includes(op.op)

function cloneDoc(doc: PixelDoc): PixelDoc {
  return { ...doc }
}

function applyStructure(work: Work, op: StructureOp): string {
  let doc = work.doc
  const set = (next: PixelDoc) => {
    work.doc = next
    work.structure = true
  }
  switch (op.op) {
    case 'addLayer': {
      if (doc.layers.length >= PIXEL_LIMITS.maxLayers) throw new Error(`A document has at most ${PIXEL_LIMITS.maxLayers} layers.`)
      const id = newId('l', doc.layers.map((l) => l.id))
      const source = op.copyOf ? resolveLayer(doc, op.copyOf) : null
      const layer: PixelLayer = { id, name: op.name.trim() || id, visible: true, opacity: op.opacity ?? source?.opacity ?? 1, blend: op.blend ?? source?.blend ?? 'normal', locked: false, tags: (op.tags ?? source?.tags ?? []).slice(0, PIXEL_LIMITS.maxTags) }
      const above = op.above ? doc.layers.indexOf(resolveLayer(doc, op.above)) : doc.layers.length - 1
      const layers = doc.layers.slice()
      layers.splice(above + 1, 0, layer)
      set({ ...doc, layers, cels: { ...doc.cels, [id]: source ? doc.cels[source.id]!.slice() : doc.frames.map(() => null) } })
      return `Added layer ${id} "${layer.name}"${source ? ` (copy of ${source.id})` : ''}.`
    }
    case 'updateLayer': {
      const layer = resolveLayer(doc, op.layer)
      if (op.blend && !BLEND_MODES.includes(op.blend)) throw new Error(`Blend must be one of ${BLEND_MODES.join(', ')}.`)
      const next: PixelLayer = {
        ...layer,
        ...(op.name !== undefined ? { name: op.name.trim() || layer.name } : {}),
        ...(op.visible !== undefined ? { visible: op.visible } : {}),
        ...(op.opacity !== undefined ? { opacity: Math.max(0, Math.min(1, op.opacity)) } : {}),
        ...(op.blend !== undefined ? { blend: op.blend } : {}),
        ...(op.locked !== undefined ? { locked: op.locked } : {}),
        ...(op.tags !== undefined ? { tags: op.tags.slice(0, PIXEL_LIMITS.maxTags) } : {}),
      }
      // Locking or unlocking starts a new lock: the store records who did it (store/pixel.ts).
      if (op.locked !== undefined) delete next.lockedBy
      set({ ...doc, layers: doc.layers.map((l) => (l.id === layer.id ? next : l)) })
      return `Updated layer ${layer.id}.`
    }
    case 'removeLayer': {
      const layer = resolveLayer(doc, op.layer)
      if (doc.layers.length === 1) throw new Error('A document needs at least one layer.')
      const { [layer.id]: _gone, ...cels } = doc.cels
      set({ ...doc, layers: doc.layers.filter((l) => l.id !== layer.id), cels, scripts: doc.scripts.map((s) => ({ ...s, layers: s.layers.filter((id) => id !== layer.id) })) })
      return `Removed layer ${layer.id} "${layer.name}".`
    }
    case 'moveLayer': {
      const layer = resolveLayer(doc, op.layer)
      const layers = doc.layers.filter((l) => l.id !== layer.id)
      const index = Math.max(0, Math.min(layers.length, Math.round(op.index)))
      layers.splice(index, 0, layer)
      set({ ...doc, layers })
      return `Moved layer ${layer.id} to position ${index} (0 = bottom).`
    }
    case 'mergeDown': {
      const layer = resolveLayer(doc, op.layer)
      const i = doc.layers.indexOf(layer)
      if (i <= 0) throw new Error(`Layer ${layer.id} is the bottom layer; there is nothing to merge into.`)
      const below = doc.layers[i - 1]!
      doc.frames.forEach((_, f) => {
        const src = doc.cels[layer.id]![f]
        if (!src) return
        const r = celFor(work, below.id, f)
        for (let p = 0; p < src.length; p++) if (src[p]) r.data[p] = src[p]!
      })
      commitCels(work)
      doc = work.doc
      const { [layer.id]: _gone, ...cels } = doc.cels
      set({ ...doc, layers: doc.layers.filter((l) => l.id !== layer.id), cels })
      return `Merged ${layer.id} into ${below.id}.`
    }
    case 'addFrames': {
      const count = Math.max(1, Math.min(PIXEL_LIMITS.maxFrames - doc.frames.length, Math.round(op.count ?? 1)))
      if (doc.frames.length + 1 > PIXEL_LIMITS.maxFrames) throw new Error(`A document has at most ${PIXEL_LIMITS.maxFrames} frames.`)
      const at = Math.max(0, Math.min(doc.frames.length, Math.round(op.at ?? doc.frames.length)))
      if (op.copyOf !== undefined) resolveFrames(doc, op.copyOf)
      const duration = Math.max(10, Math.min(60_000, Math.round(op.duration ?? (op.copyOf !== undefined ? doc.frames[op.copyOf]!.duration : doc.frames[Math.min(at, doc.frames.length - 1)]!.duration))))
      const frames = doc.frames.slice()
      frames.splice(at, 0, ...Array.from({ length: count }, () => ({ duration })))
      const cels: PixelDoc['cels'] = {}
      for (const layer of doc.layers) {
        const list = doc.cels[layer.id]!.slice()
        const copy = op.copyOf !== undefined ? doc.cels[layer.id]![op.copyOf] ?? null : null
        list.splice(at, 0, ...Array.from({ length: count }, () => copy))
        cels[layer.id] = list
      }
      // Frames inserted inside an animation's range lengthen it; later animations move along.
      const shiftAnim = (f: number) => (f >= at ? f + count : f)
      set({ ...doc, frames, cels, animations: doc.animations.map((a) => ({ ...a, from: shiftAnim(a.from), to: shiftAnim(a.to) })) })
      return `Added ${count} frame${count > 1 ? 's' : ''} at ${at}${op.copyOf !== undefined ? ` (copies of frame ${op.copyOf})` : ''}.`
    }
    case 'removeFrames': {
      const remove = new Set(resolveFrames(doc, op.frames))
      if (remove.size >= doc.frames.length) throw new Error('A document needs at least one frame.')
      const keep = doc.frames.map((_, i) => i).filter((i) => !remove.has(i))
      const newIndex = new Map(keep.map((old, i) => [old, i]))
      const cels: PixelDoc['cels'] = {}
      for (const layer of doc.layers) cels[layer.id] = keep.map((f) => doc.cels[layer.id]![f] ?? null)
      const animations = doc.animations.flatMap((a) => {
        const inside = keep.filter((f) => f >= a.from && f <= a.to)
        return inside.length ? [{ ...a, from: newIndex.get(inside[0]!)!, to: newIndex.get(inside[inside.length - 1]!)! }] : []
      })
      set({ ...doc, frames: keep.map((f) => doc.frames[f]!), cels, animations })
      return `Removed frame${remove.size > 1 ? 's' : ''} ${[...remove].sort((a, b) => a - b).join(', ')}.`
    }
    case 'moveFrame': {
      resolveFrames(doc, [op.from, op.to])
      const order = doc.frames.map((_, i) => i)
      order.splice(op.from, 1)
      order.splice(op.to, 0, op.from)
      const cels: PixelDoc['cels'] = {}
      for (const layer of doc.layers) cels[layer.id] = order.map((f) => doc.cels[layer.id]![f] ?? null)
      set({ ...doc, frames: order.map((f) => doc.frames[f]!), cels })
      return `Moved frame ${op.from} to ${op.to}.`
    }
    case 'setDuration': {
      const frames = new Set(resolveFrames(doc, op.frames))
      const duration = Math.max(10, Math.min(60_000, Math.round(op.duration)))
      set({ ...doc, frames: doc.frames.map((f, i) => (frames.has(i) ? { ...f, duration } : f)) })
      return `Frame${frames.size > 1 ? 's' : ''} ${[...frames].join(', ')} now last ${duration} ms.`
    }
    case 'setAnimation': {
      resolveFrames(doc, [op.from, op.to])
      if (!op.name.trim() || op.name.length > 60) throw new Error('Animation names are 1..60 characters.')
      const existing = doc.animations.find((a) => a.name === op.name)
      const anim = { name: op.name, from: Math.min(op.from, op.to), to: Math.max(op.from, op.to), loop: op.loop ?? existing?.loop ?? true, direction: op.direction ?? existing?.direction ?? 'forward' as const, ...(existing?.approved ? { approved: true } : {}) }
      if (!existing && doc.animations.length >= PIXEL_LIMITS.maxAnimations) throw new Error('Too many animations.')
      set({ ...doc, animations: existing ? doc.animations.map((a) => (a.name === op.name ? anim : a)) : [...doc.animations, anim] })
      return `Animation "${op.name}": frames ${anim.from}-${anim.to}${anim.loop ? ', loops' : ''}${anim.direction === 'pingpong' ? ', ping-pong' : ''}.`
    }
    case 'removeAnimation': {
      if (!doc.animations.some((a) => a.name === op.name)) throw new Error(`There is no animation "${op.name}".`)
      set({ ...doc, animations: doc.animations.filter((a) => a.name !== op.name) })
      return `Removed animation "${op.name}".`
    }
    case 'addColor': {
      if (doc.palette.length >= PIXEL_LIMITS.maxColors) throw new Error(`The palette is full (${PIXEL_LIMITS.maxColors} colors).`)
      const color = parseHex(op.color)
      if (doc.palette.some((p) => p.name === op.name)) throw new Error(`A color named "${op.name}" exists already.`)
      const keys = assignKeys([...doc.palette, { name: op.name, key: op.key }])
      set({ ...doc, palette: [...doc.palette, { name: op.name, color, key: keys[keys.length - 1]! }] })
      return `Added color ${doc.palette.length + 1} ${op.name} ${toHex(color)} (key "${keys[keys.length - 1]}").`
    }
    case 'setColor': {
      const v = resolveColor(doc, op.color)
      if (!v) throw new Error('Transparent (0) cannot be changed.')
      const current = doc.palette[v - 1]!
      if (op.key !== undefined && (op.key === GRID_KEEP || op.key === GRID_TRANSPARENT || [...op.key].length !== 1 || doc.palette.some((p, i) => i !== v - 1 && p.key === op.key))) {
        throw new Error(`Key "${op.key}" is not available (single character, unique, not "." or "~").`)
      }
      const next = { name: op.name ?? current.name, color: op.value ? parseHex(op.value) : current.color, key: op.key ?? current.key }
      set({ ...doc, palette: doc.palette.map((p, i) => (i === v - 1 ? next : p)) })
      return `Color ${v} is now ${next.name} ${toHex(next.color)}.`
    }
    case 'removeColor': {
      const v = resolveColor(doc, op.color)
      if (!v) throw new Error('Transparent (0) cannot be removed.')
      const replace = op.replaceWith !== undefined ? resolveColor(doc, op.replaceWith) : 0
      if (replace === v) throw new Error('Replace it with a different color.')
      // Pixel values above the removed one shift down by one.
      const lut = new Uint8Array(256).map((_, i) => (i === v ? (replace > v ? replace - 1 : replace) : i > v ? i - 1 : i))
      const cels: PixelDoc['cels'] = {}
      for (const [id, list] of Object.entries(doc.cels)) cels[id] = list.map((cel) => (cel ? cel.map((p) => lut[p]!) : null))
      const fix = (c: number) => lut[c]!
      set({ ...doc, palette: doc.palette.filter((_, i) => i !== v - 1), cels, ramps: doc.ramps.map((r) => ({ ...r, colors: r.colors.filter((c) => c !== v).map(fix) })).filter((r) => r.colors.length) })
      return `Removed color ${v}; its pixels became ${replace ? `color ${replace}` : 'transparent'} and later colors moved down by one.`
    }
    case 'moveColor': {
      const v = resolveColor(doc, op.color)
      if (!v) throw new Error('Transparent (0) has no place in the palette.')
      const to = Math.round(op.index)
      if (!Number.isInteger(to) || to < 1 || to > doc.palette.length) throw new Error(`index must be 1..${doc.palette.length} (the color's new palette position).`)
      if (to === v) return `Color ${v} stays at ${to}.`
      // New order of the old values; every pixel and ramp follows its color exactly.
      const order = doc.palette.map((_, i) => i + 1)
      order.splice(v - 1, 1)
      order.splice(to - 1, 0, v)
      const lut = new Uint8Array(256)
      order.forEach((old, i) => (lut[old] = i + 1))
      const cels: PixelDoc['cels'] = {}
      for (const [id, list] of Object.entries(doc.cels)) cels[id] = list.map((cel) => (cel ? cel.map((p) => lut[p]!) : null))
      set({ ...doc, palette: order.map((old) => doc.palette[old - 1]!), cels, ramps: doc.ramps.map((r) => ({ ...r, colors: r.colors.map((c) => lut[c]!) })) })
      return `Moved color ${v} ${doc.palette[v - 1]!.name} to position ${to}; pixels and ramps follow it.`
    }
    case 'setRamp': {
      const colors = op.colors.map((c) => resolveColor(doc, c)).filter((c) => c > 0)
      if (!colors.length) throw new Error('A ramp needs at least one palette color.')
      const old = doc.ramps.find((r) => r.name === op.name)
      const ramp: Ramp = { name: op.name, colors, ...(old?.cycle ? { cycle: old.cycle } : {}) }
      set({ ...doc, ramps: doc.ramps.some((r) => r.name === op.name) ? doc.ramps.map((r) => (r.name === op.name ? ramp : r)) : [...doc.ramps, ramp] })
      return `Ramp "${op.name}": ${colors.join(', ')}.`
    }
    case 'cycleRamp': {
      const ramp = doc.ramps.find((r) => r.name === op.name)
      if (!ramp) throw new Error(missingRampMessage(op.name, doc.ramps.map((r) => r.name), didYouMean))
      if (op.cycle === null) {
        set({ ...doc, ramps: doc.ramps.map((r) => (r === ramp ? { name: r.name, colors: r.colors } : r)) })
        return `Ramp "${op.name}" no longer cycles its colors.`
      }
      if (ramp.colors.length < 2) throw new Error(`Ramp "${op.name}" needs at least two colors to cycle.`)
      const cycle = rampCycle({ ...ramp.cycle, ...op.cycle })
      set({ ...doc, ramps: doc.ramps.map((r) => (r === ramp ? { ...r, cycle } : r)) })
      return `Ramp "${op.name}" cycles: ${cycle.speed} steps/s, ${cycle.mode}${cycle.unevenness ? `, unevenness ${cycle.unevenness}` : ''}${cycle.reverse ? ', reversed' : ''}${cycle.smooth ? ', smooth' : ''}${cycle.on ? '' : ', off'}. Check it with pixel_view mode "cycles".`
    }
    case 'removeRamp': {
      set({ ...doc, ramps: doc.ramps.filter((r) => r.name !== op.name) })
      return `Removed ramp "${op.name}".`
    }
    case 'addRamp': {
      const tones = makeRamp(op.base, { steps: op.steps ?? 4, baseIndex: op.at, hueShift: op.hueShift })
      if (doc.palette.length + tones.length > PIXEL_LIMITS.maxColors) throw new Error('Not enough room in the palette.')
      const added = tones.map((t, i) => ({ name: `${op.name}${i + 1}`, key: undefined as string | undefined, color: t }))
      const all = [...doc.palette, ...added]
      const keys = assignKeys(all)
      const palette = all.map((p, i) => ({ name: p.name, color: p.color, key: keys[i]! }))
      const values = added.map((_, i) => doc.palette.length + i + 1)
      set({ ...doc, palette, ramps: [...doc.ramps.filter((r) => r.name !== op.name), { name: op.name, colors: values }] })
      return `Added ramp "${op.name}": ${values.map((v) => `${v} ${palette[v - 1]!.name} ${toHex(palette[v - 1]!.color)} "${palette[v - 1]!.key}"`).join(', ')}.`
    }
    case 'setPalette': {
      let colors: { name: string; color: Rgba; key?: string }[]
      let ramps = op.ramps ?? []
      if (typeof op.palette === 'string') {
        const builtin = builtinPalette(op.palette)
        if (!builtin) throw new Error(`Unknown palette "${op.palette}".`)
        colors = builtin.colors.map((c) => ({ name: c.name, color: parseHex(c.color) }))
        if (!op.ramps) ramps = builtin.ramps
      } else colors = op.palette.map((c) => ({ name: c.name, color: parseHex(c.color), key: c.key }))
      if (colors.length > PIXEL_LIMITS.maxColors) throw new Error(`At most ${PIXEL_LIMITS.maxColors} colors.`)
      const keys = assignKeys(colors)
      const palette = colors.map((c, i) => ({ name: c.name, color: c.color, key: keys[i]! }))
      // Existing pixels: same index, or the nearest new color.
      const lut = new Uint8Array(256)
      doc.palette.forEach((p, i) => {
        if (op.remap === 'index') lut[i + 1] = i < palette.length ? i + 1 : 0
        else {
          let best = 0
          let bestD = Infinity
          palette.forEach((q, j) => {
            const d = colorDistance(p.color, q.color)
            if (d < bestD) {
              bestD = d
              best = j + 1
            }
          })
          lut[i + 1] = best
        }
      })
      const cels: PixelDoc['cels'] = {}
      for (const [id, list] of Object.entries(doc.cels)) cels[id] = list.map((cel) => (cel ? cel.map((p) => lut[p]!) : null))
      // Ramps keep their color cycles when they keep their name.
      const cycleOf = (name: string) => doc.ramps.find((r) => r.name === name)?.cycle
      set({ ...doc, palette, ramps: ramps.map((r): Ramp => { const cycle = cycleOf(r.name); return { name: r.name, colors: r.colors.filter((c) => c >= 1 && c <= palette.length), ...(cycle ? { cycle } : {}) } }).filter((r) => r.colors.length), cels })
      return `Palette replaced (${palette.length} colors); existing pixels were mapped ${op.remap === 'index' ? 'by index' : 'to the nearest new color'}.`
    }
    case 'resize': {
      const width = Math.round(op.width)
      const height = Math.round(op.height)
      if (width < 1 || height < 1 || width > PIXEL_LIMITS.maxSize || height > PIXEL_LIMITS.maxSize) throw new Error(`Canvas size must be 1..${PIXEL_LIMITS.maxSize}.`)
      const anchor = op.anchor ?? 'center'
      const dx = anchor.includes('left') ? 0 : anchor === 'right' ? width - doc.width : Math.floor((width - doc.width) / 2)
      const dy = anchor.startsWith('top') ? 0 : anchor === 'bottom' || anchor === 'bottomleft' ? height - doc.height : Math.floor((height - doc.height) / 2)
      const cels: PixelDoc['cels'] = {}
      for (const [id, list] of Object.entries(doc.cels)) {
        cels[id] = list.map((cel) => {
          if (!cel) return null
          const out = createRaster(width, height)
          paste(new Pen(out, { color: 0 }), { width: doc.width, height: doc.height, data: cel }, dx, dy)
          return out.data.some((v) => v) ? out.data : null
        })
      }
      set({ ...doc, width, height, cels })
      return `Canvas is now ${width}x${height} (content moved by ${dx},${dy}).`
    }
    case 'setPivot':
      set({ ...doc, pivot: [Number(op.pivot[0]), Number(op.pivot[1])] })
      return `Pivot ${op.pivot.join(', ')}.`
    case 'tuneRamp': {
      const ramp = doc.ramps.find((r) => r.name === op.name)
      if (!ramp) throw new Error(missingRampMessage(op.name, doc.ramps.map((r) => r.name), didYouMean))
      const tuned = tuneRampColors(ramp.colors.map((v) => doc.palette[v - 1]!.color), { hueShift: op.hueShift, even: op.even })
      const palette = doc.palette.slice()
      ramp.colors.forEach((v, k) => (palette[v - 1] = { ...palette[v - 1]!, color: tuned[k]! }))
      set({ ...doc, palette })
      return `Tuned ramp "${op.name}": ${tuned.map((c) => toHex(c)).join(' ')}.`
    }
    case 'setLight':
      set({ ...doc, light: [Number(op.light[0]), Number(op.light[1])] })
      return `Light from ${op.light.join(', ')}.`
    case 'setExport': {
      const base = doc.export.image.replace(/\.png$/i, '')
      const next = {
        ...doc.export,
        ...(op.pixelsPerUnit !== undefined ? { pixelsPerUnit: Math.max(0.01, op.pixelsPerUnit) } : {}),
        ...(op.columns !== undefined ? { columns: Math.max(0, Math.round(op.columns)) } : {}),
        ...(op.enabled !== undefined ? { enabled: op.enabled } : {}),
        ...(op.normalMap !== undefined ? { normalMap: op.normalMap ? doc.export.normalMap ?? `${base}_n.png` : null } : {}),
        normal: { ...doc.export.normal, ...op.normal },
        ...(op.image !== undefined ? { image: exportName(op.image, /\.png$/i, 'a .png file') } : {}),
        ...(op.sheet !== undefined ? { sheet: exportName(op.sheet, /\.sprite\.json$/i, 'a .sprite.json file') } : {}),
        ...(op.imageOnly !== undefined ? { imageOnly: op.imageOnly || undefined } : {}),
      }
      set({ ...doc, export: next })
      return `Export: ${next.image}${next.imageOnly ? ' (image only)' : `, ${next.sheet}`}, ${next.pixelsPerUnit} px per unit${next.normalMap ? ', with normal map' : ''}${next.enabled ? '' : ' (export off)'}.`
    }
    case 'setNotes':
      set({ ...doc, notes: op.notes.slice(0, 20_000) })
      return 'Notes updated.'
    case 'addReference': {
      if (doc.references.length >= 16) throw new Error('At most 16 references per document.')
      const id = newId('r', doc.references.map((r) => r.id))
      const ref = { id, image: op.image, visible: true, opacity: op.opacity ?? 0.5, crop: op.crop ?? null, x: op.x ?? 0, y: op.y ?? 0, width: op.width ?? doc.width, height: op.height ?? doc.height, frame: op.frame ?? null }
      set({ ...doc, references: [...doc.references, ref] })
      return `Added reference ${id} (${op.image}) over canvas ${ref.x},${ref.y} ${ref.width}x${ref.height}.`
    }
    case 'updateReference': {
      const ref = doc.references.find((r) => r.id === op.id)
      if (!ref) throw new Error(`There is no reference "${op.id}" (${doc.references.map((r) => r.id).join(', ') || 'none'}).`)
      const { op: _op, id: _id, ...rest } = op
      const next = { ...ref, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) }
      set({ ...doc, references: doc.references.map((r) => (r.id === op.id ? next : r)) })
      return `Updated reference ${op.id}.`
    }
    case 'removeReference':
      set({ ...doc, references: doc.references.filter((r) => r.id !== op.id) })
      return `Removed reference ${op.id}.`
  }
}

/**
 * Applies operations in order. Draw and fix operations act on `target`
 * (layer and frames); an operation may carry its own `layer` / `frames` to
 * override it. Throws (changing nothing) on the first invalid operation,
 * naming its position.
 */
export function applyPixelOps(doc: PixelDoc, ops: readonly (PixelOp & OpTarget)[], target: OpTarget = {}): OpsResult {
  const work: Work = { doc: cloneDoc(doc), touched: new Map(), structure: false, summary: [] }
  const changes: CelChange[] = []
  let pixels = 0
  ops.forEach((op, index) => {
    try {
      if (isStructure(op)) {
        changes.push(...commitCels(work))
        work.summary.push(applyStructure(work, op))
        return
      }
      const layer = resolveLayer(work.doc, op.layer ?? target.layer)
      if (layer.locked) throw new Error(lockedLayerMessage(layer))
      const frames = resolveFrames(work.doc, op.frames ?? target.frames)
      if (op.op === 'polish' && op.ramps !== false) addPolishRamps(work, layer.id, frames, op.keep?.map((c) => resolveColor(work.doc, c)) ?? [])
      let n = 0
      for (const f of frames) n += drawOnCel(work, layer, f, op as DrawOp | FixOp)
      pixels += n
      work.summary.push(`${describeDraw(op as DrawOp | FixOp)} on ${layer.id}${frames.length > 1 ? ` frames ${compactFrames(frames)}` : ` frame ${frames[0]}`}: ${n} pixel${n === 1 ? '' : 's'} changed.`)
    } catch (err) {
      throw new Error(`Operation ${index + 1} (${(op as { op?: string }).op ?? '?'}): ${err instanceof Error ? err.message : String(err)}`)
    }
  })
  changes.push(...commitCels(work))
  const errors = validatePixelDoc(work.doc)
  if (errors.length) throw new Error(errors.join(' '))
  // Merge dirty rectangles per cel.
  const merged = new Map<string, CelChange>()
  for (const c of changes) {
    const key = `${c.layer}\u0000${c.frame}`
    const prev = merged.get(key)
    if (!prev) merged.set(key, c)
    else {
      const x0 = Math.min(prev.rect.x, c.rect.x)
      const y0 = Math.min(prev.rect.y, c.rect.y)
      const x1 = Math.max(prev.rect.x + prev.rect.w, c.rect.x + c.rect.w)
      const y1 = Math.max(prev.rect.y + prev.rect.h, c.rect.y + c.rect.h)
      merged.set(key, { ...prev, rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } })
    }
  }
  return { doc: work.doc, summary: work.summary, cels: [...merged.values()], structure: work.structure, pixels }
}

/** Why a locked layer can't be drawn on, and what to do: Claude may lift only its own locks. */
export function lockedLayerMessage(layer: PixelLayer): string {
  return layer.lockedBy === 'ai'
    ? `Layer ${layer.id} "${layer.name}" is locked. Unlock it first (updateLayer locked: false).`
    : `Layer ${layer.id} "${layer.name}" is locked by the user. Leave it as it is (draw on another layer); only the user can unlock it.`
}

export function compactFrames(frames: number[]): string {
  const sorted = [...frames].sort((a, b) => a - b)
  const parts: string[] = []
  for (let i = 0; i < sorted.length;) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++
    parts.push(j > i ? `${sorted[i]}-${sorted[j]}` : String(sorted[i]))
    i = j + 1
  }
  return parts.join(',')
}

/** Replaces whole cels (paint scripts, imports): `cels[layerId][frame] = data`. */
export function setCels(doc: PixelDoc, updates: { layer: string; frame: number; data: Uint8Array | null }[]): OpsResult {
  const work: Work = { doc: cloneDoc(doc), touched: new Map(), structure: false, summary: [] }
  for (const u of updates) {
    const layer = resolveLayer(doc, u.layer)
    resolveFrames(doc, u.frame)
    const r = celFor(work, layer.id, u.frame)
    if (u.data && u.data.length !== r.data.length) throw new Error(`Cel data for ${layer.id} frame ${u.frame} has the wrong size.`)
    for (let i = 0; i < r.data.length; i++) {
      const v = u.data ? u.data[i]! : 0
      r.data[i] = v > doc.palette.length ? 0 : v
    }
  }
  const cels = commitCels(work)
  return { doc: work.doc, summary: [], cels, structure: false, pixels: cels.reduce((s, c) => s + c.rect.w * c.rect.h, 0) }
}

/** An export file name relative to the document's folder: no absolute paths or drive letters. */
function exportName(name: string, suffix: RegExp, what: string): string {
  const clean = name.trim().replaceAll('\\', '/')
  if (!clean || clean.startsWith('/') || /^[a-z]:/i.test(clean) || !suffix.test(clean)) throw new Error(`Export names are paths relative to the document's folder, ending in ${what}.`)
  return clean
}
