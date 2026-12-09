/**
 * Craft rules: the checks a pixel artist applies, each with an id, a
 * measure, a threshold, a severity and the fix it offers. Ids and defaults
 * follow `.shots/briefs/research-pixel-art.md` ("For the pixel core
 * engineer"); thresholds are starting points a style can override.
 *
 * - error: blocks "done" for the agent.
 * - warn: shown and fixable.
 * - info: metric only.
 *
 * Fix types: `auto` (safe in batch: `cleanupRaster`, `deflicker`), `suggest`
 * (a tool op that changes the look; preview first) and `report`.
 *
 * Entry points: `craftReport(doc, options)` for documents,
 * `checkRasterCraft(raster, model, options)` for one indexed image,
 * `cleanupRaster(raster, model)` for the auto fixes in the recommended order.
 */
import { rgbToOklch } from './color'
import { celOf, type PixelDoc } from './format'
import { mergedFrame } from './analysis'
import { findJaggies, fixJaggies } from './effects'
import { analyzeMotion } from './motion'
import { buildPaletteModel, type PaletteModel } from './palette-model'
import type { Raster } from './raster'

export type CraftSeverity = 'error' | 'warn' | 'info'
export type CraftFix = 'auto' | 'suggest' | 'report'

export interface CraftFinding {
  /** Rule id from the research tables: P2, L1, A2... */
  id: string
  severity: CraftSeverity
  fix: CraftFix
  /** Plain-language problem and what to do. */
  message: string
  frame?: number
  /** Example pixels [x, y]. */
  pixels?: [number, number][]
  metric?: number
  threshold?: number
}

export interface CraftReport {
  /** False only while error findings remain. */
  passed: boolean
  findings: CraftFinding[]
  /** 0-100: 100 minus 25 per rule with errors, 5 per rule with warnings, 1 per info rule; for tracking progress. */
  score: number
  metrics: Record<string, number>
}

export interface CraftThresholds {
  /** Colour budget per sprite size (P2); default by size. */
  colors?: number
  /** Max share of interior specks (L2, default 0.03). */
  speckle?: number
  /** Max share of tiny clusters (R3, default 0.25). */
  detail?: number
  /** Max outline thickness share (L8, default 0.1). */
  outlineThickness?: number
  /** Dithering allowed (L9, default true). */
  dither?: boolean
  /** Background lightness values for the ground-contrast check (P9, default dark and mid ground). */
  grounds?: number[]
}

export interface CraftOptions extends CraftThresholds {
  frames?: number[]
  layers?: string[]
  /** Light direction (default the document's). */
  light?: [number, number]
  /** Tile art: wrap-around seams are checked and canvas edges are fine. */
  tile?: boolean
}

const N4: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const N8: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]
const xy = (i: number, w: number): [number, number] => [i % w, Math.floor(i / w)]
const fmt = (pts: [number, number][]) => pts.slice(0, 4).map(([x, y]) => `(${x},${y})`).join(' ')

/** Colour budget by size (convention from the research): ≤16 px: 8, ≤32: 16, ≤64: 24, else 32. */
export function colorBudget(width: number, height: number): number {
  const s = Math.max(width, height)
  return s <= 16 ? 8 : s <= 32 ? 16 : s <= 64 ? 24 : 32
}

/** Silhouette edge: opaque pixels 4-adjacent to transparency or the canvas border. */
export function edgeMask(r: Raster, wrap = false): Uint8Array {
  const { width: w, height: h, data } = r
  const out = new Uint8Array(w * h)
  for (let i = 0; i < data.length; i++) {
    if (!data[i]) continue
    const x = i % w
    const y = (i - x) / w
    for (const [dx, dy] of N4) {
      let xx = x + dx
      let yy = y + dy
      if (wrap) {
        xx = (xx + w) % w
        yy = (yy + h) % h
      } else if (xx < 0 || yy < 0 || xx >= w || yy >= h) {
        out[i] = 1
        break
      }
      if (!data[yy * w + xx]) {
        out[i] = 1
        break
      }
    }
  }
  return out
}

/** Pixels that look like an outline: on the edge and dark (ramp bottom or L < 0.3). */
export function isOutlineValue(model: PaletteModel, v: number): boolean {
  return v === model.darkest || model.light[v]! < 0.32 || (model.posOf[v] === 0 && (model.ramps[model.rampOf[v]!]?.length ?? 0) > 2 && model.light[v]! < 0.45)
}

/** Connected same-value components (4-connected). Returns component id per pixel and sizes. */
export function components(r: Raster, diagonal = false): { id: Int32Array; size: number[]; value: number[] } {
  const { width: w, height: h, data } = r
  const id = new Int32Array(w * h).fill(-1)
  const size: number[] = []
  const value: number[] = []
  const nb = diagonal ? N8 : N4
  for (let i = 0; i < data.length; i++) {
    if (!data[i] || id[i] !== -1) continue
    const v = data[i]!
    const c = size.length
    const stack = [i]
    id[i] = c
    let n = 0
    while (stack.length) {
      const p = stack.pop()!
      n++
      const px = p % w
      const py = (p - px) / w
      for (const [dx, dy] of nb) {
        const nx = px + dx
        const ny = py + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const q = ny * w + nx
        if (id[q] === -1 && data[q] === v) {
          id[q] = c
          stack.push(q)
        }
      }
    }
    size.push(n)
    value.push(v)
  }
  return { id, size, value }
}

function ranks(a: number[]): number[] {
  const idx = a.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0])
  const out = new Array<number>(a.length)
  for (let k = 0; k < idx.length;) {
    let j = k
    while (j + 1 < idx.length && idx[j + 1]![0] === idx[k]![0]) j++
    for (let m = k; m <= j; m++) out[idx[m]![1]] = (k + j) / 2
    k = j + 1
  }
  return out
}

function pearson(a: number[], b: number[]): number {
  const n = a.length
  if (n < 3) return 0
  const ma = a.reduce((s, v) => s + v, 0) / n
  const mb = b.reduce((s, v) => s + v, 0) / n
  let num = 0
  let da = 0
  let db = 0
  for (let i = 0; i < n; i++) {
    num += (a[i]! - ma) * (b[i]! - mb)
    da += (a[i]! - ma) ** 2
    db += (b[i]! - mb) ** 2
  }
  return da && db ? num / Math.sqrt(da * db) : 0
}

/** Spearman rank correlation. */
export function spearman(a: number[], b: number[]): number {
  return pearson(ranks(a), ranks(b))
}

/** Chamfer distance from each opaque pixel to transparency (1 on the edge). */
export function distanceToEdge(r: Raster): Float32Array {
  const { width: w, height: h, data } = r
  const d = new Float32Array(w * h)
  for (let i = 0; i < d.length; i++) d[i] = data[i] ? 1e6 : 0
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < d.length; k++) {
      const i = pass === 0 ? k : d.length - 1 - k
      if (!data[i]) continue
      const x = i % w
      const y = (i - x) / w
      const nb: [number, number, number][] = pass === 0 ? [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.4], [1, -1, 1.4]] : [[1, 0, 1], [0, 1, 1], [1, 1, 1.4], [-1, 1, 1.4]]
      for (const [dx, dy, c] of nb) {
        const xx = x + dx
        const yy = y + dy
        const v = xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : d[yy * w + xx]!
        d[i] = Math.min(d[i]!, v + c)
      }
    }
  }
  return d
}

// --- palette and ramps ---------------------------------------------------------------------------

/** Ramp findings (P4 hue shift, P5 value steps, P6 chroma shape) for the document's ramps. */
export function checkRamps(ramps: readonly { name: string; colors: readonly number[] }[], model: PaletteModel): CraftFinding[] {
  const out: CraftFinding[] = []
  for (const ramp of ramps) {
    const vals = [...ramp.colors].filter((v) => model.colors[v]).sort((a, b) => model.light[a]! - model.light[b]!)
    if (vals.length < 3) continue
    const lch = vals.map((v) => {
      const c = model.colors[v]!
      return rgbToOklch(c[0], c[1], c[2])
    })
    const chromatic = lch.filter((c) => c[1] > 0.04).length >= Math.ceil(vals.length / 2)
    if (chromatic) {
      const hues = lch.map((c) => c[2])
      let span = 0
      let worst = 0
      for (let i = 1; i < hues.length; i++) {
        const d = ((hues[i]! - hues[i - 1]! + 540) % 360) - 180
        span += Math.abs(d)
        worst = Math.max(worst, Math.abs(d))
      }
      if (vals.length >= 4 && span < 8) out.push({ id: 'P4', severity: 'warn', fix: 'suggest', metric: Math.round(span), threshold: 8, message: `Ramp "${ramp.name}" is straight: its hue moves only ${span.toFixed(0)}° from dark to light. Shift shadows toward cool/purple and highlights toward warm/yellow (pixel_draw op tuneRamp, or addRamp with hueShift).` })
      else if (worst > 40) out.push({ id: 'P4', severity: 'warn', fix: 'suggest', metric: Math.round(worst), threshold: 40, message: `Ramp "${ramp.name}" jumps ${worst.toFixed(0)}° in hue between two steps; it may read as two different colors.` })
    }
    const steps: number[] = []
    for (let i = 1; i < lch.length; i++) steps.push(lch[i]![0] - lch[i - 1]![0])
    const lo = Math.min(...steps)
    const hi = Math.max(...steps)
    if (lo < 0.04) out.push({ id: 'P5', severity: 'warn', fix: 'suggest', metric: +lo.toFixed(3), threshold: 0.05, message: `Ramp "${ramp.name}" has two steps only ${lo.toFixed(3)} apart in lightness: they will read as one color (aim 0.05-0.16).` })
    else if (hi > 0.2) out.push({ id: 'P5', severity: 'warn', fix: 'suggest', metric: +hi.toFixed(3), threshold: 0.16, message: `Ramp "${ramp.name}" has a ${hi.toFixed(2)} lightness jump between two steps (aim 0.05-0.16): the form will look cut, not turned.` })
    else if (lo > 0 && hi / lo > 2.5) out.push({ id: 'P5', severity: 'info', fix: 'suggest', metric: +(hi / lo).toFixed(2), threshold: 2, message: `Ramp "${ramp.name}" has uneven value steps (largest/smallest ${(hi / lo).toFixed(1)}).` })
    if (chromatic && vals.length >= 4) {
      const cs = lch.map((c) => c[1])
      const peak = cs.indexOf(Math.max(...cs))
      if (peak === 0 || peak === cs.length - 1) out.push({ id: 'P6', severity: 'info', fix: 'suggest', message: `Ramp "${ramp.name}" is most saturated at its ${peak === 0 ? 'darkest' : 'lightest'} end; ramps usually peak in the middle.` })
    }
  }
  return out
}

// --- one image -----------------------------------------------------------------------------------

export interface RasterCraftOptions extends CraftThresholds {
  frame?: number
  light?: [number, number]
  tile?: boolean
}

/** Craft checks on one indexed image (merged frame). */
export function checkRasterCraft(r: Raster, model: PaletteModel, options: RasterCraftOptions = {}): { findings: CraftFinding[]; metrics: Record<string, number> } {
  const { width: w, height: h, data } = r
  const findings: CraftFinding[] = []
  const metrics: Record<string, number> = {}
  const frame = options.frame
  const tag = frame !== undefined ? ` (frame ${frame})` : ''
  const add = (f: CraftFinding) => findings.push(frame !== undefined ? { ...f, frame } : f)
  let opaque = 0
  const used = new Map<number, number>()
  for (const v of data) if (v) {
    opaque++
    used.set(v, (used.get(v) ?? 0) + 1)
  }
  if (!opaque) return { findings, metrics }
  metrics.colors = used.size
  metrics.opaque = opaque

  // L10 alpha.
  const translucent: number[] = []
  for (let i = 0; i < data.length; i++) if (data[i] && (model.colors[data[i]!]?.[3] ?? 255) < 255) translucent.push(i)
  if (translucent.length) add({ id: 'L10', severity: 'error', fix: 'auto', metric: translucent.length, threshold: 0, pixels: translucent.slice(0, 4).map((i) => xy(i, w)), message: `${translucent.length} semi-transparent pixels${tag} at ${fmt(translucent.map((i) => xy(i, w)))}. Pixel art is opaque or empty (make the color opaque or erase them).` })

  // P2 colour budget.
  const budget = options.colors ?? colorBudget(w, h)
  if (used.size > budget) add({ id: 'P2', severity: 'warn', fix: 'suggest', metric: used.size, threshold: budget, message: `${used.size} colors${tag} for a ${w}x${h} sprite (budget ${budget}). Merge the least-used colors into their nearest neighbours: pixel_draw op remap {"rare": "near"} on every frame, then pixel_draw op removeColor.` })

  // P7 eye-burn.
  const burn = [...used.keys()].filter((v) => {
    const c = model.colors[v]!
    const [L, C] = rgbToOklch(c[0], c[1], c[2])
    return C > 0.22 && L > 0.85
  })
  if (burn.length) add({ id: 'P7', severity: 'warn', fix: 'suggest', message: `Very saturated light color${burn.length > 1 ? 's' : ''} ${burn.join(', ')}${tag}: hard on the eyes; lower chroma.` })

  // P8 value structure: lightness groups with ≥ 5% coverage each.
  const ls = [...used.entries()].map(([v, n]) => [model.light[v]!, n] as const).sort((a, b) => a[0] - b[0])
  let groups = 0
  let groupCount = 0
  let prevL = -1
  for (const [L, n] of ls) {
    if (prevL >= 0 && L - prevL > 0.07) {
      if (groupCount >= opaque * 0.05) groups++
      groupCount = 0
    }
    groupCount += n
    prevL = L
  }
  if (groupCount >= opaque * 0.05) groups++
  metrics.values = groups
  if (opaque > 30 && groups < 3) add({ id: 'P8', severity: 'warn', fix: 'report', metric: groups, threshold: 3, message: `Flat value structure${tag}: only ${groups} distinct lightness group${groups === 1 ? '' : 's'} cover 5%+ of the sprite. It needs a shadow and a highlight value (pixel_draw op polish).` })

  const edge = edgeMask(r, options.tile)
  // Outline detection: share of dark edge pixels.
  let edgeCount = 0
  let darkEdge = 0
  for (let i = 0; i < data.length; i++) if (edge[i]) {
    edgeCount++
    if (isOutlineValue(model, data[i]!)) darkEdge++
  }
  const outlined = edgeCount > 12 && darkEdge / edgeCount > 0.6
  metrics.outlineShare = edgeCount ? +(darkEdge / edgeCount).toFixed(2) : 0

  // L1 orphan pixels: matches none of its 8 neighbours; top ramp steps allowed sparingly (highlights).
  const comps = components(r)
  const orphans: number[] = []
  let topAllowance = Math.max(1, Math.floor(opaque / 64))
  for (let i = 0; i < data.length; i++) {
    const v = data[i]!
    if (!v || comps.size[comps.id[i]!]! > 1) continue
    const x = i % w
    const y = (i - x) / w
    let same = false
    let neighbours = 0
    for (const [dx, dy] of N8) {
      const xx = x + dx
      const yy = y + dy
      const q = xx < 0 || yy < 0 || xx >= w || yy >= h ? -1 : yy * w + xx
      if (q >= 0 && data[q]) neighbours++
      if (q >= 0 && data[q] === v) same = true
    }
    if (same || !neighbours) continue
    if (edge[i] && outlined && isOutlineValue(model, v)) continue
    const ramp = model.ramps[model.rampOf[v]!]
    if (ramp && ramp[ramp.length - 1] === v && topAllowance > 0) {
      topAllowance--
      continue
    }
    orphans.push(i)
  }
  metrics.orphans = orphans.length
  if (orphans.length) add({ id: 'L1', severity: 'warn', fix: 'auto', metric: orphans.length, threshold: 0, pixels: orphans.slice(0, 4).map((i) => xy(i, w)), message: `${orphans.length} orphan pixel${orphans.length > 1 ? 's' : ''}${tag} (matching none of their neighbours) at ${fmt(orphans.map((i) => xy(i, w)))}: they read as noise. Fix: pixel_draw op cleanup (auto).` })

  // L2 speckle: tiny interior components.
  let speck = 0
  let tiny = 0
  const speckAt: number[] = []
  for (let c = 0; c < comps.size.length; c++) if (comps.size[c]! <= 2) tiny += comps.size[c]!
  for (let i = 0; i < data.length; i++) {
    const c = comps.id[i]!
    if (c < 0 || comps.size[c]! > 2 || edge[i]) continue
    speck++
    if (speckAt.length < 4) speckAt.push(i)
  }
  metrics.speckle = +(speck / opaque).toFixed(3)
  const speckMax = options.speckle ?? 0.03
  if (speck / opaque > speckMax) add({ id: 'L2', severity: 'warn', fix: 'suggest', metric: metrics.speckle, threshold: speckMax, pixels: speckAt.map((i) => xy(i, w)), message: `${Math.round((speck / opaque) * 100)}% of the interior is 1-2 px specks${tag} (e.g. ${fmt(speckAt.map((i) => xy(i, w)))}). Clean clusters read better: pixel_draw op polish, or cleanup.` })
  // R3 detail density.
  metrics.detail = +(tiny / opaque).toFixed(3)
  const detailMax = options.detail ?? 0.25
  if (tiny / opaque > detailMax) add({ id: 'R3', severity: 'warn', fix: 'suggest', metric: metrics.detail, threshold: detailMax, message: `Too busy${tag}: ${Math.round((tiny / opaque) * 100)}% of the pixels sit in clusters of 1-2 px. Simplify into larger shapes.` })

  // L3 doubles on lines (outline and darkest colors).
  const lineVals = [model.darkest, ...model.ramps.map((ramp) => ramp[0]!)]
  const doubles = findJaggies(r, lineVals)
  if (doubles.length) add({ id: 'L3', severity: 'warn', fix: 'auto', metric: doubles.length, threshold: 0, pixels: doubles.slice(0, 4).map((i) => xy(i, w)), message: `${doubles.length} doubled corner${doubles.length > 1 ? 's' : ''} on 1 px lines${tag} at ${fmt(doubles.map((i) => xy(i, w)))}. Fix: pixel_draw op fixJaggies (or cleanup).` })

  // L4 jaggies on the silhouette: run-length irregularities in the top/bottom/left/right profiles.
  if (!options.tile) {
    const jag = silhouetteJaggies(r)
    metrics.jaggies = jag.length
    if (jag.length) add({ id: 'L4', severity: 'warn', fix: 'suggest', metric: jag.length, threshold: 0, pixels: jag.slice(0, 4), message: `${jag.length} uneven step${jag.length > 1 ? 's' : ''} on the silhouette${tag} (a 1 px run between longer runs, or one much longer) at ${fmt(jag)}. Even out the runs along curves.` })
  }

  // L5 banding: 1 px stripes of a middle tone between darker and lighter tones of the same ramp.
  let band = 0
  let rampPx = 0
  const bandAt: number[] = []
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    const v = data[i]!
    // Cycling ramps (color cycling) are drawn in bands on purpose.
    if (!v || model.rampOf[v]! < 0 || model.cycling[v]) continue
    rampPx++
    for (const [dx, dy] of [[1, 0], [0, 1]] as [number, number][]) {
      const a = x - dx >= 0 && y - dy >= 0 ? data[(y - dy) * w + x - dx]! : 0
      const b = x + dx < w && y + dy < h ? data[(y + dy) * w + x + dx]! : 0
      if (!a || !b || model.rampOf[a] !== model.rampOf[v] || model.rampOf[b] !== model.rampOf[v]) continue
      const pa = model.posOf[a]!
      const pb = model.posOf[b]!
      const pv = model.posOf[v]!
      if ((pa < pv && pv < pb) || (pb < pv && pv < pa)) {
        band++
        if (bandAt.length < 4) bandAt.push(i)
        break
      }
    }
  }
  metrics.banding = rampPx ? +(band / rampPx).toFixed(3) : 0
  if (rampPx > 40 && band / rampPx > 0.12) add({ id: 'L5', severity: 'warn', fix: 'suggest', metric: metrics.banding, threshold: 0.12, pixels: bandAt.map((i) => xy(i, w)), message: `Banding${tag}: ${band} pixels are 1 px stripes of a middle tone between a darker and a lighter one (e.g. ${fmt(bandAt.map((i) => xy(i, w)))}). Shade by form instead: pixel_draw op polish.` })

  // L6 pillow: Spearman of lightness with edge distance vs with position along the light.
  const dist = distanceToEdge(r)
  const [lx0, ly0] = options.light ?? [-1, -1]
  const ll = Math.hypot(lx0, ly0) || 1
  let sx = 0
  let sy = 0
  for (let i = 0; i < data.length; i++) if (data[i]) {
    sx += i % w
    sy += Math.floor(i / w)
  }
  const cx = sx / opaque
  const cy = sy / opaque
  const L: number[] = []
  const D: number[] = []
  const P: number[] = []
  for (let i = 0; i < data.length; i++) {
    const v = data[i]!
    if (!v || dist[i]! < 2 || isOutlineValue(model, v)) continue
    const x = i % w
    const y = (i - x) / w
    L.push(model.light[v]!)
    D.push(Math.min(5, dist[i]!))
    P.push(((x - cx) * -lx0 + (y - cy) * -ly0) / ll)
  }
  if (L.length > 40) {
    const rd = spearman(L, D)
    const rs = spearman(L, P)
    metrics.pillow = +rd.toFixed(2)
    metrics.lightFollow = +rs.toFixed(2)
    if (Math.abs(rd) > 0.6 && Math.abs(rs) < 0.3) add({ id: 'L6', severity: 'warn', fix: 'suggest', metric: +rd.toFixed(2), threshold: 0.6, message: `Pillow shading${tag}: lightness follows the distance to the edge (r=${rd.toFixed(2)}) instead of the light (r=${rs.toFixed(2)}). Re-shade from the light: pixel_draw op polish.` })
    else if (L.length > 80 && rs < -0.25) add({ id: 'T5', severity: 'warn', fix: 'report', metric: +rs.toFixed(2), message: `The shading is lit from the opposite side of the document's light${tag} (r=${rs.toFixed(2)}).` })
  }

  // L7 anti-aliasing on the outer silhouette of outlined art: mid tones on the edge.
  if (outlined) {
    const aa: number[] = []
    for (let i = 0; i < data.length; i++) {
      if (!edge[i] || isOutlineValue(model, data[i]!)) continue
      const x = i % w
      const y = (i - x) / w
      let inner = 0
      for (const [dx, dy] of N4) {
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const q = yy * w + xx
        if (data[q] && !edge[q]) inner = data[q]!
      }
      if (inner && model.light[data[i]!]! < model.light[inner]! - 0.04 && model.rampOf[data[i]!] !== model.rampOf[inner]) aa.push(i)
    }
    if (aa.length > Math.max(2, edgeCount * 0.08)) add({ id: 'L7', severity: 'info', fix: 'suggest', metric: aa.length, pixels: aa.slice(0, 4).map((i) => xy(i, w)), message: `${aa.length} in-between colors on the outer edge${tag} (anti-aliasing against transparency blurs the silhouette on any background).` })
  }

  // L8 outline rule: gaps and thickness.
  if (outlined) {
    const gaps: number[] = []
    let thick = 0
    for (let i = 0; i < data.length; i++) {
      if (!edge[i]) continue
      if (!isOutlineValue(model, data[i]!)) gaps.push(i)
      else {
        const x = i % w
        const y = (i - x) / w
        let inward = 0
        let inwardDark = 0
        for (const [dx, dy] of N4) {
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          const q = yy * w + xx
          if (data[q] && !edge[q]) {
            inward++
            if (isOutlineValue(model, data[q]!)) inwardDark++
          }
        }
        if (inward && inwardDark === inward) thick++
      }
    }
    metrics.outlineThick = darkEdge ? +(thick / darkEdge).toFixed(3) : 0
    const thickMax = options.outlineThickness ?? 0.1
    if (gaps.length && gaps.length / edgeCount < 0.3) add({ id: 'L8', severity: 'info', fix: 'suggest', metric: gaps.length, pixels: gaps.slice(0, 4).map((i) => xy(i, w)), message: `Outline has ${gaps.length} light pixel${gaps.length > 1 ? 's' : ''}${tag} at ${fmt(gaps.map((i) => xy(i, w)))}: fine on the lit side (selective outline), otherwise close them.` })
    if (thick / Math.max(1, darkEdge) > thickMax) add({ id: 'L8', severity: 'warn', fix: 'auto', metric: metrics.outlineThick, threshold: thickMax, message: `The outline is 2 px thick in ${Math.round((thick / darkEdge) * 100)}% of places${tag}; keep it 1 px (pixel_draw op fixJaggies, or redraw the outline).` })
  }

  // L9 dithering where the style has none: 2x2 checkerboards of two colors.
  let checker = 0
  for (let y = 0; y + 1 < h; y++) for (let x = 0; x + 1 < w; x++) {
    const a = data[y * w + x]!
    const b = data[y * w + x + 1]!
    if (a && b && a !== b && data[(y + 1) * w + x] === b && data[(y + 1) * w + x + 1] === a) checker++
  }
  metrics.dither = checker
  if (options.dither === false && checker > 2) add({ id: 'L9', severity: 'warn', fix: 'suggest', metric: checker, threshold: 0, message: `${checker} checkerboard patches${tag}, but this style uses no dithering. Use flat clusters.` })

  // R4 silhouette spurs: pixels in no fully opaque 2x2 block.
  if (!options.tile) {
    let spurs = 0
    const spurAt: [number, number][] = []
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!data[y * w + x]) continue
      let inBlock = false
      for (const [ox, oy] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
        const x0 = x + ox!
        const y0 = y + oy!
        if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h) continue
        if (data[y0 * w + x0] && data[y0 * w + x0 + 1] && data[(y0 + 1) * w + x0] && data[(y0 + 1) * w + x0 + 1]) {
          inBlock = true
          break
        }
      }
      if (!inBlock) {
        spurs++
        if (spurAt.length < 4) spurAt.push([x, y])
      }
    }
    metrics.spurs = spurs
    if (spurs >= 3 && Math.max(w, h) <= 32) add({ id: 'R4', severity: 'info', fix: 'report', metric: spurs, pixels: spurAt, message: `${spurs} pixels of 1 px-wide protrusions${tag} at ${fmt(spurAt)} (hands, weapons, hair): make sure they read at 1x.` })
  }

  // P9 contrast with the ground: lightness difference across the silhouette edge.
  if (!options.tile) {
    const grounds = options.grounds ?? [0.55]
    const edgeL: number[] = []
    for (let i = 0; i < data.length; i++) if (edge[i]) edgeL.push(model.light[data[i]!]!)
    const worst = grounds.map((g) => edgeL.filter((l) => Math.abs(l - g) >= 0.12).length / Math.max(1, edgeL.length))
    const bad = grounds.find((_, k) => worst[k]! < 0.8)
    if (bad !== undefined && edgeL.length > 8) add({ id: 'P9', severity: 'warn', fix: 'suggest', metric: +Math.min(...worst).toFixed(2), threshold: 0.8, message: `The silhouette blends into a ground of lightness ${bad}${tag}: only ${Math.round(Math.min(...worst) * 100)}% of the edge contrasts with it. Add or darken the outline.` })
  }
  return { findings, metrics }
}

/** Silhouette profile jaggies: (x, y) of runs that break a monotone staircase. */
export function silhouetteJaggies(r: Raster): [number, number][] {
  const { width: w, height: h, data } = r
  const out: [number, number][] = []
  const profile = (len: number, at: (k: number) => number | null, point: (k: number, v: number) => [number, number]) => {
    // Runs of equal profile values.
    const runs: { v: number; start: number; len: number }[] = []
    for (let k = 0; k < len; k++) {
      const v = at(k)
      if (v === null) {
        runs.push({ v: NaN, start: k, len: 1 })
        continue
      }
      const last = runs[runs.length - 1]
      if (last && last.v === v) last.len++
      else runs.push({ v, start: k, len: 1 })
    }
    for (let i = 1; i + 1 < runs.length; i++) {
      const a = runs[i - 1]!
      const b = runs[i]!
      const c = runs[i + 1]!
      if ([a.v, b.v, c.v].some((v) => Number.isNaN(v))) continue
      const s1 = Math.sign(b.v - a.v)
      const s2 = Math.sign(c.v - b.v)
      if (s1 !== s2 || Math.abs(b.v - a.v) > 1 || Math.abs(c.v - b.v) > 1) continue
      if ((b.len === 1 && a.len >= 3 && c.len >= 3) || (b.len >= Math.max(a.len, c.len) + 3 && a.len > 1 && c.len > 1)) out.push(point(b.start, b.v))
    }
  }
  const top = (x: number) => {
    for (let y = 0; y < h; y++) if (data[y * w + x]) return y
    return null
  }
  const bottom = (x: number) => {
    for (let y = h - 1; y >= 0; y--) if (data[y * w + x]) return y
    return null
  }
  const left = (y: number) => {
    for (let x = 0; x < w; x++) if (data[y * w + x]) return x
    return null
  }
  const right = (y: number) => {
    for (let x = w - 1; x >= 0; x--) if (data[y * w + x]) return x
    return null
  }
  profile(w, top, (k, v) => [k, v])
  profile(w, bottom, (k, v) => [k, v])
  profile(h, left, (k, v) => [v, k])
  profile(h, right, (k, v) => [v, k])
  return out
}

// --- animation -----------------------------------------------------------------------------------

const GROUNDED = /idle|walk|run|stand|breath/i
const NEEDS_HOLD = /attack|jump|land|hit|slash|punch|kick|cast|shoot/i

/** Animation findings for frames of one clip (merged rasters in play order). */
export function checkAnimationCraft(name: string, frames: Raster[], durations: number[], frameIds: number[], options: { loop?: boolean } = {}): CraftFinding[] {
  const out: CraftFinding[] = []
  const n = frames.length
  if (n < 2) return out
  const w = frames[0]!.width
  const h = frames[0]!.height
  const diff = (a: Raster, b: Raster) => {
    let c = 0
    for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) c++
    return c
  }
  const loop = options.loop ?? true
  // A1 loop closure.
  if (loop && n >= 3) {
    const diffs = frames.slice(1).map((f, i) => diff(frames[i]!, f)).sort((a, b) => a - b)
    const median = diffs[Math.floor(diffs.length / 2)]!
    const close = diff(frames[n - 1]!, frames[0]!)
    if (close === 0) out.push({ id: 'A1', severity: 'warn', fix: 'auto', message: `"${name}": the last frame (${frameIds[n - 1]}) repeats the first; the loop stutters. Drop it.` })
    else if (median > 0 && (close / median > 2 || close / median < 0.3)) out.push({ id: 'A1', severity: 'warn', fix: 'suggest', metric: +(close / median).toFixed(2), threshold: 1.5, message: `"${name}": the jump from the last frame back to the first changes ${close} pixels against a usual ${median}; the loop ${close > median ? 'pops' : 'hesitates'}.` })
  }
  // A2 A-B-A flicker: pixels that change for exactly one frame, in tiny components.
  for (let t = 0; t < n; t++) {
    if (!loop && (t === 0 || t === n - 1)) continue
    const prev = frames[(t - 1 + n) % n]!.data
    const cur = frames[t]!.data
    const next = frames[(t + 1) % n]!.data
    const flick: number[] = []
    // Color flicker inside the art (moving silhouettes change edges on purpose).
    for (let i = 0; i < cur.length; i++) if (prev[i] && cur[i] && prev[i] === next[i] && cur[i] !== prev[i]) flick.push(i)
    // Keep only small groups (≤ 2 px): larger ones are real motion (a blink, a hit flash).
    const set = new Set(flick)
    const small = flick.filter((i) => {
      let nb = 0
      const x = i % w
      for (const d of [-1, 1, -w, w]) if (set.has(i + d) && !(d === -1 && x === 0) && !(d === 1 && x === w - 1)) nb++
      return nb <= 1
    })
    let opaque = 0
    for (const v of cur) if (v) opaque++
    if (small.length > Math.max(1, opaque * 0.005)) out.push({ id: 'A2', severity: 'warn', fix: 'auto', frame: frameIds[t], metric: small.length, pixels: small.slice(0, 4).map((i) => xy(i, w)), message: `"${name}" frame ${frameIds[t]}: ${small.length} pixels flicker (differ for this frame only) at ${fmt(small.map((i) => xy(i, w)))}. Fix: pixel_view mode "check" with fix: true (automatic).` })
  }
  // A3 mass conservation.
  const mass = frames.map((f) => f.data.reduce((s, v) => s + (v ? 1 : 0), 0))
  const sorted = [...mass].sort((a, b) => a - b)
  const med = sorted[Math.floor(n / 2)]!
  const tagged = /squash|stretch|smear|effect|fx|explo|spawn|die|death/i.test(name)
  if (!tagged && med > 20) {
    const off = mass.map((m, i) => [i, m / med - 1] as const).filter(([, d]) => Math.abs(d) > 0.12)
    if (off.length) out.push({ id: 'A3', severity: 'warn', fix: 'report', metric: +Math.max(...off.map(([, d]) => Math.abs(d))).toFixed(2), threshold: 0.12, message: `"${name}": the body grows or shrinks by more than 12% in frame${off.length > 1 ? 's' : ''} ${off.map(([i]) => frameIds[i]).join(', ')} (${off.map(([, d]) => `${d > 0 ? '+' : ''}${Math.round(d * 100)}%`).join(', ')}). Keep volume unless it is a squash, stretch or smear.` })
  }
  // A5 baseline for grounded clips.
  if (GROUNDED.test(name)) {
    const base = frames.map((f) => {
      for (let y = h - 1; y >= 0; y--) for (let x = 0; x < w; x++) if (f.data[y * w + x]) return y
      return -1
    })
    const counts = new Map<number, number>()
    for (const b of base) counts.set(b, (counts.get(b) ?? 0) + 1)
    const mode = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0]
    const off = base.map((b, i) => [i, b] as const).filter(([, b]) => b !== mode && b >= 0)
    if (off.length && !/jump|fall/i.test(name)) out.push({ id: 'A5', severity: 'warn', fix: 'suggest', message: `"${name}": the feet leave the baseline (row ${mode}) in frame${off.length > 1 ? 's' : ''} ${off.map(([i, b]) => `${frameIds[i]} (row ${b})`).join(', ')}. Grounded clips keep a constant baseline.` })
  }
  // A6 timing: impact actions need a hold.
  if (NEEDS_HOLD.test(name) && n >= 3) {
    const ds = [...durations].sort((a, b) => a - b)
    const md = ds[Math.floor(n / 2)]!
    if (!durations.some((d) => d >= md * 1.5)) out.push({ id: 'A6', severity: 'warn', fix: 'suggest', message: `"${name}": all frames last about ${md} ms. Hold the key pose (anticipation or impact) at least 1.5x longer; uniform timing feels robotic.` })
  }
  if (n >= 3 && new Set(durations).size === 1 && !NEEDS_HOLD.test(name) && !GROUNDED.test(name)) out.push({ id: 'A6', severity: 'info', fix: 'suggest', message: `"${name}": every frame lasts ${durations[0]} ms; consider holds on key poses.` })
  return out
}

// --- documents -----------------------------------------------------------------------------------

/** Full craft report for a document: every frame, the ramps and every animation. */
export function craftReport(doc: PixelDoc, options: CraftOptions = {}): CraftReport {
  const model = buildPaletteModel(doc.palette.map((p) => p.color), doc.ramps)
  const frames = (options.frames ?? doc.frames.map((_, i) => i)).filter((f) => f >= 0 && f < doc.frames.length)
  const findings: CraftFinding[] = []
  const metrics: Record<string, number> = {}
  const seen = new Map<string, number>()
  for (const f of frames) {
    const r = mergedFrame(doc, f, options.layers)
    const res = checkRasterCraft(r, model, { ...options, frame: frames.length > 1 ? f : undefined, light: options.light ?? doc.light })
    for (const [k, v] of Object.entries(res.metrics)) metrics[k] = Math.max(metrics[k] ?? -Infinity, v)
    for (const fd of res.findings) {
      // One finding per rule (and message shape) across frames.
      const key = `${fd.id}:${fd.message.replace(/\d+/g, '#').slice(0, 40)}`
      const count = seen.get(key)
      if (count === undefined) {
        seen.set(key, findings.length)
        findings.push(fd)
      } else {
        const prev = findings[count]!
        findings[count] = { ...prev, message: prev.message.replace(/( \(also in \d+ more frames?\))?$/, '') + ` (also in ${(Number(/also in (\d+)/.exec(prev.message)?.[1] ?? 0) + 1)} more frame${Number(/also in (\d+)/.exec(prev.message)?.[1] ?? 0) + 1 > 1 ? 's' : ''})` }
      }
    }
  }
  findings.push(...checkRamps(doc.ramps, model))
  const clips = doc.animations.length ? doc.animations : doc.frames.length > 1 ? [{ name: 'frames', from: 0, to: doc.frames.length - 1, loop: true, direction: 'forward' as const }] : []
  for (const a of clips) {
    const ids = Array.from({ length: a.to - a.from + 1 }, (_, i) => a.from + i).filter((f) => frames.includes(f))
    if (ids.length < 2) continue
    findings.push(...checkAnimationCraft(a.name, ids.map((f) => mergedFrame(doc, f, options.layers)), ids.map((f) => doc.frames[f]!.duration), ids, { loop: a.loop }))
    findings.push(...checkPartVolumes(doc, a.name, ids))
    findings.push(...checkAnimatedDither(a.name, ids.map((f) => mergedFrame(doc, f, options.layers)), ids))
    // Motion: missing in-betweens, parts that jump, twitches, follow-through and holds (motion.ts).
    findings.push(...analyzeMotion(doc, a, ids, { layers: options.layers }).findings)
  }
  // Each rule counts once (its worst severity), so a repeated finding across frames does not sink the score.
  const weight = { error: 25, warn: 5, info: 1 }
  const worst = new Map<string, number>()
  for (const f of findings) worst.set(f.id, Math.max(worst.get(f.id) ?? 0, weight[f.severity]))
  const score = Math.max(0, 100 - [...worst.values()].reduce((s, v) => s + v, 0))
  return { passed: !findings.some((f) => f.severity === 'error'), findings, score, metrics }
}

/**
 * A4 part volume: each layer tagged `part:<name>` should keep its pixel
 * area within 15% across a clip (one pixel matters in a limb), unless the
 * clip is a squash, stretch, smear or effect.
 */
export function checkPartVolumes(doc: PixelDoc, name: string, frames: number[]): CraftFinding[] {
  if (/squash|stretch|smear|effect|fx|explo|spawn|die|death/i.test(name)) return []
  const out: CraftFinding[] = []
  for (const layer of doc.layers) {
    const part = layer.tags.find((t) => t.startsWith('part:'))?.slice(5)
    if (!part) continue
    const areas = frames.map((f) => {
      const cel = celOf(doc, layer.id, f)
      let n = 0
      if (cel) for (const v of cel) if (v) n++
      return n
    })
    const sorted = [...areas].sort((a, b) => a - b)
    const med = sorted[Math.floor(sorted.length / 2)]!
    if (med < 8) continue
    const off = areas.map((a, k) => [frames[k]!, a / med - 1] as const).filter(([, d]) => Math.abs(d) > 0.15)
    if (off.length) out.push({ id: 'A4', severity: 'warn', fix: 'report', metric: +Math.max(...off.map(([, d]) => Math.abs(d))).toFixed(2), threshold: 0.15, message: `"${name}": part "${part}" changes size by more than 15% in frame${off.length > 1 ? 's' : ''} ${off.map(([f, d]) => `${f} (${d > 0 ? '+' : ''}${Math.round(d * 100)}%)`).join(', ')}. Parts keep their volume; turn or move them instead of redrawing them smaller.` })
  }
  return out
}

/** A9 animated dither: two-colour checkerboards that change between frames read as crawling noise. */
export function checkAnimatedDither(name: string, frames: Raster[], ids: number[]): CraftFinding[] {
  if (frames.length < 2) return []
  const w = frames[0]!.width
  const h = frames[0]!.height
  const checkers = frames.map((f) => {
    const set = new Set<number>()
    for (let y = 0; y + 1 < h; y++) for (let x = 0; x + 1 < w; x++) {
      const a = f.data[y * w + x]!
      const b = f.data[y * w + x + 1]!
      if (a && b && a !== b && f.data[(y + 1) * w + x] === b && f.data[(y + 1) * w + x + 1] === a) set.add(y * w + x)
    }
    return set
  })
  let moving = 0
  let total = 0
  for (let k = 1; k < frames.length; k++) {
    const a = checkers[k - 1]!
    const b = checkers[k]!
    total += a.size
    for (const p of a) if (!b.has(p) && frames[k]!.data[p] && frames[k - 1]!.data[p] === frames[k]!.data[p + 1]) moving++
  }
  if (total >= 6 && moving / total > 0.3) return [{ id: 'A9', severity: 'warn', fix: 'suggest', metric: +(moving / total).toFixed(2), threshold: 0.3, message: `"${name}": dither patterns shift between frames ${ids[0]}-${ids[ids.length - 1]} (${Math.round((moving / total) * 100)}% of the checkerboards); in motion they crawl. Use flat clusters or keep the pattern fixed.` }]
  return []
}

/** Compact text for the agent: one line per finding, worst first. */
export function formatCraft(report: CraftReport): string {
  if (!report.findings.length) return `Craft checks: all clear (score ${report.score}).`
  const order = { error: 0, warn: 1, info: 2 }
  const lines = [...report.findings].sort((a, b) => order[a.severity] - order[b.severity]).map((f) => `- [${f.id} ${f.severity}${f.fix === 'auto' ? ', auto-fix' : ''}] ${f.message}`)
  return `Craft checks: score ${report.score}/100, ${report.passed ? 'no blocking errors' : 'BLOCKING errors remain'}.\n${lines.join('\n')}`
}

// --- automatic fixes -----------------------------------------------------------------------------

/**
 * The safe automatic fixes in the research's order, on one indexed image:
 * despeckle orphans (recolor to the 8-neighbour majority, ties darker),
 * pixel-perfect line clean-up (doubled corners on dark lines). Idempotent.
 * Returns pixels changed.
 */
export function cleanupRaster(r: Raster, model: PaletteModel, options: { keep?: number[]; mask?: Uint8Array | null } = {}): number {
  const { width: w, height: h, data } = r
  const keep = new Set(options.keep ?? [])
  let changed = 0
  for (let pass = 0; pass < 3; pass++) {
    const src = data.slice()
    const comps = components({ width: w, height: h, data: src })
    const edge = edgeMask({ width: w, height: h, data: src })
    let n = 0
    for (let i = 0; i < src.length; i++) {
      const v = src[i]!
      if (!v || keep.has(v) || comps.size[comps.id[i]!]! > 1 || (options.mask && !options.mask[i])) continue
      const x = i % w
      const y = (i - x) / w
      const counts = new Map<number, number>()
      let same = false
      for (const [dx, dy] of N8) {
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const q = src[yy * w + xx]!
        if (q === v) same = true
        if (q) counts.set(q, (counts.get(q) ?? 0) + 1)
      }
      if (same || !counts.size) continue
      // Edge pixels of an outline stay; top-of-ramp single highlights stay when they touch their own ramp.
      if (edge[i] && isOutlineValue(model, v)) continue
      const ramp = model.ramps[model.rampOf[v]!]
      if (ramp && ramp[ramp.length - 1] === v && [...counts.keys()].some((q) => model.rampOf[q] === model.rampOf[v])) continue
      const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || model.light[a[0]]! - model.light[b[0]]!)[0]!
      if (best[1] < 3) continue
      data[i] = best[0]
      n++
    }
    changed += n
    if (!n) break
  }
  changed += fixJaggies(r, { values: [model.darkest, ...model.ramps.map((ramp) => ramp[0]!)], mask: options.mask ?? null })
  return changed
}

/**
 * A-B-A flicker repair across the frames of a clip: pixels that differ for
 * one frame only, in groups of at most 2 px, take the surrounding frames'
 * value. Returns the new cels per frame for one layer.
 */
export function deflickerCels(doc: PixelDoc, layerId: string, frames: number[], loop = true): { frame: number; data: Uint8Array }[] {
  const n = frames.length
  if (n < 3) return []
  const w = doc.width
  const cels = frames.map((f) => celOf(doc, layerId, f) ?? new Uint8Array(doc.width * doc.height))
  const out: { frame: number; data: Uint8Array }[] = []
  for (let t = 0; t < n; t++) {
    if (!loop && (t === 0 || t === n - 1)) continue
    const prev = cels[(t - 1 + n) % n]!
    const cur = cels[t]!
    const next = cels[(t + 1) % n]!
    const flick = new Set<number>()
    for (let i = 0; i < cur.length; i++) if (prev[i] && cur[i] && prev[i] === next[i] && cur[i] !== prev[i]) flick.add(i)
    if (!flick.size) continue
    const data = cur.slice()
    let changed = 0
    for (const i of flick) {
      let nb = 0
      const x = i % w
      for (const d of [-1, 1, -w, w]) if (flick.has(i + d) && !(d === -1 && x === 0) && !(d === 1 && x === w - 1)) nb++
      if (nb > 1) continue
      data[i] = prev[i]!
      changed++
    }
    if (changed) out.push({ frame: frames[t]!, data })
  }
  return out
}
