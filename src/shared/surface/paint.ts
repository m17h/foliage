/**
 * Paint masks: where an object was painted, per layer channel (R, G, B, A
 * of one image, PAINT_SIZE square). Pure, for the editor's brush and tests.
 *
 * A mask maps onto the object one of two ways:
 *   box  Shapes: six tiles (a 3 x 2 atlas), one per side the surface faces
 *        (+X, -X, +Y, -Y, +Z, -Z), each projected straight on; exact for a
 *        box and seamless enough for spheres, cylinders and capsules
 *   uv   models with clean UVs: the model's own texture coordinates
 *
 * The brush works in 3D: a "position map" knows, for every mask pixel, the
 * point of the object it covers, so a stroke paints by distance on the
 * object and crosses seams between sides and UV islands without a gap.
 */

export type PaintMapping = 'box' | 'uv'

/** Atlas coordinates (0..1) of an object-space point on a face with this normal: the same math as the shader. */
export function boxAtlasUv(p: [number, number, number], n: [number, number, number]): [number, number] {
  const ax = Math.abs(n[0])
  const ay = Math.abs(n[1])
  const az = Math.abs(n[2])
  const c = (v: number) => Math.min(1, Math.max(0, v + 0.5))
  let tile: number
  let u: number
  let v: number
  if (ax >= ay && ax >= az) {
    tile = n[0] > 0 ? 0 : 1
    u = c(p[2])
    v = c(p[1])
  } else if (ay >= az) {
    tile = n[1] > 0 ? 2 : 3
    u = c(p[0])
    v = c(p[2])
  } else {
    tile = n[2] > 0 ? 4 : 5
    u = c(p[0])
    v = c(p[1])
  }
  const cx = tile % 3
  const cy = Math.floor(tile / 3)
  return [(cx + 0.02 + u * 0.96) / 3, (cy + 0.02 + v * 0.96) / 2]
}

export interface PositionMap {
  size: number
  /** Object-space point per pixel (x, y, z). */
  points: Float32Array
  /** 1 where a triangle covers the pixel. */
  covered: Uint8Array
  /** Share of covered pixels that more than one triangle wrote (overlapping UVs). */
  overlap: number
}

/**
 * Which object point each mask pixel covers, by drawing every triangle into
 * the mask's coordinates. `uvs` is needed for `uv` mapping. Covered areas
 * grow by two pixels so filtering at their borders never reads empty ones.
 */
export function buildPositionMap(size: number, positions: ArrayLike<number>, index: ArrayLike<number> | null, mapping: PaintMapping, uvs: ArrayLike<number> | null = null): PositionMap {
  const points = new Float32Array(size * size * 3)
  const covered = new Uint8Array(size * size)
  let written = 0
  let twice = 0
  const count = index ? index.length : positions.length / 3
  const vert = (k: number) => (index ? index[k]! : k)
  const P = (i: number): [number, number, number] => [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!]
  for (let t = 0; t + 2 < count; t += 3) {
    const ia = vert(t)
    const ib = vert(t + 1)
    const ic = vert(t + 2)
    const a = P(ia)
    const b = P(ib)
    const c = P(ic)
    let ta: [number, number]
    let tb: [number, number]
    let tc: [number, number]
    if (mapping === 'box') {
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
      const n: [number, number, number] = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!]
      if (n[0] === 0 && n[1] === 0 && n[2] === 0) continue
      ta = boxAtlasUv(a, n)
      tb = boxAtlasUv(b, n)
      tc = boxAtlasUv(c, n)
    } else {
      if (!uvs) return { size, points, covered, overlap: 1 }
      ta = [uvs[ia * 2]!, uvs[ia * 2 + 1]!]
      tb = [uvs[ib * 2]!, uvs[ib * 2 + 1]!]
      tc = [uvs[ic * 2]!, uvs[ic * 2 + 1]!]
    }
    // Pixel space; UVs outside 0..1 wrap like a repeating texture.
    const wrap = (v: number) => v - Math.floor(v)
    const ox = Math.floor(Math.min(ta[0], tb[0], tc[0]))
    const oy = Math.floor(Math.min(ta[1], tb[1], tc[1]))
    const ax = (ta[0] - ox) * size
    const ay = (ta[1] - oy) * size
    const bx = (tb[0] - ox) * size
    const by = (tb[1] - oy) * size
    const cx = (tc[0] - ox) * size
    const cy = (tc[1] - oy) * size
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    if (Math.abs(area) < 1e-12) continue
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
    const maxX = Math.min(size * 2 - 1, Math.ceil(Math.max(ax, bx, cx)))
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)))
    const maxY = Math.min(size * 2 - 1, Math.ceil(Math.max(ay, by, cy)))
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5
        const py = y + 0.5
        const w0 = ((bx - px) * (cy - py) - (cx - px) * (by - py)) / area
        const w1 = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / area
        const w2 = 1 - w0 - w1
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue
        const mx = Math.floor(wrap((x + 0.5) / size) * size)
        const my = Math.floor(wrap((y + 0.5) / size) * size)
        const i = my * size + mx
        if (covered[i]) twice++
        else written++
        covered[i] = 1
        points[i * 3] = a[0] * w0 + b[0] * w1 + c[0] * w2
        points[i * 3 + 1] = a[1] * w0 + b[1] * w1 + c[1] * w2
        points[i * 3 + 2] = a[2] * w0 + b[2] * w1 + c[2] * w2
      }
    }
  }
  // Grow by two pixels (nearest covered neighbor).
  for (let pass = 0; pass < 2; pass++) {
    const was = covered.slice()
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x
      if (was[i]) continue
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue
        const j = ny * size + nx
        if (!was[j]) continue
        covered[i] = 1
        points[i * 3] = points[j * 3]!
        points[i * 3 + 1] = points[j * 3 + 1]!
        points[i * 3 + 2] = points[j * 3 + 2]!
        break
      }
    }
  }
  return { size, points, covered, overlap: written ? twice / (written + twice) : 0 }
}

/** UVs overlap too much to paint by them (mirrored or stacked islands). */
export const MAX_PAINT_OVERLAP = 0.08

export interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface Dab {
  /** Object-space center. */
  center: [number, number, number]
  /** World meters. */
  radius: number
  /** 0..1 how much one dab adds. */
  strength: number
  /** 0..1 soft edge: 0 hard, 1 soft all the way in. */
  softness: number
  erase: boolean
}

/**
 * Paints one dab into `mask` (RGBA, channel 0..3) on every pixel whose object
 * point is within the radius (`scale` turns object space into meters).
 * Returns the pixels it touched (or null).
 */
export function paintDab(mask: Uint8Array, map: PositionMap, channel: number, dab: Dab, scale: [number, number, number]): Rect | null {
  const { size, points, covered } = map
  const r2 = dab.radius * dab.radius
  const [cx, cy, cz] = dab.center
  const [sx, sy, sz] = scale
  const core = 1 - Math.min(1, Math.max(0, dab.softness))
  let rect: Rect | null = null
  for (let i = 0; i < size * size; i++) {
    if (!covered[i]) continue
    const dx = (points[i * 3]! - cx) * sx
    if (dx * dx > r2) continue
    const dy = (points[i * 3 + 1]! - cy) * sy
    const dz = (points[i * 3 + 2]! - cz) * sz
    const d2 = dx * dx + dy * dy + dz * dz
    if (d2 > r2) continue
    const d = Math.sqrt(d2) / dab.radius
    const t = d <= core ? 1 : 1 - (d - core) / Math.max(1e-4, 1 - core)
    const w = t * t * (3 - 2 * t) * dab.strength
    const o = i * 4 + channel
    const old = mask[o]!
    const next = dab.erase ? old * (1 - w) : old + (255 - old) * w
    const value = Math.round(next)
    if (value === old) continue
    mask[o] = value
    const x = i % size
    const y = (i - x) / size
    if (!rect) rect = { x0: x, y0: y, x1: x, y1: y }
    else {
      if (x < rect.x0) rect.x0 = x
      if (x > rect.x1) rect.x1 = x
      if (y < rect.y0) rect.y0 = y
      if (y > rect.y1) rect.y1 = y
    }
  }
  return rect
}

export function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b
  if (!b) return a
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }
}

/** A stroke's change of a mask: the pixels of `rect` before and after. */
export interface MaskPatch {
  rect: Rect
  before: Uint8Array
  after: Uint8Array
}

export function copyRect(mask: Uint8Array, size: number, rect: Rect): Uint8Array {
  const w = rect.x1 - rect.x0 + 1
  const out = new Uint8Array(w * (rect.y1 - rect.y0 + 1) * 4)
  for (let y = rect.y0; y <= rect.y1; y++) out.set(mask.subarray((y * size + rect.x0) * 4, (y * size + rect.x1 + 1) * 4), (y - rect.y0) * w * 4)
  return out
}

export function pasteRect(mask: Uint8Array, size: number, rect: Rect, pixels: Uint8Array): void {
  const w = rect.x1 - rect.x0 + 1
  for (let y = rect.y0; y <= rect.y1; y++) mask.set(pixels.subarray((y - rect.y0) * w * 4, (y - rect.y0 + 1) * w * 4), (y * size + rect.x0) * 4)
}

/** Steps a mask from one stroke count to another with recorded patches (rev n -> n + 1 is patches[n]). Returns false if a patch is missing. */
export function stepMask(mask: Uint8Array, size: number, patches: ReadonlyMap<number, MaskPatch>, from: number, to: number): boolean {
  if (from === to) return true
  for (let r = from; r < to; r++) if (!patches.has(r)) return false
  for (let r = from; r > to; r--) if (!patches.has(r - 1)) return false
  for (let r = from; r < to; r++) {
    const p = patches.get(r)!
    pasteRect(mask, size, p.rect, p.after)
  }
  for (let r = from; r > to; r--) {
    const p = patches.get(r - 1)!
    pasteRect(mask, size, p.rect, p.before)
  }
  return true
}

/** An empty mask (nothing painted). */
export function emptyMask(size: number): Uint8Array {
  return new Uint8Array(size * size * 4)
}
