/**
 * From one finished, flat sprite to parts of a layered character.
 *
 *   1. Read the sprite: silhouette, its outline colour (stripped, the
 *      composer draws it back around the character), colour regions.
 *   2. Propose parts for a body template from silhouette analysis:
 *      humanoid (side view, facing right): head above the neck (narrowest
 *      row of the upper half), torso down to the crotch (where the legs
 *      separate), each leg cut into thigh, shin and foot, arms found as
 *      slim colour strips over the torso ending in a hand below it;
 *      quadruped (side view): body band, head at the front, tail at the
 *      back, up to four leg columns; blob: one body (and eyes if they stand
 *      out). Regions given by the caller (rectangles per part, or a
 *      painted label image) override the guesses.
 *   3. Fill what the split reveals: each part is extended under its
 *      neighbours (a hole left by an arm cut out of the torso is filled by
 *      continuing the torso's rows; joints get `overlap` pixels of the
 *      part's own edge continued into the neighbour), and every filled
 *      pixel is reported so it can be checked and redrawn.
 *   4. Pivots at the joints and rest positions measured from the sprite,
 *      so the rest pose recomposes the original sprite exactly.
 */
import { createImage, type PixelImage } from './image'
import type { RigDoc, RigPart, Vec2 } from './format'
import { readRig } from './format'

export const SPLIT_TEMPLATES = ['humanoid', 'quadruped', 'blob'] as const
export type SplitTemplate = (typeof SPLIT_TEMPLATES)[number]

export type Rect = [number, number, number, number]

export interface SplitOptions {
  template?: SplitTemplate
  /** Part name -> rectangles of the sprite that belong to it (override the guesses; later parts win). */
  regions?: Record<string, Rect[]>
  /** A label image the size of the sprite: each colour marks a part (see `labels`). */
  labelImage?: PixelImage
  /** Label colour (hex) -> part name, for `labelImage`. */
  labels?: Record<string, string>
  /** Pixels a part is extended under its neighbours at joints. Default 2. */
  overlap?: number
  /** Outline colour to strip and draw back; default: detected (null: the sprite has no outline). */
  outline?: string | null
}

export interface SplitPart {
  name: string
  parent: string | null
  /** The part's pixels (outline stripped), in its own image. */
  image: PixelImage
  /** Where the part image's top-left is on the sprite. */
  offset: Vec2
  /** Joint in the part image. */
  pivot: Vec2
  order: number
  /** Pixels invented to fill hidden areas (in part image coordinates), to check or redraw. */
  filled: number
  /** Mask of filled pixels (1 = filled), part image size. */
  filledMask: Uint8Array
}

export interface SplitResult {
  template: SplitTemplate
  parts: SplitPart[]
  outline: string | null
  /** The sprite's outline also covers diagonal corners. */
  outlineCorners: boolean
  /** Size and origin for the rig (bottom centre of the feet). */
  size: Vec2
  origin: Vec2
  /** What the analysis found (rows and columns of the sprite), for explaining the split. */
  landmarks: Record<string, number>
  notes: string[]
}

// --- reading the sprite --------------------------------------------------------------------

const key = (d: Uint8ClampedArray, i: number) => (d[i * 4 + 3]! === 0 ? -1 : ((d[i * 4]! << 16) | (d[i * 4 + 1]! << 8) | d[i * 4 + 2]!))
const hex = (k: number) => `#${k.toString(16).padStart(6, '0')}`
const luma = (k: number) => 0.3 * ((k >> 16) & 255) + 0.59 * ((k >> 8) & 255) + 0.11 * (k & 255)

/** The most common dark colour on the silhouette's edge, or null when the edge has no common dark colour. */
export function detectOutline(image: PixelImage): string | null {
  const { width: w, height: h, data } = image
  const counts = new Map<number, number>()
  let edge = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = key(data, y * w + x)
      if (k < 0) continue
      const outside = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const xx = x + dx!
        const yy = y + dy!
        return xx < 0 || yy < 0 || xx >= w || yy >= h || data[(yy * w + xx) * 4 + 3] === 0
      })
      if (!outside) continue
      edge++
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
  }
  let best = -1
  let n = 0
  for (const [k, c] of counts) if (c > n) [best, n] = [k, c]
  if (best < 0 || n < edge * 0.5 || luma(best) > 90) return null
  return hex(best)
}

/** Removes outline-coloured pixels from the silhouette's edge (repeatedly, for outlines thicker at corners). */
function stripOutline(image: PixelImage, outline: string | null): PixelImage {
  const out = { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) }
  if (!outline) return out
  const target = parseInt(outline.slice(1), 16)
  const { width: w, height: h, data } = out
  for (let pass = 0; pass < 2; pass++) {
    const remove: number[] = []
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (key(data, i) !== target) continue
        const touches = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
          const xx = x + dx!
          const yy = y + dy!
          return xx < 0 || yy < 0 || xx >= w || yy >= h || data[(yy * w + xx) * 4 + 3] === 0
        })
        if (touches) remove.push(i)
      }
    }
    if (!remove.length) break
    for (const i of remove) data[i * 4 + 3] = 0
  }
  return out
}

interface Bounds {
  x0: number
  y0: number
  x1: number
  y1: number
}

function boundsOf(mask: Uint8Array, w: number, h: number): Bounds | null {
  let x0 = w
  let y0 = h
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) {
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 }
}

/** Runs of opaque pixels on a row: [start, end] inclusive. */
function runs(mask: Uint8Array, w: number, y: number, x0 = 0, x1 = w - 1): [number, number][] {
  const out: [number, number][] = []
  let start = -1
  for (let x = x0; x <= x1 + 1; x++) {
    const on = x <= x1 && mask[y * w + x]
    if (on && start < 0) start = x
    if (!on && start >= 0) {
      out.push([start, x - 1])
      start = -1
    }
  }
  return out
}

/** 4-connected components of pixels with the same colour inside `within`. */
function colourComponents(image: PixelImage, within: Uint8Array): { id: Int32Array; sizes: number[]; colours: number[] } {
  const { width: w, height: h, data } = image
  const id = new Int32Array(w * h).fill(-1)
  const sizes: number[] = []
  const colours: number[] = []
  for (let i = 0; i < w * h; i++) {
    if (!within[i] || id[i]! >= 0) continue
    const k = key(data, i)
    const c = sizes.length
    sizes.push(0)
    colours.push(k)
    const stack = [i]
    id[i] = c
    while (stack.length) {
      const j = stack.pop()!
      sizes[c]!++
      const x = j % w
      const y = (j - x) / w
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const n = yy * w + xx
        if (!within[n] || id[n]! >= 0 || key(data, n) !== k) continue
        id[n] = c
        stack.push(n)
      }
    }
  }
  return { id, sizes, colours }
}

// --- templates -------------------------------------------------------------------------------

interface PartPlan {
  name: string
  parent: string | null
  order: number
  /** Joint on the sprite (continuous coordinates). */
  joint: Vec2
  /** Edge of the part that meets its parent, for extending it under the parent. */
  extend?: 'up' | 'down' | 'left' | 'right'
}

interface Plan {
  labels: Int16Array // part index + 1 per pixel, 0 none
  parts: PartPlan[]
  landmarks: Record<string, number>
  notes: string[]
}

/** Colour counts of a row (or column) segment. */
function colourCounts(img: PixelImage, cells: number[]): Map<number, number> {
  const out = new Map<number, number>()
  for (const i of cells) {
    const k = key(img.data, i)
    if (k >= 0) out.set(k, (out.get(k) ?? 0) + 1)
  }
  return out
}

/** How different two colour histograms are (0 same .. 1 nothing shared). */
function histogramDistance(a: Map<number, number>, b: Map<number, number>): number {
  let na = 0
  let nb = 0
  for (const v of a.values()) na += v
  for (const v of b.values()) nb += v
  if (!na || !nb) return 1
  let shared = 0
  for (const [k, v] of a) shared += Math.min(v / na, (b.get(k) ?? 0) / nb)
  return 1 - shared
}

/**
 * The row between `from` and `to` where the colours change most from the row above (a face over a
 * collar, a coat hem over trousers). Ties go to the row nearest `prefer`.
 */
function colourBreak(img: PixelImage, from: number, to: number, x0: number, x1: number, prefer: number): number {
  const w = img.width
  const row = (y: number) => colourCounts(img, Array.from({ length: x1 - x0 + 1 }, (_, i) => y * w + x0 + i))
  let best = Math.round(prefer)
  let score = -1
  for (let y = Math.max(1, Math.round(from)); y <= Math.round(to); y++) {
    const d = histogramDistance(row(y - 1), row(y)) - Math.abs(y - prefer) * 0.02
    if (d > score) [score, best] = [d, y]
  }
  return best
}

function humanoid(img: PixelImage, mask: Uint8Array, b: Bounds): Plan {
  const { width: w, height: h } = img
  const H = b.y1 - b.y0 + 1
  const labels = new Int16Array(w * h)
  const notes: string[] = []
  const width = (y: number) => runs(mask, w, y).reduce((n, [a, c]) => n + c - a + 1, 0)
  // Crotch: from the feet up, the last row where the legs are still two separate runs.
  let crotch = b.y1 - Math.round(H * 0.25)
  for (let y = b.y1; y > b.y0 + H * 0.45; y--) {
    if (runs(mask, w, y, b.x0, b.x1).length >= 2) crotch = y
    else if (y < b.y1 - 1) break
  }
  let separated = false
  for (let y = b.y1; y > b.y0 + H * 0.45; y--) if (runs(mask, w, y, b.x0, b.x1).length >= 2) separated = true
  if (!separated) {
    // Touching legs: they end where the silhouette widens again (a hem, the hips), else where the colours change.
    const bottom = Array.from({ length: Math.max(2, Math.round(H * 0.2)) }, (_, i) => width(b.y1 - i)).sort((a, z) => a - z)
    const legWidth = bottom[Math.floor(bottom.length / 2)]!
    crotch = -1
    for (let y = b.y1 - 1; y > b.y0 + H * 0.55; y--) {
      if (width(y) > legWidth) {
        crotch = y + 1
        break
      }
    }
    if (crotch < 0) crotch = colourBreak(img, b.y0 + H * 0.6, b.y0 + H * 0.88, b.x0, b.x1, b.y0 + H * 0.75)
  }
  const hip = crotch - 1
  // Neck: the narrowest row between 20% and 55% of the height.
  let neck = b.y0 + Math.round(H * 0.38)
  let narrow = Infinity
  for (let y = Math.round(b.y0 + H * 0.22); y <= Math.round(b.y0 + H * 0.55) && y < hip - 1; y++) {
    const wd = width(y)
    if (wd > 0 && wd < narrow) [narrow, neck] = [wd, y]
  }
  // A narrowing that is no narrower than the head itself is not a neck: fall back to proportions.
  const headWidth = Math.max(...Array.from({ length: Math.max(1, neck - b.y0) }, (_, i) => width(b.y0 + i)))
  if (narrow >= headWidth * 0.8 || neck > b.y0 + H * 0.45) {
    // No neck narrowing (big-headed or scarfed characters): cut where the colours change most near 38%.
    neck = colourBreak(img, b.y0 + H * 0.25, b.y0 + H * 0.5, b.x0, b.x1, b.y0 + H * 0.38)
    notes.push(`no clear neck; the head is cut where the colours change, at row ${neck}`)
  }
  const names = ['head', 'torso', 'armBack', 'armFront', 'thighBack', 'shinBack', 'footBack', 'thighFront', 'shinFront', 'footFront']
  const idx = (n: string) => names.indexOf(n) + 1
  for (let y = b.y0; y <= b.y1; y++) {
    for (let x = b.x0; x <= b.x1; x++) {
      if (!mask[y * w + x]) continue
      labels[y * w + x] = y < neck ? idx('head') : y <= hip ? idx('torso') : 0
    }
  }
  // Legs: the two runs below the hip, left = back leg (a character facing right shows its back leg behind).
  const legCols: [number, number][] = []
  const feetRow = runs(mask, w, Math.min(b.y1, crotch + 1), b.x0, b.x1)
  if (feetRow.length >= 2) {
    legCols.push(feetRow[0]!, feetRow[feetRow.length - 1]!)
  } else {
    // Touching legs: split the leg band where the colours change most between columns (far leg darker).
    let lx0 = b.x1
    let lx1 = b.x0
    for (let y = crotch; y <= b.y1; y++) for (const [a, c] of runs(mask, w, y, b.x0, b.x1)) {
      lx0 = Math.min(lx0, a)
      lx1 = Math.max(lx1, c)
    }
    const column = (x: number) => colourCounts(img, Array.from({ length: b.y1 - crotch + 1 }, (_, i) => (crotch + i) * w + x))
    const mid = (lx0 + lx1 + 1) / 2
    let cut = Math.round(mid)
    let score = -1
    for (let x = Math.max(lx0 + 1, Math.round(mid) - 2); x <= Math.min(lx1, Math.round(mid) + 2); x++) {
      const d = histogramDistance(column(x - 1), column(x)) - Math.abs(x - mid) * 0.05
      if (d > score) [score, cut] = [d, x]
    }
    legCols.push([lx0, cut - 1], [cut, lx1])
    notes.push(`the legs touch; they are split at column ${cut} where their colours differ`)
  }
  const legTop = hip + 1
  const legH = b.y1 - legTop + 1
  const knee = legTop + Math.max(1, Math.round(legH * 0.45))
  const ankle = b.y1 - Math.max(1, Math.round(legH * 0.3)) + 1
  const centre = (legCols[0]![1] + legCols[1]![0]) / 2
  for (let y = legTop; y <= b.y1; y++) {
    for (let x = b.x0; x <= b.x1; x++) {
      if (!mask[y * w + x]) continue
      const side = x <= centre ? 'Back' : 'Front'
      labels[y * w + x] = idx(y < knee ? `thigh${side}` : y < ankle ? `shin${side}` : `foot${side}`)
    }
  }
  // Arms: slim colour strips over the torso that reach its lower part, with a hand (another colour) at their end.
  const torsoMask = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) if (labels[i] === idx('torso')) torsoMask[i] = 1
  const comps = colourComponents(img, torsoMask)
  const torsoBox = boundsOf(torsoMask, w, h)
  const arms: { comp: number; box: Bounds }[] = []
  if (torsoBox) {
    const tall = (torsoBox.y1 - torsoBox.y0 + 1) * 0.55
    const boxes = comps.sizes.map((_, c) => {
      const m = new Uint8Array(w * h)
      for (let i = 0; i < w * h; i++) if (comps.id[i] === c) m[i] = 1
      return boundsOf(m, w, h)!
    })
    boxes.forEach((box, c) => {
      const bw = box.x1 - box.x0 + 1
      const bh = box.y1 - box.y0 + 1
      const touchesEdge = box.x0 === torsoBox.x0 || box.x1 === torsoBox.x1
      if (bh >= tall && bw <= Math.max(3, (torsoBox.x1 - torsoBox.x0 + 1) * 0.4) && bh > bw && !touchesEdge) arms.push({ comp: c, box })
    })
  }
  arms.sort((a, z) => a.box.x0 - z.box.x0)
  const armNames = arms.length >= 2 ? ['armBack', 'armFront'] : ['armFront']
  arms.slice(-2).forEach((arm, k) => {
    const name = armNames[arms.length >= 2 ? k : 0]!
    for (let i = 0; i < w * h; i++) if (comps.id[i] === arm.comp) labels[i] = idx(name)
    // The hand: pixels just below the strip, within its columns, of another colour.
    for (let y = arm.box.y1 + 1; y <= Math.min(arm.box.y1 + 2, hip); y++) {
      for (let x = arm.box.x0; x <= arm.box.x1; x++) if (mask[y * w + x] && labels[y * w + x] === idx('torso')) labels[y * w + x] = idx(name)
    }
  })
  if (!arms.length) notes.push('no arm found over the torso; the arms stay part of the torso (give "regions" for armFront/armBack to cut them out)')
  const armJoint = (name: string): Vec2 | null => {
    const m = new Uint8Array(w * h)
    for (let i = 0; i < w * h; i++) if (labels[i] === idx(name)) m[i] = 1
    const box = boundsOf(m, w, h)
    return box ? [(box.x0 + box.x1 + 1) / 2, box.y0 + 1] : null
  }
  const legJoint = (part: 'thigh' | 'shin' | 'foot', side: 'Back' | 'Front'): Vec2 => {
    const [c0, c1] = side === 'Back' ? legCols[0]! : legCols[1]!
    const x = (c0 + c1 + 1) / 2
    return [part === 'foot' ? Math.round(x) : x, part === 'thigh' ? legTop : part === 'shin' ? knee : ankle]
  }
  const torsoCentre = torsoBox ? (torsoBox.x0 + torsoBox.x1 + 1) / 2 : (b.x0 + b.x1 + 1) / 2
  const parts: PartPlan[] = [
    { name: 'head', parent: 'torso', order: 40, joint: [Math.round(torsoCentre * 2) / 2, neck], extend: 'down' },
    { name: 'torso', parent: null, order: 30, joint: [Math.round(torsoCentre), legTop] },
    { name: 'armBack', parent: 'torso', order: 10, joint: armJoint('armBack') ?? [torsoCentre - 1, neck + 1], extend: 'up' },
    { name: 'armFront', parent: 'torso', order: 60, joint: armJoint('armFront') ?? [torsoCentre + 1, neck + 1], extend: 'up' },
    { name: 'thighBack', parent: 'torso', order: 20, joint: legJoint('thigh', 'Back'), extend: 'up' },
    { name: 'shinBack', parent: 'thighBack', order: 20, joint: legJoint('shin', 'Back'), extend: 'up' },
    { name: 'footBack', parent: 'shinBack', order: 21, joint: legJoint('foot', 'Back'), extend: 'up' },
    { name: 'thighFront', parent: 'torso', order: 25, joint: legJoint('thigh', 'Front'), extend: 'up' },
    { name: 'shinFront', parent: 'thighFront', order: 25, joint: legJoint('shin', 'Front'), extend: 'up' },
    { name: 'footFront', parent: 'shinFront', order: 26, joint: legJoint('foot', 'Front'), extend: 'up' },
  ]
  return { labels, parts, landmarks: { top: b.y0, neck, hip, knee, ankle, bottom: b.y1 }, notes }
}

function quadruped(img: PixelImage, mask: Uint8Array, b: Bounds): Plan {
  const { width: w, height: h } = img
  const labels = new Int16Array(w * h)
  const notes: string[] = []
  const H = b.y1 - b.y0 + 1
  // Belly: from the ground up, the first row that is one wide run (legs end there).
  let belly = b.y1 - Math.round(H * 0.35)
  for (let y = b.y1; y > b.y0; y--) {
    if (runs(mask, w, y, b.x0, b.x1).length <= 1 && y < b.y1 - 1) {
      belly = y
      break
    }
  }
  const legRuns = runs(mask, w, Math.min(b.y1, belly + 2), b.x0, b.x1)
  // Columns of the body band: head = the right end above the body, tail = the left end.
  const W = b.x1 - b.x0 + 1
  const headX = b.x1 - Math.round(W * 0.28)
  const tailX = b.x0 + Math.round(W * 0.15)
  const names = ['body', 'head', 'tail1', 'legBackFar', 'legBackNear', 'legFrontFar', 'legFrontNear']
  const idx = (n: string) => names.indexOf(n) + 1
  for (let y = b.y0; y <= b.y1; y++) {
    for (let x = b.x0; x <= b.x1; x++) {
      if (!mask[y * w + x]) continue
      labels[y * w + x] = y > belly ? 0 : x >= headX ? idx('head') : x <= tailX ? idx('tail1') : idx('body')
    }
  }
  const legNames = legRuns.length >= 4 ? ['legBackFar', 'legBackNear', 'legFrontFar', 'legFrontNear'] : ['legBackNear', 'legFrontNear']
  if (legRuns.length < 2) notes.push('no separate legs found below the body')
  const cols = legRuns.length >= 4 ? legRuns.slice(0, 4) : legRuns.length >= 2 ? [legRuns[0]!, legRuns[legRuns.length - 1]!] : []
  for (let y = belly + 1; y <= b.y1; y++) {
    for (let x = b.x0; x <= b.x1; x++) {
      if (!mask[y * w + x]) continue
      let best = 0
      let dist = Infinity
      cols.forEach(([c0, c1], k) => {
        const d = x < c0 ? c0 - x : x > c1 ? x - c1 : 0
        if (d < dist) [dist, best] = [d, k]
      })
      if (cols.length) labels[y * w + x] = idx(legNames[best]!)
      else labels[y * w + x] = idx('body')
    }
  }
  const parts: PartPlan[] = [
    { name: 'body', parent: null, order: 30, joint: [Math.round((b.x0 + b.x1 + 1) / 2), belly + 1] },
    { name: 'head', parent: 'body', order: 40, joint: [headX, Math.round((b.y0 + belly) / 2)], extend: 'left' },
    { name: 'tail1', parent: 'body', order: 20, joint: [tailX + 1, Math.round((b.y0 + belly) / 2)], extend: 'right' },
    ...cols.map(([c0, c1], k): PartPlan => ({ name: legNames[k]!, parent: 'body', order: legNames[k]!.endsWith('Far') ? 10 : 35, joint: [(c0 + c1 + 1) / 2, belly + 1], extend: 'up' })),
  ]
  return { labels, parts, landmarks: { top: b.y0, belly, bottom: b.y1, headX, tailX }, notes }
}

function blob(img: PixelImage, mask: Uint8Array, b: Bounds): Plan {
  const { width: w, height: h } = img
  const labels = new Int16Array(w * h)
  for (let i = 0; i < w * h; i++) if (mask[i]) labels[i] = 1
  // Eyes: small dark or light components inside the body.
  const comps = colourComponents(img, mask)
  const parts: PartPlan[] = [{ name: 'body', parent: null, order: 30, joint: [Math.round((b.x0 + b.x1 + 1) / 2), b.y1 + 1] }]
  const eyes = comps.sizes
    .map((size, c) => ({ size, c, l: luma(comps.colours[c]!) }))
    .filter((e) => e.size <= Math.max(4, ((b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1)) / 40) && (e.l < 60 || e.l > 220))
  if (eyes.length >= 1 && eyes.length <= 4) {
    for (const e of eyes) for (let i = 0; i < w * h; i++) if (comps.id[i] === e.c) labels[i] = 2
    const m = new Uint8Array(w * h)
    for (let i = 0; i < w * h; i++) if (labels[i] === 2) m[i] = 1
    const eb = boundsOf(m, w, h)!
    parts.push({ name: 'eyes', parent: 'body', order: 40, joint: [(eb.x0 + eb.x1 + 1) / 2, (eb.y0 + eb.y1 + 1) / 2] })
  }
  return { labels, parts, landmarks: { top: b.y0, bottom: b.y1 }, notes: [] }
}

// --- filling hidden areas ------------------------------------------------------------------------

/**
 * Extends a part's pixels into `holes` (pixels other parts covered): each hole
 * pixel takes the colour of the nearest part pixel on its row (or column),
 * which continues stripes, belts and shading the way a pixel artist would
 * block in hidden cloth. Returns the filled pixel indices.
 */
function fillHoles(colour: Uint8ClampedArray, own: Uint8Array, holes: Uint8Array, w: number, h: number, vertical: boolean): number[] {
  const filled: number[] = []
  for (let i = 0; i < w * h; i++) {
    if (!holes[i] || own[i]) continue
    const x = i % w
    const y = (i - x) / w
    let best = -1
    let dist = Infinity
    const look = (dx: number, dy: number) => {
      for (let s = 1; s < Math.max(w, h); s++) {
        const xx = x + dx * s
        const yy = y + dy * s
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) return
        const j = yy * w + xx
        if (own[j]) {
          if (s < dist) [dist, best] = [s, j]
          return
        }
      }
    }
    if (vertical) {
      look(0, -1)
      look(0, 1)
      if (best < 0) {
        look(-1, 0)
        look(1, 0)
      }
    } else {
      look(-1, 0)
      look(1, 0)
      if (best < 0) {
        look(0, -1)
        look(0, 1)
      }
    }
    if (best < 0) continue
    colour[i * 4] = colour[best * 4]!
    colour[i * 4 + 1] = colour[best * 4 + 1]!
    colour[i * 4 + 2] = colour[best * 4 + 2]!
    colour[i * 4 + 3] = colour[best * 4 + 3]!
    filled.push(i)
  }
  return filled
}

/** Splits a sprite into parts for a body template. */
export function splitSprite(sprite: PixelImage, options: SplitOptions = {}): SplitResult {
  const template = options.template ?? 'humanoid'
  const outline = options.outline === undefined ? detectOutline(sprite) : options.outline
  const img = stripOutline(sprite, outline)
  const { width: w, height: h } = img
  const mask = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) mask[i] = img.data[i * 4 + 3]! > 0 ? 1 : 0
  const b = boundsOf(mask, w, h)
  if (!b) throw new Error('The image is empty (fully transparent).')
  const plan = template === 'humanoid' ? humanoid(img, mask, b) : template === 'quadruped' ? quadruped(img, mask, b) : blob(img, mask, b)
  const notes = [...plan.notes]
  // Caller regions override the guesses.
  const indexOf = (name: string) => plan.parts.findIndex((p) => p.name === name) + 1
  for (const [name, rects] of Object.entries(options.regions ?? {})) {
    let k = indexOf(name)
    if (!k) {
      plan.parts.push({ name, parent: plan.parts[0]!.name, order: 50, joint: [rects[0]![0] + rects[0]![2] / 2, rects[0]![1]] })
      k = plan.parts.length
      notes.push(`"${name}" is not a ${template} part; added under ${plan.parts[0]!.name} with its joint at the top of its first rectangle`)
    }
    for (const [x, y, rw, rh] of rects) for (let yy = y; yy < y + rh; yy++) for (let xx = x; xx < x + rw; xx++) if (xx >= 0 && yy >= 0 && xx < w && yy < h && mask[yy * w + xx]) plan.labels[yy * w + xx] = k
  }
  if (options.labelImage && options.labels) {
    const li = options.labelImage
    for (let i = 0; i < Math.min(w * h, li.width * li.height); i++) {
      if (!mask[i] || li.data[i * 4 + 3] === 0) continue
      const name = options.labels[hex(key(li.data, i)).toLowerCase()]
      const k = name ? indexOf(name) : 0
      if (k) plan.labels[i] = k
    }
  }
  // Unlabelled opaque pixels go to the nearest labelled part.
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || plan.labels[i]) continue
    const x = i % w
    const y = (i - x) / w
    let best = 0
    for (let r = 1; r < Math.max(w, h) && !best; r++) {
      for (let dy = -r; dy <= r && !best; dy++) for (let dx = -r; dx <= r && !best; dx++) {
        const xx = x + dx
        const yy = y + dy
        if (xx >= 0 && yy >= 0 && xx < w && yy < h && plan.labels[yy * w + xx]) best = plan.labels[yy * w + xx]!
      }
    }
    plan.labels[i] = best
  }

  const overlap = Math.max(0, Math.round(options.overlap ?? 2))
  const result: SplitPart[] = []
  const boxes = plan.parts.map((_, k) => {
    const m = new Uint8Array(w * h)
    for (let i = 0; i < w * h; i++) if (plan.labels[i] === k + 1) m[i] = 1
    return boundsOf(m, w, h)
  })
  plan.parts.forEach((p, k) => {
    const own = new Uint8Array(w * h)
    for (let i = 0; i < w * h; i++) if (plan.labels[i] === k + 1) own[i] = 1
    const box = boundsOf(own, w, h)
    if (!box) return
    const colour = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) if (own[i]) colour.set(img.data.subarray(i * 4, i * 4 + 4), i * 4)
    // Holes: pixels of parts drawn in front of this one, inside this part's row span (cloth behind an arm).
    const holes = new Uint8Array(w * h)
    for (let y = box.y0; y <= box.y1; y++) {
      const r = runs(own, w, y)
      if (!r.length) continue
      for (let x = r[0]![0]; x <= r[r.length - 1]![1]; x++) {
        const other = plan.labels[y * w + x]!
        if (!own[y * w + x] && other && plan.parts[other - 1]!.order > p.order) holes[y * w + x] = 1
      }
    }
    // Joints: the part drawn behind continues `overlap` pixels under the one in front, so turning
    // either never shows a gap: a thigh continues up under the torso, the torso up under the head.
    const extendInto = (dir: 'up' | 'down' | 'left' | 'right', into: number) => {
      for (let step = 1; step <= overlap; step++) {
        if (dir === 'up' || dir === 'down') {
          const from = dir === 'up' ? box.y0 : box.y1
          const y = from + (dir === 'up' ? -step : step)
          if (y < 0 || y >= h) continue
          for (let x = box.x0; x <= box.x1; x++) if (own[from * w + x] && plan.labels[y * w + x] === into) holes[y * w + x] = 1
        } else {
          const from = dir === 'left' ? box.x0 : box.x1
          const x = from + (dir === 'left' ? -step : step)
          if (x < 0 || x >= w) continue
          for (let y = box.y0; y <= box.y1; y++) if (own[y * w + from] && plan.labels[y * w + x] === into) holes[y * w + x] = 1
        }
      }
    }
    const opposite = { up: 'down', down: 'up', left: 'right', right: 'left' } as const
    const parentIndex = p.parent ? plan.parts.findIndex((q) => q.name === p.parent) : -1
    if (overlap && p.extend && parentIndex >= 0 && plan.parts[parentIndex]!.order > p.order) extendInto(p.extend, parentIndex + 1)
    if (overlap) {
      plan.parts.forEach((c, ci) => {
        if (c.parent !== p.name || !c.extend || c.order < p.order) return
        // A child drawn in front that sits outside this part (a head on a torso): this part continues under it.
        const cb = boxes[ci]
        if (!cb) return
        const outside = c.extend === 'down' ? cb.y1 <= box.y0 : c.extend === 'up' ? cb.y0 >= box.y1 : c.extend === 'left' ? cb.x0 >= box.x1 : cb.x1 <= box.x0
        if (outside) extendInto(opposite[c.extend], ci + 1)
      })
    }
    const filled = fillHoles(colour, own, holes, w, h, p.extend === 'up' || p.extend === 'down' || p.parent === null)
    const fullMask = new Uint8Array(own)
    for (const i of filled) fullMask[i] = 1
    const fb = boundsOf(fullMask, w, h)!
    const pw = fb.x1 - fb.x0 + 1
    const ph = fb.y1 - fb.y0 + 1
    const image = createImage(pw, ph)
    const filledMask = new Uint8Array(pw * ph)
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const i = (fb.y0 + y) * w + fb.x0 + x
      if (!fullMask[i]) continue
      image.data.set(colour.subarray(i * 4, i * 4 + 4), (y * pw + x) * 4)
    }
    for (const i of filled) {
      const x = (i % w) - fb.x0
      const y = Math.floor(i / w) - fb.y0
      filledMask[y * pw + x] = 1
    }
    result.push({ name: p.name, parent: p.parent, image, offset: [fb.x0, fb.y0], pivot: [p.joint[0] - fb.x0, p.joint[1] - fb.y0], order: p.order, filled: filled.length, filledMask })
  })
  // Parents that were dropped (no pixels): re-hang their children on the nearest existing ancestor.
  const present = new Set(result.map((p) => p.name))
  const parentOf = new Map(plan.parts.map((p) => [p.name, p.parent]))
  for (const part of result) {
    let parent = part.parent
    while (parent && !present.has(parent)) parent = parentOf.get(parent) ?? null
    part.parent = parent
  }
  for (const p of plan.parts) if (!present.has(p.name)) notes.push(`no pixels for "${p.name}"; left out`)
  // Size: the sprite canvas; origin: bottom centre of the silhouette.
  // The ground is under the outline's bottom row when the sprite has an outline.
  let bottom = b.y1
  for (let y = h - 1; y > b.y1; y--) if (runs(new Uint8Array(Array.from({ length: w * h }, (_, i) => (sprite.data[i * 4 + 3]! > 0 ? 1 : 0))), w, y).length) { bottom = y; break }
  const origin: Vec2 = [Math.round((b.x0 + b.x1 + 1) / 2), bottom + 1]
  return { template, parts: result, outline, outlineCorners: outline ? cornersOutline(sprite, img, outline) : false, size: [w, Math.max(h, b.y1 + 1)], origin, landmarks: plan.landmarks, notes }
}

/** Parts that hang and swing (they get a spring). */
const SPRING_PART = /(?:tail|cape|hair|ribbon|ponytail|cloth|ear|streamer)\d+$/i

/**
 * A rig document from a split: part images at `images[name]` (paths
 * relative to the rig file), rest positions measured from the sprite so the
 * rest pose reproduces it, the outline drawn by the composer.
 */
export function rigFromSplit(split: SplitResult, images: Record<string, string>, options: { name?: string; pixelsPerUnit?: number; margin?: number } = {}): RigDoc {
  // Room around the sprite for limbs swinging out, leaning and jumping (the sprite's own canvas is often tight).
  const tight = { x0: Math.min(...split.parts.map((p) => p.offset[0])), y0: Math.min(...split.parts.map((p) => p.offset[1])), x1: Math.max(...split.parts.map((p) => p.offset[0] + p.image.width)), y1: split.origin[1] }
  const margin = Math.max(0, Math.round(options.margin ?? Math.max(4, Math.round(Math.max(tight.x1 - tight.x0, tight.y1 - tight.y0) * 0.25))))
  const width = Math.max(split.size[0], tight.x1 - tight.x0 + 2 * margin)
  const height = Math.max(split.size[1], tight.y1 - tight.y0 + margin + 1)
  const shiftX = Math.round((width - (tight.x1 + tight.x0)) / 2)
  const shiftY = height - tight.y1
  const origin: Vec2 = [split.origin[0] + shiftX, split.origin[1] + shiftY]
  const joint = new Map(split.parts.map((p) => [p.name, [p.offset[0] + p.pivot[0], p.offset[1] + p.pivot[1]] as Vec2]))
  const parts: Partial<RigPart>[] = split.parts.map((p) => {
    const at = joint.get(p.name)!
    const base = p.parent ? joint.get(p.parent)! : split.origin
    // Tails, ears and the like get a spring: they lag, overshoot and settle on their own.
    return { name: p.name, parent: p.parent, image: images[p.name] ?? '', pivot: p.pivot, at: [at[0] - base[0], at[1] - base[1]], order: p.order, ...(SPRING_PART.test(p.name) ? { spring: {} as RigPart['spring'] } : {}), ...(p.filled ? { filled: maskRects(p.filledMask, p.image.width, p.image.height) } : {}) }
  })
  // Parents must come first for readers.
  parts.sort((a, b) => depth(a.name!, split) - depth(b.name!, split))
  const parsed = readRig({
    name: options.name ?? '',
    size: [width, height],
    origin,
    pixelsPerUnit: options.pixelsPerUnit ?? 16,
    style: 'pixel',
    outline: split.outline ? { mode: 'character', color: split.outline, ...(split.outlineCorners ? { corners: true } : {}) } : { mode: 'none' },
    parts,
  })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.rig
}

/**
 * Rectangles covering the set pixels of a mask: runs on each row, merged with
 * the run of the same span on the row below. Compact for the blobs a split fills.
 */
export function maskRects(mask: Uint8Array, width: number, height: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = []
  let open = new Map<string, [number, number, number, number]>()
  for (let y = 0; y < height; y++) {
    const next = new Map<string, [number, number, number, number]>()
    let x = 0
    while (x < width) {
      if (!mask[y * width + x]) {
        x++
        continue
      }
      const start = x
      while (x < width && mask[y * width + x]) x++
      const key = `${start},${x}`
      const above = open.get(key)
      if (above) {
        above[3]++
        next.set(key, above)
        open.delete(key)
      } else {
        const rect: [number, number, number, number] = [start, y, x - start, 1]
        out.push(rect)
        next.set(key, rect)
      }
    }
    open = next
  }
  return out
}

/** Whether an 8-neighbour outline around the stripped sprite matches the original better than a 4-neighbour one. */
function cornersOutline(sprite: PixelImage, stripped: PixelImage, outline: string): boolean {
  const target = parseInt(outline.slice(1), 16)
  const { width: w, height: h } = sprite
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && stripped.data[(y * w + x) * 4 + 3]! > 0
  let four = 0
  let eight = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (solid(x, y)) continue
    const isOutline = key(sprite.data, y * w + x) === target
    const n4 = solid(x + 1, y) || solid(x - 1, y) || solid(x, y + 1) || solid(x, y - 1)
    const n8 = n4 || solid(x + 1, y + 1) || solid(x - 1, y - 1) || solid(x - 1, y + 1) || solid(x + 1, y - 1)
    if (n4 !== isOutline) four++
    if (n8 !== isOutline) eight++
  }
  return eight < four
}

function depth(name: string, split: SplitResult): number {
  let d = 0
  let p = split.parts.find((x) => x.name === name)?.parent ?? null
  while (p && d < 50) {
    d++
    p = split.parts.find((x) => x.name === p)?.parent ?? null
  }
  return d
}
