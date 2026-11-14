/**
 * Where a model sits on its entity (pure, unit tested).
 *
 * A model is drawn under a "pivot" object inside the entity:
 *   - turned 180° around Y, so the glTF front (+Z) faces the entity's
 *     forward (-Z) and `lookAt` / `getForward` agree with what is drawn
 *   - scaled uniformly so the model is `height` meters tall (0: as authored)
 *   - moved so the `anchor` point lands on the entity origin:
 *       file    the file's own origin
 *       bottom  the center of the base of its bounding box (feet on the ground)
 *       center  the center of its bounding box
 * Bounds are the model's rest pose, in the file's coordinates.
 */
import type { ModelAnchor } from '@shared/scene'

export interface BoundsLike {
  min: { x: number; y: number; z: number }
  max: { x: number; y: number; z: number }
}

export interface ModelFit {
  /** Uniform scale of the pivot. */
  scale: number
  /** Pivot position in the entity's local space. */
  position: [number, number, number]
  /** Pivot rotation around Y in radians (always π: the front faces -Z). */
  yaw: number
}

/** Rotation of every model around Y: glTF fronts face +Z, entities face -Z. */
export const MODEL_YAW = Math.PI

/**
 * Pivot placement. `yaw` is π for entities; the off-screen renderer uses 0
 * (it works in the file's orientation, front toward +Z).
 */
export function modelFit(bounds: BoundsLike | null, height: number, anchor: ModelAnchor, yaw = MODEL_YAW): ModelFit {
  const empty = !bounds || !(bounds.max.y >= bounds.min.y)
  const tall = empty ? 0 : bounds.max.y - bounds.min.y
  const scale = height > 0 && tall > 1e-6 ? height / tall : 1
  let ax = 0
  let ay = 0
  let az = 0
  if (!empty && anchor !== 'file') {
    ax = (bounds.min.x + bounds.max.x) / 2
    az = (bounds.min.z + bounds.max.z) / 2
    ay = anchor === 'bottom' ? bounds.min.y : (bounds.min.y + bounds.max.y) / 2
  }
  // The anchor point, scaled and turned by `yaw` around Y, must land on the origin.
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  const x = ax * scale
  const z = az * scale
  return { scale, position: [clean(-(c * x + s * z)), clean(-ay * scale), clean(-(-s * x + c * z))], yaw }
}

/** A model-space point in the entity's local space under a fit. */
export function fitPoint(fit: ModelFit, x: number, y: number, z: number): [number, number, number] {
  const c = Math.cos(fit.yaw)
  const s = Math.sin(fit.yaw)
  const px = x * fit.scale
  const py = y * fit.scale
  const pz = z * fit.scale
  return [clean(c * px + s * pz + fit.position[0]), clean(py + fit.position[1]), clean(-s * px + c * pz + fit.position[2])]
}

/** Model-space bounds as an axis-aligned box in the entity's local space. */
export function fitBounds(fit: ModelFit, bounds: BoundsLike): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < 8; i++) {
    const p = fitPoint(fit, i & 1 ? bounds.max.x : bounds.min.x, i & 2 ? bounds.max.y : bounds.min.y, i & 4 ? bounds.max.z : bounds.min.z)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, p[k]!)
      max[k] = Math.max(max[k]!, p[k]!)
    }
  }
  return { min, max }
}

/** Rounds away float noise (1e-17 instead of 0) so results compare and print cleanly. */
function clean(value: number): number {
  const rounded = Math.round(value * 1e9) / 1e9
  return rounded === 0 ? 0 : rounded
}
