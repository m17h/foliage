/**
 * Recovering the true pixels of "fake" pixel art: art drawn as pixel art
 * but delivered big (AI image generators, screenshots, resized exports).
 * Each art pixel is a blurry, slightly uneven block, the grid drifts across
 * the image, colors are noisy, and there is usually a flat backdrop.
 *
 * 1. Edges: how much the image changes between neighbouring columns and
 *    rows, above the noise floor; the faint 8-pixel lines of JPEG blocks are
 *    toned down.
 * 2. Trial cell sizes: peaks of how periodic the edges are (over the whole
 *    image and over tiles, so a drifting grid still shows), the best few in
 *    every octave, and multiples and fractions of the strongest.
 * 3. Lines: for each size, dynamic programming puts each grid line on local
 *    edges while keeping the spacing near the size; in narrow bands across
 *    the image the lines then follow the edges' centres, so grids whose
 *    lines bend are followed too.
 * 4. Choosing the size (a description length): per axis, flat cells must
 *    explain each row's (column's) cell cores, and each cell costs a little;
 *    then in 2D over the best few pairs of sizes (fractions pay four times
 *    the cells, stretched and squeezed grids pay for every deviation). So
 *    multiples, which blur detail into one cell, and fractions, which pay
 *    for cells they don't need, both lose. Width and height are chosen
 *    separately (slightly non-square cells work). When color changes fall
 *    almost only on every other line, the art was drawn at twice that size
 *    (an AI drew a few details at half a pixel): every other line goes.
 * 5. Is it pixel art at all: the same lines shifted by half a cell must
 *    explain the image clearly worse, and the edges must run along rows and
 *    columns. Paintings, photos, smooth renders, UI and sprites that are
 *    already 1:1 fail this.
 * 6. Colors: the dominant color of each cell's core, pooled in OKLab, with a
 *    confidence (the share of the core that agrees); colors that differ only
 *    by noise merge (rare ones more readily).
 * 7. Background: flooded from the border in small color steps, only through
 *    openings at least two cells wide, so areas the subject encloses in the
 *    backdrop color (a face in shadow) and outlines that differ from the
 *    backdrop even slightly stay.
 */
import { rgbToOklab, type Lab, type Rgba } from './color'
import { newImage, type Rgba8 } from './compose'
import type { RgbaImage } from './png'

// --- types ----------------------------------------------------------------------------------------

/** Grid lines of one axis; lines bend when `bands` has more than one entry. */
export interface GridAxis {
  /** Average size of a cell in image pixels (may be fractional). */
  cell: number
  /** Line positions (cell boundaries), `count + 1` of them, at the middle of the image. */
  lines: number[]
  /**
   * The same lines measured in bands across the other axis (center of the
   * band on that axis, and the line positions there); positions between
   * band centers are interpolated.
   */
  bands: { at: number; lines: number[] }[]
}

export interface GridFit {
  x: GridAxis
  y: GridAxis
  columns: number
  rows: number
  /** 0..1: how sure it is that this is pixel art with this grid (1 = clean grid). */
  confidence: number
  /** Other cell sizes that explain the image nearly as well (for "bigger / smaller pixels"). */
  alternatives: { cellW: number; cellH: number; columns: number; rows: number }[]
}

export interface DetectOptions {
  /** Force the cell size (image pixels per art pixel); one number for square cells. */
  cell?: number | [number, number]
  /** Smallest cell size considered (default 2). */
  minCell?: number
}

// --- the working image ----------------------------------------------------------------------------

interface Work {
  w: number
  h: number
  /** Premultiplied RGB and alpha, 0..255. */
  pm: Uint8ClampedArray
  /** Change to the previous column / row (sum over channels, noise floor removed). */
  ex: Float32Array
  ey: Float32Array
  /** Squared per-pixel noise (summed over channels), for scoring fits. */
  noise2: number
  /** Running sums of ex down the rows (row r: rows before r) and of ey across the columns, for band profiles. */
  sumX: Float64Array
  sumY: Float64Array
}

const WORK = new WeakMap<RgbaImage, Work>()

function prepare(img: RgbaImage): Work {
  const cached = WORK.get(img)
  if (cached) return cached
  const { width: w, height: h, data } = img
  const pm = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    const a = data[i * 4 + 3]!
    const f = a / 255
    pm[i * 4] = data[i * 4]! * f
    pm[i * 4 + 1] = data[i * 4 + 1]! * f
    pm[i * 4 + 2] = data[i * 4 + 2]! * f
    pm[i * 4 + 3] = a
  }
  const dx = new Float32Array(w * h)
  const dy = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const o = i * 4
      if (x > 0) dx[i] = Math.abs(pm[o]! - pm[o - 4]!) + Math.abs(pm[o + 1]! - pm[o - 3]!) + Math.abs(pm[o + 2]! - pm[o - 2]!) + Math.abs(pm[o + 3]! - pm[o - 1]!)
      if (y > 0) {
        const p = o - w * 4
        dy[i] = Math.abs(pm[o]! - pm[p]!) + Math.abs(pm[o + 1]! - pm[p + 1]!) + Math.abs(pm[o + 2]! - pm[p + 2]!) + Math.abs(pm[o + 3]! - pm[p + 3]!)
      }
    }
  }
  // Noise floor: most neighbouring pixels of pixel art are inside the same cell, so the typical
  // difference between neighbours is grain (noise, compression), not edges.
  const sample: number[] = []
  const step = Math.max(1, Math.floor((w * h) / 40000))
  for (let i = 0; i < w * h; i += step) sample.push(dx[i]!, dy[i]!)
  sample.sort((a, b) => a - b)
  const median = sample[Math.floor(sample.length / 2)] ?? 0
  const upper = sample[Math.floor(sample.length * 0.75)] ?? 0
  const floor = Math.max(6, median * 1.5 + 2, upper)
  const ex = new Float32Array(w * h)
  const ey = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) {
    // Capped so a few very strong edges (a black outline on white) don't outvote the rest.
    ex[i] = Math.min(160, Math.max(0, dx[i]! - floor))
    ey[i] = Math.min(160, Math.max(0, dy[i]! - floor))
  }
  // JPEG blocking: compression leaves faint edges every 8 pixels that line up over the whole image
  // and can outvote the art's real (drifting) grid. When the 8-pixel columns and rows carry clearly
  // more edge than the others, they are toned down to about the others' level (pixel art scaled by
  // exactly 8 has all its edges there, so it is only scaled, not changed).
  const residue = (e: Float32Array, axis: 'x' | 'y') => {
    const sums = new Float64Array(8)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sums[(axis === 'x' ? x : y) & 7]! += e[y * w + x]!
    let rest = 0
    for (let r = 1; r < 8; r++) rest += sums[r]! / 7
    return sums[0]! > 0 ? rest / sums[0]! : 1
  }
  const fx = residue(ex, 'x')
  const fy = residue(ey, 'y')
  if (fx < 0.8 && fy < 0.8 && w >= 64 && h >= 64) {
    const kx = Math.max(0.35, fx)
    const ky = Math.max(0.35, fy)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if ((x & 7) === 0) ex[y * w + x]! *= kx
        if ((y & 7) === 0) ey[y * w + x]! *= ky
      }
    }
  }
  // Per-pixel noise (squared, all channels) from the typical neighbour difference: d ~ sqrt(2) * noise per channel.
  const perChannel = Math.max(2, median / 4 / Math.SQRT2 * 1.25)
  const sumX = new Float64Array((h + 1) * w)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sumX[(y + 1) * w + x] = sumX[y * w + x]! + ex[y * w + x]!
  const sumY = new Float64Array((w + 1) * h)
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) sumY[(x + 1) * h + y] = sumY[x * h + y]! + ey[y * w + x]!
  const work: Work = { w, h, pm, ex, ey, noise2: perChannel * perChannel * 4, sumX, sumY }
  WORK.set(img, work)
  return work
}

/**
 * How axis-aligned the image's edges are (-1..1, by edge strength): the
 * boundaries of upscaled pixel art run along rows and columns (cos 4θ = 1),
 * those of paintings, photos and smooth shapes run every way (about 0).
 */
function axisAlignment(work: Work): number {
  const { w, h, pm } = work
  const lum = (i: number) => pm[i * 4]! + pm[i * 4 + 1]! + pm[i * 4 + 2]! + pm[i * 4 + 3]!
  let sum = 0
  let weight = 0
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 250000)))
  for (let y = 1; y < h - 1; y += step) {
    for (let x = 1; x < w - 1; x += step) {
      const i = y * w + x
      const gx = lum(i - w + 1) + 2 * lum(i + 1) + lum(i + w + 1) - lum(i - w - 1) - 2 * lum(i - 1) - lum(i + w - 1)
      const gy = lum(i + w - 1) + 2 * lum(i + w) + lum(i + w + 1) - lum(i - w - 1) - 2 * lum(i - w) - lum(i - w + 1)
      const m2 = gx * gx + gy * gy
      if (m2 < 1600) continue
      const c2 = (gx * gx - gy * gy) / m2
      const m = Math.sqrt(m2)
      sum += m * (2 * c2 * c2 - 1)
      weight += m
    }
  }
  return weight ? sum / weight : 0
}

/** Edge profile along `axis` over a band of the other axis. */
function profile(work: Work, axis: 'x' | 'y', from = 0, to = axis === 'x' ? work.h : work.w): Float64Array {
  const { w, h } = work
  const n = axis === 'x' ? w : h
  const across = axis === 'x' ? h : w
  const sums = axis === 'x' ? work.sumX : work.sumY
  const a = Math.max(0, Math.min(across, Math.floor(from)))
  const b = Math.max(a, Math.min(across, Math.ceil(to)))
  const out = new Float64Array(n + 1)
  for (let i = 1; i < n; i++) out[i] = sums[b * n + i]! - sums[a * n + i]!
  return out
}

// --- cell size candidates -------------------------------------------------------------------------

/** How strongly `e[from..to)` repeats every `p` pixels (0..1). */
function comb(e: Float64Array, p: number, from = 0, to = e.length): number {
  let re = 0
  let im = 0
  let t = 0
  const k = (2 * Math.PI) / p
  const ck = Math.cos(k)
  const sk = Math.sin(k)
  let c = Math.cos(k * from)
  let s = Math.sin(k * from)
  for (let a = from; a < to; a++) {
    const v = e[a]!
    if (v) {
      re += v * c
      im += v * s
      t += v
    }
    const nc = c * ck - s * sk
    s = s * ck + c * sk
    c = nc
  }
  return t ? Math.hypot(re, im) / t : 0
}

/**
 * Trial cell sizes for one axis: peaks of how periodic the edges are, over
 * the whole image and over 3x3 tiles each with its own phase (a drifting
 * grid smears the whole-image peak but not the tiles'), the best few in
 * every octave of sizes, and multiples and fractions of the strongest
 * (the fit decides between them).
 */
function candidatePitches(work: Work, axis: 'x' | 'y', minP: number, maxP: number): number[] {
  const n = axis === 'x' ? work.w : work.h
  const across = axis === 'x' ? work.h : work.w
  const whole = profile(work, axis)
  const tiles: { e: Float64Array; from: number; to: number; w: number }[] = []
  let total = 0
  for (let b = 0; b < 3; b++) {
    const band = profile(work, axis, Math.floor((b * across) / 3), Math.floor(((b + 1) * across) / 3))
    for (let s = 0; s < 3; s++) {
      const from = Math.floor((s * n) / 3)
      const to = Math.floor(((s + 1) * n) / 3)
      let w = 0
      for (let a = from; a < to; a++) w += band[a]!
      total += w
      tiles.push({ e: band, from, to, w })
    }
  }
  const spec: [number, number][] = []
  for (let p = minP; p <= maxP; p *= 1.004) {
    let v = comb(whole, p) * 0.5
    // Tiles too short for a few cells of this size say nothing about it.
    if (total > 0 && n / 3 >= p * 4) for (const t of tiles) if (t.w) v += (comb(t.e, p, t.from, t.to) * t.w * 0.5) / total
    spec.push([p, v])
  }
  if (!spec.length) return []
  const best = Math.max(...spec.map((v) => v[1]))
  const peaks: [number, number][] = []
  for (let i = 0; i < spec.length; i++) {
    const v = spec[i]![1]
    if (v < best * 0.15) continue
    if ((i === 0 || v >= spec[i - 1]![1]) && (i === spec.length - 1 || v >= spec[i + 1]![1])) peaks.push(spec[i]!)
  }
  peaks.sort((a, b) => b[1] - a[1])
  const out: number[] = []
  const add = (p: number) => {
    if (p < minP * 0.98 || p > maxP * 1.02) return
    if (out.some((q) => Math.abs(q - p) / p < 0.025)) return
    out.push(p)
  }
  for (const [p] of peaks.slice(0, 5)) add(p)
  for (let lo = minP; lo < maxP; lo *= 2) for (const [p] of peaks.filter(([q]) => q >= lo && q < lo * 2).slice(0, 2)) add(p)
  for (const [p] of peaks.slice(0, 3)) for (const f of [2, 3, 1 / 2, 1 / 3, 3 / 2, 2 / 3]) add(p * f)
  return out
}

// --- grid lines -----------------------------------------------------------------------------------

function smoothGain(e: Float64Array, pitch: number): Float64Array {
  const n = e.length
  const r = Math.max(1, Math.round(pitch * 0.06))
  const sm = new Float64Array(n)
  for (let a = 0; a < n; a++) {
    let s = 0
    for (let k = -r; k <= r; k++) {
      const v = e[a + k]
      if (v) s += v * (1 - Math.abs(k) / (r + 1))
    }
    sm[a] = s
  }
  let top = 0
  for (const v of sm) top = Math.max(top, v)
  const out = new Float64Array(n)
  if (top > 0) for (let a = 0; a < n; a++) out[a] = Math.sqrt(sm[a]! / top)
  return out
}

function gapRange(pitch: number): [number, number] {
  if (pitch < 5) return [Math.max(1, Math.floor(pitch)), Math.ceil(pitch)]
  return [Math.max(2, Math.floor(pitch * 0.72)), Math.ceil(pitch * 1.28)]
}

/**
 * Grid lines along an axis of length `n`: each line sits on local edges,
 * spacing stays near `pitch` (a squared penalty). Returns cell boundaries
 * from 0 to n; edge cells narrower than half a cell are merged away.
 */
function placeLines(gain: Float64Array, n: number, pitch: number): number[] {
  const [lo, hi] = gapRange(pitch)
  const score = new Float64Array(n + 1).fill(-Infinity)
  const prev = new Int32Array(n + 1).fill(-1)
  for (let a = 0; a <= Math.min(n, hi); a++) score[a] = gain[a] ?? 0
  for (let a = lo; a <= n; a++) {
    for (let g = lo; g <= hi && a - g >= 0; g++) {
      const q = (g - pitch) / pitch
      const v = score[a - g]! + (gain[a] ?? 0) - 6 * q * q
      if (v > score[a]!) {
        score[a] = v
        prev[a] = a - g
      }
    }
  }
  let end = n
  for (let a = n; a >= Math.max(0, n - hi); a--) if (score[a]! > score[end]!) end = a
  const out: number[] = []
  for (let a = end; a >= 0; a = prev[a]!) {
    out.unshift(a)
    if (prev[a]! < 0) break
  }
  if (out[0]! >= pitch * 0.5) out.unshift(0)
  else out[0] = 0
  if (n - out[out.length - 1]! >= pitch * 0.5) out.push(n)
  else out[out.length - 1] = n
  return out
}

/**
 * The same lines measured again in narrow overlapping bands across the
 * other axis, so lines that bend (a grid warped by the generator) are
 * followed. Bands are fitted from the band with the most edges outwards,
 * each starting from its neighbour, so a slow bend can add up to more than
 * a cell. In each band a line moves to the centre of the edge energy near
 * it (sub-pixel, unaffected by blur width); a line with no edge nearby
 * moves with its neighbours.
 */
function bendLines(work: Work, axis: 'x' | 'y', pitch: number): GridAxis | null {
  const across = axis === 'x' ? work.h : work.w
  const n = axis === 'x' ? work.w : work.h
  const size = Math.max(6, Math.round(pitch * 2.5))
  const step = Math.max(3, Math.round(pitch * 1.25))
  const count = Math.floor((across - size) / step) + 1
  if (count < 3) return null
  const whole = profile(work, axis)
  let typical = 0
  for (const v of whole) typical += v
  // Edge energy one line carries in a band, on average over the image (a line with less than a
  // fraction of that has no edge to go by).
  typical = (typical / Math.max(1, n / pitch)) * (size / across)
  const half = pitch * 0.42
  const fitBand = (b: number, prior: number[]): number[] => {
    const raw = profile(work, axis, b * step, b * step + size)
    const m = prior.length
    let out = prior.slice()
    for (let pass = 0; pass < 2; pass++) {
      const shift = new Array<number | null>(m).fill(null)
      for (let i = 1; i < m - 1; i++) {
        const c = out[i]!
        let e = 0
        let s = 0
        for (let a = Math.max(1, Math.ceil(c - half)); a <= Math.min(n - 1, Math.floor(c + half)); a++) {
          e += raw[a]!
          s += raw[a]! * a
        }
        if (e > typical * 0.2) shift[i] = s / e - c
      }
      // The bend is smooth: each line moves like the lines around it (median of five), so one
      // line pulled by a stray edge (compression, a highlight) does not walk off.
      const raw2 = shift.slice()
      for (let i = 1; i < m - 1; i++) {
        const near: number[] = []
        for (let j = Math.max(1, i - 2); j <= Math.min(m - 2, i + 2); j++) if (raw2[j] !== null) near.push(raw2[j]!)
        if (near.length < 2) continue
        near.sort((x, y) => x - y)
        const med = near[near.length >> 1]!
        shift[i] = Math.max(-pitch * 0.2, Math.min(pitch * 0.2, raw2[i] === null ? med : Math.abs(raw2[i]! - med) > pitch * 0.12 ? med : raw2[i]!))
      }
      // Lines without evidence follow the nearest lines that have it.
      const next = out.slice()
      for (let i = 1; i < m - 1; i++) {
        let d = shift[i] ?? null
        if (d === null) {
          let l = i - 1
          let r = i + 1
          while (l > 0 && shift[l] === null) l--
          while (r < m - 1 && shift[r] === null) r++
          const dl = l > 0 ? shift[l]! : null
          const dr = r < m - 1 ? shift[r]! : null
          d = dl !== null && dr !== null ? dl + ((dr - dl) * (i - l)) / (r - l) : (dl ?? dr ?? 0)
        }
        next[i] = out[i]! + d
      }
      for (let i = 1; i < m - 1; i++) next[i] = Math.max(next[i - 1]! + 1, next[i]!)
      out = next
    }
    return out
  }
  // Start from the band with the most edges, laid out on its own (the whole-image lines are an
  // average that can be half a cell off where the grid bends most).
  let mid = count >> 1
  let most = -1
  for (let b = 0; b < count; b++) {
    let e = 0
    for (const v of profile(work, axis, b * step, b * step + size)) e += v
    if (e > most) {
      most = e
      mid = b
    }
  }
  const seed = placeLines(smoothGain(profile(work, axis, mid * step - size, mid * step + 2 * size), pitch), n, pitch)
  const fitted = new Array<number[]>(count)
  fitted[mid] = fitBand(mid, seed)
  for (let b = mid - 1; b >= 0; b--) fitted[b] = fitBand(b, fitted[b + 1]!)
  for (let b = mid + 1; b < count; b++) fitted[b] = fitBand(b, fitted[b - 1]!)
  // Light smoothing across bands (1-2-1): one band's stray snap should not kink the line.
  const bands = fitted.map((own, b) => {
    const before = fitted[Math.max(0, b - 1)]!
    const after = fitted[Math.min(count - 1, b + 1)]!
    return { at: b * step + size / 2, lines: own.map((v, i) => (before[i]! + 2 * v + after[i]!) / 4) }
  })
  return { cell: averageCell(seed, n), lines: seed, bands }
}

/** Position of line `i` of an axis at `t` on the other axis. */
export function lineAt(axis: GridAxis, i: number, t: number): number {
  const bands = axis.bands
  if (bands.length < 2) return axis.lines[i]!
  if (t <= bands[0]!.at) return bands[0]!.lines[i]!
  for (let b = 1; b < bands.length; b++) {
    if (t <= bands[b]!.at) {
      const a = bands[b - 1]!
      const z = bands[b]!
      const f = (t - a.at) / (z.at - a.at)
      return a.lines[i]! + (z.lines[i]! - a.lines[i]!) * f
    }
  }
  return bands[bands.length - 1]!.lines[i]!
}

// --- scoring a layout -----------------------------------------------------------------------------

const CELL_COST = 5
const CAP = 30

/**
 * Description length of the image under the lines of one axis: every
 * sampled row (or column) is cut into segments at the lines; the core of
 * each segment (its middle half) pays the (capped) squared difference of
 * its pixels from their mean in noise units, and each segment pays a fixed
 * cost. Only cores count: the blurred band around a true edge is the same
 * for every layout that puts a line there, and would otherwise reward
 * extra lines that fit the blur. `shift` moves the lines
 * by that share of their gap (0.5: the half-shifted test layout).
 */
function axisCost(work: Work, axis: 'x' | 'y', ax: GridAxis, shift = 0): { cost: number; error: number } {
  const { w, h, pm, noise2 } = work
  // Differences too small to see (soft shading inside one art pixel, grain) cost nothing, so a
  // finer grid gains nothing by fitting them.
  const deadZone = Math.max(12, 2.5 * Math.sqrt(noise2))
  const across = axis === 'x' ? h : w
  const n = axis === 'x' ? w : h
  const samples = Math.min(across, 140)
  let error = 0
  let cells = 0
  const m = ax.lines.length
  const pos = new Float64Array(m + 1)
  const edge = axis === 'x' ? work.ex : work.ey
  for (let k = 0; k < samples; k++) {
    const t = Math.floor(((k + 0.5) * across) / samples)
    // Only the stretch of this row that has edges counts: plain margins fit any cell size and
    // would otherwise favour the biggest cells.
    let lo = -1
    let hi = -1
    for (let p = 0; p < n; p++) {
      if (edge[axis === 'x' ? t * w + p : p * w + t]! <= 0) continue
      if (lo < 0) lo = p
      hi = p
    }
    if (lo < 0) continue
    for (let i = 0; i < m; i++) pos[i] = lineAt(ax, i, t)
    if (shift) {
      const shifted = new Float64Array(m + 1)
      shifted[0] = 0
      for (let i = 0; i < m - 1; i++) shifted[i + 1] = pos[i]! + (pos[i + 1]! - pos[i]!) * shift
      shifted[m] = n
      for (let i = 0; i <= m; i++) pos[i] = shifted[i]!
    }
    const last = shift ? m + 1 : m
    for (let i = 0; i < last - 1; i++) {
      const a = Math.round(pos[i]!)
      const b = Math.min(n, Math.round(pos[i + 1]!))
      if (b <= a || b < lo - 1 || a > hi + 1) continue
      const len = b - a
      const inset = len >= 4 ? Math.floor(len * 0.25) : 0
      let r = 0
      let g = 0
      let bl = 0
      let al = 0
      let c = 0
      for (let p = a + inset; p < b - inset; p++) {
        const o = (axis === 'x' ? t * w + p : p * w + t) * 4
        r += pm[o]!
        g += pm[o + 1]!
        bl += pm[o + 2]!
        al += pm[o + 3]!
        c++
      }
      if (!c) continue
      r /= c
      g /= c
      bl /= c
      al /= c
      cells++
      for (let p = a + inset; p < b - inset; p++) {
        const o = (axis === 'x' ? t * w + p : p * w + t) * 4
        const d = Math.sqrt((pm[o]! - r) ** 2 + (pm[o + 1]! - g) ** 2 + (pm[o + 2]! - bl) ** 2 + (pm[o + 3]! - al) ** 2) - deadZone
        if (d > 0) error += Math.min(CAP, (d * d) / noise2)
      }
    }
  }
  const scale = across / samples
  return { cost: (error + cells * CELL_COST) * scale, error: error * scale }
}

/**
 * The cell size where the art is: the span between the first and last
 * lines that sit on edges, over the cells between them (plain margins,
 * where lines only keep their spacing, don't count).
 */
function measuredCell(work: Work, axis: 'x' | 'y', ax: GridAxis): number {
  const n = axis === 'x' ? work.w : work.h
  const across = axis === 'x' ? work.h : work.w
  const sets = ax.bands.length ? ax.bands : [{ at: across / 2, lines: ax.lines }]
  const size = ax.bands.length >= 2 ? ax.bands[1]!.at - ax.bands[0]!.at : across
  let span = 0
  let cells = 0
  for (const band of sets) {
    const e = profile(work, axis, Math.floor(band.at - size), Math.ceil(band.at + size))
    let total = 0
    for (const v of e) total += v
    const typical = total / Math.max(1, band.lines.length - 1)
    const r = Math.max(1, Math.round(ax.cell * 0.15))
    let first = -1
    let last = -1
    for (let i = 1; i < band.lines.length - 1; i++) {
      const c = Math.round(band.lines[i]!)
      let s = 0
      for (let a = Math.max(0, c - r); a <= Math.min(n, c + r); a++) s += e[a] ?? 0
      if (s < typical * 0.3) continue
      if (first < 0) first = i
      last = i
    }
    if (last - first < 2) continue
    span += band.lines[last]! - band.lines[first]!
    cells += last - first
  }
  return cells ? span / cells : ax.cell
}

function averageCell(lines: number[], n: number): number {
  const inner = lines.slice(1, -1)
  return inner.length >= 2 ? (inner[inner.length - 1]! - inner[0]!) / (inner.length - 1) : n / Math.max(1, lines.length - 1)
}

function layoutAxis(work: Work, axis: 'x' | 'y', pitch: number): GridAxis {
  const n = axis === 'x' ? work.w : work.h
  const lines = placeLines(smoothGain(profile(work, axis), pitch), n, pitch)
  return { cell: averageCell(lines, n), lines, bands: [] }
}

interface Layout {
  pitch: number
  ax: GridAxis
  cost: number
}

/** Lays out the axis at each trial size (straight and bent lines) and ranks them by description length. */
function rankLayouts(work: Work, axis: 'x' | 'y', candidates: number[], forced?: number): Layout[] {
  const straight = (p: number): Layout | null => {
    const ax = layoutAxis(work, axis, p)
    if (ax.lines.length - 1 < 3) return null
    return { pitch: p, ax, cost: axisCost(work, axis, ax).cost }
  }
  // Lines that bend with the image (a warped grid): kept when they explain it better.
  const bend = (l: Layout): Layout => {
    const bent = bendLines(work, axis, l.pitch)
    if (!bent) return l
    const c = axisCost(work, axis, bent).cost
    return c < l.cost ? { pitch: l.pitch, ax: bent, cost: c } : l
  }
  const layout = (p: number): Layout | null => {
    const l = straight(p)
    return l ? bend(l) : null
  }
  let scored: Layout[] = []
  for (const p of forced ? [forced] : candidates) {
    const l = straight(p)
    if (l) scored.push(l)
  }
  if (!scored.length) return []
  scored.sort((a, b) => a.cost - b.cost)
  // Bending costs time: only the most promising sizes (and twice / half the best) get it.
  const best0 = scored[0]!.pitch
  scored = scored.map((l, k) => (k < 8 || [2, 0.5].some((f) => Math.abs(l.pitch / (best0 * f) - 1) < 0.08) ? bend(l) : l))
  scored.sort((a, b) => a.cost - b.cost)
  // Candidates come from a coarse search: refine the best few in small steps.
  if (!forced) {
    for (const start of scored.slice(0, 3)) {
      let best = start
      for (const f of [0.985, 1.015, 0.97, 1.03]) {
        const l = layout(start.pitch * f)
        if (l && l.cost < best.cost) best = l
      }
      if (best !== start) scored.push(best)
    }
    scored.sort((a, b) => a.cost - b.cost)
  }
  for (const l of scored.slice(0, 6)) l.ax.cell = measuredCell(work, axis, l.ax)
  return scored
}

/** 0..1: how much worse the same lines shifted by half a cell explain the image. */
function gridnessOf(work: Work, axis: 'x' | 'y', ax: GridAxis): number {
  const aligned = axisCost(work, axis, ax).error
  const shifted = axisCost(work, axis, ax, 0.5).error
  return shifted > 0 ? Math.max(0, 1 - aligned / shifted) : 0
}

const CELL_COST_2D = 24

/**
 * Description length of the image as flat cells (both axes at once): each
 * cell near an edge pays for its color, and the pixels of its core pay for
 * differing from it. Choosing between sizes in 2D charges a cell size half
 * as big four times the cells (in 1D only twice), which is what keeps art
 * whose generator drew a few details at half a pixel at its real size.
 */
function gridCost(work: Work, x: GridAxis, y: GridAxis): number {
  const { w, h, pm, noise2 } = work
  const deadZone = Math.max(12, 2.5 * Math.sqrt(noise2))
  const fit = { x, y, columns: x.lines.length - 1, rows: y.lines.length - 1 } as GridFit
  const { columns, rows } = fit
  const mean = new Float32Array(columns * rows * 4)
  const err = new Float32Array(columns * rows)
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < columns; cx++) {
      const r = cellRect(fit, cx, cy)
      const cw = r.x1 - r.x0
      const ch = r.y1 - r.y0
      const xs = r.x0 + cw * 0.25
      const xe = r.x1 - cw * 0.25
      const ys = r.y0 + ch * 0.25
      const ye = r.y1 - ch * 0.25
      const sx = Math.max(1, (xe - xs) / 6)
      const sy = Math.max(1, (ye - ys) / 6)
      const pts: number[] = []
      for (let yy = ys; yy < ye; yy += sy) {
        for (let xx = xs; xx < xe; xx += sx) {
          const px = Math.min(w - 1, Math.max(0, Math.floor(xx)))
          const py = Math.min(h - 1, Math.max(0, Math.floor(yy)))
          pts.push((py * w + px) * 4)
        }
      }
      if (!pts.length) continue
      const k = cy * columns + cx
      let mr = 0
      let mg = 0
      let mb = 0
      let ma = 0
      for (const o of pts) {
        mr += pm[o]!
        mg += pm[o + 1]!
        mb += pm[o + 2]!
        ma += pm[o + 3]!
      }
      mr /= pts.length
      mg /= pts.length
      mb /= pts.length
      ma /= pts.length
      mean.set([mr, mg, mb, ma], k * 4)
      let e = 0
      for (const o of pts) {
        const d = Math.sqrt((pm[o]! - mr) ** 2 + (pm[o + 1]! - mg) ** 2 + (pm[o + 2]! - mb) ** 2 + (pm[o + 3]! - ma) ** 2) - deadZone
        if (d > 0) e += Math.min(CAP, (d * d) / noise2)
      }
      // Scaled to the whole core.
      err[k] = (e / pts.length) * Math.max(1, (xe - xs) * (ye - ys))
    }
  }
  // Only cells next to a color change count: plain backdrop and the middle of big flat areas fit
  // any size equally, and would otherwise favour the biggest cells.
  const differs = (a: number, b: number) => Math.hypot(mean[a * 4]! - mean[b * 4]!, mean[a * 4 + 1]! - mean[b * 4 + 1]!, mean[a * 4 + 2]! - mean[b * 4 + 2]!, mean[a * 4 + 3]! - mean[b * 4 + 3]!) > deadZone * 1.5
  let error = 0
  let cells = 0
  const perColumn = new Float64Array(columns)
  const perRow = new Float64Array(rows)
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < columns; cx++) {
      const k = cy * columns + cx
      const counted = err[k]! > 0 || (cx > 0 && differs(k, k - 1)) || (cx < columns - 1 && differs(k, k + 1)) || (cy > 0 && differs(k, k - columns)) || (cy < rows - 1 && differs(k, k + columns))
      if (!counted) continue
      error += err[k]!
      cells++
      perColumn[cx]! += 1
      perRow[cy]! += 1
    }
  }
  // Pixel art is drawn on an even grid: cells that only fit by stretching and squeezing (a
  // slightly wrong size bending to a few edges) pay for each deviation, over the subject's whole
  // extent the other way (flat stretches inside it count too).
  const irregular = (ax: GridAxis, counts: Float64Array, across: Float64Array) => {
    let first = -1
    let last = -1
    for (let i = 0; i < across.length; i++) {
      if (!across[i]) continue
      if (first < 0) first = i
      last = i
    }
    const extent = first < 0 ? 0 : last - first + 1
    let sum = 0
    // Whole-pixel lines round every gap by up to half a pixel: that much is not a deviation.
    for (let i = 1; i < ax.lines.length - 2; i++) if (counts[i] || (counts[i - 1] && counts[i + 1])) sum += (Math.max(0, Math.abs(ax.lines[i + 1]! - ax.lines[i]! - ax.cell) - 0.5) / ax.cell) ** 2 * extent
    return sum
  }
  const irr = REGULARITY * (irregular(x, perColumn, perRow) + irregular(y, perRow, perColumn))
  return error + cells * CELL_COST_2D + irr
}

const REGULARITY = 1000

/**
 * Where the color changes between neighbouring cells of a fine grid
 * happen: on each axis, how many fall on the lines of a grid twice as
 * coarse (the coarse layout when given, else every other fine line, both
 * parities counted) and how many between them. Art drawn at the coarse
 * size changes color almost only on its lines; the fine lines between only
 * cut through the few details the generator drew at half a pixel. Changes
 * next to see-through cells (a backdrop already cut out along the blur)
 * say nothing and are left out.
 */
function changeShares(img: RgbaImage, fine: GridFit, coarse?: { x: GridAxis; y: GridAxis }): { x: [number, number]; y: [number, number] } {
  const cells = sampleCells(img, fine).image
  const { width: w, height: h, data } = cells
  const differ = (i: number, j: number) => {
    if (data[i * 4 + 3]! < 128 || data[j * 4 + 3]! < 128) return false
    return Math.abs(data[i * 4]! - data[j * 4]!) + Math.abs(data[i * 4 + 1]! - data[j * 4 + 1]!) + Math.abs(data[i * 4 + 2]! - data[j * 4 + 2]!) > 40
  }
  // [on coarse lines, between them]; without a coarse layout: [even fine lines, odd fine lines].
  const x: [number, number] = [0, 0]
  const y: [number, number] = [0, 0]
  const near = (ax: GridAxis, pos: number, t: number) => {
    let best = Infinity
    for (let k = 0; k < ax.lines.length; k++) best = Math.min(best, Math.abs(lineAt(ax, k, t) - pos))
    return best < ax.cell * 0.22
  }
  for (let cy = 0; cy < h; cy++) {
    for (let cx = 0; cx < w; cx++) {
      const i = cy * w + cx
      const r = cellRect(fine, cx, cy)
      // The change between cell cx and cx + 1 is on fine line cx + 1.
      if (cx + 1 < w && differ(i, i + 1)) {
        if (coarse) x[near(coarse.x, r.x1, (r.y0 + r.y1) / 2) ? 0 : 1]! += 1
        else x[(cx + 1) & 1]! += 1
      }
      if (cy + 1 < h && differ(i, i + w)) {
        if (coarse) y[near(coarse.y, r.y1, (r.x0 + r.x1) / 2) ? 0 : 1]! += 1
        else y[(cy + 1) & 1]! += 1
      }
    }
  }
  return { x, y }
}

/** Every other line of an axis (those of `parity`), keeping the image ends. */
function coarsen(work: Work, axis: 'x' | 'y', ax: GridAxis, parity: number): GridAxis {
  const n = axis === 'x' ? work.w : work.h
  const pick = (lines: number[]) => {
    const inner = lines.slice(1, -1).filter((_, k) => ((k + 1) & 1) === parity)
    const out = [0, ...inner, n]
    // An end cell narrower than half a cell joins its neighbour.
    if (out.length > 3 && out[1]! < ax.cell) out.splice(1, 1)
    if (out.length > 3 && n - out[out.length - 2]! < ax.cell) out.splice(out.length - 2, 1)
    return out
  }
  const lines = pick(ax.lines)
  const bands = ax.bands.map((b) => ({ at: b.at, lines: pick(b.lines) })).filter((b) => b.lines.length === lines.length)
  return { cell: ax.cell * 2, lines, bands: bands.length === ax.bands.length ? bands : [] }
}

// --- detection ------------------------------------------------------------------------------------

/**
 * Finds the hidden grid of pixel art drawn big. Null when the image is not
 * pixel art (or is already 1:1), unless the cell size is given.
 */
export function fitPixelGrid(img: RgbaImage, options: DetectOptions = {}): GridFit | null {
  // The same image is often asked twice in a row (size a new document, then draw it): fits are kept per image.
  const fits = fitsOf(img)
  const key = fitKey(options)
  if (fits.has(key)) return fits.get(key)!
  const fit = fitGrid(img, options)
  fits.set(key, fit)
  return fit
}

/**
 * Keeps a fit made elsewhere (in a worker, on a copy of the image) for this
 * image, so the synchronous calls that follow (`recoverPixelArt`,
 * `autoPixelize`) reuse it instead of fitting again.
 */
export function rememberFit(img: RgbaImage, options: DetectOptions, fit: GridFit | null): void {
  fitsOf(img).set(fitKey(options), fit)
}

/** True when this image already has a fit for these options (no work left to do). */
export function hasFit(img: RgbaImage, options: DetectOptions = {}): boolean {
  return FITS.get(img)?.has(fitKey(options)) ?? false
}

function fitKey(options: DetectOptions): string {
  return JSON.stringify([options.cell ?? null, options.minCell ?? null])
}

function fitsOf(img: RgbaImage): Map<string, GridFit | null> {
  let fits = FITS.get(img)
  if (!fits) {
    fits = new Map()
    FITS.set(img, fits)
  }
  return fits
}

const FITS = new WeakMap<RgbaImage, Map<string, GridFit | null>>()

function fitGrid(img: RgbaImage, options: DetectOptions): GridFit | null {
  const work = prepare(img)
  const minP = Math.max(2, options.minCell ?? 2)
  const maxP = Math.min(work.w, work.h) / 4
  const forced = options.cell === undefined ? null : Array.isArray(options.cell) ? options.cell : [options.cell, options.cell]
  if (!forced && maxP < minP) return null
  let cx: number[] = []
  let cy: number[] = []
  if (!forced) {
    // Each axis tries its own sizes and the other's (cells are usually square).
    const ox = candidatePitches(work, 'x', minP, maxP)
    const oy = candidatePitches(work, 'y', minP, maxP)
    cx = [...ox]
    cy = [...oy]
    for (const p of oy) if (!cx.some((q) => Math.abs(q - p) / p < 0.025)) cx.push(p)
    for (const p of ox) if (!cy.some((q) => Math.abs(q - p) / p < 0.025)) cy.push(p)
  }
  const lx = rankLayouts(work, 'x', cx, forced?.[0])
  const ly = rankLayouts(work, 'y', cy, forced?.[1])
  if (!lx.length || !ly.length) return null
  // The pair of sizes: the best of each axis, or near-square pairs among each axis' best few that
  // explain the image better as cells (see gridCost).
  const pairs: { x: Layout; y: Layout; cost: number }[] = []
  const bestX = lx[0]!.cost
  const bestY = ly[0]!.cost
  // Each axis' best few, plus its best layout at twice and at half the winner's size (whatever
  // their 1D cost: 1D undercharges finer grids).
  const choices = (list: Layout[], axis: 'x' | 'y') => {
    const out = list.slice(0, 5)
    const top = list[0]!.pitch
    for (const f of [2, 0.5]) {
      const h = list.find((l) => Math.abs(l.pitch / (top * f) - 1) < 0.08)
      if (h && !out.includes(h)) {
        h.ax.cell = measuredCell(work, axis, h.ax)
        out.push(h)
      }
    }
    return out
  }
  const ox = choices(lx, 'x')
  const oy = choices(ly, 'y')
  for (const a of ox) {
    for (const b of oy) {
      const ratio = a.ax.cell / b.ax.cell
      const first = a === lx[0] && b === ly[0]
      const harmonic = !lx.slice(0, 5).includes(a) || !ly.slice(0, 5).includes(b)
      // Cells may be a little out of square (a stretched image), not like planks.
      if (!forced && (ratio < 0.6 || ratio > 1 / 0.6)) continue
      if (!first && (ratio < 0.8 || ratio > 1.25 || (!harmonic && (a.cost > bestX * 1.6 || b.cost > bestY * 1.6)))) continue
      // A handful of cells fits anything (sky bands, a few big shapes): pixel art has more.
      if (!forced && (a.ax.lines.length - 1 < 6 || b.ax.lines.length - 1 < 6)) continue
      if (pairs.some((q) => Math.abs(q.x.ax.cell / a.ax.cell - 1) < 0.02 && Math.abs(q.y.ax.cell / b.ax.cell - 1) < 0.02)) continue
      pairs.push({ x: a, y: b, cost: gridCost(work, a.ax, b.ax) })
    }
  }
  if (!pairs.length) return null
  pairs.sort((a, b) => a.cost - b.cost)
  const finest = pairs[0]!
  // Drawn at twice this size? When on both axes the color changes fall clearly more on the lines of
  // a grid twice as coarse than between them, that is the art's size: the half-pixel details left
  // over become doubtful cells.
  if (!forced) {
    const fine = { x: finest.x.ax, y: finest.y.ax, columns: finest.x.ax.lines.length - 1, rows: finest.y.ax.lines.length - 1, confidence: 1, alternatives: [] }
    const twice = (list: Layout[], ax: GridAxis) => list.find((l) => l.ax.cell / ax.cell > 1.8 && l.ax.cell / ax.cell < 2.25 && l.ax.lines.length - 1 >= 6)
    const tx = twice(lx, finest.x.ax)
    const ty = twice(ly, finest.y.ax)
    const lopsided = (a: [number, number], b: [number, number]) => {
      const sa = Math.max(a[0], a[1]) / Math.max(1, a[0] + a[1])
      const sb = Math.max(b[0], b[1]) / Math.max(1, b[0] + b[1])
      return Math.min(sa, sb) >= 0.6 && sa + sb >= 1.26 && a[0] + a[1] >= 100 && b[0] + b[1] >= 100
    }
    // Every other fine line first (they sit on the art's own edges); the separately fitted grid at
    // twice the size when the fine lines are off from it (a backdrop cut out along the blur).
    let coarse: { x: GridAxis; y: GridAxis } | null = null
    const par = changeShares(img, fine)
    if (lopsided(par.x, par.y)) {
      const x = coarsen(work, 'x', finest.x.ax, par.x[0] >= par.x[1] ? 0 : 1)
      const y = coarsen(work, 'y', finest.y.ax, par.y[0] >= par.y[1] ? 0 : 1)
      if (x.lines.length > 6 && y.lines.length > 6) {
        x.cell = measuredCell(work, 'x', x)
        y.cell = measuredCell(work, 'y', y)
        coarse = { x, y }
      }
    }
    if (!coarse && tx && ty) {
      const shares = changeShares(img, fine, { x: tx.ax, y: ty.ax })
      if (lopsided(shares.x, shares.y) && shares.x[0] >= shares.x[1] && shares.y[0] >= shares.y[1]) coarse = { x: tx.ax, y: ty.ax }
    }
    if (coarse) pairs.unshift({ x: { pitch: coarse.x.cell, ax: coarse.x, cost: 0 }, y: { pitch: coarse.y.cell, ax: coarse.y, cost: 0 }, cost: gridCost(work, coarse.x, coarse.y) })
  }
  const chosen = pairs[0]!
  // Both must hold: the cells explain the image clearly better than the same cells half a cell
  // off (on both axes), and the edges run along rows and columns.
  const gx = gridnessOf(work, 'x', chosen.x.ax)
  const gy = gridnessOf(work, 'y', chosen.y.ax)
  const gridness = Math.min(gx, gy)
  const aligned = axisAlignment(work)
  const clamp = (v: number) => Math.max(0, Math.min(1, v))
  const confidence = Math.min(clamp((gridness - 0.25) / 0.2), clamp((aligned - 0.3) / 0.25))
  if (!forced && confidence < 0.5) return null
  const alternatives: GridFit['alternatives'] = pairs.slice(1, 5).map((q) => ({ cellW: q.x.ax.cell, cellH: q.y.ax.cell, columns: q.x.ax.lines.length - 1, rows: q.y.ax.lines.length - 1 }))
  return { x: chosen.x.ax, y: chosen.y.ax, columns: chosen.x.ax.lines.length - 1, rows: chosen.y.ax.lines.length - 1, confidence, alternatives }
}

// --- cell colors ----------------------------------------------------------------------------------

export interface RecoveredCells {
  /** One pixel per cell (alpha 0 = transparent in the source). */
  image: Rgba8
  /** 0..1 per cell: share of the cell's core that agrees with its color. */
  confidence: Float32Array
}

function labDist(a: Lab, b: Lab): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

const LAB_CACHE = new Map<number, Lab>()
function labOf(r: number, g: number, b: number): Lab {
  const key = (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)
  let v = LAB_CACHE.get(key)
  if (!v) {
    v = rgbToOklab(Math.round(r), Math.round(g), Math.round(b))
    if (LAB_CACHE.size > 100_000) LAB_CACHE.clear()
    LAB_CACHE.set(key, v)
  }
  return v
}

/** Cell rectangle in image pixels (lines interpolated at the cell's middle). */
export function cellRect(fit: GridFit, cx: number, cy: number): { x0: number; x1: number; y0: number; y1: number } {
  const ymid = (fit.y.lines[cy]! + fit.y.lines[cy + 1]!) / 2
  const xmid = (fit.x.lines[cx]! + fit.x.lines[cx + 1]!) / 2
  return { x0: lineAt(fit.x, cx, ymid), x1: lineAt(fit.x, cx + 1, ymid), y0: lineAt(fit.y, cy, xmid), y1: lineAt(fit.y, cy + 1, xmid) }
}

/** The dominant color of each cell's core and how much of the core agrees with it. */
export function sampleCells(img: RgbaImage, fit: GridFit): RecoveredCells {
  const out = newImage(fit.columns, fit.rows)
  const confidence = new Float32Array(fit.columns * fit.rows)
  const { width: w, height: h, data } = img
  for (let cy = 0; cy < fit.rows; cy++) {
    for (let cx = 0; cx < fit.columns; cx++) {
      const r = cellRect(fit, cx, cy)
      const iw = (r.x1 - r.x0) * 0.22
      const ih = (r.y1 - r.y0) * 0.22
      const xs = Math.max(0, Math.floor(r.x0 + iw))
      const xe = Math.min(w, Math.max(xs + 1, Math.ceil(r.x1 - iw)))
      const ys = Math.max(0, Math.floor(r.y0 + ih))
      const ye = Math.min(h, Math.max(ys + 1, Math.ceil(r.y1 - ih)))
      const bins = new Map<number, { n: number; r: number; g: number; b: number }>()
      let total = 0
      let clear = 0
      for (let y = ys; y < ye; y++) {
        for (let x = xs; x < xe; x++) {
          const k = (y * w + x) * 4
          total++
          if (data[k + 3]! < 128) {
            clear++
            continue
          }
          const R = data[k]!
          const G = data[k + 1]!
          const B = data[k + 2]!
          const key = ((R >> 4) << 8) | ((G >> 4) << 4) | (B >> 4)
          const o = bins.get(key)
          if (o) {
            o.n++
            o.r += R
            o.g += G
            o.b += B
          } else bins.set(key, { n: 1, r: R, g: G, b: B })
        }
      }
      const i = cy * fit.columns + cx
      if (!total) continue
      if (clear * 2 > total) {
        confidence[i] = clear / total
        continue
      }
      // Dominant color, pooling the bins that look the same.
      const list = [...bins.values()].map((o) => ({ n: o.n, r: o.r / o.n, g: o.g / o.n, b: o.b / o.n, l: labOf(o.r / o.n, o.g / o.n, o.b / o.n) }))
      let best = { n: -1, r: 0, g: 0, b: 0 }
      for (const a of list) {
        let n = 0
        let rr = 0
        let gg = 0
        let bb = 0
        for (const z of list) {
          if (labDist(a.l, z.l) >= 0.05) continue
          n += z.n
          rr += z.r * z.n
          gg += z.g * z.n
          bb += z.b * z.n
        }
        if (n > best.n) best = { n, r: rr / n, g: gg / n, b: bb / n }
      }
      out.data[i * 4] = best.r
      out.data[i * 4 + 1] = best.g
      out.data[i * 4 + 2] = best.b
      out.data[i * 4 + 3] = 255
      confidence[i] = best.n / total
    }
  }
  return { image: out, confidence }
}

/**
 * Merges colors that differ only by noise: identical-looking ones first,
 * then the closest pairs while they are within `near` (rarer colors merge
 * more readily into common ones).
 */
export function mergeNearColors(img: Rgba8, near = 0.03): Rgba[] {
  type Cluster = { l: Lab; c: [number, number, number]; n: number; members: number[] }
  const clusters: Cluster[] = []
  for (let i = 0; i < img.width * img.height; i++) {
    if (img.data[i * 4 + 3]! < 128) continue
    const c: [number, number, number] = [img.data[i * 4]!, img.data[i * 4 + 1]!, img.data[i * 4 + 2]!]
    const l = labOf(c[0], c[1], c[2])
    const hit = clusters.find((k) => labDist(k.l, l) < 0.012)
    if (hit) {
      hit.members.push(i)
      hit.n++
      hit.c = [hit.c[0] + (c[0] - hit.c[0]) / hit.n, hit.c[1] + (c[1] - hit.c[1]) / hit.n, hit.c[2] + (c[2] - hit.c[2]) / hit.n]
      hit.l = labOf(...hit.c)
    } else clusters.push({ l, c, n: 1, members: [i] })
  }
  for (;;) {
    let bi = -1
    let bj = -1
    let bestCost = Infinity
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const d = labDist(clusters[i]!.l, clusters[j]!.l)
        // A color used by a few cells next to a common one is most likely the common one, off by noise.
        const cost = d * (1 + Math.log2(1 + Math.min(clusters[i]!.n, clusters[j]!.n)) * 0.25)
        if (d < near * 1.6 && cost < bestCost) {
          bestCost = cost
          bi = i
          bj = j
        }
      }
    }
    if (bi < 0 || bestCost > near * 1.6) break
    const a = clusters[bi]!
    const b = clusters[bj]!
    const n = a.n + b.n
    a.c = [(a.c[0] * a.n + b.c[0] * b.n) / n, (a.c[1] * a.n + b.c[1] * b.n) / n, (a.c[2] * a.n + b.c[2] * b.n) / n]
    a.l = labOf(...a.c)
    a.n = n
    a.members.push(...b.members)
    clusters.splice(bj, 1)
  }
  for (const k of clusters) {
    for (const i of k.members) {
      img.data[i * 4] = Math.round(k.c[0])
      img.data[i * 4 + 1] = Math.round(k.c[1])
      img.data[i * 4 + 2] = Math.round(k.c[2])
    }
  }
  return clusters.map((k) => [Math.round(k.c[0]), Math.round(k.c[1]), Math.round(k.c[2]), 255] as Rgba)
}

// --- background -----------------------------------------------------------------------------------

export interface CellBackground {
  /** Cells that were backdrop (now transparent). */
  removed: Uint8Array
  count: number
  color: Rgba | null
  /** Areas in the backdrop color that were kept (enclosed, or behind a 1-cell opening), as lists of cells: some may be holes. */
  kept: number[][]
}

/**
 * Removes a flat backdrop from recovered cells: the dominant border color,
 * flooded from the border only through openings at least two cells wide,
 * so enclosed areas in that color (a dark face inside a hood, the gap
 * inside a ring) and outlines that differ from the backdrop even slightly
 * stay. Changes `img` in place.
 */
export function removeCellBackground(img: Rgba8, options: { tolerance?: number } = {}): CellBackground {
  const { width: w, height: h, data } = img
  const none: CellBackground = { removed: new Uint8Array(w * h), count: 0, color: null, kept: [] }
  const border: number[] = []
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x)
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1)
  const opaque = border.filter((i) => data[i * 4 + 3]! >= 128)
  if (opaque.length < border.length * 0.5) return none
  const labs = new Array<Lab | null>(w * h)
  for (let i = 0; i < w * h; i++) labs[i] = data[i * 4 + 3]! >= 128 ? labOf(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!) : null
  // The backdrop: the border color most border cells are close to.
  let bg: Lab | null = null
  let bgCount = 0
  for (const i of opaque) {
    const l = labs[i]!
    let n = 0
    for (const j of opaque) if (labDist(l, labs[j]!) < 0.04) n++
    if (n > bgCount) {
      bgCount = n
      bg = l
    }
  }
  if (!bg || bgCount < border.length * 0.4) return none
  // Tolerance from how much the backdrop itself varies along the border (a gradient or vignette
  // needs more), kept tight so dark outlines on a dark backdrop survive.
  const spread = opaque.map((i) => labDist(labs[i]!, bg!)).filter((d) => d < 0.08).sort((a, b) => a - b)
  const p90 = spread[Math.floor(spread.length * 0.9)] ?? 0
  const tol = options.tolerance ?? Math.max(0.025, Math.min(0.1, p90 * 1.6 + 0.012))
  // A backdrop changes gently from cell to cell (a gradient, a vignette, a glow fading out); an
  // outline or the subject's edge is a step. The flood only takes small steps, so a dark outline
  // on a dark, uneven backdrop stays even when its color is within the overall tolerance.
  const steps: number[] = []
  const pair = (i: number, j: number) => {
    if (labs[i] && labs[j]) steps.push(labDist(labs[i]!, labs[j]!))
  }
  for (let x = 0; x + 1 < w; x++) {
    pair(x, x + 1)
    pair((h - 1) * w + x, (h - 1) * w + x + 1)
  }
  for (let y = 0; y + 1 < h; y++) {
    pair(y * w, (y + 1) * w)
    pair(y * w + w - 1, (y + 1) * w + w - 1)
  }
  steps.sort((a, b) => a - b)
  const stepTol = Math.max(0.018, Math.min(0.04, (steps[Math.floor(steps.length / 2)] ?? 0) * 3 + 0.012))
  const smallStep = (i: number, j: number) => !labs[i] || !labs[j] || labDist(labs[i]!, labs[j]!) < stepTol
  const like = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const l = labs[i]
    like[i] = !l ? 1 : labDist(l, bg) < tol ? 1 : 0
  }
  // Open: part of a 2x2 block of backdrop-like cells (beyond the image edge counts as backdrop).
  const open = new Uint8Array(w * h)
  const at = (x: number, y: number) => x < 0 || y < 0 || x >= w || y >= h || like[y * w + x] === 1
  for (let y = -1; y < h; y++) {
    for (let x = -1; x < w; x++) {
      if (!at(x, y) || !at(x + 1, y) || !at(x, y + 1) || !at(x + 1, y + 1)) continue
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const xx = x + dx
        const yy = y + dy
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) open[yy * w + xx] = 1
      }
    }
  }
  const removed = new Uint8Array(w * h)
  const stack: number[] = []
  const push = (i: number, from: number) => {
    if (open[i] && !removed[i] && (from < 0 || smallStep(from, i))) {
      removed[i] = 1
      stack.push(i)
    }
  }
  for (const i of border) if (like[i] && (!labs[i] || labDist(labs[i]!, bg) < tol)) push(i, -1)
  while (stack.length) {
    const i = stack.pop()!
    const x = i % w
    if (x > 0) push(i - 1, i)
    if (x < w - 1) push(i + 1, i)
    if (i >= w) push(i - w, i)
    if (i < w * (h - 1)) push(i + w, i)
  }
  // Backdrop-colored nooks the 2-wide rule left on the silhouette (a notch, the end of a 1-cell
  // channel): small pieces touching the removed area go too; bigger ones stay.
  const seen = new Uint8Array(w * h)
  const kept: number[][] = []
  for (let start = 0; start < w * h; start++) {
    if (removed[start] || seen[start] || !like[start] || !labs[start]) continue
    const region = [start]
    seen[start] = 1
    let touches = false
    // Surrounded by removed backdrop on every side: a speck of the backdrop itself (grain, a
    // steep gradient), not part of the subject.
    let isolated = true
    for (let k = 0; k < region.length; k++) {
      const i = region[k]!
      const x = i % w
      const y = (i - x) / w
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) {
          touches = true
          continue
        }
        const j = ny * w + nx
        if (removed[j] && smallStep(i, j)) touches = true
        if (!removed[j] && !region.includes(j) && !(like[j] && labs[j])) isolated = false
        if (seen[j] || removed[j] || !like[j] || !labs[j]) continue
        seen[j] = 1
        region.push(j)
      }
    }
    if ((touches || isolated) && region.length <= 3) for (const i of region) removed[i] = 1
    // Enclosed areas in the backdrop color (a face in shadow, the inside of a ring) stay; they are
    // reported because some are holes.
    else if (touches || region.length >= 3) kept.push(region)
  }
  let count = 0
  for (let i = 0; i < w * h; i++) {
    if (!removed[i]) continue
    count++
    data[i * 4 + 3] = 0
  }
  // Representative backdrop color (sRGB of the border majority).
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  for (const i of opaque) {
    if (labDist(labs[i]!, bg) >= tol) continue
    r += data[i * 4]!
    g += data[i * 4 + 1]!
    b += data[i * 4 + 2]!
    n++
  }
  return { removed, count, color: n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n), 255] : null, kept }
}

