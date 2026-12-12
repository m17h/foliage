/**
 * Renders kit models (shapes.ts) into pixel art through the engine's
 * 3D-to-pixel pipeline (`shared/bake`): a software ray caster fills the same
 * supersampled buffers the GPU model renderer gives a bake (ids, albedo,
 * normals and depth, light), then the bake's own resolve, light bands, ramp
 * shading, outlines, inner lines, highlights and normal map finish the frame.
 * So kit props sit next to baked characters: same camera, same light, same
 * rules; only the colors come from the kit's looks (looks.ts), shared by
 * every item so the whole kit belongs together.
 *
 * Deterministic and pure (no DOM, no WebGL): it runs in the editor, in Play,
 * in tests and in scripts.
 */
import { resolveCells, type BakeBuffers, type Cells } from '../bake/resolve'
import { computeBands, cleanBands, shadeFrame, type ShadedFrame, type ShadeSettings } from '../bake/shade'
import { cleanIslands, smoothSilhouette } from '../bake/forms'
import type { BakePalette, ColorClass } from '../bake/palette'
import { parseHex } from '../pixel/color'
import { kitLook } from './palette'
import { KIT_EMISSIVE, KIT_SUN, KIT_TOP_PITCH, lookRamp, type KitLook, type KitLookId, type KitView } from './looks'
import { intersect, norm, occluded, type Hit, type Shape, type Vec3 } from './shapes'

/** Per look: how light (0..1) becomes tones. Classic shades in three bands over its four tones (top faces take the light tone). */
interface ShadeLook {
  bands: number
  thresholds: number[]
  /** Ramp index per band (darkest first), then the highlight. */
  steps: number[]
  line: number
}

const SHADE: Record<KitLookId, ShadeLook> = {
  // ramp: [line, shadow, base, light]
  classic: { bands: 3, thresholds: [0.43, 0.72], steps: [1, 2, 3], line: 0 },
  // ramp: [line, deep, shadow, half, base, light]
  rich: { bands: 4, thresholds: [0.25, 0.43, 0.63], steps: [1, 2, 3, 4], line: 0 },
}

export interface Camera {
  view: KitView
  /** Unit vectors: right, up (screen), forward (into the screen). */
  r: Vec3
  u: Vec3
  f: Vec3
  /** Screen meters per unit along `u` (top view stretches heights back to full size). */
  vScale: number
}

export function camera(view: KitView): Camera {
  if (view === 'side') return { view, r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, -1], vScale: 1 }
  const a = (KIT_TOP_PITCH * Math.PI) / 180
  return { view, r: [1, 0, 0], u: [0, Math.cos(a), -Math.sin(a)], f: [0, -Math.sin(a), -Math.cos(a)], vScale: 1 / Math.cos(a) }
}

const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** Screen position (meters, x right, y up) of a world point. */
export function project(cam: Camera, p: Vec3): [number, number] {
  return [dot(p, cam.r), dot(p, cam.u) * cam.vScale]
}

export interface Bounds {
  x0: number
  x1: number
  y0: number
  y1: number
}

/** Screen bounds (meters) of shapes, from their bounding spheres. */
export function screenBounds(cam: Camera, shapes: readonly Shape[], into?: Bounds): Bounds {
  const b = into ?? { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity }
  for (const s of shapes) {
    const [x, y] = project(cam, s.bc)
    const ry = s.br * cam.vScale
    b.x0 = Math.min(b.x0, x - s.br)
    b.x1 = Math.max(b.x1, x + s.br)
    b.y0 = Math.min(b.y0, y - ry)
    b.y1 = Math.max(b.y1, y + ry)
  }
  return b
}

/** A frame canvas in pixels: the origin (feet) is at pixel coordinates (ox, oy) from the top-left, y down. */
export interface Canvas {
  width: number
  height: number
  ox: number
  oy: number
}

/** The smallest canvas around bounds (with a margin for the outline); the origin lands on a pixel corner. */
export function canvasFor(b: Bounds, ppu: number, margin = 2): Canvas {
  const left = Math.ceil(-b.x0 * ppu) + margin
  const right = Math.ceil(b.x1 * ppu) + margin
  const top = Math.ceil(b.y1 * ppu) + margin
  const bottom = Math.max(0, Math.ceil(-b.y0 * ppu)) + margin
  return { width: Math.max(1, left + right), height: Math.max(1, top + bottom), ox: left, oy: top }
}

// --- palette ------------------------------------------------------------------------------

export interface KitPalette {
  bake: BakePalette
  /** Class id (1-based) per material name. */
  classOf: Map<string, number>
  look: KitLook
  keys: Map<string, number>
}

/** The bake palette for the materials a model uses, from the look's shared ramps (more are added as patterns use them). */
export function kitPalette(look: KitLook, materials: readonly string[]): KitPalette {
  const palette: KitPalette = { bake: { colors: [], ramps: [], bands: SHADE[look.id].bands, outline: 0, classes: [] }, classOf: new Map(), look, keys: new Map() }
  palette.bake.outline = colorValue(palette, look.outlineColor)
  for (const name of materials) classFor(palette, name)
  return palette
}

function colorValue(p: KitPalette, hex: string): number {
  const k = hex.toLowerCase()
  let v = p.keys.get(k)
  if (v === undefined) {
    p.bake.colors.push(parseHex(k))
    v = p.bake.colors.length
    p.keys.set(k, v)
  }
  return v
}

/** Class id of a material, adding its ramp the first time. */
export function classFor(p: KitPalette, name: string): number {
  const known = p.classOf.get(name)
  if (known !== undefined) return known
  const shade = SHADE[p.look.id]
  const ramp = lookRamp(p.look, name)
  const values = ramp.map((hex) => colorValue(p, hex))
  p.bake.ramps.push([values[shade.line]!, ...shade.steps.map((s) => values[s]!), values[Math.min(values.length - 1, shade.steps[shade.steps.length - 1]! + 1)]!])
  const cls: ColorClass = { id: p.bake.classes.length + 1, key: name, base: parseHex(ramp[p.look.base]!), weight: 1, material: name, emissive: KIT_EMISSIVE.has(name) }
  p.bake.classes.push(cls)
  p.classOf.set(name, cls.id)
  return cls.id
}

// --- ray casting ----------------------------------------------------------------------------

export interface RenderOptions {
  look: KitLookId
  view: KitView
  canvas: Canvas
  palette: KitPalette
  /** Part name -> 1-based id, shared across frames so inner lines and flicker repair line up. */
  parts: Map<string, number>
}

/** Supersampled buffers of shapes, as the GPU renderer would give a bake. */
export function castBuffers(shapes: readonly Shape[], o: RenderOptions): BakeBuffers {
  const look = kitLook(o.look)
  const cam = camera(o.view)
  const S = look.samples
  const ppu = look.pixelsPerUnit
  const W = o.canvas.width * S
  const H = o.canvas.height * S
  const n = W * H
  const ids = new Uint8Array(n * 4)
  const albedo = new Uint8Array(n * 4)
  const normalDepth = new Float32Array(n * 4)
  const lightRest = new Float32Array(n * 4)
  const partId = (name: string) => {
    let id = o.parts.get(name)
    if (id === undefined) {
      id = Math.min(255, o.parts.size + 1)
      o.parts.set(name, id)
    }
    return id
  }
  const sun = KIT_SUN
  // Per shape: screen rectangle in sample pixels (culling).
  const rects = shapes.map((s) => {
    const [x, y] = project(cam, s.bc)
    const ry = s.br * cam.vScale
    return {
      x0: Math.floor((o.canvas.ox / 1 + (x - s.br) * ppu) * S) - 1,
      x1: Math.ceil((o.canvas.ox + (x + s.br) * ppu) * S) + 1,
      y0: Math.floor((o.canvas.oy - (y + ry) * ppu) * S) - 1,
      y1: Math.ceil((o.canvas.oy - (y - ry) * ppu) * S) + 1,
    }
  })
  const far = 100
  const back: Vec3 = [-cam.f[0] * far, -cam.f[1] * far, -cam.f[2] * far]
  const d = cam.f
  // Both cameras face along the YZ plane. Rays in a row differ only in X.
  // Visit each shape's span in model order (ties keep the first hit), then
  // shade left to right so material and part numbering are unchanged.
  const xs = Float64Array.from({ length: W }, (_, x) => ((x + 0.5) / S - o.canvas.ox) / ppu)
  const hits = new Array<Hit | null>(W).fill(null)
  const origin: Vec3 = [0, 0, 0]
  for (let sy = 0; sy < H; sy++) {
    const hv = (o.canvas.oy - (sy + 0.5) / S) / ppu / cam.vScale
    origin[1] = cam.u[1] * hv + back[1]
    origin[2] = cam.u[2] * hv + back[2]
    let first = W, last = -1
    for (let k = 0; k < shapes.length; k++) {
      const r = rects[k]!
      if (sy < r.y0 || sy > r.y1) continue
      const start = Math.max(0, r.x0), end = Math.min(W - 1, r.x1)
      first = Math.min(first, start)
      last = Math.max(last, end)
      const shape = shapes[k]!
      for (let sx = start; sx <= end; sx++) {
        origin[0] = xs[sx]!
        const best = hits[sx]
        const hit = intersect(shape, origin, d, 0, best ? best.t : Infinity)
        if (hit && (!best || hit.t < best.t)) hits[sx] = hit
      }
    }
    for (let sx = first; sx <= last; sx++) {
      const best = hits[sx]
      if (!best) continue
      hits[sx] = null
      origin[0] = xs[sx]!
      const s = best.shape
      const wp: Vec3 = [origin[0] + d[0] * best.t, origin[1] + d[1] * best.t, origin[2] + d[2] * best.t]
      let nrm = best.n
      let mat = s.mat
      let delta = 0
      if (s.pattern) {
        const res = s.pattern(best.lp, best.ln, wp)
        if (typeof res === 'number') delta = res
        else if (res) {
          if (res.light) delta = res.light
          if (res.mat) mat = res.mat
          if (res.bend) nrm = norm([nrm[0] + res.bend[0], nrm[1] + res.bend[1], nrm[2] + res.bend[2]])
        }
      }
      // Never show the inside of a shape as lit from behind the viewer.
      if (dot(nrm, d) > 0.2) nrm = norm([nrm[0] - d[0] * 0.5, nrm[1] - d[1] * 0.5, nrm[2] - d[2] * 0.5])
      const diffuse = Math.max(0, dot(nrm, sun))
      const lift = 0.001 + 0.002 * best.t
      const shadowed = diffuse > 0 && occluded(shapes, [wp[0] + best.n[0] * lift, wp[1] + best.n[1] * lift, wp[2] + best.n[2] * lift], sun, 50, s.thin ? s : undefined)
      const ambient = 0.2 + 0.12 * (nrm[1] * 0.5 + 0.5)
      let light = ambient + 0.68 * diffuse * (shadowed ? 0.12 : 1) + delta
      light = Math.max(0, Math.min(1, light))
      const cls = classFor(o.palette, mat)
      const i = sy * W + sx
      ids[i * 4] = cls
      ids[i * 4 + 1] = partId(s.part)
      ids[i * 4 + 2] = s.thin ? 1 : 0
      ids[i * 4 + 3] = 255
      albedo[i * 4] = cls
      albedo[i * 4 + 3] = 255
      normalDepth[i * 4] = dot(nrm, cam.r)
      normalDepth[i * 4 + 1] = dot(nrm, cam.u)
      normalDepth[i * 4 + 2] = -dot(nrm, cam.f)
      normalDepth[i * 4 + 3] = best.t - far + 50
      lightRest[i * 4] = light
      lightRest[i * 4 + 1] = wp[0]
      lightRest[i * 4 + 2] = wp[1]
      lightRest[i * 4 + 3] = wp[2]
    }
  }
  return { width: W, height: H, samples: S, outputWidth: o.canvas.width, outputHeight: o.canvas.height, ids, albedo, normalDepth, lightRest, materials: [], parts: [] }
}

/** Shades cells into a finished frame with the look's rules. `previous` keeps bands steady across an animation. */
export function shadeCells(cells: Cells, o: RenderOptions, previous: { cells: Cells; band: Int8Array } | null): { frame: ShadedFrame; band: Int8Array } {
  const look = kitLook(o.look)
  const shade = SHADE[o.look]
  const cam = camera(o.view)
  const sunScreen: [number, number] = [dot(KIT_SUN, cam.r), dot(KIT_SUN, cam.u)]
  const l = Math.hypot(sunScreen[0], sunScreen[1]) || 1
  const light2d: [number, number] = [sunScreen[0] / l, sunScreen[1] / l]
  const band = computeBands(cells, shade.thresholds, previous ? 0.04 : 0, previous)
  cleanBands(cells, band)
  const settings: ShadeSettings = {
    thresholds: shade.thresholds,
    hysteresis: 0,
    outline: look.outline,
    innerLines: true,
    creases: false,
    highlights: look.highlights,
    highlightLight: o.look === 'rich' ? 0.8 : 0.86,
    lineDepth: 0.12,
    light2d,
  }
  return { frame: shadeFrame(cells, band, o.palette.bake, settings), band }
}

/** Cells of a model: cast, resolved, cleaned as drawn art. */
export function modelCells(shapes: readonly Shape[], o: RenderOptions): Cells {
  const buffers = castBuffers(shapes, o)
  // Small deliberate details (eyes, gems, blades: thin shapes) win their pixels and survive clean-up.
  const keep = new Uint8Array(256)
  for (const s of shapes) if (s.thin) keep[classFor(o.palette, s.mat)] = 1
  const cells = resolveCells(buffers, { classify: (r) => r, keep })
  const look = kitLook(o.look)
  cleanIslands(cells, look.pixelsPerUnit >= 32 ? 3 : 2, keep)
  smoothSilhouette(cells)
  return cells
}

/** Materials used by shapes (and by their patterns, declared with `also`). */
export function materialsOf(shapes: readonly Shape[], also: readonly string[] = []): string[] {
  const out: string[] = []
  for (const s of shapes) if (!out.includes(s.mat)) out.push(s.mat)
  for (const m of also) if (!out.includes(m)) out.push(m)
  return out
}

/**
 * A soft shadow on the ground under a top-view model (alpha 0..255 per output
 * pixel): a ground point is shaded when part of the model is straight above
 * it, so a crown shades the ground around its trunk and a floating pickup
 * gets a small shadow. Two softer rings round it off. Side views get none.
 */
export function groundShadowMask(shapes: readonly Shape[], o: RenderOptions): Uint8Array {
  const { width: w, height: h } = o.canvas
  const mask = new Uint8Array(w * h)
  if (o.view !== 'top') return mask
  const look = kitLook(o.look)
  const cam = camera(o.view)
  const ppu = look.pixelsPerUnit
  const casters = shapes.filter((s) => s.castsShadow)
  if (!casters.length) return mask
  // Ground area the casters can shade (their bounds straight down), in screen meters.
  let gx0 = Infinity, gx1 = -Infinity, gz0 = Infinity, gz1 = -Infinity
  for (const s of casters) {
    gx0 = Math.min(gx0, s.bc[0] - s.br)
    gx1 = Math.max(gx1, s.bc[0] + s.br)
    gz0 = Math.min(gz0, s.bc[2] - s.br)
    gz1 = Math.max(gz1, s.bc[2] + s.br)
  }
  const d = cam.f
  const shade = new Uint8Array(w * h)
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const hx = (px + 0.5 - o.canvas.ox) / ppu
      const hv = (o.canvas.oy - (py + 0.5)) / ppu / cam.vScale
      // The ground point seen through this pixel: origin on the camera plane, along the view to y = 0.
      const ox = cam.r[0] * hx + cam.u[0] * hv
      const oy = cam.r[1] * hx + cam.u[1] * hv
      const oz = cam.r[2] * hx + cam.u[2] * hv
      if (Math.abs(d[1]) < 1e-6) continue
      const t = -oy / d[1]
      const gx = ox + d[0] * t
      const gz = oz + d[2] * t
      if (gx < gx0 || gx > gx1 || gz < gz0 || gz > gz1) continue
      const from: Vec3 = [gx, 0.03, gz]
      for (const s of casters) {
        if (intersect(s, from, [0, 1, 0], 0, 40)) {
          shade[py * w + px] = 1
          break
        }
      }
    }
  }
  // Core, edge and one soft ring outside.
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : shade[y * w + x]!)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const n = at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)
      if (shade[i]) mask[i] = n === 4 ? 92 : 64
      else if (n > 0) mask[i] = 30
    }
  }
  return mask
}
