/**
 * Picking parts on the stage. In the pixel view a click picks the part that
 * drew the pixel on top (the composer's owner buffer); Alt+click steps
 * through every part under the pointer, so covered parts can be reached. In
 * the parts view each part is its whole image rectangle (thin parts are easy
 * to grab), topmost first.
 */
import type { PlacedPart } from '@shared/rig/compose'
import type { PixelImage } from '@shared/rig/image'
import type { Vec2 } from '@shared/rig/format'
import { apply } from '@shared/rig/raster'
import { invert } from './pose-math'

/** What the picker needs to know about one part in the frame. */
export interface PickPart {
  name: string
  /** Draw order (higher in front); ties: later in the list is in front. */
  order: number
  index: number
  placed: PlacedPart
  /** Pixels shown and their pivot (null: an image-less part, picked by its pivot only). */
  image: PixelImage | null
  pivot: Vec2
}

/** Part on top at a frame pixel from the owner buffer, or null. */
export function ownerAt(owner: Int16Array, width: number, height: number, x: number, y: number, names: readonly string[]): string | null {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  if (ix < 0 || iy < 0 || ix >= width || iy >= height) return null
  const o = owner[iy * width + ix]!
  return o > 0 ? (names[o - 1] ?? null) : null
}

/** A frame point in a part's own image pixels. */
export function toImage(part: PickPart, point: Vec2): Vec2 {
  const [x, y] = apply(invert(part.placed.matrix), point[0] - part.placed.pivot[0], point[1] - part.placed.pivot[1])
  return [x + part.pivot[0], y + part.pivot[1]]
}

const byFront = (a: PickPart, b: PickPart) => b.order - a.order || b.index - a.index

/** Whether a part shows an opaque pixel at a frame point (its pixels mapped back through its turn). */
export function opaqueAt(part: PickPart, point: Vec2): boolean {
  if (!part.image || !part.placed.visible) return false
  const [ix, iy] = toImage(part, point).map(Math.floor) as Vec2
  if (ix < 0 || iy < 0 || ix >= part.image.width || iy >= part.image.height) return false
  return part.image.data[(iy * part.image.width + ix) * 4 + 3]! > 0
}

/** Every part with pixels under a frame point, topmost first (for reaching covered parts). */
export function partsUnder(parts: readonly PickPart[], point: Vec2, top: string | null = null): string[] {
  const center: Vec2 = [Math.floor(point[0]) + 0.5, Math.floor(point[1]) + 0.5]
  const hits = parts.filter((p) => opaqueAt(p, center)).sort(byFront).map((p) => p.name)
  if (top) {
    const at = hits.indexOf(top)
    if (at >= 0) hits.splice(at, 1)
    hits.unshift(top)
  }
  return hits
}

/** The next part to pick when Alt+clicking the same spot again (cycles through what is under it). */
export function cyclePick(under: readonly string[], current: string | null): string | null {
  if (!under.length) return null
  const at = current ? under.indexOf(current) : -1
  return under[(at + 1) % under.length]!
}

/** Corners of a part's image rectangle on the frame (clockwise from its top-left). */
export function partQuad(part: PickPart): Vec2[] {
  const w = part.image?.width ?? 0
  const h = part.image?.height ?? 0
  return ([[0, 0], [w, 0], [w, h], [0, h]] as Vec2[]).map(([x, y]) => {
    const [dx, dy] = apply(part.placed.matrix, x - part.pivot[0], y - part.pivot[1])
    return [part.placed.pivot[0] + dx, part.placed.pivot[1] + dy] as Vec2
  })
}

/** Point in a convex quad (any winding). */
export function inQuad(quad: readonly Vec2[], point: Vec2): boolean {
  let sign = 0
  for (let i = 0; i < quad.length; i++) {
    const a = quad[i]!
    const b = quad[(i + 1) % quad.length]!
    const cross = (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0])
    if (Math.abs(cross) < 1e-9) continue
    const s = Math.sign(cross)
    if (sign && s !== sign) return false
    sign = s
  }
  return true
}

/**
 * Parts view picking: the topmost part whose image rectangle holds the
 * point; else the nearest pivot within `tolerance` art pixels.
 */
export function pickInPartsView(parts: readonly PickPart[], point: Vec2, tolerance = 1.5): string | null {
  const visible = parts.filter((p) => p.placed.visible)
  const hit = [...visible].sort(byFront).find((p) => p.image && inQuad(partQuad(p), point))
  if (hit) return hit.name
  let best: string | null = null
  let dist = tolerance
  for (const p of visible) {
    const d = Math.hypot(p.placed.pivot[0] - point[0], p.placed.pivot[1] - point[1])
    if (d <= dist) [dist, best] = [d, p.name]
  }
  return best
}

/** The pivot handle under a point (within `radius` art pixels), for grabbing joints directly. */
export function pivotNear(parts: readonly PickPart[], point: Vec2, radius: number, only?: ReadonlySet<string>): string | null {
  let best: string | null = null
  let dist = radius
  for (const p of parts) {
    if (only && !only.has(p.name)) continue
    const d = Math.hypot(p.placed.pivot[0] - point[0], p.placed.pivot[1] - point[1])
    if (d <= dist) [dist, best] = [d, p.name]
  }
  return best
}
