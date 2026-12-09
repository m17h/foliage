/**
 * Painted parts that bend (smooth rigs only; pixel art stays rigid, as it
 * should). Like a Spine or DragonBones mesh, the part's picture is cut into a
 * fine grid; vertices near the joint are weighted between the part and its
 * parent, so an elbow, knee, tail or waist curves instead of hinging. Weights
 * turn vertices about the joint by a share of the joint's bend (angles are
 * blended, not positions, so the limb keeps its thickness at the bend). A
 * part whose one flexing child bends meets it half way: the joint is the
 * average of both turns, so the two pictures join without a crease. An
 * optional breath swells the part across its length.
 *
 * Bent parts are drawn into the composed frame like any part (bilinear
 * sampling at the art's resolution), so outlines, normals, sheets and the
 * editor's picking all see them.
 */
import type { PixelImage } from './image'
import type { Vec2 } from './format'
import { apply, rotation, type Mat2, type Raster } from './raster'

export interface FlexInput {
  image: PixelImage
  /** Joint in the picture. */
  pivot: Vec2
  /** Where the joint is on the frame. */
  at: Vec2
  /** Part pixels -> frame pixels. */
  matrix: Mat2
  /** Direction of the part along its body (unit, picture coordinates) and its length. */
  axis: Vec2
  length: number
  /** Share of the length near the joint that bends. */
  soft: number
  /** The joint with the parent bent by `delta` degrees; `full` when the parent does not bend itself (the part takes the whole curve). */
  parent: { delta: number; full: boolean } | null
  /** The one flexing child bent by `delta` degrees at `joint` (frame), `t` along this part's length (1 = its end). */
  child: { joint: Vec2; delta: number; t: number; soft: number } | null
  /** Breath: how much wider (positive) or narrower the part is now, e.g. 0.04. */
  breathe: number
}

const HALF_PI = Math.PI / 2

/** Weight towards the parent at `u` = distance from the joint / soft length (-1..1). */
function parentWeight(u: number, full: boolean): number {
  const c = Math.max(-1, Math.min(1, u))
  if (full) return c <= 0 ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * c)
  return 0.5 - 0.5 * Math.sin(c * HALF_PI)
}

/** Whether a part with these settings bends at all (otherwise it is drawn rigid). */
export function flexes(input: Pick<FlexInput, 'parent' | 'child' | 'breathe'>): boolean {
  return (!!input.parent && Math.abs(input.parent.delta) > 0.05) || (!!input.child && Math.abs(input.child.delta) > 0.05) || Math.abs(input.breathe) > 1e-4
}

/** Frame position of a picture point of a bending part. */
export function flexPoint(input: FlexInput, px: number, py: number): Vec2 {
  const { pivot, axis, length } = input
  let qx = px - pivot[0]
  let qy = py - pivot[1]
  const along = qx * axis[0] + qy * axis[1]
  const t = along / Math.max(1e-6, length)
  if (input.breathe) {
    // Swell across the body, most in its middle.
    const across = -qx * axis[1] + qy * axis[0]
    const k = input.breathe * Math.sin(Math.PI * Math.max(0, Math.min(1, t)))
    qx += -axis[1] * across * k
    qy += axis[0] * across * k
  }
  const [mx, my] = apply(input.matrix, qx, qy)
  let x = input.at[0] + mx
  let y = input.at[1] + my
  if (input.parent && input.parent.delta) {
    const w = parentWeight(t / Math.max(0.01, input.soft), input.parent.full)
    if (w > 0) {
      const r = rotation(-w * input.parent.delta)
      const [rx, ry] = apply(r, x - input.at[0], y - input.at[1])
      x = input.at[0] + rx
      y = input.at[1] + ry
    }
  }
  if (input.child && input.child.delta) {
    const c = Math.max(-1, Math.min(1, (t - input.child.t) / Math.max(0.01, input.child.soft)))
    const w = 0.5 + 0.5 * Math.sin(c * HALF_PI)
    if (w > 0) {
      const j = input.child.joint
      const r = rotation(w * input.child.delta)
      const [rx, ry] = apply(r, x - j[0], y - j[1])
      x = j[0] + rx
      y = j[1] + ry
    }
  }
  return [x, y]
}

/** Draws a bending part on the frame grid. Null when nothing would be drawn. */
export function flexRaster(input: FlexInput): Raster | null {
  const { image } = input
  const w = image.width
  const h = image.height
  if (!w || !h) return null
  const nx = Math.max(1, Math.min(32, Math.ceil(w / 3)))
  const ny = Math.max(1, Math.min(32, Math.ceil(h / 3)))
  const sx = new Float64Array((nx + 1) * (ny + 1))
  const sy = new Float64Array(sx.length)
  const dx = new Float64Array(sx.length)
  const dy = new Float64Array(sx.length)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i
      sx[k] = (i / nx) * w
      sy[k] = (j / ny) * h
      const [x, y] = flexPoint(input, sx[k]!, sy[k]!)
      dx[k] = x
      dy[k] = y
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  const x0 = Math.floor(minX + 1e-6)
  const y0 = Math.floor(minY + 1e-6)
  const width = Math.max(0, Math.ceil(maxX - 1e-6) - x0)
  const height = Math.max(0, Math.ceil(maxY - 1e-6) - y0)
  if (!width || !height || width * height > 4_000_000) return null
  const color = new Uint8ClampedArray(width * height * 4)
  const written = new Uint8Array(width * height)
  const src = image.data
  const tri = (a: number, b: number, c: number) => {
    const ax = dx[a]!
    const ay = dy[a]!
    const bx = dx[b]!
    const by = dy[b]!
    const cx = dx[c]!
    const cy = dy[c]!
    const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    if (Math.abs(det) < 1e-9) return
    const tx0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)) - x0)
    const ty0 = Math.max(0, Math.floor(Math.min(ay, by, cy)) - y0)
    const tx1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)) - x0)
    const ty1 = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)) - y0)
    for (let py = ty0; py <= ty1; py++) {
      for (let px = tx0; px <= tx1; px++) {
        const o = py * width + px
        if (written[o]) continue
        const fx = x0 + px + 0.5
        const fy = y0 + py + 0.5
        const l1 = ((fx - ax) * (cy - ay) - (cx - ax) * (fy - ay)) / det
        const l2 = ((bx - ax) * (fy - ay) - (fx - ax) * (by - ay)) / det
        const l0 = 1 - l1 - l2
        if (l0 < -1e-4 || l1 < -1e-4 || l2 < -1e-4) continue
        const u = l0 * sx[a]! + l1 * sx[b]! + l2 * sx[c]! - 0.5
        const v = l0 * sy[a]! + l1 * sy[b]! + l2 * sy[c]! - 0.5
        if (sample(src, w, h, u, v, color, o * 4)) written[o] = 1
      }
    }
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k00 = j * (nx + 1) + i
      const k10 = k00 + 1
      const k01 = k00 + nx + 1
      const k11 = k01 + 1
      tri(k00, k10, k01)
      tri(k10, k11, k01)
    }
  }
  return { x: x0, y: y0, width, height, index: null, color }
}

/** Bilinear sample with premultiplied alpha; false when nothing is there. */
function sample(src: Uint8ClampedArray, w: number, h: number, x: number, y: number, out: Uint8ClampedArray, o: number): boolean {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = x - x0
  const fy = y - y0
  let r = 0
  let g = 0
  let b = 0
  let a = 0
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 2; i++) {
      const xx = x0 + i
      const yy = y0 + j
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
      const weight = (i ? fx : 1 - fx) * (j ? fy : 1 - fy)
      const s = (yy * w + xx) * 4
      const sa = (src[s + 3]! / 255) * weight
      r += src[s]! * sa
      g += src[s + 1]! * sa
      b += src[s + 2]! * sa
      a += sa
    }
  }
  if (a <= 0.002) return false
  out[o] = r / a
  out[o + 1] = g / a
  out[o + 2] = b / a
  out[o + 3] = a * 255
  return true
}

/**
 * How much a picture point bends, 0 (moves with its own part) .. 1 (fully
 * with the neighbour across the joint), for showing weights in editors. `t`
 * is the distance along the part (0 the joint, 1 its length); `parent` is
 * null for a root part, `childT` where its one flexing child joins (or null).
 */
export function bendWeight(t: number, soft: number, parent: { full: boolean } | null, childT: number | null): number {
  let w = 0
  if (parent) {
    const p = parentWeight(t / Math.max(0.01, soft), parent.full)
    w = parent.full ? p : Math.min(1, p * 2)
  }
  if (childT !== null) {
    const c = Math.max(-1, Math.min(1, (t - childT) / Math.max(0.01, soft)))
    w = Math.max(w, Math.min(1, (0.5 + 0.5 * Math.sin(c * HALF_PI)) * 2))
  }
  return w
}
