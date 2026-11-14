/**
 * The paint-script API: what a script sees when it draws. Scripts are plain
 * JavaScript run in an isolated sandbox (see src/main/pixel/sandbox.ts);
 * this module is bundled into that sandbox and is also importable in tests.
 *
 * A script draws into named layers and frames of one document:
 *
 *   const body = layer('Body')            // frame 0, starts empty
 *   body.ellipse(8, 6, 16, 20, 'coat2')
 *   body.outline('auto')
 *   for (const f of range(4)) {           // an animation
 *     const g = layer('Body', f)
 *     g.stamp(read('Body', 0), 0, Math.round(Math.sin(f / 4 * TAU)))
 *   }
 *   frames(4); animation('idle', 0, 3, { fps: 6 })
 *
 * Everything is deterministic: `random()` (and `Math.random`) are seeded,
 * `noise(x, y)` is seeded value noise. Scripts have no access to the editor,
 * files, network or timers.
 */
import { makeRamp, parseHex, toHex, type Rgba } from './color'
import { outline as outlineFx, shade as shadeFx, removeStrays, fixJaggies, removeAntiAliasing, type OutlineColor } from './effects'
import { buildPaletteModel, type PaletteModel } from './palette-model'
import {
  Pen,
  clearRect,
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
import { assignKeys } from './keys'
import type { PaletteColor } from './format'
import { groundShadow, isoBox, isoCylinder, isoStairs, isoTile, isoToScreen, isoWedge, rampFaces, topDownBlock, type FaceColors } from './views'

export interface PaintInput {
  width: number
  height: number
  frameCount: number
  durations: number[]
  palette: { name: string; color: Rgba; key: string }[]
  ramps: { name: string; colors: number[] }[]
  light: [number, number]
  layers: { id: string; name: string; tags: string[] }[]
  /** Existing pixels, for `read()` and `layer(name, f, { keep: true })`. */
  cels: { layer: string; frame: number; data: Uint8Array }[]
  seed: number
  /** Default layer for `layer()` without a name. */
  defaultLayer?: string
  maxFrames: number
  maxLayers: number
  maxColors: number
}

export interface PaintOutput {
  /** Cels the script wrote, by layer name (new names become new layers). */
  cels: { layer: string; frame: number; data: Uint8Array }[]
  newLayers: { name: string; tags: string[] }[]
  frameCount: number | null
  durations: { frame: number; ms: number }[]
  animations: { name: string; from: number; to: number; loop: boolean; direction: 'forward' | 'pingpong' }[]
  addedColors: { name: string; color: string }[]
  addedRamps: { name: string; colors: number[] }[]
  logs: string[]
}

/** Seeded random number generator (mulberry32): returns numbers in [0, 1). */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Deterministic 0..1 value for integer coordinates. */
export function hash2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 982451653)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Smooth value noise 0..1 with feature size `scale` pixels. */
export function valueNoise(x: number, y: number, scale = 8, seed = 0): number {
  const fx = x / scale
  const fy = y / scale
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const sx = tx * tx * (3 - 2 * tx)
  const sy = ty * ty * (3 - 2 * ty)
  const a = hash2(x0, y0, seed)
  const b = hash2(x0 + 1, y0, seed)
  const c = hash2(x0, y0 + 1, seed)
  const d = hash2(x0 + 1, y0 + 1, seed)
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy
}

type ColorArg = number | string

interface DrawOpts {
  size?: number
  shape?: 'square' | 'round'
  mirror?: 'x' | 'y' | 'xy'
  /** Mirror axis position (default canvas center). */
  axis?: number
  lockAlpha?: boolean
  behind?: boolean
  /** Only change pixels currently of these colors. */
  over?: ColorArg[]
  fill?: boolean
  perfect?: boolean
}

/** Names the script can use directly (also documented in the tool description). */
export const PAINT_API_NAMES = [
  'W', 'H', 'FRAMES', 'TAU', 'PI', 'palette', 'color', 'ramp', 'darker', 'lighter', 'addColor', 'addRamp',
  'layer', 'read', 'canvas', 'frames', 'duration', 'animation', 'random', 'rng', 'noise', 'hash', 'range',
  'lerp', 'clamp', 'ease', 'log', 'iso', 'light',
] as const

export class PaintCanvas {
  constructor(readonly raster: Raster, private readonly ctx: Ctx) {}
  get width(): number { return this.raster.width }
  get height(): number { return this.raster.height }

  private pen(c: ColorArg, o: DrawOpts = {}): Pen {
    const color = this.ctx.color(c)
    const mask = o.over?.length ? maskFromColors(this.raster, o.over.map((x) => this.ctx.color(x))) : null
    const axisX = o.axis ?? this.width / 2
    return new Pen(this.raster, {
      color,
      size: o.size,
      shape: o.shape,
      mirrorX: o.mirror === 'x' || o.mirror === 'xy' ? axisX : null,
      mirrorY: o.mirror === 'y' || o.mirror === 'xy' ? (o.axis ?? this.height / 2) : null,
      mask,
      lockAlpha: o.lockAlpha,
      behind: o.behind,
    })
  }

  get(x: number, y: number): number {
    x = Math.round(x)
    y = Math.round(y)
    return x >= 0 && y >= 0 && x < this.width && y < this.height ? this.raster.data[y * this.width + x]! : 0
  }
  /** Name of the color at a pixel ('' when transparent). */
  nameAt(x: number, y: number): string {
    const v = this.get(x, y)
    return v ? this.ctx.palette[v - 1]?.name ?? '' : ''
  }
  set(x: number, y: number, c: ColorArg, o?: DrawOpts): this {
    this.pen(c, o).dab(Math.round(x), Math.round(y))
    return this
  }
  pixels(points: Point[], c: ColorArg, o?: DrawOpts): this {
    const p = this.pen(c, o)
    for (const [x, y] of points) p.dab(Math.round(x), Math.round(y))
    return this
  }
  line(x0: number, y0: number, x1: number, y1: number, c: ColorArg, o: DrawOpts = {}): this {
    drawLine(this.pen(c, o), x0, y0, x1, y1, o.perfect !== false)
    return this
  }
  polyline(points: Point[], c: ColorArg, o: DrawOpts & { closed?: boolean } = {}): this {
    drawPolyline(this.pen(c, o), points, o.closed ?? false, o.perfect !== false)
    return this
  }
  rect(x: number, y: number, w: number, h: number, c: ColorArg, o: DrawOpts = {}): this {
    drawRect(this.pen(c, o), x, y, w, h, o.fill !== false)
    return this
  }
  ellipse(x: number, y: number, w: number, h: number, c: ColorArg, o: DrawOpts = {}): this {
    drawEllipse(this.pen(c, o), x, y, w, h, o.fill !== false)
    return this
  }
  circle(cx: number, cy: number, r: number, c: ColorArg, o: DrawOpts = {}): this {
    drawCircle(this.pen(c, o), cx, cy, r, o.fill !== false)
    return this
  }
  polygon(points: Point[], c: ColorArg, o: DrawOpts = {}): this {
    drawPolygon(this.pen(c, o), points, o.fill !== false)
    return this
  }
  fill(x: number, y: number, c: ColorArg, o: DrawOpts & { diagonal?: boolean } = {}): this {
    floodFill(this.pen(c, o), x, y, o.diagonal)
    return this
  }
  replace(from: ColorArg, to: ColorArg, o: DrawOpts = {}): this {
    replaceColor(this.pen(to, o), this.ctx.color(from), this.ctx.color(to))
    return this
  }
  /** Text rows of palette keys ("." transparent, "~" keep) with the top-left at (x, y). */
  grid(x: number, y: number, rows: string[]): this {
    applyGrid(this.raster, parseGrid(rows, this.ctx.palette), Math.round(x), Math.round(y))
    return this
  }
  dither(rect: Rect, a: ColorArg, b: ColorArg, amount: number | [number, number], o: DrawOpts & { pattern?: DitherPattern; direction?: 'x' | 'y' } = {}): this {
    ditherRect(this.pen(a, o), rect, this.ctx.color(a), this.ctx.color(b), o.pattern ?? 'checker', amount, o.direction)
    return this
  }
  clear(rect?: Rect): this {
    clearRect(this.raster, rect ?? { x: 0, y: 0, w: this.width, h: this.height })
    return this
  }
  /** Draws another canvas (or a read() result) with its top-left at (x, y); transparent pixels are skipped. */
  stamp(src: PaintCanvas, x = 0, y = 0, o: { flip?: 'x' | 'y'; over?: ColorArg[]; behind?: boolean } = {}): this {
    let r = src.raster
    if (o.flip) r = flipRaster(r, o.flip)
    const pen = new Pen(this.raster, { color: 0, behind: o.behind, mask: o.over?.length ? maskFromColors(this.raster, o.over.map((c) => this.ctx.color(c))) : null })
    paste(pen, r, x, y)
    return this
  }
  /** A copy of a rectangle as a new canvas. */
  crop(rect: Rect): PaintCanvas {
    return new PaintCanvas(extract(this.raster, rect), this.ctx)
  }
  copy(): PaintCanvas {
    return new PaintCanvas({ ...this.raster, data: this.raster.data.slice() }, this.ctx)
  }
  flip(axis: 'x' | 'y'): this {
    this.raster.data.set(flipRaster(this.raster, axis).data)
    return this
  }
  shift(dx: number, dy: number, wrap = false): this {
    this.raster.data.set(shiftRaster(this.raster, dx, dy, wrap).data)
    return this
  }
  /** A rotated copy (RotSprite for any angle, exact for multiples of 90), grown to fit. */
  rotated(angle: number, o: { method?: 'rotsprite' | 'nearest'; center?: [number, number] } = {}): PaintCanvas {
    const r = Math.abs(angle % 90) < 1e-9 && o.method !== 'nearest' ? rotateRaster90(this.raster, Math.round(angle / 90)) : rotateArt(this.raster, { angle, method: o.method, center: o.center })
    return new PaintCanvas(r, this.ctx)
  }
  /** A scaled copy (crisp pixels). */
  scaled(sx: number, sy = sx): PaintCanvas {
    return new PaintCanvas(scaleArt(this.raster, sx, sy), this.ctx)
  }
  outline(c: ColorArg | 'auto' | 'selective' = 'auto', o: { where?: 'outside' | 'inside'; corners?: boolean } = {}): this {
    const color: OutlineColor = c === 'auto' || c === 'selective' ? c : this.ctx.color(c)
    outlineFx(this.raster, this.ctx.model(), { color, where: o.where, corners: o.corners, light: this.ctx.light })
    return this
  }
  /** Light-direction shading along ramps (run on flat colors). */
  shade(o: { strength?: number; by?: 'parts' | 'whole'; bevel?: number; dither?: boolean; highlights?: boolean; shadows?: boolean; skip?: ColorArg[]; light?: [number, number] } = {}): this {
    const model = this.ctx.model()
    shadeFx(this.raster, model, { ...o, light: o.light ?? this.ctx.light, skip: o.skip ? o.skip.map((c) => this.ctx.color(c)) : [model.darkest] })
    return this
  }
  /** Clean-up: anti-aliasing, noise strays and doubled line corners. */
  cleanup(o: { strays?: boolean; jaggies?: boolean; antialias?: boolean } = {}): this {
    const model = this.ctx.model()
    if (o.antialias !== false) removeAntiAliasing(this.raster, model)
    if (o.strays !== false) removeStrays(this.raster, { model, mode: 'noise' })
    if (o.jaggies !== false) fixJaggies(this.raster)
    return this
  }
  private faces(c: FaceSpec): FaceColors {
    if (typeof c === 'string') {
      const r = this.ctx.ramps.find((x) => x.name === c) ?? this.ctx.ramps.find((x) => x.name.toLowerCase() === c.toLowerCase())
      if (!r) throw new Error(`unknown ramp "${c}" for face colors. Ramps: ${this.ctx.ramps.map((x) => x.name).join(', ') || 'none'}`)
      return rampFaces(this.ctx.model(), r.colors)
    }
    const m = this.ctx.model()
    return {
      top: this.ctx.color(c.top),
      left: this.ctx.color(c.left ?? c.top),
      right: this.ctx.color(c.right ?? c.left ?? c.top),
      outline: c.outline === undefined ? m.darkest : this.ctx.color(c.outline),
      rim: c.rim === undefined ? 0 : this.ctx.color(c.rim),
    }
  }
  /** Isometric box (2:1). (x, y) is the top tip of the top face; w runs down-right, d down-left (iso units: 2 px across, 1 down); h is height in px. Colors: a ramp name or {top, left, right, outline?, rim?}. */
  isoBox(x: number, y: number, w: number, d: number, h: number, colors: FaceSpec): this {
    isoBox(this.raster, x, y, w, d, h, this.faces(colors))
    return this
  }
  /** Upright isometric cylinder: top ellipse (4r x 2r) centered at (cx, cy), body h px tall. */
  isoCylinder(cx: number, cy: number, r: number, h: number, colors: FaceSpec): this {
    isoCylinder(this.raster, cx, cy, r, h, this.faces(colors))
    return this
  }
  /** Flat iso diamond tile with its top tip at (x, y). */
  isoTile(x: number, y: number, w: number, d: number, c: ColorArg, edge: ColorArg = 0): this {
    isoTile(this.raster, x, y, w, d, this.ctx.color(c), this.ctx.color(edge))
    return this
  }
  isoStairs(x: number, y: number, w: number, d: number, h: number, steps: number, colors: FaceSpec): this {
    isoStairs(this.raster, x, y, w, d, h, steps, this.faces(colors))
    return this
  }
  /** Ramp rising toward the back. */
  isoWedge(x: number, y: number, w: number, d: number, h: number, colors: FaceSpec): this {
    isoWedge(this.raster, x, y, w, d, h, this.faces(colors))
    return this
  }
  /** Top-down (3/4 view) block: top face w x depth at (x, y) with a front face `front` px tall below. */
  block(x: number, y: number, w: number, depth: number, front: number, c: { top: ColorArg; front: ColorArg; outline?: ColorArg; rim?: ColorArg }): this {
    topDownBlock(this.raster, x, y, w, depth, front, { top: this.ctx.color(c.top), front: this.ctx.color(c.front), outline: c.outline === undefined ? this.ctx.model().darkest : this.ctx.color(c.outline), rim: c.rim === undefined ? 0 : this.ctx.color(c.rim) })
    return this
  }
  /** Flat contact shadow (ellipse w px wide) centered at (cx, cy). */
  shadow(cx: number, cy: number, w: number, c: ColorArg): this {
    groundShadow(this.raster, cx, cy, w, this.ctx.color(c))
    return this
  }
  /** Bounding box of drawn pixels, or null. */
  bounds(): Rect | null {
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -1
    let y1 = -1
    for (let i = 0; i < this.raster.data.length; i++) {
      if (!this.raster.data[i]) continue
      const x = i % this.width
      const y = (i - x) / this.width
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
  }
}

type FaceSpec = string | { top: ColorArg; left?: ColorArg; right?: ColorArg; outline?: ColorArg; rim?: ColorArg }

interface Ctx {
  palette: PaletteColor[]
  ramps: { name: string; colors: number[] }[]
  light: [number, number]
  color(c: ColorArg): number
  model(): PaletteModel
}

/**
 * Builds the API object for one run and a function that collects what the
 * script produced. Throws readable errors for bad arguments.
 */
export function createPaintApi(input: PaintInput): { api: Record<string, unknown>; collect: () => PaintOutput } {
  const palette: PaletteColor[] = input.palette.map((p) => ({ name: p.name, color: [...p.color] as Rgba, key: p.key }))
  const ramps = input.ramps.map((r) => ({ name: r.name, colors: r.colors.slice() }))
  let model: PaletteModel | null = null
  const addedColors: PaintOutput['addedColors'] = []
  const addedRamps: PaintOutput['addedRamps'] = []
  const logs: string[] = []
  const outputs = new Map<string, { layer: string; frame: number; canvas: PaintCanvas }>()
  const newLayers: PaintOutput['newLayers'] = []
  let frameCount: number | null = null
  const durations = new Map<number, number>()
  const animations: PaintOutput['animations'] = []
  const random = seededRandom(input.seed)

  const legend = () => palette.map((p, i) => `${i + 1} ${p.name} "${p.key}"`).join(', ')
  const color = (c: ColorArg): number => {
    if (typeof c === 'number') {
      if (Number.isInteger(c) && c >= 0 && c <= palette.length) return c
      throw new Error(`color ${c} is not in the palette (1..${palette.length}, 0 = transparent)`)
    }
    if (typeof c !== 'string') throw new Error('colors are palette names, keys or numbers')
    if (c === '.' || c === 'transparent') return 0
    let i = palette.findIndex((p) => p.name === c)
    if (i < 0) i = palette.findIndex((p) => p.name.toLowerCase() === c.toLowerCase())
    if (i < 0 && [...c].length === 1) i = palette.findIndex((p) => p.key === c)
    if (i < 0 && /^#/.test(c)) {
      const rgba = parseHex(c)
      i = palette.findIndex((p) => p.color.every((v, k) => v === rgba[k]))
    }
    if (i < 0) throw new Error(`unknown color "${c}". Palette: ${legend()}`)
    return i + 1
  }
  const ctx: Ctx = {
    palette,
    ramps,
    light: input.light,
    color,
    model: () => (model ??= buildPaletteModel(palette.map((p) => p.color), ramps)),
  }
  const layerNames = new Map(input.layers.map((l) => [l.name.toLowerCase(), l.name]))
  for (const l of input.layers) layerNames.set(l.id.toLowerCase(), l.name)
  const existing = new Map<string, Uint8Array>()
  const idToName = new Map(input.layers.map((l) => [l.id, l.name]))
  for (const c of input.cels) existing.set(`${idToName.get(c.layer) ?? c.layer}\u0000${c.frame}`, c.data)
  const totalFrames = () => Math.max(frameCount ?? input.frameCount, input.frameCount)
  const checkFrame = (f: number) => {
    if (!Number.isInteger(f) || f < 0 || f >= input.maxFrames) throw new Error(`frame ${f} is out of range (0..${input.maxFrames - 1})`)
  }
  const layerName = (name?: string): string => {
    const n = (name ?? input.defaultLayer ?? input.layers[0]?.name ?? 'Layer 1').trim()
    if (!n) throw new Error('layer names cannot be empty')
    return layerNames.get(n.toLowerCase()) ?? n
  }

  const api: Record<string, unknown> = {
    W: input.width,
    H: input.height,
    FRAMES: input.frameCount,
    TAU: Math.PI * 2,
    PI: Math.PI,
    light: input.light,
    palette: palette.map((p, i) => ({ index: i + 1, name: p.name, key: p.key, hex: toHex(p.color) })),
    color,
    ramp(name: string): number[] {
      const r = ramps.find((x) => x.name === name) ?? ramps.find((x) => x.name.toLowerCase() === name.toLowerCase())
      if (!r) throw new Error(`unknown ramp "${name}". Ramps: ${ramps.map((x) => x.name).join(', ') || 'none'}`)
      return r.colors.slice()
    },
    darker: (c: ColorArg, steps = 1) => ctx.model().shift(color(c), steps),
    lighter: (c: ColorArg, steps = 1) => ctx.model().shift(color(c), -steps),
    addColor(name: string, hex: string): number {
      const found = palette.findIndex((p) => p.name === name)
      if (found >= 0) return found + 1
      if (palette.length >= input.maxColors) throw new Error('the palette is full')
      const rgba = parseHex(hex)
      const keys = assignKeys([...palette, { name }])
      palette.push({ name, color: rgba, key: keys[keys.length - 1]! })
      addedColors.push({ name, color: toHex(rgba) })
      model = null
      return palette.length
    },
    addRamp(name: string, base: string, steps = 4, o: { at?: number; hueShift?: number } = {}): number[] {
      const tones = makeRamp(base, { steps, baseIndex: o.at, hueShift: o.hueShift })
      const values = tones.map((t, i) => (api.addColor as (n: string, h: string) => number)(`${name}${i + 1}`, toHex(t)))
      ramps.push({ name, colors: values })
      addedRamps.push({ name, colors: values })
      model = null
      return values
    },
    /** The canvas the script draws for a layer and frame (created on first use). */
    layer(name?: string, frame = 0, o: { keep?: boolean; tags?: string[] } = {}): PaintCanvas {
      checkFrame(frame)
      const n = layerName(name)
      const key = `${n}\u0000${frame}`
      let entry = outputs.get(key)
      if (!entry) {
        const isNew = !input.layers.some((l) => l.name === n) && !newLayers.some((l) => l.name === n)
        if (isNew) {
          if (input.layers.length + newLayers.length >= input.maxLayers) throw new Error(`too many layers (max ${input.maxLayers})`)
          newLayers.push({ name: n, tags: o.tags ?? [] })
        }
        const r = createRaster(input.width, input.height)
        if (o.keep) {
          const prev = existing.get(key)
          if (prev) r.data.set(prev)
        }
        entry = { layer: n, frame, canvas: new PaintCanvas(r, ctx) }
        outputs.set(key, entry)
        if (frame >= totalFrames()) frameCount = frame + 1
      }
      return entry.canvas
    },
    /** A copy of a layer's pixels as they were before the script (or as drawn so far by it). */
    read(name?: string, frame = 0): PaintCanvas {
      checkFrame(frame)
      const n = layerName(name)
      const drawn = outputs.get(`${n}\u0000${frame}`)
      if (drawn) return drawn.canvas.copy()
      const prev = existing.get(`${n}\u0000${frame}`)
      const r = createRaster(input.width, input.height)
      if (prev) r.data.set(prev)
      return new PaintCanvas(r, ctx)
    },
    /** A scratch canvas (not saved), e.g. a part to stamp in several frames. */
    canvas(w = input.width, h = input.height): PaintCanvas {
      if (!(w >= 1 && h >= 1 && w <= 2048 && h <= 2048)) throw new Error('canvas size must be 1..2048')
      return new PaintCanvas(createRaster(Math.round(w), Math.round(h)), ctx)
    },
    frames(n: number): void {
      if (!Number.isInteger(n) || n < 1 || n > input.maxFrames) throw new Error(`frames(n) needs 1..${input.maxFrames}`)
      frameCount = n
    },
    duration(frame: number | number[], ms: number): void {
      for (const f of Array.isArray(frame) ? frame : [frame]) {
        checkFrame(f)
        durations.set(f, Math.max(10, Math.min(60_000, Math.round(ms))))
      }
    },
    animation(name: string, from: number, to: number, o: { loop?: boolean; pingpong?: boolean; fps?: number; ms?: number } = {}): void {
      checkFrame(from)
      checkFrame(to)
      animations.push({ name, from: Math.min(from, to), to: Math.max(from, to), loop: o.loop ?? true, direction: o.pingpong ? 'pingpong' : 'forward' })
      const ms = o.ms ?? (o.fps ? 1000 / o.fps : undefined)
      if (ms) for (let f = Math.min(from, to); f <= Math.max(from, to); f++) durations.set(f, Math.max(10, Math.round(ms)))
      if (Math.max(from, to) >= totalFrames()) frameCount = Math.max(from, to) + 1
    },
    random,
    rng: (seed: number) => seededRandom(seed),
    noise: (x: number, y: number, scale = 8, seed = input.seed) => valueNoise(x, y, scale, seed),
    hash: (x: number, y: number, seed = input.seed) => hash2(x, y, seed),
    range: (a: number, b?: number, step = 1) => {
      const from = b === undefined ? 0 : a
      const to = b === undefined ? a : b
      const out: number[] = []
      for (let i = from; step > 0 ? i < to : i > to; i += step) {
        out.push(i)
        if (out.length > 1_000_000) throw new Error('range is too long')
      }
      return out
    },
    lerp: (a: number, b: number, t: number) => a + (b - a) * t,
    clamp: (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)),
    ease: {
      in: (t: number) => t * t,
      out: (t: number) => 1 - (1 - t) * (1 - t),
      inOut: (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
      back: (t: number) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
      bounce: (t: number) => {
        const n = 7.5625
        const d = 2.75
        if (t < 1 / d) return n * t * t
        if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75
        if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375
        return n * (t -= 2.625 / d) * t + 0.984375
      },
    },
    log: (...parts: unknown[]) => {
      if (logs.length < 200) logs.push(parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ').slice(0, 500))
    },
    iso: { toScreen: isoToScreen },
  }

  return {
    api,
    collect: () => ({
      cels: [...outputs.values()].map((o) => ({ layer: o.layer, frame: o.frame, data: o.canvas.raster.data })),
      newLayers,
      frameCount,
      durations: [...durations.entries()].map(([frame, ms]) => ({ frame, ms })),
      animations,
      addedColors,
      addedRamps,
      logs,
    }),
  }
}

/** Header lines put in front of the script in the sandbox (for mapping error lines back). */
export function wrapScript(source: string, modules: { path: string; source: string }[] = []): { code: string; map: { from: number; file: string; offset: number }[] } {
  // The script runs in a function nested inside the one that declares the API, so its own
  // variables (even ones named like the API) simply shadow those names.
  const header = `self.__paintMain = function (__api) {\n"use strict";\nconst { ${PAINT_API_NAMES.join(', ')} } = __api;\nMath.random = random;\nreturn (function () {\n`
  const map: { from: number; file: string; offset: number }[] = []
  let line = header.split('\n').length
  let body = ''
  for (const m of modules) {
    map.push({ from: line, file: m.path, offset: line - 1 })
    body += m.source + '\n'
    line += m.source.split('\n').length
  }
  map.push({ from: line, file: 'script', offset: line - 1 })
  body += source + '\n'
  return { code: `${header}${body}})();\n};\n`, map }
}

/** Maps a line in the wrapped code back to "script:12" or "<module>:3". */
export function mapScriptLine(line: number, map: { from: number; file: string; offset: number }[], extraOffset = 0): string | null {
  const l = line - extraOffset
  let hit: { from: number; file: string; offset: number } | null = null
  for (const m of map) if (l >= m.from) hit = m
  return hit ? `${hit.file}:${l - hit.offset}` : null
}
