/**
 * Where a 2D scene's camera should start so the first frame of play and the
 * editor agree: FollowCamera2D jumps to its aim at the player on the first
 * frame, and 2D layers measure parallax from the camera's saved start, so a
 * saved start far from the player draws every backdrop out of place.
 */
import type { Entity } from '../scene'

export interface CameraBounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

/** Window shape assumed when keeping a start inside level edges (a landscape game window). */
export const START_ASPECT = 16 / 9

/**
 * The camera's start for a player whose feet are at `feet`: the FollowCamera2D
 * aim (its `offset`, default 1 m up) kept inside `bounds` (or its own level
 * edges when it uses them) as the behavior keeps it, half the view being the
 * camera's ortho size at a 16:9 window. Rounded to centimeters.
 */
export function cameraStart(camera: Pick<Entity, 'components'>, feet: readonly [number, number], bounds?: CameraBounds | null): [number, number] {
  const follow = (camera.components.behaviors as Record<string, Record<string, unknown>> | undefined)?.FollowCamera2D
  const offset = Array.isArray(follow?.offset) ? (follow.offset as number[]) : [0, 1, 0]
  let x = feet[0] + (offset[0] ?? 0)
  let y = feet[1] + (offset[1] ?? 1)
  const own = follow?.useBounds === true && [follow.minX, follow.maxX, follow.minY, follow.maxY].every((v) => typeof v === 'number') ? (follow as unknown as CameraBounds) : null
  const edges = bounds ?? own
  const cam = camera.components.camera
  if (edges && cam?.projection === 'orthographic') {
    const halfH = cam.orthoSize
    const halfW = halfH * START_ASPECT
    const clamp = (v: number, half: number, min: number, max: number) => (max - min <= 2 * half ? (min + max) / 2 : Math.min(max - half, Math.max(min + half, v)))
    x = clamp(x, halfW, edges.minX, edges.maxX)
    y = clamp(y, halfH, edges.minY, edges.maxY)
  }
  return [Math.round(x * 100) / 100, Math.round(y * 100) / 100]
}

/** The camera a scene starts with (parallax is measured from it): the first enabled one. */
export function sceneCameraOf<E extends Pick<Entity, 'enabled' | 'components'>>(entities: readonly E[]): E | undefined {
  return entities.find((e) => e.enabled !== false && e.components.camera)
}
