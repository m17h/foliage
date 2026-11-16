/**
 * Where a character stands in a splat: a point on its floor with room to
 * stand (head clear, a body's width free all round), as near the middle of
 * the floor as possible, and where a following camera fits behind it
 * without going through a wall. Uses the splat's collision (editor rays).
 */
import { Vector3 } from 'three'
import type { SplatWorld } from '@runtime/splats/world'
import type { EditorSplatWorlds } from './editor-worlds'

export interface StandPoint {
  /** Feet (world). */
  feet: [number, number, number]
  /** Where the camera can be, behind and above, clear of walls (world). */
  camera: [number, number, number]
  /** The splat object it stands in. */
  splat: string
}

const DIRS = Array.from({ length: 8 }, (_, i) => {
  const a = (i / 8) * Math.PI * 2
  return new Vector3(Math.cos(a), 0, Math.sin(a))
})

/** How far one can see from `from` along `dir` before the splat's walls (capped at `max`). */
function free(world: SplatWorld, from: Vector3, dir: Vector3, max: number): number {
  const hit = world.raycast(from, dir, max, 'camera')
  return hit ? hit.distance : max
}

/** A stand point in one splat world, or null when it has no floor to stand on. */
export function standPointIn(world: SplatWorld, id: string, prefer?: [number, number]): StandPoint | null {
  const floor = world.floor()
  const data = world.data
  if (!data?.playerBVH) return null
  const box = data.file?.bounds ?? { min: data.player[0]!.min, max: data.player[0]!.max }
  // Middle of the collision box, in the world.
  const toWorld = world.toWorld()
  const mid = new Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2).applyMatrix4(toWorld)
  const span = new Vector3(box.max[0] - box.min[0], 0, box.max[2] - box.min[2]).length() * toWorld.getMaxScaleOnAxis()
  // A captured place: start where a photo was taken (people stood there), not the middle of the box.
  if (prefer) { mid.x = prefer[0]; mid.z = prefer[1] }
  const floorY = floor ? floor.point.y : mid.y
  const top = floorY + 1.6
  let best: { score: number; feet: Vector3; camera: Vector3 } | null = null
  const step = Math.max(0.4, span / 30)
  for (let r = 0; r <= span / 2; r += step) {
    const n = r === 0 ? 1 : Math.max(8, Math.round((Math.PI * 2 * r) / step))
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const x = mid.x + Math.cos(a) * r, z = mid.z + Math.sin(a) * r
      const ground = world.raycast(new Vector3(x, top, z), new Vector3(0, -1, 0), 4)
      if (!ground || ground.normal.y < 0.85) continue
      // On the main floor (not a table top).
      if (floor && Math.abs(ground.point.y - floorY) > 0.35) continue
      const feet = ground.point
      // Head room and a body's width free all round (at the knee and the chest).
      const head = free(world, feet.clone().setY(feet.y + 0.3), new Vector3(0, 1, 0), 2)
      if (head < 1.6) continue
      let room = Infinity
      for (const h of [0.5, 1.3]) for (const d of DIRS) room = Math.min(room, free(world, feet.clone().setY(feet.y + h), d, 3))
      if (room < 0.45) continue
      // The camera behind (+Z, the way characters start facing -Z), at chest height and above.
      const eye = feet.clone().setY(feet.y + 1.5)
      const back = new Vector3(0, 0.35, 1).normalize()
      const behind = free(world, eye, back, 4.5)
      const score = Math.min(room, 2) * 2 + Math.min(behind, 4.5) - r * 0.15
      if (!best || score > best.score) {
        const cam = eye.clone().addScaledVector(back, Math.max(1.2, behind - 0.4))
        best = { score, feet: feet.clone(), camera: cam }
      }
    }
    // Good enough near the middle: stop looking farther out.
    if (best && best.score > 6) break
  }
  if (!best) return null
  const round = (v: Vector3): [number, number, number] => [Math.round(v.x * 1000) / 1000, Math.round(v.y * 1000) / 1000, Math.round(v.z * 1000) / 1000]
  return { feet: round(best.feet), camera: round(best.camera), splat: id }
}

/** A stand point in the scene's splats (the first that has collision), or null. */
export function splatStandPoint(worlds: EditorSplatWorlds | null, only?: string, prefer?: [number, number]): StandPoint | null {
  if (!worlds) return null
  for (const id of worlds.ids()) {
    if (only && id !== only) continue
    const w = worlds.world(id)
    if (!w?.solid) continue
    const p = standPointIn(w, id, prefer)
    if (p) return p
  }
  return null
}
