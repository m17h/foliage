/**
 * Helpers that make art look drawn by someone who knows pixel art: outlines,
 * light-direction shading along the artist's ramps, dithering, and clean-up
 * (anti-alias removal, stray pixels, jagged doubles on lines).
 *
 * They work on indexed rasters with a `PaletteModel`. `rgba*` wrappers at
 * the bottom run them on plain RGBA buffers (for imported images and 3D
 * renders): snap to the palette, apply, return RGBA.
 */
import { buildPaletteModel, type PaletteModel } from './palette-model'
import { ditherThreshold, type Raster } from './raster'
import { indexedToRgba, snapToPalette } from './quantize'
import type { Rgba } from './color'
import type { RgbaImage } from './png'

const N4: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const N8: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]

export type OutlineColor = number | 'auto' | 'selective'

export interface OutlineOptions {
  /** A palette value, `auto` (darkest color of the neighbouring ramp) or `selective` (auto, softened on the lit side). */
  color?: OutlineColor
  /** `outside` adds pixels around the shape; `inside` recolors the shape's own edge pixels. */
  where?: 'outside' | 'inside'
  /** Include diagonal neighbours (fills the corners; default false gives the rounder 4-connected outline most sprites use). */
  corners?: boolean
  /** Light direction for `selective` (default [-1, -1], top-left). */
  light?: [number, number]
  mask?: Uint8Array | null
}

/** Draws an outline around (or along the inside edge of) everything drawn. Returns pixels changed. */
export function outline(r: Raster, model: PaletteModel, options: OutlineOptions = {}): number {
  const { width: w, height: h } = r
  const src = r.data.slice()
  const where = options.where ?? 'outside'
  const nb = options.corners ? N8 : N4
  const color = options.color ?? 'auto'
  const [lx, ly] = normalize2(options.light ?? [-1, -1])
  let changed = 0
  const marks: [number, number][] = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (options.mask && !options.mask[i]) continue
      const filled = src[i] !== 0
      if (where === 'outside' ? filled : !filled) continue
      // Neighbours on the other side of the edge.
      const counts = new Map<number, number>()
      let nx = 0
      let ny = 0
      for (const [dx, dy] of nb) {
        const xx = x + dx
        const yy = y + dy
        const v = xx >= 0 && yy >= 0 && xx < w && yy < h ? src[yy * w + xx]! : 0
        if (where === 'outside' ? v !== 0 : v === 0) {
          counts.set(v, (counts.get(v) ?? 0) + 1)
          nx += dx
          ny += dy
        }
      }
      if (!counts.size) continue
      let value: number
      if (typeof color === 'number') value = color
      else {
        const base = where === 'inside' ? src[i]! : [...counts.entries()].sort((a, b) => b[1] - a[1] || model.light[a[0]]! - model.light[b[0]]!)[0]![0]
        value = model.rampDarkest(base)
        if (model.light[value]! > 0.42) value = model.darkest
        if (color === 'selective') {
          // Normal of the outline pixel points away from the shape: (-nx, -ny) for outside pixels.
          const ox = where === 'outside' ? -nx : nx
          const oy = where === 'outside' ? -ny : ny
          const len = Math.hypot(ox, oy) || 1
          const facing = (ox * -lx + oy * -ly) / len
          if (facing > 0.35) value = model.shift(base, Math.max(1, Math.round((model.posOf[base]! || 1) / 2)))
          if (value === base && facing > 0.35) value = model.shift(base, 1)
        }
      }
      marks.push([i, value])
    }
  }
  for (const [i, v] of marks) {
    if (r.data[i] !== v) {
      r.data[i] = v
      changed++
    }
  }
  return changed
}

function normalize2(v: [number, number]): [number, number] {
  const l = Math.hypot(v[0], v[1]) || 1
  return [v[0] / l, v[1] / l]
}

export interface ShadeOptions {
  /** Where light comes from in image space (default [-1, -1], top-left). */
  light?: [number, number]
  /** How many ramp steps the darkest shadow and brightest highlight move from the base (default 1.5). */
  strength?: number
  /** Shade each same-ramp region as its own form (`parts`, default) or the whole silhouette as one (`whole`). */
  by?: 'parts' | 'whole'
  /** How far in from an edge the form curves, in pixels (default about a third of the part's thickness, 2..6). */
  bevel?: number
  /** Allow highlights (default true) and shadows (default true). */
  highlights?: boolean
  shadows?: boolean
  /** Checkerboard dither on band boundaries (default false). */
  dither?: boolean
  /** Values that are never shaded (outline, eyes...). Default: the darkest color. */
  skip?: number[]
  mask?: Uint8Array | null
}

/**
 * Shades flat-colored art from a light direction: each part is treated as a
 * rounded form (height from its distance to the edge), lit by the light,
 * and every pixel moves along its own ramp. Run it on flat base colors.
 */
export function shade(r: Raster, model: PaletteModel, options: ShadeOptions = {}): number {
  const { width: w, height: h } = r
  const src = r.data.slice()
  const skip = new Set(options.skip ?? [model.darkest])
  // With artist-defined ramps, colors outside them (white, eyes, accents) are left alone.
  if (model.hasExplicit) for (let v = 1; v < 256; v++) if (model.colors[v] && !model.explicit[v]) skip.add(v)
  const [lx0, ly0] = normalize2(options.light ?? [-1, -1])
  const L = normalize3([lx0, ly0, 0.9])
  const strength = options.strength ?? 1.5
  // Regions: connected pixels of one ramp (parts) or everything drawn (whole).
  const region = new Int32Array(w * h).fill(-1)
  const sizes: number[] = []
  const regionKey = (v: number) => (options.by === 'whole' ? 1 : model.rampOf[v]! + 2)
  for (let i = 0; i < w * h; i++) {
    if (!src[i] || skip.has(src[i]!) || region[i] !== -1) continue
    const key = regionKey(src[i]!)
    const id = sizes.length
    let count = 0
    const stack = [i]
    region[i] = id
    while (stack.length) {
      const p = stack.pop()!
      count++
      const px = p % w
      const py = (p - px) / w
      for (const [dx, dy] of N4) {
        const nx = px + dx
        const ny = py + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const q = ny * w + nx
        if (region[q] !== -1 || !src[q] || skip.has(src[q]!) || regionKey(src[q]!) !== key) continue
        region[q] = id
        stack.push(q)
      }
    }
    sizes.push(count)
  }
  // Distance to the region's edge (chamfer 3-4).
  const dist = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) dist[i] = region[i]! >= 0 ? 1e6 : 0
  const pass = (forward: boolean) => {
    for (let k = 0; k < w * h; k++) {
      const i = forward ? k : w * h - 1 - k
      if (region[i]! < 0) continue
      const x = i % w
      const y = (i - x) / w
      const id = region[i]!
      const steps: [number, number, number][] = forward ? [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.4], [1, -1, 1.4]] : [[1, 0, 1], [0, 1, 1], [1, 1, 1.4], [-1, 1, 1.4]]
      let best = dist[i]!
      for (const [dx, dy, c] of steps) {
        const nx = x + dx
        const ny = y + dy
        const d = nx < 0 || ny < 0 || nx >= w || ny >= h || region[ny * w + nx] !== id ? 0 : dist[ny * w + nx]!
        best = Math.min(best, d + c)
      }
      dist[i] = best
    }
  }
  pass(true)
  pass(false)
  const maxDist = new Float32Array(sizes.length)
  for (let i = 0; i < w * h; i++) if (region[i]! >= 0) maxDist[region[i]!] = Math.max(maxDist[region[i]!]!, dist[i]!)
  const height = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const id = region[i]!
    if (id < 0) continue
    const bevel = options.bevel ?? Math.max(1.5, Math.min(6, maxDist[id]! * 0.75))
    const t = Math.min(1, dist[i]! / bevel)
    height[i] = Math.sqrt(1 - (1 - t) * (1 - t)) * bevel
  }
  const flat = L[2]
  let changed = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const id = region[i]!
      if (id < 0 || (options.mask && !options.mask[i])) continue
      const hAt = (xx: number, yy: number) => (xx < 0 || yy < 0 || xx >= w || yy >= h || region[yy * w + xx] !== id ? 0 : height[yy * w + xx]!)
      const gx = (hAt(x + 1, y) - hAt(x - 1, y)) / 2
      const gy = (hAt(x, y + 1) - hAt(x, y - 1)) / 2
      const n = normalize3([-gx, -gy, 1])
      const lambert = n[0] * L[0] + n[1] * L[1] + n[2] * L[2]
      // t > 0: facing the light more than a flat surface. Hand shading keeps most of a form in its
      // base tone, a band of shadow on the side away from the light, and a small highlight.
      const t = (lambert - flat) / (1 - flat + 1e-6)
      let s = 0
      if (t < -0.1) s = -Math.min(strength, (-t - 0.1) * strength * 2.6 + 0.5)
      else if (t > 0.42) s = Math.min(Math.max(1, strength - 0.5), (t - 0.42) * strength * 2.2 + 0.5)
      if (s > 0 && options.highlights === false) s = 0
      if (s < 0 && options.shadows === false) s = 0
      let steps: number
      if (options.dither) {
        const frac = s - Math.floor(s)
        steps = Math.floor(s) + (frac > ditherThreshold('checker', x, y) ? 1 : 0)
      } else steps = Math.round(s)
      const v = model.shift(src[i]!, -steps)
      if (v !== r.data[i]) {
        r.data[i] = v
        changed++
      }
    }
  }
  return changed
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

/** Isolated pixels: drawn pixels with no same-colored neighbour (8-connected). */
export function findStrays(r: Raster, options: { mode?: 'noise' | 'all'; model?: PaletteModel; ignore?: number[] } = {}): number[] {
  const { width: w, height: h, data } = r
  const out: number[] = []
  const ignore = new Set(options.ignore ?? [])
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const v = data[i]!
      if (!v || ignore.has(v)) continue
      let same = 0
      let opaque4 = 0
      const around = new Map<number, number>()
      for (const [dx, dy] of N8) {
        const xx = x + dx
        const yy = y + dy
        const u = xx >= 0 && yy >= 0 && xx < w && yy < h ? data[yy * w + xx]! : 0
        if (u === v) same++
        if (Math.abs(dx) + Math.abs(dy) === 1) {
          if (u) opaque4++
          around.set(u, (around.get(u) ?? 0) + 1)
        }
      }
      if (same) continue
      if (options.mode === 'all' || !opaque4) {
        out.push(i)
        continue
      }
      // Noise: a lone pixel close in lightness to what surrounds it (not a deliberate highlight or eye).
      const model = options.model
      if (!model) continue
      const sur = [...around.entries()].sort((a, b) => b[1] - a[1])[0]![0]
      // One ramp step from what surrounds it (two or more steps reads as a deliberate glint or eye).
      if (sur && model.rampOf[sur] === model.rampOf[v] && Math.abs(model.posOf[sur]! - model.posOf[v]!) <= 1) out.push(i)
    }
  }
  return out
}

/** Replaces stray pixels with their most common orthogonal neighbour. Returns pixels changed. */
export function removeStrays(r: Raster, options: { mode?: 'noise' | 'all'; model?: PaletteModel; ignore?: number[]; mask?: Uint8Array | null } = {}): number {
  const strays = findStrays(r, options)
  const src = r.data.slice()
  let changed = 0
  for (const i of strays) {
    if (options.mask && !options.mask[i]) continue
    const x = i % r.width
    const y = (i - x) / r.width
    const counts = new Map<number, number>()
    for (const [dx, dy] of N4) {
      const xx = x + dx
      const yy = y + dy
      const u = xx >= 0 && yy >= 0 && xx < r.width && yy < r.height ? src[yy * r.width + xx]! : 0
      counts.set(u, (counts.get(u) ?? 0) + 1)
    }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]![0]
    if (r.data[i] !== best) {
      r.data[i] = best
      changed++
    }
  }
  return changed
}

/**
 * Corner pixels of 1 px lines that make a stroke look doubled (an "L" in
 * a staircase). Square corners of shapes are not reported.
 */
export function findJaggies(r: Raster, values?: readonly number[]): number[] {
  const { width: w, height: h, data } = r
  const only = values ? new Set(values) : null
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && y < h ? data[y * w + x]! : 0)
  const out: number[] = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = at(x, y)
      if (!v || (only && !only.has(v))) continue
      const hs = [-1, 1].filter((d) => at(x + d, y) === v)
      const vs = [-1, 1].filter((d) => at(x, y + d) === v)
      if (hs.length !== 1 || vs.length !== 1) continue
      const hx = hs[0]!
      const vy = vs[0]!
      if (at(x + hx, y + vy) === v || at(x - hx, y - vy) === v) continue
      const stair = at(x - hx, y + vy) === v || at(x + hx, y - vy) === v
      if (stair) out.push(y * w + x)
    }
  }
  return out
}

/** Removes doubled corners on lines (see `findJaggies`), filling them with what lies beside them. */
export function fixJaggies(r: Raster, options: { values?: readonly number[]; mask?: Uint8Array | null } = {}): number {
  let changed = 0
  // Repeat: removing one corner can expose the next one.
  for (let round = 0; round < 3; round++) {
    const found = findJaggies(r, options.values)
    if (!found.length) break
    const src = r.data.slice()
    let any = 0
    for (const i of found) {
      if (options.mask && !options.mask[i]) continue
      const x = i % r.width
      const y = (i - x) / r.width
      const v = src[i]!
      // Still a corner after earlier removals in this round?
      const hs = [-1, 1].filter((d) => r.data[y * r.width + x + d] === v && x + d >= 0 && x + d < r.width)
      const vs = [-1, 1].filter((d) => y + d >= 0 && y + d < r.height && r.data[(y + d) * r.width + x] === v)
      if (hs.length !== 1 || vs.length !== 1) continue
      const counts = new Map<number, number>()
      for (const [dx, dy] of N4) {
        const xx = x + dx
        const yy = y + dy
        const u = xx >= 0 && yy >= 0 && xx < r.width && yy < r.height ? r.data[yy * r.width + xx]! : 0
        if (u !== v) counts.set(u, (counts.get(u) ?? 0) + 1)
      }
      const fill = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0
      r.data[i] = fill
      changed++
      any++
    }
    if (!any) break
  }
  return changed
}

/**
 * Anti-aliasing removal: colors used by few pixels that sit between two
 * other colors (lightness in between) become the nearer one; semi-
 * transparent edge pixels become transparent or opaque.
 */
export function removeAntiAliasing(r: Raster, model: PaletteModel, options: { maxShare?: number; mask?: Uint8Array | null } = {}): number {
  const { width: w, height: h } = r
  const src = r.data.slice()
  const counts = new Uint32Array(256)
  let opaque = 0
  for (const v of src) if (v) {
    counts[v]!++
    opaque++
  }
  const limit = Math.max(3, Math.round(opaque * (options.maxShare ?? 0.03)))
  let changed = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const v = src[i]!
      if (!v || (options.mask && !options.mask[i])) continue
      const alpha = model.colors[v]?.[3] ?? 255
      const around: number[] = []
      for (const [dx, dy] of N4) {
        const xx = x + dx
        const yy = y + dy
        around.push(xx >= 0 && yy >= 0 && xx < w && yy < h ? src[yy * w + xx]! : 0)
      }
      if (alpha < 255) {
        const next = alpha < 128 || around.includes(0) && alpha < 200 ? 0 : (around.find((u) => u && (model.colors[u]?.[3] ?? 0) === 255) ?? 0)
        if (next !== v) {
          r.data[i] = next
          changed++
        }
        continue
      }
      if (counts[v]! > limit) continue
      const others = [...new Set(around.filter((u) => u !== v))]
      if (others.length < 2) continue
      // Between two neighbours in lightness: an in-between (anti-aliasing) color.
      let best = -1
      let bestScore = Infinity
      for (let a = 0; a < others.length; a++) {
        for (let b = a + 1; b < others.length; b++) {
          const la = others[a] ? model.light[others[a]!]! : 1.2
          const lb = others[b] ? model.light[others[b]!]! : 1.2
          const lv = model.light[v]!
          if (lv < Math.min(la, lb) - 0.02 || lv > Math.max(la, lb) + 0.02) continue
          const pick = Math.abs(la - lv) <= Math.abs(lb - lv) ? others[a]! : others[b]!
          const score = Math.abs((pick ? model.light[pick]! : 1.2) - lv)
          if (score < bestScore) {
            bestScore = score
            best = pick
          }
        }
      }
      if (best >= 0 && best !== v) {
        r.data[i] = best
        changed++
      }
    }
  }
  return changed
}

// --- RGBA entry points (imported images, 3D renders) ------------------------------------------------

/** Palette, ramps and options for running the helpers on RGBA images. */
export interface RgbaPalette {
  colors: readonly Rgba[]
  ramps?: readonly { colors: readonly number[] }[]
}

/** Snaps an RGBA image to the palette, outlines it and returns RGBA. */
export function rgbaOutline(img: RgbaImage, palette: RgbaPalette, options: OutlineOptions = {}): RgbaImage {
  const r = snapToPalette(img, palette.colors)
  outline(r, buildPaletteModel(palette.colors, palette.ramps), options)
  return indexedToRgba(r, palette.colors)
}

/** Snaps an RGBA image to the palette and runs the clean-up passes (anti-aliasing, strays, jaggies). */
export function rgbaCleanup(img: RgbaImage, palette: RgbaPalette): RgbaImage {
  const r = snapToPalette(img, palette.colors)
  const model = buildPaletteModel(palette.colors, palette.ramps)
  removeAntiAliasing(r, model)
  removeStrays(r, { model, mode: 'noise' })
  fixJaggies(r)
  return indexedToRgba(r, palette.colors)
}
