/**
 * Moving things in the flat 2D view: dragging selected objects directly,
 * dragging the 2D move gizmo, and arrow-key nudges. Offsets are in the XY
 * plane only, so depth (Z) never changes. Like `GizmoDrag`, every update is
 * computed from the start state (no accumulation, no store feedback).
 */
import { Matrix4, Vector3 } from 'three'
import type { Transform } from '@shared/scene'
import type { DragEntity } from './gizmoDrag'
import { cleanVec3 } from './math'
import { SnapIndex, tidy, type Box2, type Guide, type Snap2DOptions } from './snap2d'

export type FlatConstraint = 'x' | 'y' | null

export interface FlatMoveResult {
  transforms: Map<string, Partial<Transform>>
  guides: Guide[]
  dx: number
  dy: number
}

const _v = new Vector3()
const _m = new Matrix4()

/** World offset -> new local positions for the dragged entities (Z untouched in world space). */
export function offsetTransforms(entities: readonly DragEntity[], dx: number, dy: number, grid = 0): Map<string, Partial<Transform>> {
  const transforms = new Map<string, Partial<Transform>>()
  for (const entity of entities) {
    _v.copy(entity.startWorldPosition)
    _v.x = tidy(_v.x + dx, grid)
    _v.y = tidy(_v.y + dy, grid)
    _m.copy(entity.parentWorld).invert()
    _v.applyMatrix4(_m)
    transforms.set(entity.id, { position: cleanVec3(_v.x, _v.y, _v.z) })
  }
  return transforms
}

export class FlatMove {
  private readonly index: SnapIndex

  /**
   * `moving` is the union of the dragged entities' XY bounds at the start,
   * `pivot` the primary entity's world position, `targets` the bounds of
   * every other object that can be snapped to.
   */
  constructor(
    readonly entities: readonly DragEntity[],
    private readonly moving: Box2,
    private readonly pivot: { x: number; y: number },
    targets: readonly Box2[],
    private readonly constraint: FlatConstraint,
  ) {
    this.index = new SnapIndex(targets)
  }

  /**
   * `dx, dy`: raw pointer offset in world units. `lockAxis` (Shift) keeps
   * only the dominant direction. `snap` null moves freely.
   */
  update(dx: number, dy: number, snap: Snap2DOptions | null, lockAxis = false): FlatMoveResult {
    let constraint = this.constraint
    if (!constraint && lockAxis) constraint = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y'
    if (constraint === 'x') dy = 0
    else if (constraint === 'y') dx = 0
    let guides: Guide[] = []
    if (snap) {
      const result = this.index.snap(this.moving, this.pivot, dx, dy, snap)
      if (constraint !== 'y') dx = result.dx
      if (constraint !== 'x') dy = result.dy
      guides = result.guides.filter((g) => (constraint === 'x' ? g.axis === 'x' : constraint === 'y' ? g.axis === 'y' : true))
    }
    return { transforms: offsetTransforms(this.entities, dx, dy, snap?.grid ?? 0), guides, dx, dy }
  }
}
