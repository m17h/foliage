/**
 * Pixel analysis for slicing sprite sheets, on plain alpha masks so it runs
 * (and is tested) without a DOM:
 *
 * - `suggestGrids` proposes frame sizes for a regular grid from the image
 *   size and, when the image has transparency, from where clean cuts fall
 *   (lines between frames that do not cut through any drawn pixels).
 * - `detectIslands` finds separate sprites (groups of touching non-transparent
 *   pixels) for loosely packed sheets.
 * - `emptyFrames` tells which frames contain nothing at all.
 */

/** 1 where a pixel is drawn (alpha above the threshold), 0 where it is transparent. */
export interface AlphaMask {
  width: number
  height: number
  data: Uint8Array
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Alpha at or below this (0-255) counts as transparent; soft anti-aliased edges stay "drawn". */
export const DEFAULT_ALPHA_THRESHOLD = 8

export function maskFromRgba(rgba: ArrayLike<number>, width: number, height: number, threshold = DEFAULT_ALPHA_THRESHOLD): AlphaMask {
  const data = new Uint8Array(width * height)
  for (let i = 0, p = 3; i < data.length; i++, p += 4) data[i] = (rgba[p] ?? 0) > threshold ? 1 : 0
  return { width, height, data }
}

/** Builds a mask from rows of characters: `#` drawn, anything else transparent (tests, docs). */
export function maskFromRows(rows: readonly string[]): AlphaMask {
  const height = rows.length
  const width = Math.max(0, ...rows.map((r) => r.length))
  const data = new Uint8Array(width * height)
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '#') data[y * width + x] = 1
  })
  return { width, height, data }
}

/** True when at least one pixel is transparent. */
export function hasTransparency(mask: AlphaMask): boolean {
  return mask.data.includes(0)
}

// --- grid suggestions ---------------------------------------------------------------

export interface GridSuggestion {
  frameWidth: number
  frameHeight: number
  margin: number
  spacing: number
  columns: number
  rows: number
  /** Frames to use when trailing cells are empty; omitted when every cell is used. */
  count?: number
  /** `gutters`: confirmed by clean transparent cuts; `size`: fits the image size only. */
  basis: 'gutters' | 'size'
  score: number
}

interface AxisCandidate {
  size: number
  count: number
  score: number
  clean: number
}

interface AxisProfile {
  length: number
  /** Drawn pixels per line across the axis (column counts for X). */
  opaque: Uint32Array
  /** Prefix sums of `opaque`. */
  prefix: Float64Array
  /** cross[c]: lines where both pixel c-1 and c are drawn (content continuing over a cut at c). */
  cross: Uint32Array
  /** Length of the other axis. */
  perpendicular: number
  /** Median of the non-zero `cross` values. */
  typicalCross: number
}

function profile(mask: AlphaMask, axis: 'x' | 'y'): AxisProfile {
  const { width, height, data } = mask
  const length = axis === 'x' ? width : height
  const perpendicular = axis === 'x' ? height : width
  const opaque = new Uint32Array(length)
  const cross = new Uint32Array(length + 1)
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      if (!data[row + x]) continue
      const at = axis === 'x' ? x : y
      opaque[at]!++
      if (axis === 'x' ? x > 0 && data[row + x - 1] : y > 0 && data[row - width + x]) cross[at]!++
    }
  }
  const prefix = new Float64Array(length + 1)
  for (let i = 0; i < length; i++) prefix[i + 1] = prefix[i]! + opaque[i]!
  // Median of the non-zero continuations: how much a line through the drawings typically carries.
  const continued = [...cross].filter((v) => v > 0).sort((a, b) => a - b)
  const typicalCross = continued.length ? continued[Math.floor(continued.length / 2)]! : 0
  return { length, opaque, prefix, cross, perpendicular, typicalCross }
}

const bandOpaque = (p: AxisProfile, from: number, to: number) => (to > from ? p.prefix[Math.min(p.length, to)]! - p.prefix[Math.max(0, from)]! : 0)

/** Transparent lines at the start, at the end, and the narrowest transparent gap between drawn lines. */
function gutters(p: AxisProfile): { lead: number; trail: number; minGap: number } {
  let lead = 0
  while (lead < p.length && p.opaque[lead] === 0) lead++
  let trail = 0
  while (trail < p.length - lead && p.opaque[p.length - 1 - trail] === 0) trail++
  let minGap = Infinity
  let run = 0
  for (let i = lead; i < p.length - trail; i++) {
    if (p.opaque[i] === 0) run++
    else if (run > 0) {
      minGap = Math.min(minGap, run)
      run = 0
    }
  }
  return { lead, trail, minGap: Number.isFinite(minGap) ? minGap : 0 }
}

function niceness(size: number): number {
  if ((size & (size - 1)) === 0 && size >= 8) return 0.6
  if (size % 16 === 0) return 0.45
  if (size % 8 === 0) return 0.3
  if (size % 4 === 0) return 0.1
  return 0
}

const MAX_CELLS_PER_AXIS = 64
const MIN_FRAME = 4

function axisCandidates(p: AxisProfile | null, length: number, margin: number, spacing: number): AxisCandidate[] {
  const out: AxisCandidate[] = []
  const usable = length - 2 * margin + spacing
  if (usable <= 0) return out
  if (p && margin > 0 && (bandOpaque(p, 0, margin) > 0 || bandOpaque(p, length - margin, length) > 0)) return out
  // Antialiased scraps, or drawings that touch their cell's edge, may continue over a cut; a cut is
  // only dirty when about as much continues over it as over a typical line through the drawings.
  const tolerance = p ? Math.max(Math.floor(p.perpendicular * 0.004), Math.floor(p.typicalCross * 0.25)) : 0
  for (let count = 1; count <= Math.min(MAX_CELLS_PER_AXIS, usable); count++) {
    if (usable % count !== 0) continue
    const size = usable / count - spacing
    if (size < MIN_FRAME) continue
    let clean = 0
    let dirty = 0
    if (p) {
      for (let k = 1; k < count; k++) {
        const end = margin + k * size + (k - 1) * spacing
        const ok = spacing > 0 ? bandOpaque(p, end, end + spacing) === 0 : p.cross[end]! <= tolerance
        if (ok) clean++
        else dirty++
      }
    }
    // Clean cuts are evidence; one dirty cut outweighs several clean ones (it would split a sprite).
    const score = p ? clean - 4 * dirty + niceness(size) : niceness(size)
    out.push({ size, count, score, clean })
  }
  return out
}

function topBy<T>(items: T[], key: (item: T) => number, n: number): T[] {
  return [...items].sort((a, b) => key(b) - key(a)).slice(0, n)
}

/**
 * Likely grid layouts for an image, best first. With a mask that has
 * transparency, layouts whose cuts fall on transparent lines win; for opaque
 * images (or no mask) sizes that divide the image evenly, are square and
 * use common sizes (16, 32, 64...) win.
 */
export function suggestGrids(width: number, height: number, mask: AlphaMask | null = null, limit = 5): GridSuggestion[] {
  if (width <= 0 || height <= 0) return []
  const usable = mask && mask.width === width && mask.height === height && hasTransparency(mask) && !mask.data.every((v) => v === 0) ? mask : null
  const px = usable ? profile(usable, 'x') : null
  const py = usable ? profile(usable, 'y') : null

  // Margin / spacing pairs worth trying: none, plus what the transparent gutters allow.
  const pairs: Array<[number, number]> = [[0, 0]]
  if (px && py) {
    const gx = gutters(px)
    const gy = gutters(py)
    const maxMargin = Math.min(8, gx.lead, gx.trail, gy.lead, gy.trail)
    const maxSpacing = Math.min(8, gx.minGap || 0, gy.minGap || 0)
    for (let m = 0; m <= maxMargin; m++) for (let s = 0; s <= maxSpacing; s++) if (m || s) pairs.push([m, s])
  }

  const results: GridSuggestion[] = []
  for (const [margin, spacing] of pairs) {
    const xs = topBy(axisCandidates(px, width, margin, spacing), (c) => c.score, 4)
    const ys = topBy(axisCandidates(py, height, margin, spacing), (c) => c.score, 4)
    for (const cx of xs) {
      for (const cy of ys) {
        const total = cx.count * cy.count
        let score = cx.score + cy.score
        if (cx.size === cy.size) score += 0.8
        else if (Math.max(cx.size, cy.size) / Math.min(cx.size, cy.size) <= 2) score += 0.2
        if (total === 1) score -= px ? 3 : 1.5
        if (total > 1024) score -= 2
        // Margins and spacing must be earned by clean cuts, not guessed.
        if ((margin || spacing) && cx.clean + cy.clean === 0) score -= 2
        if (margin || spacing) score -= 0.05 * (margin + spacing)
        results.push({
          frameWidth: cx.size,
          frameHeight: cy.size,
          margin,
          spacing,
          columns: cx.count,
          rows: cy.count,
          basis: px && cx.clean + cy.clean > 0 ? 'gutters' : 'size',
          score,
        })
      }
    }
  }

  const seen = new Set<string>()
  const out: GridSuggestion[] = []
  for (const s of results.sort((a, b) => b.score - a.score)) {
    const key = `${s.frameWidth}x${s.frameHeight}`
    if (seen.has(key)) continue
    seen.add(key)
    if (usable) {
      const rects = gridRects(s)
      const empty = emptyFrames(usable, rects)
      let last = empty.length - 1
      while (last >= 0 && empty[last]) last--
      if (last >= 0 && last < empty.length - 1) s.count = last + 1
    }
    out.push(s)
    if (out.length >= limit) break
  }
  return out
}

/** Cells of a grid layout in reading order. */
export function gridRects(g: { frameWidth: number; frameHeight: number; margin: number; spacing: number; columns: number; rows: number }): Rect[] {
  const out: Rect[] = []
  for (let r = 0; r < g.rows; r++)
    for (let c = 0; c < g.columns; c++)
      out.push({
        x: g.margin + c * (g.frameWidth + g.spacing),
        y: g.margin + r * (g.frameHeight + g.spacing),
        width: g.frameWidth,
        height: g.frameHeight,
      })
  return out
}

/** For each rectangle: true when it contains no drawn pixel (or lies outside the image). */
export function emptyFrames(mask: AlphaMask, rects: readonly Rect[]): boolean[] {
  const { width, height, data } = mask
  return rects.map((r) => {
    const x0 = Math.max(0, r.x)
    const y0 = Math.max(0, r.y)
    const x1 = Math.min(width, r.x + r.width)
    const y1 = Math.min(height, r.y + r.height)
    for (let y = y0; y < y1; y++) {
      const row = y * width
      for (let x = x0; x < x1; x++) if (data[row + x]) return false
    }
    return true
  })
}

/** Tight box around the drawn pixels inside `rect`, or null when it is empty. */
export function contentBounds(mask: AlphaMask, rect: Rect): Rect | null {
  const { width, height, data } = mask
  let minX = Infinity
  let minY = Infinity
  let maxX = -1
  let maxY = -1
  for (let y = Math.max(0, rect.y); y < Math.min(height, rect.y + rect.height); y++) {
    for (let x = Math.max(0, rect.x); x < Math.min(width, rect.x + rect.width); x++) {
      if (!data[y * width + x]) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

// --- islands -------------------------------------------------------------------------

export interface IslandOptions {
  /** Islands closer than this many pixels are joined (a sword held slightly off the hand). Default 2. */
  joinDistance?: number
  /** Islands with fewer drawn pixels are dropped as specks. Default 4. */
  minPixels?: number
  /** Extra transparent border added around each island, clamped to the image. Default 0. */
  padding?: number
}

/**
 * Bounding boxes of separate sprites: groups of drawn pixels that touch
 * (including diagonally), with nearby groups joined. In reading order: top
 * to bottom by row, left to right within a row.
 */
export function detectIslands(mask: AlphaMask, options: IslandOptions = {}): Rect[] {
  const { width, height, data } = mask
  const joinDistance = options.joinDistance ?? 2
  const minPixels = options.minPixels ?? 4
  const padding = options.padding ?? 0
  const n = width * height
  const parent = new Int32Array(n).fill(-1)
  const find = (i: number): number => {
    let root = i
    while (parent[root] !== root) root = parent[root]!
    while (parent[i] !== root) {
      const next = parent[i]!
      parent[i] = root
      i = next
    }
    return root
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb)
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!data[i]) continue
      parent[i] = i
      if (x > 0 && data[i - 1]) union(i, i - 1)
      if (y > 0) {
        const up = i - width
        if (data[up]) union(i, up)
        if (x > 0 && data[up - 1]) union(i, up - 1)
        if (x < width - 1 && data[up + 1]) union(i, up + 1)
      }
    }
  }
  const boxes = new Map<number, { x0: number; y0: number; x1: number; y1: number; pixels: number }>()
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!data[i]) continue
      const root = find(i)
      const box = boxes.get(root)
      if (!box) boxes.set(root, { x0: x, y0: y, x1: x, y1: y, pixels: 1 })
      else {
        if (x < box.x0) box.x0 = x
        if (x > box.x1) box.x1 = x
        if (y > box.y1) box.y1 = y
        box.pixels++
      }
    }
  }
  // Join boxes closer than joinDistance until nothing changes.
  let list = [...boxes.values()]
  let merged = true
  while (merged && list.length > 1) {
    merged = false
    const next: typeof list = []
    for (const box of list) {
      const near = next.find(
        (o) =>
          box.x0 <= o.x1 + joinDistance + 1 &&
          o.x0 <= box.x1 + joinDistance + 1 &&
          box.y0 <= o.y1 + joinDistance + 1 &&
          o.y0 <= box.y1 + joinDistance + 1,
      )
      if (near) {
        near.x0 = Math.min(near.x0, box.x0)
        near.y0 = Math.min(near.y0, box.y0)
        near.x1 = Math.max(near.x1, box.x1)
        near.y1 = Math.max(near.y1, box.y1)
        near.pixels += box.pixels
        merged = true
      } else next.push({ ...box })
    }
    list = next
  }
  const rects = list
    .filter((b) => b.pixels >= minPixels)
    .map((b) => {
      const x = Math.max(0, b.x0 - padding)
      const y = Math.max(0, b.y0 - padding)
      return { x, y, width: Math.min(width, b.x1 + 1 + padding) - x, height: Math.min(height, b.y1 + 1 + padding) - y }
    })
  return readingOrder(rects)
}

/** Sorts rectangles into rows (a rectangle joins a row when its middle lies within it), then left to right. */
export function readingOrder<T extends Rect>(rects: readonly T[]): T[] {
  const byTop = [...rects].sort((a, b) => a.y - b.y || a.x - b.x)
  const rows: { top: number; bottom: number; items: T[] }[] = []
  for (const rect of byTop) {
    const middle = rect.y + rect.height / 2
    const row = rows.find((r) => middle >= r.top && middle < r.bottom)
    if (row) {
      row.items.push(rect)
      row.bottom = Math.max(row.bottom, rect.y + rect.height)
    } else rows.push({ top: rect.y, bottom: rect.y + rect.height, items: [rect] })
  }
  return rows.sort((a, b) => a.top - b.top).flatMap((r) => r.items.sort((a, b) => a.x - b.x))
}

/**
 * The cut the sheet editor makes on its own for a new sheet: the best grid,
 * only when it is confirmed by clean transparent cuts and gives more than
 * one frame (trailing empty cells left out). Null for a single picture.
 */
export function autoCut(image: { width: number; height: number; data: ArrayLike<number> }): { grid: GridSuggestion; frames: Rect[] } | null {
  const best = suggestGrids(image.width, image.height, maskFromRgba(image.data, image.width, image.height))[0]
  if (!best || best.basis !== 'gutters') return null
  const frames = gridRects(best).slice(0, best.count ?? best.columns * best.rows)
  return frames.length > 1 ? { grid: best, frames } : null
}
