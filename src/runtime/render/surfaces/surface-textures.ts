/**
 * The textures of built-in materials for layered (rich) surfaces, made by
 * the engine at any size: tileable, deterministic (same pixels in the
 * editor, the game and tests) and made to read under light:
 *
 *   albedo  RGBA8: color relative to the material's color (0.8 = exactly
 *           its color, so tints stay true), height 0..1 in alpha (1 high:
 *           layers settle into the low parts)
 *   data    RGBA8: tangent normal X/Y (OpenGL, +Y up) in R/G, roughness
 *           multiplier in B (128 = the material's roughness), crevice depth
 *           in A (0 flat or high, 255 deep in a crack)
 *
 * Every built-in but water and glass draws with these (the plain-shader
 * textures in builtin-textures.ts are derived from them).
 */
import { BUILTIN_INFO, type BuiltinMaterial } from '@shared/material'
import { fbmTile, rng, worleyTile } from '../world/noise'

export interface SurfacePixels {
  size: number
  albedo: Uint8Array
  data: Uint8Array
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t

type RGB = [number, number, number]

/** What a generator gives per pixel: linear-ish 0..1 color, height, roughness multiplier. */
export interface Field {
  r: Float32Array
  g: Float32Array
  b: Float32Array
  height: Float32Array
  rough: Float32Array
  /** Normal strength (height units per texel at 256 px, scaled with size). */
  bump: number
  /** Normals from the inverse height (cracks look cut in while their mask stays high). */
  invertNormal?: boolean
}

function hex(color: string): RGB {
  const c = color.length === 4 ? `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}` : color
  const v = Number.parseInt(c.slice(1, 7), 16)
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]
}

/** Cellular noise with the two nearest distances and the nearest cell's random id (tileable). */
export function cellsTile(size: number, cells: number, seed: number, jitter = 1): { f1: Float32Array; f2: Float32Array; id: Float32Array } {
  const next = rng(seed)
  const points = new Float32Array(cells * cells * 3)
  for (let i = 0; i < cells * cells; i++) {
    points[i * 3] = 0.5 + (next() - 0.5) * jitter
    points[i * 3 + 1] = 0.5 + (next() - 0.5) * jitter
    points[i * 3 + 2] = next()
  }
  const f1 = new Float32Array(size * size)
  const f2 = new Float32Array(size * size)
  const id = new Float32Array(size * size)
  const scale = cells / size
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x * scale
      const py = y * scale
      const cx = Math.floor(px)
      const cy = Math.floor(py)
      let best = 9
      let second = 9
      let bestId = 0
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const gx = cx + ox
          const gy = cy + oy
          const wx = ((gx % cells) + cells) % cells
          const wy = ((gy % cells) + cells) % cells
          const i = (wy * cells + wx) * 3
          const dx = gx + points[i]! - px
          const dy = gy + points[i + 1]! - py
          const d = dx * dx + dy * dy
          if (d < best) {
            second = best
            best = d
            bestId = points[i + 2]!
          } else if (d < second) second = d
        }
      }
      const o = y * size + x
      f1[o] = Math.sqrt(best)
      f2[o] = Math.sqrt(second)
      id[o] = bestId
    }
  }
  return { f1, f2, id }
}

/** Running bond (bricks, slabs, boards): edge distance in pixels to the nearest joint, and a random id per piece. */
function bondTile(size: number, cols: number, rows: number, seed: number, offset = 0.5): { edge: Float32Array; id: Float32Array; u: Float32Array; v: Float32Array } {
  const next = rng(seed)
  const ids = new Float32Array(cols * rows * 2)
  for (let i = 0; i < ids.length; i++) ids[i] = next()
  const edge = new Float32Array(size * size)
  const id = new Float32Array(size * size)
  const uu = new Float32Array(size * size)
  const vv = new Float32Array(size * size)
  const cw = size / cols
  const rh = size / rows
  for (let y = 0; y < size; y++) {
    const fy = y / rh
    const row = Math.floor(fy)
    const ry = fy - row
    for (let x = 0; x < size; x++) {
      let fx = x / cw + (row % 2 ? offset : 0)
      fx = ((fx % cols) + cols) % cols
      const col = Math.floor(fx)
      const rx = fx - col
      const o = y * size + x
      edge[o] = Math.min(rx * cw, (1 - rx) * cw, ry * rh, (1 - ry) * rh)
      id[o] = ids[(row % rows) * cols + col]!
      uu[o] = rx
      vv[o] = ry
    }
  }
  return { edge, id, u: uu, v: vv }
}

function blank(n: number): Float32Array {
  return new Float32Array(n)
}

/** Fills color from a palette mix: base, a second color by `t`, brightness by `shade`. */
function paint(f: Field, i: number, a: RGB, b: RGB, t: number, shade: number): void {
  f.r[i] = (a[0] + (b[0] - a[0]) * t) * shade
  f.g[i] = (a[1] + (b[1] - a[1]) * t) * shade
  f.b[i] = (a[2] + (b[2] - a[2]) * t) * shade
}

function newField(n: number, bump: number): Field {
  return { r: blank(n), g: blank(n), b: blank(n), height: blank(n), rough: new Float32Array(n).fill(1), bump }
}

const wrapPx = (v: number, S: number) => ((v % S) + S) % S
const fract = (v: number) => v - Math.floor(v)

/** Stretches values to 0..1 (fractal noise sits around the middle; patterns need its full range). */
export function stretch(a: Float32Array): Float32Array {
  let lo = Infinity
  let hi = -Infinity
  for (const v of a) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  const span = Math.max(1e-5, hi - lo)
  const out = new Float32Array(a.length)
  for (let i = 0; i < a.length; i++) out[i] = (a[i]! - lo) / span
  return out
}

/** One random value per pixel row, softened over `blur` rows (wrapping): streaks that run along U. */
function rowStreaks(S: number, seed: number, blur: number): Float32Array {
  const next = rng(seed)
  const raw = new Float32Array(S)
  for (let i = 0; i < S; i++) raw[i] = next()
  const out = new Float32Array(S)
  for (let i = 0; i < S; i++) {
    let acc = 0
    for (let k = -blur; k <= blur; k++) acc += raw[wrapPx(i + k, S)]!
    out[i] = acc / (blur * 2 + 1)
  }
  return stretch(out)
}

/**
 * Rows of pieces (bricks, boards, slabs), tileable. Per pixel: distance to the nearest joint across U and
 * across V as fractions of the tile, the piece's place (0..1 along each axis), its length (fraction of the
 * tile) and two random values. `pieces` gives equal pieces in running bond; otherwise lengths are random.
 */
interface Rows {
  du: Float32Array
  dv: Float32Array
  pu: Float32Array
  pv: Float32Array
  len: Float32Array
  id: Float32Array
  id2: Float32Array
}
function rowsTile(S: number, rows: number, seed: number, opts: { pieces?: number; minLen?: number; maxLen?: number; jitter?: number }): Rows {
  const next = rng(seed)
  const n = S * S
  const out: Rows = { du: blank(n), dv: blank(n), pu: blank(n), pv: blank(n), len: blank(n), id: blank(n), id2: blank(n) }
  const rowDu = new Float32Array(rows * S)
  const rowPu = new Float32Array(rows * S)
  const rowLen = new Float32Array(rows * S)
  const rowId = new Float32Array(rows * S)
  const rowId2 = new Float32Array(rows * S)
  for (let r = 0; r < rows; r++) {
    const cum = [0]
    let offset: number
    if (opts.pieces) {
      for (let k = 1; k <= opts.pieces; k++) cum.push(k / opts.pieces)
      offset = ((r % 2) * 0.5 + (next() - 0.5) * (opts.jitter ?? 0)) / opts.pieces
    } else {
      const lo = opts.minLen ?? 0.3
      const hi = opts.maxLen ?? 0.6
      let sum = 0
      const widths: number[] = []
      while (sum < 1 - lo * 0.5) {
        const w = lo + next() * (hi - lo)
        widths.push(w)
        sum += w
      }
      let acc = 0
      for (const w of widths) cum.push((acc += w / sum))
      offset = next()
    }
    const ids = cum.slice(1).map(() => [next(), next()] as const)
    for (let x = 0; x < S; x++) {
      const t = fract((x + 0.5) / S - offset)
      let j = 0
      while (j < cum.length - 2 && t >= cum[j + 1]!) j++
      const a = cum[j]!
      const b = cum[j + 1]!
      const o = r * S + x
      rowDu[o] = Math.min(t - a, b - t)
      rowPu[o] = (t - a) / (b - a)
      rowLen[o] = b - a
      rowId[o] = ids[j]![0]
      rowId2[o] = ids[j]![1]
    }
  }
  for (let y = 0; y < S; y++) {
    const fy = ((y + 0.5) / S) * rows
    const r = Math.min(rows - 1, Math.floor(fy))
    const rv = fy - r
    for (let x = 0; x < S; x++) {
      const i = y * S + x
      const o = r * S + x
      out.du[i] = rowDu[o]!
      out.dv[i] = Math.min(rv, 1 - rv) / rows
      out.pu[i] = rowPu[o]!
      out.pv[i] = rv
      out.len[i] = rowLen[o]!
      out.id[i] = rowId[o]!
      out.id2[i] = rowId2[o]!
    }
  }
  return out
}

/**
 * A tapered stroke (grass blade, needle, twig) from (x0, y0) along `angle`, `len` and `width` in pixels,
 * wrapping at the edges. It lies on what is already there: color, height and roughness blend by coverage.
 */
export function stroke(f: Field, S: number, x0: number, y0: number, angle: number, len: number, width: number, col: RGB, level: number, o: { taper?: number; rise?: number; rough?: number; dark?: number } = {}): void {
  const ca = Math.cos(angle)
  const sa = Math.sin(angle)
  const taper = o.taper ?? 0.85
  const rise = o.rise ?? 0.2
  const dark = o.dark ?? 0.3
  const m = width + 1
  const x1 = x0 + ca * len
  const y1 = y0 + sa * len
  const minX = Math.floor(Math.min(x0, x1) - m)
  const maxX = Math.ceil(Math.max(x0, x1) + m)
  const minY = Math.floor(Math.min(y0, y1) - m)
  const maxY = Math.ceil(Math.max(y0, y1) + m)
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const dx = px + 0.5 - x0
      const dy = py + 0.5 - y0
      const lx = dx * ca + dy * sa
      if (lx < 0 || lx > len) continue
      const ly = -dx * sa + dy * ca
      const s = lx / len
      const hw = Math.max(0.35, width * 0.5 * (1 - s * taper))
      const cov = clamp01(hw - Math.abs(ly) + 0.5)
      if (cov <= 0) continue
      const i = wrapPx(py, S) * S + wrapPx(px, S)
      const across = Math.min(1, Math.abs(ly) / hw)
      const shade = (1 - dark) + dark * s
      f.r[i] = mix(f.r[i]!, col[0] * shade, cov)
      f.g[i] = mix(f.g[i]!, col[1] * shade, cov)
      f.b[i] = mix(f.b[i]!, col[2] * shade, cov)
      f.height[i] = mix(f.height[i]!, level + s * rise + (1 - across * across) * 0.05, cov)
      f.rough[i] = mix(f.rough[i]!, o.rough ?? 1, cov)
    }
  }
}

/**
 * Straight wood grain across V (it runs along U): thin dark late-wood lines, pores, and lines that bend
 * around knots. `v` is meters across the grain, `u` meters along it; returns late-wood 0..1 and a knot core 0..1.
 */
function grainAt(u: number, v: number, phase: number, spacing: number, warp: number, knots: readonly { u: number; v: number; r: number }[]): { late: number; knot: number } {
  let pos = v / spacing + phase + warp
  let knot = 0
  for (const k of knots) {
    const dx = (u - k.u) / (k.r * 3.2)
    const dy = (v - k.v) / k.r
    const d2 = dx * dx + dy * dy
    // Lines swell around the knot (rings), and its core is dark and round.
    pos += Math.exp(-d2 * 1.2) * 2.2 * Math.sign(v - k.v || 1) * -1 + Math.exp(-d2 * 0.6) * 1.5
    const cx = (u - k.u) / k.r
    const cy = (v - k.v) / (k.r * 0.8)
    knot = Math.max(knot, smooth(1, 0.35, Math.hypot(cx, cy)))
  }
  const t = fract(pos)
  const late = smooth(0.62, 0.85, t) * (1 - smooth(0.88, 1, t))
  return { late, knot }
}

/**
 * Generators, one per built-in, at real-world scale: `tileSize` meters per tile (BUILTIN_INFO), so a brick is
 * about 21 cm long, a board 18 cm wide, a cobble 12-20 cm, a leaf 5-10 cm. Colors are near the material color
 * (pack keeps them relative to it) and stay restrained; height drives normals and where layers settle.
 */
function generate(name: BuiltinMaterial, S: number, tile?: readonly [number, number]): Field {
  const n = S * S
  const info = BUILTIN_INFO[name].fields
  const base = hex(info.color ?? '#ffffff')
  const [tw, th] = tile ?? info.tileSize ?? [1, 1]
  const shift = (r: number, g: number, b: number): RGB => [base[0] * r, base[1] * g, base[2] * b]
  const set = (f: Field, i: number, c: RGB, k = 1) => {
    f.r[i] = c[0] * k
    f.g[i] = c[1] * k
    f.b[i] = c[2] * k
  }
  const lerp = (a: RGB, b: RGB, t: number): RGB => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)]
  switch (name) {
    case 'ground': {
      // Packed earth: mottled soil, grit, small stones 1-4 cm half sunk in, damp darker hollows.
      const f = newField(n, 2.6)
      const low = stretch(fbmTile(S, { cells: 3, octaves: 6, seed: 11 }))
      const mid = stretch(fbmTile(S, { cells: 14, octaves: 4, seed: 14 }))
      const grit = fbmTile(S, { cells: 180, octaves: 2, seed: 13 })
      const peb = cellsTile(S, 46, 12, 0.9)
      const tiny = cellsTile(S, 110, 15, 1)
      for (let i = 0; i < n; i++) {
        const p1 = peb.id[i]! > 0.66 ? smooth(0.42, 0.2, peb.f1[i]! + (grit[i]! - 0.5) * 0.15) : 0
        const p2 = tiny.id[i]! > 0.72 ? smooth(0.36, 0.16, tiny.f1[i]!) : 0
        const damp = smooth(0.62, 0.85, 1 - low[i]!)
        const h = low[i]! * 0.3 + mid[i]! * 0.25 + grit[i]! * 0.2 + p1 * 0.55 + p2 * 0.22
        f.height[i] = h
        const soil = lerp(shift(0.86, 0.84, 0.82), shift(1.12, 1.07, 1.0), mid[i]!)
        set(f, i, soil, (0.82 + grit[i]! * 0.34) * (1 - damp * 0.2))
        if (p1 + p2 > 0.05) {
          const k = Math.max(p1, p2)
          const stone = lerp(shift(1.12, 1.14, 1.18), shift(0.9, 0.88, 0.86), fract(peb.id[i]! * 17.3))
          f.r[i] = mix(f.r[i]!, stone[0] * (0.8 + k * 0.3), smooth(0, 0.3, k))
          f.g[i] = mix(f.g[i]!, stone[1] * (0.8 + k * 0.3), smooth(0, 0.3, k))
          f.b[i] = mix(f.b[i]!, stone[2] * (0.8 + k * 0.3), smooth(0, 0.3, k))
        }
        f.rough[i] = 1.02 - Math.max(p1, p2) * 0.15 - damp * 0.08
      }
      return f
    }
    case 'grass': {
      // Short meadow turf seen from above: thousands of blades 2-6 cm over dark soil, some dry.
      const f = newField(n, 2.2)
      const soil = fbmTile(S, { cells: 8, octaves: 4, seed: 21 })
      const dry = stretch(fbmTile(S, { cells: 3, octaves: 4, seed: 24 }))
      for (let i = 0; i < n; i++) {
        f.height[i] = soil[i]! * 0.12
        set(f, i, shift(0.5, 0.46, 0.42), 0.8 + soil[i]! * 0.3)
      }
      const next = rng(22)
      const pxm = S / tw
      const count = Math.round(11000 * (tw * th) / 2.25)
      const greens: RGB[] = [shift(0.92, 1.05, 0.82), shift(0.72, 0.86, 0.66), shift(1.1, 1.12, 0.78), shift(0.82, 0.98, 0.7)]
      const straw = shift(1.25, 1.12, 0.95)
      for (let k = 0; k < count; k++) {
        const x = next() * S
        const y = next() * S
        const d = dry[wrapPx(Math.floor(y), S) * S + wrapPx(Math.floor(x), S)]!
        const isDry = next() < 0.04 + smooth(0.6, 0.95, d) * 0.3
        const col = isDry ? straw : greens[Math.floor(next() * greens.length)]!
        const len = (0.02 + next() * 0.04) * pxm
        const wid = Math.max(1, (0.003 + next() * 0.0025) * pxm)
        stroke(f, S, x, y, next() * Math.PI * 2, len, wid, col, 0.25 + (k / count) * 0.6, { rise: 0.15, dark: 0.35, rough: isDry ? 0.95 : 0.9 })
      }
      return f
    }
    case 'stone': {
      // Cut stone slabs 40 cm wide, 45-75 cm long, chipped edges, fine grained, each a little different.
      const f = newField(n, 3)
      const slabs = rowsTile(S, Math.max(1, Math.round(th / 0.4)), 31, { minLen: 0.19, maxLen: 0.32 })
      const mottle = stretch(fbmTile(S, { cells: 10, octaves: 5, seed: 32 }))
      const chip = fbmTile(S, { cells: 36, octaves: 3, seed: 33 })
      const speck = fbmTile(S, { cells: 260, octaves: 1, seed: 34 })
      const wear = stretch(fbmTile(S, { cells: 4, octaves: 4, seed: 35 }))
      const joint = 0.007
      for (let i = 0; i < n; i++) {
        const e = Math.min(slabs.du[i]! * tw, slabs.dv[i]! * th) + (chip[i]! - 0.5) * 0.014
        const m = smooth(joint * 0.5, joint * 1.4, e)
        const bevel = smooth(joint * 0.5, joint + 0.02, e)
        const id = slabs.id[i]!
        const tilt = (slabs.pu[i]! - 0.5) * (slabs.id2[i]! - 0.5) * 0.2 + (slabs.pv[i]! - 0.5) * (id - 0.5) * 0.2
        f.height[i] = m * (0.62 + bevel * 0.18 + mottle[i]! * 0.08 + speck[i]! * 0.04 + tilt) + (1 - m) * (0.08 + chip[i]! * 0.08)
        const tone = 0.84 + id * 0.24
        const hue = lerp(shift(1.04, 1.0, 0.95), shift(0.96, 0.99, 1.04), slabs.id2[i]!)
        const fleck = speck[i]! > 0.68 ? 0.82 : speck[i]! < 0.3 ? 1.08 : 1
        if (m > 0.5) set(f, i, hue, tone * (0.9 + mottle[i]! * 0.18) * fleck * (1 - (1 - bevel) * 0.08))
        else set(f, i, shift(0.6, 0.58, 0.55), 0.85 + chip[i]! * 0.3)
        f.rough[i] = m > 0.5 ? 0.92 + speck[i]! * 0.1 - wear[i]! * 0.12 : 1.1
      }
      return f
    }
    case 'rock': {
      // Natural rock: rough ridged surface, faint layering, fractures large and small.
      const f = newField(n, 3.6)
      const big = cellsTile(S, 4, 41, 1)
      const mid = cellsTile(S, 11, 43, 1)
      const rough = stretch(fbmTile(S, { cells: 8, octaves: 7, seed: 42 }))
      const warp = fbmTile(S, { cells: 3, octaves: 4, seed: 44 })
      const fine = fbmTile(S, { cells: 120, octaves: 2, seed: 45 })
      const keep = stretch(fbmTile(S, { cells: 5, octaves: 3, seed: 46 }))
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const i = y * S + x
          const ridged = 1 - Math.abs(rough[i]! * 2 - 1)
          const strata = fract((y / S) * 7 + warp[i]! * 2.2)
          const ledge = smooth(0, 0.1, strata) * (1 - strata * 0.35)
          // Fractures that wander and stop (not a cell pattern): warped, and only where `keep` allows.
          const crackA = smooth(0.03, 0.0, Math.abs(big.f2[i]! - big.f1[i]! + (warp[i]! - 0.5) * 0.06)) * smooth(0.35, 0.6, keep[i]!)
          const crackB = smooth(0.02, 0.0, Math.abs(mid.f2[i]! - mid.f1[i]! + (fine[i]! - 0.5) * 0.04)) * smooth(0.55, 0.8, keep[i]!) * 0.7
          const h = ridged * 0.4 + rough[i]! * 0.2 + ledge * 0.2 + fine[i]! * 0.1 - crackA * 0.35 - crackB * 0.22
          f.height[i] = h
          const band = smooth(0.3, 0.8, fract((y / S) * 3.5 + warp[i]! * 1.4))
          const c = lerp(shift(0.9, 0.89, 0.87), shift(1.1, 1.06, 0.99), band * 0.7 + big.id[i]! * 0.3)
          set(f, i, c, (0.72 + h * 0.4) * (1 - crackA * 0.35 - crackB * 0.2) * (0.92 + fine[i]! * 0.16))
          f.rough[i] = 0.95 + fine[i]! * 0.1 - ridged * 0.06
        }
      }
      return f
    }
    case 'wood': {
      // A block of planed wood: straight fine grain along U, pores, two knots per square meter.
      const f = newField(n, 1.4)
      const warp = fbmTile(S, { cells: 3, octaves: 3, seed: 51 })
      const fine = fbmTile(S, { cells: 90, octaves: 2, seed: 52 })
      const pores = rowStreaks(S, 57, 1)
      const tone = stretch(fbmTile(S, { cells: 4, octaves: 3, seed: 58 }))
      const knots = [{ u: tw * 0.3, v: th * 0.62, r: 0.012 }, { u: tw * 0.78, v: th * 0.2, r: 0.009 }]
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const i = y * S + x
          const g = grainAt((x / S) * tw, (y / S) * th, 0, 0.011, warp[i]! * 0.8, knots)
          f.height[i] = 0.6 - g.late * 0.12 - pores[y]! * 0.08 + fine[i]! * 0.06 - g.knot * 0.1
          const c = lerp(shift(1.1, 1.06, 1.0), shift(0.92, 0.9, 0.92), tone[i]!)
          set(f, i, c, (1 - g.late * 0.3) * (0.92 + pores[y]! * 0.12) * (0.94 + fine[i]! * 0.1) * (1 - g.knot * 0.5))
          f.rough[i] = 0.95 + g.late * 0.08 + pores[y]! * 0.06
        }
      }
      return f
    }
    case 'planks': {
      // Floor boards 18 cm wide, 0.8-1.6 m long with staggered ends, straight grain, few knots,
      // dark gaps, edges worn round and paler, two nails at each end.
      const f = newField(n, 2.2)
      const rows = Math.max(1, Math.round(th / 0.18))
      const boardW = th / rows
      const boards = rowsTile(S, rows, 53, { minLen: 0.34, maxLen: 0.68 })
      const warp = fbmTile(S, { cells: 4, octaves: 3, seed: 51 })
      const fine = fbmTile(S, { cells: 120, octaves: 2, seed: 52 })
      const stain = stretch(fbmTile(S, { cells: 5, octaves: 4, seed: 56 }))
      const pores = rowStreaks(S, 55, 1)
      const gap = 0.0035
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const i = y * S + x
          const id = boards.id[i]!
          const id2 = boards.id2[i]!
          const lenM = boards.len[i]! * tw
          const uM = boards.pu[i]! * lenM
          const vM = boards.pv[i]! * boardW
          const eu = boards.du[i]! * tw
          const ev = boards.dv[i]! * th
          const e = Math.min(eu + 0.0015, ev)
          const seam = smooth(gap * 0.45, gap * 1.1, e)
          const round = smooth(gap * 0.6, gap + 0.007, e)
          const knots = id2 > 0.62 ? [{ u: (0.2 + fract(id2 * 7.31) * 0.6) * lenM, v: (0.25 + fract(id * 13.7) * 0.5) * boardW, r: 0.006 + fract(id * 5.1) * 0.006 }] : []
          const g = grainAt(uM, vM, id * 9, 0.006 + id2 * 0.004, warp[i]! * 0.7, knots)
          let nail = 0
          for (const nu of [0.03, lenM - 0.03]) for (const nv of [boardW * 0.28, boardW * 0.72]) nail = Math.max(nail, smooth(0.0032, 0.002, Math.hypot(uM - nu, vM - nv)))
          const cup = -((boards.pv[i]! - 0.5) ** 2) * 0.25
          f.height[i] = seam * (0.68 + round * 0.18 + cup - g.late * 0.05 - pores[y]! * 0.04 + fine[i]! * 0.03 - g.knot * 0.05 - nail * 0.06)
          const tone = 0.8 + id * 0.32
          const c = lerp(shift(1.06, 1.0, 0.94), shift(0.94, 0.93, 0.98), id2)
          let k = tone * (1 - g.late * 0.32) * (0.9 + pores[y]! * 0.14) * (0.94 + fine[i]! * 0.1) * (0.88 + stain[i]! * 0.16) * (1 - g.knot * 0.55)
          k *= 1 + (1 - round) * seam * 0.14
          set(f, i, c, k)
          if (nail > 0) set(f, i, lerp([f.r[i]!, f.g[i]!, f.b[i]!], [0.2, 0.2, 0.21], nail))
          if (seam < 1) set(f, i, lerp(shift(0.16, 0.15, 0.15), [f.r[i]!, f.g[i]!, f.b[i]!], seam))
          f.rough[i] = seam < 0.5 ? 1.1 : 0.95 + g.late * 0.08 - (1 - round) * 0.12 - nail * 0.4
        }
      }
      return f
    }
    case 'metal': {
      // Brushed steel: fine streaks along U, soft smudges, a few light scratches.
      const f = newField(n, 0.7)
      const streak = rowStreaks(S, 61, 0)
      const soft = rowStreaks(S, 64, 3)
      const smudge = stretch(fbmTile(S, { cells: 3, octaves: 5, seed: 62 }))
      const fine = fbmTile(S, { cells: 64, octaves: 2, seed: 63 })
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const i = y * S + x
          const b = streak[y]! * 0.6 + soft[y]! * 0.25 + fine[i]! * 0.15
          f.height[i] = 0.6 + b * 0.12
          set(f, i, shift(1, 1, 1), 0.93 + b * 0.09 - smudge[i]! * 0.04)
          f.rough[i] = 0.75 + b * 0.35 + smudge[i]! * 0.45
        }
      }
      const next = rng(65)
      for (let k = 0; k < 36; k++) stroke(f, S, next() * S, next() * S, next() * Math.PI, (0.03 + next() * 0.12) * (S / tw), 1, shift(1.08, 1.08, 1.08), 0.58, { taper: 0.2, rise: 0, dark: 0, rough: 0.5 })
      return f
    }
    case 'brick': {
      // 21.5 x 6.5 cm bricks, 1 cm sandy mortar joints set back; every brick a little different, some burnt.
      const f = newField(n, 3.2)
      const rows = Math.max(1, Math.round(th / 0.075))
      const cols = Math.max(1, Math.round(tw / 0.225))
      const bricks = rowsTile(S, rows, 71, { pieces: cols, jitter: 0.08 })
      const blotch = stretch(fbmTile(S, { cells: 30, octaves: 4, seed: 72 }))
      const chip = fbmTile(S, { cells: 48, octaves: 3, seed: 73 })
      const speck = fbmTile(S, { cells: 240, octaves: 1, seed: 74 })
      const pits = cellsTile(S, 90, 75, 1)
      const grit = fbmTile(S, { cells: 200, octaves: 1, seed: 76 })
      const mortar = 0.005
      for (let i = 0; i < n; i++) {
        const e = Math.min(bricks.du[i]! * tw, bricks.dv[i]! * th) + (chip[i]! - 0.5) * 0.007
        const m = smooth(mortar * 0.7, mortar * 1.3, e)
        const bevel = smooth(mortar * 0.7, mortar + 0.012, e)
        const id = bricks.id[i]!
        const pit = pits.id[i]! > 0.8 ? smooth(0.25, 0.08, pits.f1[i]!) : 0
        f.height[i] = m * (0.66 + bevel * 0.16 + blotch[i]! * 0.1 + speck[i]! * 0.04 - pit * 0.18) + (1 - m) * (0.1 + grit[i]! * 0.08)
        if (m > 0.5) {
          const c: RGB = id < 0.04 ? shift(0.76, 0.7, 0.7) : id < 0.12 ? shift(1.1, 1.07, 1.02) : lerp(shift(1.04, 0.98, 0.95), shift(0.9, 0.9, 0.92), bricks.id2[i]!)
          const fleck = speck[i]! > 0.7 ? 0.78 : 1
          set(f, i, c, (0.88 + blotch[i]! * 0.18) * fleck * (1 - pit * 0.3) * (1 - (1 - bevel) * 0.06))
        } else set(f, i, [0.52, 0.47, 0.4], 0.88 + grit[i]! * 0.22)
        f.rough[i] = m > 0.5 ? 0.95 + speck[i]! * 0.08 : 1.1
      }
      return f
    }
    case 'sand': {
      // Fine sand: wind ripples about 9 cm apart, grain, a few darker grains.
      const f = newField(n, 1.6)
      const warp = fbmTile(S, { cells: 3, octaves: 5, seed: 81 })
      const grains = fbmTile(S, { cells: 260, octaves: 1, seed: 82 })
      const tone = stretch(fbmTile(S, { cells: 4, octaves: 4, seed: 83 }))
      const waves = Math.max(1, Math.round(tw / 0.09))
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = y * S + x
        const s = fract((x / S) * waves + warp[i]! * 3)
        const ripple = smooth(0, 0.72, s) * (1 - smooth(0.72, 1, s))
        f.height[i] = ripple * 0.55 + grains[i]! * 0.25 + tone[i]! * 0.2
        const dark = grains[i]! > 0.74 ? 0.86 : 1
        set(f, i, lerp(shift(0.94, 0.93, 0.92), shift(1.06, 1.04, 1.0), ripple * 0.6 + tone[i]! * 0.4), (0.92 + grains[i]! * 0.12) * dark)
        f.rough[i] = 0.98 + (grains[i]! - 0.5) * 0.08
      }
      return f
    }
    case 'snow': {
      // Wind-shaped snow: soft drifts, small crusts, glints, faintly blue in the hollows.
      const f = newField(n, 1.3)
      const drifts = stretch(fbmTile(S, { cells: 3, octaves: 6, seed: 91 }))
      const crust = fbmTile(S, { cells: 24, octaves: 3, seed: 93 })
      const sparkle = fbmTile(S, { cells: 300, octaves: 1, seed: 92 })
      for (let i = 0; i < n; i++) {
        const h = drifts[i]! * 0.7 + crust[i]! * 0.3
        f.height[i] = h
        set(f, i, lerp(shift(0.9, 0.94, 1.0), shift(1.02, 1.02, 1.01), h), 1)
        f.rough[i] = sparkle[i]! > 0.76 ? 0.4 : 1
      }
      return f
    }
    case 'plaster': {
      // Hand-troweled plaster: soft trowel plateaus, fine stipple, faint stains.
      const f = newField(n, 1.1)
      const trowel = stretch(fbmTile(S, { cells: 5, octaves: 4, seed: 102 }))
      const stipple = fbmTile(S, { cells: 150, octaves: 2, seed: 101 })
      const stain = stretch(fbmTile(S, { cells: 3, octaves: 5, seed: 103 }))
      for (let i = 0; i < n; i++) {
        const plate = smooth(0.42, 0.58, trowel[i]!)
        f.height[i] = plate * 0.45 + stipple[i]! * 0.4 + trowel[i]! * 0.15
        set(f, i, lerp(shift(1.02, 1.01, 1.0), shift(0.93, 0.91, 0.89), smooth(0.55, 0.9, stain[i]!)), 0.95 + stipple[i]! * 0.08 + plate * 0.02)
        f.rough[i] = 0.95 + stipple[i]! * 0.1 - plate * 0.05
      }
      return f
    }
    case 'moss': {
      // Moss cushions 2-6 cm, fibrous, lighter at the tips, darker between, a few brown dead bits.
      const f = newField(n, 3)
      const cush = cellsTile(S, Math.round(tw * 26), 111, 1)
      const fuzz = fbmTile(S, { cells: 220, octaves: 2, seed: 112 })
      const tint = stretch(fbmTile(S, { cells: 4, octaves: 4, seed: 113 }))
      const tuft = fbmTile(S, { cells: 70, octaves: 2, seed: 114 })
      for (let i = 0; i < n; i++) {
        const dome = smooth(0.75, 0.05, cush.f1[i]!)
        const h = dome * 0.5 + tuft[i]! * 0.25 + fuzz[i]! * 0.25
        f.height[i] = h
        const c = lerp(shift(0.62, 0.66, 0.6), shift(1.18, 1.16, 1.0), smooth(0.3, 0.9, h))
        const brown = smooth(0.78, 0.92, tint[i]!) * (cush.id[i]! > 0.7 ? 1 : 0.3)
        set(f, i, lerp(c, shift(1.0, 0.82, 0.86), brown), 0.82 + fuzz[i]! * 0.3)
        f.rough[i] = 1
      }
      return f
    }
    case 'dirt': {
      // Loose dry dirt: crumbly clods, grit, small stones, bits of twig.
      const f = newField(n, 2.6)
      const low = stretch(fbmTile(S, { cells: 4, octaves: 6, seed: 121 }))
      const grit = fbmTile(S, { cells: 200, octaves: 2, seed: 122 })
      const clods = cellsTile(S, Math.round(tw * 30), 123, 1)
      const stones = cellsTile(S, Math.round(tw * 60), 124, 1)
      for (let i = 0; i < n; i++) {
        const clod = clods.id[i]! > 0.55 ? smooth(0.55, 0.15, clods.f1[i]!) : 0
        const stone = stones.id[i]! > 0.88 ? smooth(0.32, 0.14, stones.f1[i]!) : 0
        f.height[i] = low[i]! * 0.35 + grit[i]! * 0.25 + clod * 0.3 + stone * 0.4
        set(f, i, lerp(shift(0.84, 0.82, 0.8), shift(1.12, 1.08, 1.02), low[i]! * 0.6 + clod * 0.4), 0.8 + grit[i]! * 0.35)
        if (stone > 0.05) set(f, i, lerp([f.r[i]!, f.g[i]!, f.b[i]!], shift(1.2, 1.22, 1.24), smooth(0, 0.4, stone)))
        f.rough[i] = 1.05 - stone * 0.15
      }
      const next = rng(125)
      const pxm = S / tw
      for (let k = 0; k < Math.round(16 * tw * th); k++) stroke(f, S, next() * S, next() * S, next() * Math.PI * 2, (0.03 + next() * 0.07) * pxm, Math.max(1, 0.004 * pxm), shift(0.62, 0.55, 0.5), 0.75, { taper: 0.3, rise: 0.05, dark: 0.2 })
      return f
    }
    case 'mud': {
      // Wet trodden mud: smeared ridges, glossy darker puddled hollows, grit and small stones.
      const f = newField(n, 1.6)
      const warp = fbmTile(S, { cells: 3, octaves: 5, seed: 131 })
      const smear = stretch(fbmTile(S, { cells: 6, octaves: 5, seed: 132 }))
      const grit = fbmTile(S, { cells: 160, octaves: 2, seed: 133 })
      const stones = cellsTile(S, Math.round(tw * 30), 134, 1)
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = y * S + x
        const streak = 0.5 + 0.5 * Math.sin(((x / S) * 7 + warp[i]! * 4 + smear[i]! * 2) * Math.PI * 2)
        const stone = stones.id[i]! > 0.9 ? smooth(0.3, 0.12, stones.f1[i]!) : 0
        const h = smear[i]! * 0.55 + streak * 0.2 + grit[i]! * 0.12 + stone * 0.4
        f.height[i] = h
        const wet = smooth(0.4, 0.22, h)
        set(f, i, lerp(shift(1.06, 1.04, 1.0), shift(0.72, 0.7, 0.7), wet), 0.86 + grit[i]! * 0.22)
        if (stone > 0.05) set(f, i, lerp([f.r[i]!, f.g[i]!, f.b[i]!], shift(1.2, 1.2, 1.2), smooth(0, 0.4, stone)))
        f.rough[i] = mix(1.1, 0.25, wet)
      }
      return f
    }
    case 'gravel': {
      // Loose gravel, stones 1-3 cm of mixed colors, dark gaps between them.
      const f = newField(n, 3.2)
      const stones = cellsTile(S, Math.round(tw * 50), 141, 1)
      const fine = fbmTile(S, { cells: 90, octaves: 3, seed: 142 })
      const palette: RGB[] = [shift(1, 1, 1), shift(1.12, 1.08, 1.0), shift(0.82, 0.8, 0.8), shift(1.18, 1.16, 1.14), shift(1.08, 0.95, 0.85), shift(0.7, 0.7, 0.72)]
      for (let i = 0; i < n; i++) {
        const edge = stones.f2[i]! - stones.f1[i]!
        const dome = smooth(0.0, 0.42, edge + (fine[i]! - 0.5) * 0.08)
        const h = 1 - (1 - dome) * (1 - dome)
        f.height[i] = h * (0.8 + fine[i]! * 0.2)
        const id = stones.id[i]!
        set(f, i, palette[Math.floor(id * palette.length)]!, dome < 0.15 ? 0.35 : 0.72 + h * 0.32 + (fine[i]! - 0.5) * 0.18)
        f.rough[i] = dome < 0.15 ? 1.1 : 0.9 + fine[i]! * 0.12
      }
      return f
    }
    case 'cobbles': {
      // Rounded paving stones 12-20 cm, worn smooth on top, set in dark sandy joints.
      const f = newField(n, 3.4)
      const cells = Math.max(2, Math.round(tw / 0.16))
      const stones = cellsTile(S, cells, 151, 0.7)
      const mottle = stretch(fbmTile(S, { cells: 20, octaves: 5, seed: 152 }))
      const grout = fbmTile(S, { cells: 160, octaves: 2, seed: 153 })
      const speck = fbmTile(S, { cells: 260, octaves: 1, seed: 154 })
      const palette: RGB[] = [shift(1, 1, 1), shift(1.1, 1.04, 0.95), shift(0.9, 0.92, 0.98), shift(0.78, 0.76, 0.75), shift(1.15, 1.12, 1.08), shift(1.04, 0.96, 0.9)]
      for (let i = 0; i < n; i++) {
        const edge = stones.f2[i]! - stones.f1[i]! + (mottle[i]! - 0.5) * 0.05
        const dome = smooth(0.04, 0.42, edge)
        const h = 1 - (1 - dome) ** 2.2
        f.height[i] = dome > 0.02 ? h * (0.82 + mottle[i]! * 0.12 + speck[i]! * 0.06) : grout[i]! * 0.08
        if (dome < 0.05) set(f, i, shift(0.56, 0.52, 0.48), 0.85 + grout[i]! * 0.3)
        else {
          const fleck = speck[i]! > 0.72 ? 0.85 : 1
          set(f, i, palette[Math.floor(stones.id[i]! * palette.length)]!, (0.78 + h * 0.22) * (0.9 + mottle[i]! * 0.18) * fleck)
        }
        f.rough[i] = dome < 0.05 ? 1.12 : 0.95 - h * 0.18 + speck[i]! * 0.06
      }
      return f
    }
    case 'leaves':
      return leaves(S, base, tw)
    case 'rust': {
      // Corroded steel: dark brown crust, slightly redder flaking patches, pits; restrained, never glowing.
      const f = newField(n, 2.6)
      const flakes = cellsTile(S, Math.round(tw * 24), 161, 1)
      const blot = stretch(fbmTile(S, { cells: 6, octaves: 6, seed: 162 }))
      const pits = cellsTile(S, Math.round(tw * 110), 163, 1)
      const fine = fbmTile(S, { cells: 180, octaves: 2, seed: 164 })
      for (let i = 0; i < n; i++) {
        const flakeEdge = smooth(0.06, 0.0, flakes.f2[i]! - flakes.f1[i]! + (fine[i]! - 0.5) * 0.04)
        const lifted = flakes.id[i]! > 0.6 ? 1 : 0
        const pit = pits.id[i]! > 0.75 ? smooth(0.3, 0.1, pits.f1[i]!) : 0
        const h = blot[i]! * 0.4 + lifted * 0.18 * (1 - flakeEdge) + fine[i]! * 0.22 - pit * 0.3
        f.height[i] = h
        const c = lerp(shift(0.68, 0.66, 0.7), shift(1.14, 1.08, 0.96), smooth(0.25, 0.85, blot[i]! * 0.7 + lifted * 0.3))
        set(f, i, c, (0.82 + fine[i]! * 0.3) * (1 - pit * 0.45) * (1 - flakeEdge * 0.25))
        f.rough[i] = 1.05 - pit * 0.1
      }
      return f
    }
    case 'concrete': {
      // Cast concrete: sand and small stones showing, bug holes, cloudy tone, faint water streaks.
      const f = newField(n, 1.5)
      const cloud = stretch(fbmTile(S, { cells: 4, octaves: 6, seed: 171 }))
      const agg = cellsTile(S, Math.round(tw * 70), 172, 1)
      const holes = cellsTile(S, Math.round(tw * 40), 174, 1)
      const fine = fbmTile(S, { cells: 220, octaves: 2, seed: 173 })
      const streaks = rowStreaks(S, 175, 2)
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = y * S + x
        const stone = agg.id[i]! > 0.6 ? smooth(0.42, 0.25, agg.f1[i]!) : 0
        const hole = holes.id[i]! > 0.86 ? smooth(0.2, 0.1, holes.f1[i]!) : 0
        const streak = smooth(0.55, 0.95, streaks[x]!) * smooth(0.3, 0.8, cloud[i]!)
        f.height[i] = 0.6 + cloud[i]! * 0.1 + fine[i]! * 0.15 + stone * 0.08 - hole * 0.5
        const sc = fract(agg.id[i]! * 13.7)
        const c = lerp(shift(1.03, 1.02, 1.0), shift(0.9, 0.89, 0.88), cloud[i]!)
        set(f, i, stone > 0.1 ? lerp(c, sc > 0.5 ? shift(1.12, 1.1, 1.06) : shift(0.82, 0.8, 0.78), stone * 0.6) : c, (0.92 + fine[i]! * 0.14) * (1 - hole * 0.5) * (1 - streak * 0.1))
        f.rough[i] = 1 + (fine[i]! - 0.5) * 0.12 - stone * 0.06
      }
      return f
    }
    case 'cracks': {
      const f = newField(n, 2.8)
      f.invertNormal = true
      const big = cellsTile(S, 4, 181, 1)
      const small = cellsTile(S, 11, 182, 1)
      const warp = fbmTile(S, { cells: 8, octaves: 4, seed: 183 })
      const keep = fbmTile(S, { cells: 5, octaves: 3, seed: 184 })
      for (let i = 0; i < n; i++) {
        const a = smooth(0.04, 0.008, Math.abs(big.f2[i]! - big.f1[i]! + (warp[i]! - 0.5) * 0.03))
        const b = smooth(0.03, 0.006, Math.abs(small.f2[i]! - small.f1[i]! + (warp[i]! - 0.5) * 0.025)) * smooth(0.45, 0.6, keep[i]!)
        const crack = Math.max(a, b * 0.85)
        f.height[i] = crack
        set(f, i, base, 0.6)
        f.rough[i] = 1
      }
      return f
    }
    case 'water':
    case 'glass':
    default: {
      const f = newField(n, 1)
      const n1 = fbmTile(S, { cells: 4, octaves: 5, seed: 111 })
      for (let i = 0; i < n; i++) {
        f.height[i] = n1[i]!
        set(f, i, base)
      }
      return f
    }
  }
}

/**
 * Leaf litter: overlapping fallen leaves 5-10 cm (narrow and broad, curled, each with a midrib), pine
 * needles and a few twigs over dark soil, wrapping at the edges. Later leaves lie on top.
 */
function leaves(S: number, base: RGB, tile: number): Field {
  const n = S * S
  const f = newField(n, 2.4)
  const ground = fbmTile(S, { cells: 8, octaves: 4, seed: 191 })
  // Absolute colors, then relative to the material color (pack divides by it).
  const ref: RGB = [0.5, 0.41, 0.22]
  const rel = (c: RGB): RGB => [(c[0] * base[0]) / ref[0], (c[1] * base[1]) / ref[1], (c[2] * base[2]) / ref[2]]
  for (let i = 0; i < n; i++) {
    f.height[i] = ground[i]! * 0.1
    const c = rel([0.2, 0.15, 0.1])
    f.r[i] = c[0] * (0.8 + ground[i]! * 0.4)
    f.g[i] = c[1] * (0.8 + ground[i]! * 0.4)
    f.b[i] = c[2] * (0.8 + ground[i]! * 0.4)
  }
  const palette: RGB[] = [
    [0.5, 0.33, 0.17],
    [0.6, 0.45, 0.2],
    [0.48, 0.24, 0.13],
    [0.6, 0.5, 0.24],
    [0.36, 0.25, 0.14],
    [0.54, 0.4, 0.22],
    [0.44, 0.38, 0.2],
  ].map((c) => rel(c as RGB))
  const next = rng(192)
  const pxm = S / tile
  // Needles first (under the leaves), then leaves, a few twigs on top.
  const needles = Math.round(900 * tile * tile)
  for (let k = 0; k < needles; k++) {
    stroke(f, S, next() * S, next() * S, next() * Math.PI * 2, (0.025 + next() * 0.025) * pxm, Math.max(0.8, 0.0012 * pxm), rel([0.45 + next() * 0.1, 0.28, 0.14]), 0.12 + next() * 0.1, { taper: 0.3, rise: 0.02, dark: 0.15, rough: 0.9 })
  }
  const count = Math.round(820 * tile * tile)
  for (let k = 0; k < count; k++) {
    const cx = next() * S
    const cy = next() * S
    const angle = next() * Math.PI * 2
    const len = (0.05 + next() * 0.05) * pxm
    const broad = next() < 0.45
    const wid = len * (broad ? 0.55 + next() * 0.15 : 0.32 + next() * 0.1)
    const color = palette[Math.floor(next() * palette.length)]!
    const shade = 0.78 + next() * 0.32
    const level = 0.25 + (k / count) * 0.7
    const curl = 0.1 + next() * 0.15
    const ca = Math.cos(angle)
    const sa = Math.sin(angle)
    const r = Math.ceil(len * 0.55 + wid) + 1
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const lx = (dx * ca + dy * sa) / (len * 0.5)
        const ly = (-dx * sa + dy * ca) / (wid * 0.5)
        if (lx <= -1 || lx >= 1) continue
        // Pointed at the tip (lx 1), rounder at the stalk end.
        const halfW = Math.sqrt(1 - lx * lx) * (broad ? 1 - Math.max(0, lx) * 0.35 : 1 - Math.abs(lx) * 0.25)
        const across = Math.abs(ly) / Math.max(halfW, 1e-3)
        const cov = clamp01((1 - across) * halfW * wid * 0.5 + 0.5)
        if (cov <= 0) continue
        const i = wrapPx(Math.round(cy + dy), S) * S + wrapPx(Math.round(cx + dx), S)
        const rib = Math.abs(ly) < 0.07 ? 0.78 : 1
        const vein = Math.abs(fract((lx * 3 + Math.abs(ly) * 2) * 1.5) - 0.5) < 0.06 ? 0.92 : 1
        const k2 = shade * rib * vein * (0.88 + across * 0.18)
        f.r[i] = mix(f.r[i]!, color[0] * k2, cov)
        f.g[i] = mix(f.g[i]!, color[1] * k2, cov)
        f.b[i] = mix(f.b[i]!, color[2] * k2, cov)
        f.height[i] = mix(f.height[i]!, level + across * across * curl - (rib < 1 ? 0.02 : 0), cov)
        f.rough[i] = mix(f.rough[i]!, 0.82, cov)
      }
    }
    // The stalk.
    if (next() < 0.7) stroke(f, S, cx - ca * len * 0.5, cy - sa * len * 0.5, angle + Math.PI, len * 0.18, 1, [color[0] * 0.6, color[1] * 0.6, color[2] * 0.6], level, { taper: 0.4, rise: 0, dark: 0 })
  }
  const twigs = Math.round(14 * tile * tile)
  for (let k = 0; k < twigs; k++) {
    stroke(f, S, next() * S, next() * S, next() * Math.PI * 2, (0.06 + next() * 0.12) * pxm, Math.max(1, (0.003 + next() * 0.003) * pxm), rel([0.3, 0.22, 0.15]), 0.95, { taper: 0.4, rise: 0.02, dark: 0.25, rough: 0.95 })
  }
  return f
}

/** Box blur that wraps (tileable), radius in pixels. */
function blurWrap(src: Float32Array, S: number, radius: number): Float32Array {
  const tmp = new Float32Array(S * S)
  const out = new Float32Array(S * S)
  const w = radius * 2 + 1
  for (let y = 0; y < S; y++) {
    let acc = 0
    for (let k = -radius; k <= radius; k++) acc += src[y * S + ((k + S) % S)]!
    for (let x = 0; x < S; x++) {
      tmp[y * S + x] = acc / w
      acc += src[y * S + ((x + radius + 1) % S)]! - src[y * S + ((x - radius + S) % S)]!
    }
  }
  for (let x = 0; x < S; x++) {
    let acc = 0
    for (let k = -radius; k <= radius; k++) acc += tmp[((k + S) % S) * S + x]!
    for (let y = 0; y < S; y++) {
      out[y * S + x] = acc / w
      acc += tmp[((y + radius + 1) % S) * S + x]! - tmp[((y - radius + S) % S) * S + x]!
    }
  }
  return out
}

/** Packs a field: color relative to the material color, height, normals, roughness, crevices. */
function pack(field: Field, S: number, name: BuiltinMaterial): SurfacePixels {
  const n = S * S
  const albedo = new Uint8Array(n * 4)
  const data = new Uint8Array(n * 4)
  const base = hex(BUILTIN_INFO[name].fields.color ?? '#ffffff')
  const h = field.height
  // Normalize heights to the full range (layer blending compares them).
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < n; i++) {
    lo = Math.min(lo, h[i]!)
    hi = Math.max(hi, h[i]!)
  }
  const span = Math.max(1e-4, hi - lo)
  const hn = new Float32Array(n)
  for (let i = 0; i < n; i++) hn[i] = (h[i]! - lo) / span
  const broad = blurWrap(hn, S, Math.max(2, Math.round(S / 48)))
  const bump = field.bump * (S / 256) * span * (field.invertNormal ? -1 : 1)
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x
      const o = i * 4
      albedo[o] = Math.round(clamp01((field.r[i]! / Math.max(base[0], 0.02)) * 0.8) * 255)
      albedo[o + 1] = Math.round(clamp01((field.g[i]! / Math.max(base[1], 0.02)) * 0.8) * 255)
      albedo[o + 2] = Math.round(clamp01((field.b[i]! / Math.max(base[2], 0.02)) * 0.8) * 255)
      albedo[o + 3] = Math.round(hn[i]! * 255)
      const xl = hn[y * S + ((x + S - 1) % S)]!
      const xr = hn[y * S + ((x + 1) % S)]!
      const yu = hn[((y + S - 1) % S) * S + x]!
      const yd = hn[((y + 1) % S) * S + x]!
      const dx = (xr - xl) * bump
      const dy = (yd - yu) * bump
      const len = Math.hypot(dx, dy, 1)
      data[o] = Math.round((-dx / len * 0.5 + 0.5) * 255)
      data[o + 1] = Math.round((dy / len * 0.5 + 0.5) * 255)
      data[o + 2] = Math.round(clamp01(field.rough[i]! * 0.5) * 255)
      // Crevices: how far below its surroundings a point is (and low overall).
      // Cracks are themselves the crevices (their height is the mask of the lines).
      const crevice = field.invertNormal ? hn[i]! : clamp01((broad[i]! - hn[i]!) * 4 + (0.35 - hn[i]!) * 0.8)
      data[o + 3] = Math.round(crevice * 255)
    }
  }
  return { size: S, albedo, data }
}

const cache = new Map<string, SurfacePixels>()

/**
 * The raw generator output (linear color, height, roughness multiplier) of a built-in drawn over `tile`
 * meters instead of its own tile size: the terrain's ground layers are made from these (one family).
 */
export function surfaceField(name: BuiltinMaterial, size: number, tile: readonly [number, number]): Field {
  return generate(name, size, tile)
}

/** Pixels of a built-in material for layered surfaces at `size` (a power of two), made once per page. */
export function surfacePixels(name: BuiltinMaterial, size = 512): SurfacePixels {
  const key = `${name}|${size}`
  let pixels = cache.get(key)
  if (!pixels) {
    pixels = pack(generate(name, size), size, name)
    cache.set(key, pixels)
  }
  return pixels
}

/** A small close-up grain shared by every rich material: RG normal, B brightness, A unused. */
export function detailPixels(size = 256): Uint8Array {
  const key = `detail|${size}`
  const hit = cache.get(key)
  if (hit) return hit.data
  const fine = fbmTile(size, { cells: 32, octaves: 3, seed: 901 })
  const grit = worleyTile(size, { cells: 48, seed: 902 })
  const data = new Uint8Array(size * size * 4)
  const h = new Float32Array(size * size)
  for (let i = 0; i < h.length; i++) h[i] = fine[i]! * 0.7 + smooth(0.0, 0.5, grit[i]!) * 0.3
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const dx = (h[y * size + ((x + 1) % size)]! - h[y * size + ((x + size - 1) % size)]!) * 3
      const dy = (h[((y + 1) % size) * size + x]! - h[((y + size - 1) % size) * size + x]!) * 3
      const len = Math.hypot(dx, dy, 1)
      data[i * 4] = Math.round((-dx / len * 0.5 + 0.5) * 255)
      data[i * 4 + 1] = Math.round((dy / len * 0.5 + 0.5) * 255)
      data[i * 4 + 2] = Math.round(clamp01(0.5 + (h[i]! - 0.5) * 0.6) * 255)
      data[i * 4 + 3] = 255
    }
  }
  cache.set(key, { size, albedo: new Uint8Array(0), data })
  return data
}
