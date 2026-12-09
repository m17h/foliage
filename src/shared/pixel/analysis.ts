/**
 * Quality checks for pixel art, reported as short warnings an artist (or an
 * agent) can act on. They flag what makes art look generated rather than
 * drawn: stray pixels, doubled lines, banding, pillow shading, broken
 * outlines, semi-transparent pixels, art cut off by the canvas edge, too
 * many or too similar colors, and animation frames that boil or repeat.
 */
import { colorDistance } from './color'
import { countFlicker } from './flicker'
import { celOf, type PixelDoc } from './format'
import { findJaggies, findStrays } from './effects'
import { buildPaletteModel, type PaletteModel } from './palette-model'
import { createRaster, type Raster } from './raster'

export interface QualityIssue {
  /** Short id: stray, jaggy, banding, pillow, outline-gap, translucent, edge, colors, palette, animation. */
  kind: string
  message: string
  /** Up to a few example pixels [x, y] (frame given in the message). */
  at?: [number, number][]
}

export interface QualityReport {
  issues: QualityIssue[]
  /** Colors used per checked frame. */
  colorsUsed: number
}

const N4: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]

/** Merges the exported layers of a frame into one indexed raster (topmost opaque value wins). */
export function mergedFrame(doc: PixelDoc, frame: number, layerIds?: string[]): Raster {
  const r = createRaster(doc.width, doc.height)
  for (const layer of doc.layers) {
    if (layerIds ? !layerIds.includes(layer.id) : !layer.visible || layer.tags.some((t) => ['reference', 'noexport', 'guide'].includes(t))) continue
    const cel = celOf(doc, layer.id, frame)
    if (!cel || layer.opacity <= 0) continue
    for (let i = 0; i < cel.length; i++) if (cel[i]) r.data[i] = cel[i]!
  }
  return r
}

const xy = (i: number, w: number): [number, number] => [i % w, Math.floor(i / w)]
const examples = (list: number[], w: number, n = 4) => list.slice(0, n).map((i) => xy(i, w))
const fmt = (pts: [number, number][]) => pts.map(([x, y]) => `(${x},${y})`).join(' ')

/** Checks one merged frame. */
export function checkRaster(r: Raster, model: PaletteModel, options: { frame?: number; light?: [number, number] } = {}): QualityIssue[] {
  const issues: QualityIssue[] = []
  const { width: w, height: h, data } = r
  const tag = options.frame !== undefined ? ` in frame ${options.frame}` : ''
  let opaque = 0
  for (const v of data) if (v) opaque++
  if (!opaque) return issues

  const strays = findStrays(r, { mode: 'noise', model })
  const floating = findStrays(r, { mode: 'all' }).filter((i) => {
    const x = i % w
    const y = (i - x) / w
    return N4.every(([dx, dy]) => {
      const xx = x + dx
      const yy = y + dy
      return xx < 0 || yy < 0 || xx >= w || yy >= h || !data[yy * w + xx]
    })
  })
  if (strays.length) issues.push({ kind: 'stray', message: `${strays.length} stray pixel${strays.length > 1 ? 's' : ''}${tag} (a lone pixel close to its surroundings reads as noise) at ${fmt(examples(strays, w))}. Fix: pixel_draw op removeStrays, or recolor them.`, at: examples(strays, w) })
  if (floating.length) issues.push({ kind: 'stray', message: `${floating.length} floating pixel${floating.length > 1 ? 's' : ''}${tag} not touching the art at ${fmt(examples(floating, w))}. Intended (sparkle, debris)? Otherwise erase.`, at: examples(floating, w) })

  const jag = findJaggies(r, model.darkest ? [model.darkest, ...model.ramps.flatMap((ramp) => ramp.slice(0, 1))] : undefined)
  if (jag.length) issues.push({ kind: 'jaggy', message: `${jag.length} doubled corner${jag.length > 1 ? 's' : ''} on lines${tag} (L-shaped steps make lines look thick and uneven) at ${fmt(examples(jag, w))}. Fix: pixel_draw op fixJaggies.`, at: examples(jag, w) })

  // Semi-transparent pixels (pixel art should be fully opaque or fully transparent).
  const translucent: number[] = []
  for (let i = 0; i < data.length; i++) if (data[i] && (model.colors[data[i]!]?.[3] ?? 255) < 255) translucent.push(i)
  if (translucent.length) issues.push({ kind: 'translucent', message: `${translucent.length} semi-transparent pixel${translucent.length > 1 ? 's' : ''}${tag} at ${fmt(examples(translucent, w))}. Pixel art edges should be fully opaque or transparent unless it is a glow.`, at: examples(translucent, w) })

  // Art touching the canvas edge is probably cut off.
  const sides: string[] = []
  const touches = (test: (i: number) => boolean) => {
    for (let i = 0; i < data.length; i++) if (data[i] && test(i)) return true
    return false
  }
  if (touches((i) => i % w === 0)) sides.push('left')
  if (touches((i) => i % w === w - 1)) sides.push('right')
  if (touches((i) => i < w)) sides.push('top')
  if (touches((i) => i >= w * (h - 1))) sides.push('bottom')
  const allowed = sides.filter((s) => s !== 'bottom')
  if (allowed.length && opaque < w * h * 0.9) issues.push({ kind: 'edge', message: `The art touches the ${allowed.join(', ')} edge${allowed.length > 1 ? 's' : ''} of the canvas${tag}; it may be cut off or have no room for an outline. (Fine for tiles.)` })

  // Outline gaps: when most edge pixels are dark (an outlined sprite), list edge pixels that are not.
  const edge: number[] = []
  let darkEdge = 0
  for (let i = 0; i < data.length; i++) {
    const v = data[i]!
    if (!v) continue
    const x = i % w
    const y = (i - x) / w
    const onEdge = N4.some(([dx, dy]) => {
      const xx = x + dx
      const yy = y + dy
      return xx < 0 || yy < 0 || xx >= w || yy >= h || !data[yy * w + xx]
    })
    if (!onEdge) continue
    edge.push(i)
    if (model.light[v]! < 0.3 || model.posOf[v] === 0) darkEdge++
  }
  if (edge.length > 12 && darkEdge / edge.length > 0.75 && darkEdge < edge.length) {
    const gaps = edge.filter((i) => !(model.light[data[i]!]! < 0.3 || model.posOf[data[i]!] === 0))
    if (gaps.length && gaps.length / edge.length < 0.25) issues.push({ kind: 'outline-gap', message: `The outline has ${gaps.length} gap${gaps.length > 1 ? 's' : ''}${tag} (light pixels on the silhouette edge) at ${fmt(examples(gaps, w))}. Intended (selective outline on the lit side)? Otherwise close them.`, at: examples(gaps, w) })
  }

  // Banding: 1 px wide bands of a middle ramp tone running alongside darker and lighter tones of the same ramp.
  let bandPixels = 0
  let rampPixels = 0
  const band: number[] = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const v = data[i]!
      // Cycling ramps (color cycling) are drawn in bands on purpose.
      if (!v || model.rampOf[v]! < 0 || model.cycling[v]) continue
      rampPixels++
      for (const [dx, dy] of [[1, 0], [0, 1]] as [number, number][]) {
        const a = x - dx >= 0 && y - dy >= 0 ? data[(y - dy) * w + x - dx]! : 0
        const b = x + dx < w && y + dy < h ? data[(y + dy) * w + x + dx]! : 0
        if (!a || !b || model.rampOf[a] !== model.rampOf[v] || model.rampOf[b] !== model.rampOf[v]) continue
        const pa = model.posOf[a]!
        const pb = model.posOf[b]!
        const pv = model.posOf[v]!
        if ((pa < pv && pv < pb) || (pb < pv && pv < pa)) {
          bandPixels++
          if (band.length < 8) band.push(i)
          break
        }
      }
    }
  }
  if (rampPixels > 40 && bandPixels / rampPixels > 0.12) issues.push({ kind: 'banding', message: `Possible banding${tag}: ${bandPixels} pixels are 1 px stripes of a middle tone between a darker and a lighter tone, e.g. at ${fmt(examples(band, w))}. Make shade bands uneven in width, or merge a band into its neighbour.`, at: examples(band, w) })

  // Pillow shading: lightness follows distance to the edge (dark rim, light center) rather than the light direction.
  const [lx, ly] = options.light ?? [-1, -1]
  const ll = Math.hypot(lx, ly) || 1
  let sx = 0
  let sy = 0
  for (let i = 0; i < data.length; i++) if (data[i]) {
    sx += i % w
    sy += Math.floor(i / w)
  }
  const cx = sx / opaque
  const cy = sy / opaque
  const dist = edgeDistance(r)
  const L: number[] = []
  const D: number[] = []
  const P: number[] = []
  for (let i = 0; i < data.length; i++) {
    const v = data[i]!
    // Interior only: the outline ring is dark by design and would read as a dark rim.
    if (!v || v === model.darkest || dist[i]! < 2) continue
    const x = i % w
    const y = (i - x) / w
    L.push(model.light[v]!)
    D.push(Math.min(4, dist[i]!))
    P.push(((x - cx) * -lx + (y - cy) * -ly) / ll)
  }
  if (L.length > 60) {
    const cd = correlation(L, D)
    const cp = correlation(L, P)
    if (cd > 0.45 && cd > Math.abs(cp) + 0.2) issues.push({ kind: 'pillow', message: `Looks pillow shaded${tag}: colors get lighter toward the middle on every side (correlation with edge distance ${cd.toFixed(2)}, with the light direction ${cp.toFixed(2)}). Shade from the light: darker on the side away from it, highlight on the side facing it (pixel_draw op shade on flat base colors).` })
  }
  return issues
}

function edgeDistance(r: Raster): Float32Array {
  const { width: w, height: h, data } = r
  const d = new Float32Array(w * h)
  for (let i = 0; i < d.length; i++) d[i] = data[i] ? 1e6 : 0
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < d.length; k++) {
      const i = pass === 0 ? k : d.length - 1 - k
      if (!data[i]) continue
      const x = i % w
      const y = (i - x) / w
      const n = pass === 0 ? [[-1, 0], [0, -1]] : [[1, 0], [0, 1]]
      for (const [dx, dy] of n) {
        const xx = x + dx!
        const yy = y + dy!
        const v = xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : d[yy * w + xx]!
        d[i] = Math.min(d[i]!, v + 1)
      }
    }
  }
  return d
}

function correlation(a: number[], b: number[]): number {
  const n = a.length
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

/** Palette-level problems: near-duplicate colors, ramps with steps too close to tell apart, unused colors. */
export function checkPalette(doc: PixelDoc, model: PaletteModel, used: Set<number>): QualityIssue[] {
  const issues: QualityIssue[] = []
  const dupes: string[] = []
  for (let a = 0; a < doc.palette.length; a++) {
    for (let b = a + 1; b < doc.palette.length; b++) {
      if (colorDistance(doc.palette[a]!.color, doc.palette[b]!.color) < 0.025) dupes.push(`${doc.palette[a]!.name}(${a + 1})/${doc.palette[b]!.name}(${b + 1})`)
    }
  }
  if (dupes.length) issues.push({ kind: 'palette', message: `Nearly identical colors: ${dupes.slice(0, 5).join(', ')}. Merge them (pixel_draw op remap) so shading stays readable.` })
  for (const ramp of doc.ramps) {
    const vals = ramp.colors
    for (let i = 1; i < vals.length; i++) {
      if (Math.abs(model.light[vals[i]!]! - model.light[vals[i - 1]!]!) < 0.035) {
        issues.push({ kind: 'palette', message: `Ramp "${ramp.name}": steps ${vals[i - 1]} and ${vals[i]} are too close in lightness to read as different shades.` })
        break
      }
    }
  }
  const unused = doc.palette.map((_, i) => i + 1).filter((v) => !used.has(v))
  if (unused.length && used.size) issues.push({ kind: 'palette', message: `${unused.length} palette color${unused.length > 1 ? 's are' : ' is'} unused (${unused.slice(0, 8).join(', ')}). That is fine for a shared palette.` })
  return issues
}

/** Animation problems: identical neighbours, frames that change most of their pixels (boiling), jumps of the silhouette. */
export function checkAnimation(doc: PixelDoc, frames: number[]): QualityIssue[] {
  const issues: QualityIssue[] = []
  if (frames.length < 2) return issues
  const merged = frames.map((f) => mergedFrame(doc, f))
  for (let k = 1; k < frames.length; k++) {
    const a = merged[k - 1]!.data
    const b = merged[k]!.data
    const w = doc.width
    const h = doc.height
    // Motion is not boiling: compare after the best small shift (the whole sprite moving 1-3 px).
    const countFor = (dx: number, dy: number) => {
      let changed = 0
      let opaque = 0
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const sx = x - dx
        const sy = y - dy
        const va = sx >= 0 && sy >= 0 && sx < w && sy < h ? a[sy * w + sx]! : 0
        const vb = b[y * w + x]!
        if (va || vb) opaque++
        if (va !== vb) changed++
      }
      return { changed, opaque }
    }
    let { changed, opaque } = countFor(0, 0)
    if (changed) {
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        if (!dx && !dy) continue
        const c = countFor(dx, dy)
        if (c.changed < changed) ({ changed, opaque } = c)
      }
    }
    if (!changed) issues.push({ kind: 'animation', message: `Frames ${frames[k - 1]} and ${frames[k]} are identical; lengthen frame ${frames[k - 1]}'s duration instead.` })
    else if (opaque > 30 && changed / opaque > 0.6) issues.push({ kind: 'animation', message: `Frame ${frames[k]} changes ${Math.round((changed / opaque) * 100)}% of the pixels of frame ${frames[k - 1]}: motion may look like boiling or jumping. Keep unchanged parts identical between frames.` })
  }
  // Single pixels that pop for one frame and come back (A-B-A) read as flicker, not motion.
  const flicker = countFlicker(merged.map((m) => ({ pixels: m.data })), false, doc.width)
  if (flicker >= 3) issues.push({ kind: 'animation', message: `${flicker} pixels flicker: they change for one frame and change back (A-B-A). Keep them as they were in both neighbouring frames unless the blink is meant.` })
  return issues
}

export interface DocQualityOptions {
  frames?: number[]
  layers?: string[]
  /** Skip palette notes (shared palettes). */
  palette?: boolean
}

/** Full report for a document (or some frames / layers). */
export function checkDocument(doc: PixelDoc, options: DocQualityOptions = {}): QualityReport {
  const model = buildPaletteModel(doc.palette.map((p) => p.color), doc.ramps)
  const frames = (options.frames ?? doc.frames.map((_, i) => i)).filter((f) => f >= 0 && f < doc.frames.length)
  const issues: QualityIssue[] = []
  const used = new Set<number>()
  let colorsUsed = 0
  const byKind = new Map<string, QualityIssue[]>()
  for (const f of frames) {
    const r = mergedFrame(doc, f, options.layers)
    const here = new Set<number>()
    for (const v of r.data) if (v) {
      used.add(v)
      here.add(v)
    }
    colorsUsed = Math.max(colorsUsed, here.size)
    for (const issue of checkRaster(r, model, { frame: frames.length > 1 ? f : undefined, light: doc.light })) {
      const list = byKind.get(issue.kind) ?? []
      list.push(issue)
      byKind.set(issue.kind, list)
    }
  }
  // One line per kind: the first example plus how many frames share it.
  for (const [, list] of byKind) {
    issues.push(list.length > 1 ? { ...list[0]!, message: `${list[0]!.message} (also in ${list.length - 1} more frame${list.length > 2 ? 's' : ''})` } : list[0]!)
  }
  if (colorsUsed > 32 && doc.width * doc.height <= 64 * 64) issues.push({ kind: 'colors', message: `${colorsUsed} colors in one frame of a ${doc.width}x${doc.height} sprite; small sprites read best with about 8-24.` })
  if (options.palette !== false) issues.push(...checkPalette(doc, model, used))
  for (const a of doc.animations) issues.push(...checkAnimation(doc, Array.from({ length: a.to - a.from + 1 }, (_, i) => a.from + i)))
  if (!doc.animations.length && doc.frames.length > 1) issues.push(...checkAnimation(doc, frames))
  return { issues, colorsUsed }
}
