/**
 * Placing in 2D scenes (the AI's `place_objects` in a 2D scene): spots
 * scattered by rules inside an area (a disc or a rectangle, at least a
 * spacing apart, away from paths, buildings and each other), a sprite's
 * footprint in world units from its sheet, the collider a solid prop gets
 * (the base of the art in a top-down scene, the whole frame in a side view).
 * Draw order is never z: top-down scenes sort by where things stand
 * (scene sort2d "feet"). Pure functions over plain numbers.
 */
import { random } from './place'

export type Rect = [number, number, number, number]
export type Area = { center: [number, number]; radius: number } | { rect: Rect }
/** Somewhere nothing goes: a rectangle [x0, y0, x1, y1] or a disc {at, radius}. */
export type Avoid = Rect | { at: [number, number]; radius: number }

const inRect = (x: number, y: number, r: Rect) => x >= Math.min(r[0], r[2]) && x <= Math.max(r[0], r[2]) && y >= Math.min(r[1], r[3]) && y <= Math.max(r[1], r[3])

/** Whether a point (with a clearance around it) touches an avoided place. */
export function avoided(x: number, y: number, avoid: readonly Avoid[], clearance = 0): boolean {
  for (const a of avoid) {
    if (Array.isArray(a)) {
      const r = a as Rect
      if (inRect(x, y, [Math.min(r[0], r[2]) - clearance, Math.min(r[1], r[3]) - clearance, Math.max(r[0], r[2]) + clearance, Math.max(r[1], r[3]) + clearance])) return true
    } else if ((x - a.at[0]) ** 2 + (y - a.at[1]) ** 2 < (a.radius + clearance) ** 2) return true
  }
  return false
}

/**
 * Up to `count` points in the area, at least `spacing` apart from each other
 * and from `existing`, outside every avoided place (kept `clearance` away).
 * Deterministic for a seed (dart throwing).
 */
export function areaPoints(area: Area, count: number, spacing: number, options: { avoid?: readonly Avoid[]; existing?: readonly [number, number][]; clearance?: number; seed?: number } = {}): [number, number][] {
  const rng = random(options.seed ?? 1)
  const out: [number, number][] = []
  const existing = options.existing ?? []
  const avoid = options.avoid ?? []
  const minSq = spacing * spacing
  const free = (x: number, y: number) => !avoided(x, y, avoid, options.clearance ?? 0)
    && existing.every(([ex, ey]) => (ex - x) ** 2 + (ey - y) ** 2 >= minSq)
    && out.every(([ox, oy]) => (ox - x) ** 2 + (oy - y) ** 2 >= minSq)
  for (let attempt = 0; attempt < count * 40 && out.length < count; attempt++) {
    let x: number, y: number
    if ('rect' in area) {
      const [x0, y0, x1, y1] = area.rect
      x = Math.min(x0, x1) + rng() * Math.abs(x1 - x0)
      y = Math.min(y0, y1) + rng() * Math.abs(y1 - y0)
    } else {
      const r = Math.sqrt(rng()) * area.radius
      const a = rng() * Math.PI * 2
      x = area.center[0] + Math.cos(a) * r
      y = area.center[1] + Math.sin(a) * r
    }
    x = Math.round(x * 1000) / 1000
    y = Math.round(y * 1000) / 1000
    if (free(x, y)) out.push([x, y])
  }
  return out
}

/** A sprite's size in world units and where its pivot sits (0..1 from the bottom-left). */
export interface Footprint {
  width: number
  height: number
  pivot: [number, number]
}

/** The footprint of a sheet's first frame (or the whole image). */
export function sheetFootprint(sheet: { pixelsPerUnit: number; pivot: [number, number]; frames?: { type: 'grid'; frameWidth: number; frameHeight: number } | { type: 'list'; frames: { width: number; height: number; pivot?: [number, number] }[] } }, image: { width: number; height: number }): Footprint {
  const ppu = sheet.pixelsPerUnit || 100
  if (sheet.frames?.type === 'grid') return { width: sheet.frames.frameWidth / ppu, height: sheet.frames.frameHeight / ppu, pivot: sheet.pivot }
  if (sheet.frames?.type === 'list' && sheet.frames.frames[0]) {
    const f = sheet.frames.frames[0]
    return { width: f.width / ppu, height: f.height / ppu, pivot: f.pivot ?? sheet.pivot }
  }
  return { width: image.width / ppu, height: image.height / ppu, pivot: sheet.pivot }
}

/**
 * The collider of a solid prop: in a top-down view only its base blocks (a
 * strip at the feet, so a character walks behind a tree's crown), in a side
 * view the whole frame. Returned in the entity's local units (scale 1).
 */
export function solidCollider(fp: Footprint, view: 'topdown' | 'side'): { shape: 'box'; size: [number, number, number]; offset: [number, number, number] } {
  const left = -fp.pivot[0] * fp.width
  const bottom = -fp.pivot[1] * fp.height
  const cx = left + fp.width / 2
  if (view === 'side') return { shape: 'box', size: [round(fp.width), round(fp.height), 1], offset: [round(cx), round(bottom + fp.height / 2), 0] }
  const w = Math.max(0.2, fp.width * 0.7)
  const h = Math.max(0.15, Math.min(fp.height * 0.25, fp.width * 0.45))
  // The base sits at the pivot when the pivot is at the feet (baked props), else at the bottom of the art.
  const base = fp.pivot[1] > 0.05 ? 0 : bottom
  return { shape: 'box', size: [round(w), round(h), 1], offset: [round(cx), round(base + h / 2), 0] }
}

/** How far apart things of this footprint sit by default. */
export function defaultSpacing(fp: Footprint): number {
  return round(Math.max(0.5, fp.width * 1.1))
}

function round(v: number, digits = 4): number {
  const f = 10 ** digits
  return Math.round(v * f) / f
}
