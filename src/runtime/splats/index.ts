/**
 * Splat worlds for game code (`import { splatGround } from 'engine'`): the
 * collision of the scene's splats as rays and ground queries, their footstep
 * surfaces and their light. Physics already has the collision (raycasts,
 * characters, projectiles); these answer without physics and also against
 * the smoother camera mesh.
 */
import { Vector3 } from 'three'
import { splatRaycast as rayIn, splatWorldsOf, type SplatHit, type SplatWorld } from './world'

export { SplatWorld, splatWorldsOf, type SplatHit, type SplatWorldServices } from './world'
export { SplatCollisionAssets, collisionAssetsFor, loadSplatCollision, collisionData, type SplatCollisionData } from './assets'

type HasPhysics = { physics: object } | object

const physicsOf = (game: HasPhysics): object => ('physics' in game && game.physics ? game.physics : game)

/** The nearest splat surface along a ray (`which`: the walking mesh, or the camera's smoother one). */
export function splatRaycast(game: HasPhysics, origin: Vector3, direction: Vector3, maxDistance = Infinity, which: 'player' | 'camera' = 'player'): (SplatHit & { world: SplatWorld }) | null {
  return rayIn(physicsOf(game), origin, direction, maxDistance, which)
}

/** The splat ground straight below (x, z), searching down from `fromY` (default 50 m up): point, normal and footstep surface. */
export function splatGround(game: HasPhysics, x: number, z: number, fromY = 50): { point: Vector3; normal: Vector3; surface: string } | null {
  const hit = rayIn(physicsOf(game), new Vector3(x, fromY, z), new Vector3(0, -1, 0), fromY + 1000)
  return hit ? { point: hit.point, normal: hit.normal, surface: hit.world.surfaceAt(hit.point) } : null
}

/** The splat light at a point (27 spherical-harmonic numbers, three.js order), or null outside every splat with probes. */
export function splatLightAt(game: HasPhysics, point: Vector3): Float32Array | null {
  for (const w of splatWorldsOf(physicsOf(game))) if (w.contains(point, 1)) return w.lightAt(point)
  return null
}
