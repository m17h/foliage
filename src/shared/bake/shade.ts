/**
 * From cells (class, part, light, normal, depth per output pixel) to a
 * finished indexed frame: light bands with hysteresis against the previous
 * frame, ramp lookup, band clean-up, highlights on edges facing the light,
 * the outer outline (from coverage) and inner lines (where a part passes in
 * front of another), and the matching normal map.
 */
import type { BakeOutline } from './recipe'
import type { BakePalette } from './palette'
import { bandOf, bandWithHysteresis } from './palette'
import type { Cells } from './resolve'

export const KIND_EMPTY = 0
export const KIND_FILL = 1
export const KIND_OUTLINE = 2
export const KIND_LINE = 3
export const KIND_HIGHLIGHT = 4

export interface ShadeSettings {
  /** Band thresholds over light (length bands - 1), from `calibrateBands`. */
  thresholds: readonly number[]
  /** Hysteresis margin over light (0 = off). */
  hysteresis: number
  outline: BakeOutline
  innerLines: boolean
  /** Lines where the surface folds sharply within one part (detail "high"). */
  creases: boolean
  highlights: boolean
  /** Light above which a lit edge pixel may become a highlight. */
  highlightLight: number
  /** Depth step (meters) between neighbouring parts that draws an inner line. */
  lineDepth: number
  /** Direction toward the light on screen (x right, y up), unit length. */
  light2d: [number, number]
}

export interface ShadedFrame {
  width: number
  height: number
  /** Palette values (1-based, `palette.colors[v - 1]`), 0 transparent. */
  pixels: Uint8Array
  /** What each pixel is (KIND_*). */
  kind: Uint8Array
  /** Light band of fill pixels (-1 elsewhere). */
  band: Int8Array
  /** Class per pixel, including outline pixels (their interior neighbour's). */
  cls: Uint8Array
  /** Part per pixel, including outline pixels. */
  part: Uint8Array
  /** Normal map RGBA (n * 0.5 + 0.5, OpenGL style: green up), alpha = coverage. */
  normal: Uint8Array
}

const N4: readonly [number, number][] = [[0, -1], [-1, 0], [1, 0], [0, 1]]

/**
 * Light bands of a frame. With `previous` (the frame before, same direction),
 * each pixel finds its correspondent there: within 2 px, same class and
 * part, nearest in rest-pose position (the same point of the surface). It
 * keeps that band unless its light moved past the band edge by more than
 * the hysteresis margin.
 */
export function computeBands(cells: Cells, thresholds: readonly number[], hysteresis: number, previous: { cells: Cells; band: Int8Array } | null): Int8Array {
  const { width: w, height: h } = cells
  const band = new Int8Array(w * h).fill(-1)
  const prev = previous && previous.cells.width === w && previous.cells.height === h ? previous : null
  const R = 2
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const c = cells.cls[i]!
      if (!c) continue
      const L = cells.light[i]!
      let prevBand = -1
      if (prev && hysteresis > 0) {
        const part = cells.part[i]!
        let best = Infinity
        const rest = cells.rest
        const prest = prev.cells.rest
        for (let dy = -R; dy <= R; dy++) {
          const yy = y + dy
          if (yy < 0 || yy >= h) continue
          for (let dx = -R; dx <= R; dx++) {
            const xx = x + dx
            if (xx < 0 || xx >= w) continue
            const j = yy * w + xx
            if (prev.cells.cls[j] !== c || prev.cells.part[j] !== part || prev.band[j]! < 0) continue
            let d: number
            if (rest && prest) d = (rest[i * 3]! - prest[j * 3]!) ** 2 + (rest[i * 3 + 1]! - prest[j * 3 + 1]!) ** 2 + (rest[i * 3 + 2]! - prest[j * 3 + 2]!) ** 2
            else d = dx * dx + dy * dy
            d += (dx * dx + dy * dy) * 1e-6
            if (d < best) {
              best = d
              prevBand = prev.band[j]!
            }
          }
        }
      }
      band[i] = prevBand >= 0 ? bandWithHysteresis(L, prevBand, thresholds, hysteresis) : bandOf(L, thresholds)
    }
  }
  return band
}

/**
 * Removes lone band pixels: a fill pixel whose band no 8-neighbour of the
 * same class shares, surrounded (3+ of 4) by its own class, takes the most
 * common band of those neighbours. Lone pixels of another CLASS (an eye, a
 * button) are deliberate and stay.
 */
export function cleanBands(cells: Cells, band: Int8Array): number {
  const { width: w, height: h } = cells
  const src = band.slice()
  let changed = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const c = cells.cls[i]!
      if (!c || cells.thin[i]) continue
      const b = src[i]!
      let same = false
      for (let dy = -1; dy <= 1 && !same; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          const j = yy * w + xx
          if (cells.cls[j] === c && src[j] === b) {
            same = true
            break
          }
        }
      }
      if (same) continue
      const counts = [0, 0, 0, 0, 0, 0]
      let around = 0
      for (const [dx, dy] of N4) {
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const j = yy * w + xx
        if (cells.cls[j] !== c || src[j]! < 0) continue
        around++
        counts[src[j]!]!++
      }
      if (around < 3) continue
      let best = b
      let bestN = -1
      counts.forEach((n, k) => {
        if (n > bestN) {
          bestN = n
          best = k
        }
      })
      if (best !== b) {
        band[i] = best
        changed++
      }
    }
  }
  return changed
}

/**
 * Merges small clusters of one band inside a color region (up to `maxSize`
 * pixels, connected) into the band around them: fewer, larger clusters read
 * as drawn shading instead of rendered speckle.
 */
export function cleanBandClusters(cells: Cells, band: Int8Array, maxSize: number): number {
  if (maxSize < 1) return 0
  const { width: w, height: h } = cells
  const seen = new Uint8Array(w * h)
  const stack: number[] = []
  let changed = 0
  for (let start = 0; start < w * h; start++) {
    const c = cells.cls[start]!
    if (!c || seen[start] || cells.thin[start]) continue
    const b = band[start]!
    const group: number[] = []
    stack.push(start)
    seen[start] = 1
    while (stack.length) {
      const i = stack.pop()!
      group.push(i)
      const x = i % w
      const y = (i - x) / w
      for (const [dx, dy] of N4) {
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const j = yy * w + xx
        if (!seen[j] && cells.cls[j] === c && band[j] === b) {
          seen[j] = 1
          stack.push(j)
        }
      }
    }
    if (group.length > maxSize) continue
    const counts = new Map<number, number>()
    let border = 0
    let sameClass = 0
    for (const i of group) {
      const x = i % w
      const y = (i - x) / w
      for (const [dx, dy] of N4) {
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const j = yy * w + xx
        if (cells.cls[j] === c && band[j] === b) continue
        border++
        if (cells.cls[j] !== c || band[j]! < 0) continue
        sameClass++
        counts.set(band[j]!, (counts.get(band[j]!) ?? 0) + 1)
      }
    }
    // Only clusters mostly enclosed by their own color (not a shadow edge along a silhouette).
    if (!border || sameClass < border * 0.6) continue
    let best = b
    let bestN = 0
    for (const [k, n] of counts) if (n > bestN) [best, bestN] = [k, n]
    if (best === b) continue
    for (const i of group) band[i] = best
    changed += group.length
  }
  return changed
}

/** Composes a frame from cells and their bands (see the file comment). */
export function shadeFrame(cells: Cells, band: Int8Array, palette: BakePalette, s: ShadeSettings): ShadedFrame {
  const { width: w, height: h } = cells
  const n = w * h
  const out: ShadedFrame = {
    width: w,
    height: h,
    pixels: new Uint8Array(n),
    kind: new Uint8Array(n),
    band: new Int8Array(n).fill(-1),
    cls: new Uint8Array(n),
    part: new Uint8Array(n),
    normal: new Uint8Array(n * 4),
  }
  const B = palette.bands
  const rampOf = (c: number) => palette.ramps[c - 1] ?? palette.ramps[0]!
  // Fill.
  for (let i = 0; i < n; i++) {
    const c = cells.cls[i]!
    if (!c) continue
    const ramp = rampOf(c)
    const emissive = palette.classes[c - 1]?.emissive
    const b = emissive ? B - 1 : Math.max(0, Math.min(B - 1, band[i]!))
    out.pixels[i] = ramp[1 + b]!
    out.kind[i] = KIND_FILL
    out.band[i] = b
    out.cls[i] = c
    out.part[i] = cells.part[i]!
  }
  const lx = s.light2d[0]
  const ly = -s.light2d[1] // screen rows grow downward
  // Highlights: top band, very lit, on an edge facing the light (the neighbour toward the light is another part or empty).
  if (s.highlights && B >= 2) {
    const hx = Math.abs(lx) >= Math.abs(ly) ? Math.sign(lx) : 0
    const hy = Math.abs(ly) > Math.abs(lx) ? Math.sign(ly) : 0
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        const c = cells.cls[i]!
        if (!c || out.band[i] !== B - 1 || cells.light[i]! < s.highlightLight || palette.classes[c - 1]?.emissive) continue
        const xx = x + hx
        const yy = y + hy
        const j = yy * w + xx
        const edge = xx < 0 || yy < 0 || xx >= w || yy >= h || !cells.cls[j] || cells.part[j] !== cells.part[i] || (cells.depth[j]! > 0 && cells.depth[j]! - cells.depth[i]! > s.lineDepth)
        if (!edge) continue
        out.pixels[i] = rampOf(c)[B + 1]!
        out.kind[i] = KIND_HIGHLIGHT
      }
    }
  }
  // Inner lines: on the FARTHER of two neighbouring pixels of different parts (or classes) separated in depth.
  if (s.innerLines || s.creases) {
    const mark = new Uint8Array(n)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (!cells.cls[i] || cells.thin[i]) continue
        let line = false
        let lone = true
        for (const [dx, dy] of N4) {
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          const j = yy * w + xx
          if (!cells.cls[j]) continue
          const sameKey = cells.cls[j] === cells.cls[i] && cells.part[j] === cells.part[i]
          if (sameKey) lone = false
          if (s.innerLines && !sameKey && cells.depth[i]! - cells.depth[j]! > s.lineDepth) line = true
          if (s.creases && cells.part[j] === cells.part[i]) {
            const dot = cells.normal[i * 3]! * cells.normal[j * 3]! + cells.normal[i * 3 + 1]! * cells.normal[j * 3 + 1]! + cells.normal[i * 3 + 2]! * cells.normal[j * 3 + 2]!
            // Concave folds only: the pixel facing away from the viewer more than its neighbour.
            if (dot < 0.5 && cells.normal[i * 3 + 2]! < cells.normal[j * 3 + 2]!) line = true
          }
        }
        if (line && !lone) mark[i] = 1
      }
    }
    for (let i = 0; i < n; i++) {
      if (!mark[i]) continue
      out.pixels[i] = rampOf(cells.cls[i]!)[0]!
      out.kind[i] = KIND_LINE
    }
  }
  // Outer outline: empty pixels touching the shape (4-neighbours), colored per the outline rule.
  if (s.outline !== 'none') {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (cells.cls[i]) continue
        let owner = -1
        let ownerDepth = Infinity
        let ox = 0
        let oy = 0
        for (const [dx, dy] of N4) {
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          const j = yy * w + xx
          if (!cells.cls[j]) continue
          const d = cells.depth[j]! || 0
          if (owner < 0 || d < ownerDepth) {
            owner = j
            ownerDepth = d
            ox = -dx
            oy = -dy
          }
        }
        if (owner < 0) continue
        const c = cells.cls[owner]!
        const ramp = rampOf(c)
        let value = ramp[0]!
        if (s.outline === 'dark') value = palette.outline
        else if (s.outline === 'selective') {
          // The outline pixel sits on the side of the shape facing the light: one tone lighter.
          const dot = ox * lx + oy * ly
          if (dot > 0.35) value = ramp[1]!
        }
        out.pixels[i] = value
        out.kind[i] = KIND_OUTLINE
        out.cls[i] = c
        out.part[i] = cells.part[owner]!
      }
    }
  }
  writeNormals(cells, out)
  return out
}

/** Normal map: surface normals (quantized to 16 levels) for fill pixels, outward rims for outline pixels. */
function writeNormals(cells: Cells, out: ShadedFrame): void {
  const { width: w, height: h } = out
  const q = (v: number) => Math.round(((Math.round(((v + 1) / 2) * 15) / 15) * 255))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const k = out.kind[i]!
      if (!k) continue
      let nx: number
      let ny: number
      let nz: number
      if (k === KIND_OUTLINE) {
        // Outward: away from the covered neighbours, tilted toward the viewer.
        let sx = 0
        let sy = 0
        for (const [dx, dy] of N4) {
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= w || yy >= h || !cells.cls[yy * w + xx]) continue
          sx -= dx
          sy += dy // screen down -> normal y down
        }
        const len = Math.hypot(sx, sy, 0.8) || 1
        nx = sx / len
        ny = sy / len
        nz = 0.8 / len
      } else {
        nx = cells.normal[i * 3]!
        ny = cells.normal[i * 3 + 1]!
        nz = Math.max(0, cells.normal[i * 3 + 2]!)
      }
      out.normal[i * 4] = q(nx)
      out.normal[i * 4 + 1] = q(ny)
      out.normal[i * 4 + 2] = q(nz)
      out.normal[i * 4 + 3] = 255
    }
  }
}

/** RGBA of an indexed frame. */
export function frameRgba(pixels: Uint8Array, palette: Pick<BakePalette, 'colors'>, into?: Uint8Array): Uint8Array {
  const out = into ?? new Uint8Array(pixels.length * 4)
  for (let i = 0; i < pixels.length; i++) {
    const v = pixels[i]!
    if (!v) continue
    const c = palette.colors[v - 1]
    if (!c) continue
    out[i * 4] = c[0]
    out[i * 4 + 1] = c[1]
    out[i * 4 + 2] = c[2]
    out[i * 4 + 3] = 255
  }
  return out
}

/** Unit screen direction toward the light (x right, y up) of a camera-space light direction. */
export function screenLight(direction: readonly [number, number, number]): [number, number] {
  const len = Math.hypot(direction[0], direction[1]) || 1
  return [direction[0] / len, direction[1] / len]
}
