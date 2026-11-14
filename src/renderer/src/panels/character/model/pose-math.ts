/**
 * Drag-to-pose math for the character editor: what a drag on the stage does
 * to a part (move, turn, reach with inverse kinematics, move the pivot) and
 * the values it writes, snapped the way the composer snaps (whole pixels on
 * screen, keeping the pivot's fraction; whole degrees, or 15° steps).
 *
 * All positions are art pixels on the composed frame (y down). Pure.
 */
import type { PlacedPart } from '@shared/rig/compose'
import type { PartState } from '@shared/rig/evaluate'
import type { RigDoc, RigPart, Vec2 } from '@shared/rig/format'
import { apply, multiply, rotation, type Mat2 } from '@shared/rig/raster'

export type DragKind = 'move' | 'turn' | 'reach' | 'pivot'
export type PoseTool = 'pose' | DragKind

const round2 = (v: number) => Math.round(v * 100) / 100
export const wrapDegrees = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180

export function invert(m: Mat2): Mat2 {
  const det = m[0] * m[3] - m[1] * m[2]
  if (Math.abs(det) < 1e-12) return [1, 0, 0, 1]
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det]
}

/**
 * The limb a part belongs to for reaching: the lower bone of a two-bone chain
 * whose upper bone is not the body. A hand or foot (a leaf hanging alone from
 * the lower bone) reaches with that bone; the lower bone itself reaches with
 * its own end. Null when the part is not in such a chain (a one-bone arm
 * hanging from the body turns instead).
 */
export function reachChain(rig: Pick<RigDoc, 'parts'>, name: string): { lower: string; grab: 'child' | 'end' } | null {
  const byName = new Map(rig.parts.map((p) => [p.name, p]))
  const children = (n: string) => rig.parts.filter((p) => p.parent === n)
  const part = byName.get(name)
  if (!part) return null
  const isLower = (p: RigPart | undefined) => {
    if (!p?.parent) return false
    const upper = byName.get(p.parent)
    return !!upper && upper.parent !== null && children(p.name).length <= 1
  }
  if (part.parent && !children(name).length) {
    const lower = byName.get(part.parent)
    if (lower && isLower(lower) && children(lower.name).length === 1) return { lower: lower.name, grab: 'child' }
  }
  if (isLower(part)) return { lower: name, grab: 'end' }
  return null
}

/** What a plain drag on a part does: the body moves, hands and feet reach, other parts turn. In the rest pose parts move. */
export function smartDragKind(rig: Pick<RigDoc, 'parts'>, name: string, mode: 'rest' | 'animate'): DragKind {
  const part = rig.parts.find((p) => p.name === name)
  if (!part) return 'move'
  if (mode === 'rest') return 'move'
  if (!part.parent) return 'move'
  if (reachChain(rig, name)) return 'reach'
  return 'turn'
}

/** A screen delta in art pixels, snapped to whole pixels (the composer places pivots on the grid). */
export function snapDelta(dx: number, dy: number): Vec2 {
  return [Math.round(dx), Math.round(dy)]
}

/** A screen delta turned into the parent's frame (where `at`, `x` and `y` live). */
export function toParentFrame(parent: PlacedPart | null, delta: Vec2): Vec2 {
  if (!parent) return delta
  const [x, y] = apply(invert(parent.matrix), delta[0], delta[1])
  return [round2(x), round2(y)]
}

/** New animated offset after moving a part by a (whole-pixel) screen delta. */
export function movedOffset(state: Pick<PartState, 'x' | 'y'>, parent: PlacedPart | null, delta: Vec2): { x: number; y: number } {
  const [lx, ly] = toParentFrame(parent, delta)
  return { x: round2(state.x + lx), y: round2(state.y + ly) }
}

/** New rest position after moving a part by a screen delta. */
export function movedRest(part: Pick<RigPart, 'at'>, parent: PlacedPart | null, delta: Vec2): Vec2 {
  const [lx, ly] = toParentFrame(parent, delta)
  return [round2(part.at[0] + lx), round2(part.at[1] + ly)]
}

/** Angle in degrees (clockwise on screen) from `pivot` to `point`. */
export function angleTo(pivot: Vec2, point: Vec2): number {
  return (Math.atan2(point[1] - pivot[1], point[0] - pivot[0]) * 180) / Math.PI
}

/** Turn of a drag around a pivot, snapped to whole degrees (or `step` degrees). */
export function dragTurn(pivot: Vec2, from: Vec2, to: Vec2, step = 1): number {
  const raw = wrapDegrees(angleTo(pivot, to) - angleTo(pivot, from))
  const s = Math.max(1, step)
  return Math.round(raw / s) * s || 0
}

/** Rotation values after turning a part: its world rotation when it holds one, else its own. */
export function turnedValue(state: Pick<PartState, 'rot' | 'worldRot'>, turn: number, step = 1): { rot: number } | { worldRot: number } {
  const snap = (v: number) => (step > 1 ? Math.round(v / step) * step : Math.round(v))
  if (state.worldRot !== null) return { worldRot: snap(state.worldRot + turn) }
  return { rot: snap(state.rot + turn) }
}

/**
 * Reach offset (relative to where the limb's end is in the rest pose) for an
 * end dragged from `endAtStart` by a screen delta. Whole pixels.
 */
export function reachValue(endAtStart: Vec2, delta: Vec2, restEnd: Vec2): Vec2 {
  return [Math.round(endAtStart[0] + delta[0] - restEnd[0]), Math.round(endAtStart[1] + delta[1] - restEnd[1])]
}

/** The end of a placed part (a point in its own image relative to its pivot) on the frame. */
export function placedPoint(placed: PlacedPart, local: Vec2): Vec2 {
  const [x, y] = apply(placed.matrix, local[0], local[1])
  return [placed.pivot[0] + x, placed.pivot[1] + y]
}

/** Local matrix of a part at rest (its own rotation and scale). */
export function restLocal(part: Pick<RigPart, 'rotation' | 'scale'>): Mat2 {
  return multiply(rotation(part.rotation), [part.scale[0], 0, 0, part.scale[1]])
}

/**
 * Moving a part's pivot (joint) without moving its pixels: the new pivot, the
 * part's new rest position and its children's (their positions hang from the
 * pivot). Pivots snap to half pixels (a pixel corner or centre).
 */
export function movedPivot(
  rig: Pick<RigDoc, 'parts'>,
  name: string,
  placed: PlacedPart,
  pivot: Vec2,
  delta: Vec2,
): { pivot: Vec2; at: Vec2; children: Record<string, Vec2> } {
  const part = rig.parts.find((p) => p.name === name)!
  const [ix, iy] = apply(invert(placed.matrix), delta[0], delta[1])
  const snapHalf = (v: number) => Math.round(v * 2) / 2
  const next: Vec2 = [snapHalf(pivot[0] + ix), snapHalf(pivot[1] + iy)]
  const d: Vec2 = [next[0] - pivot[0], next[1] - pivot[1]]
  const [ax, ay] = apply(restLocal(part), d[0], d[1])
  const children: Record<string, Vec2> = {}
  for (const child of rig.parts) if (child.parent === name) children[child.name] = [round2(child.at[0] - d[0]), round2(child.at[1] - d[1])]
  return { pivot: next, at: [round2(part.at[0] + ax), round2(part.at[1] + ay)], children }
}

/** Mirrors a frame point across the origin's vertical axis (editing a mirrored facing). */
export function mirrorPoint(point: Vec2, originX: number): Vec2 {
  return [2 * originX - point[0], point[1]]
}
