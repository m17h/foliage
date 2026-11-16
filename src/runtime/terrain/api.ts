/**
 * What game code sees of a terrain (`game.terrain`, `entity.terrain`).
 * Positions are WORLD coordinates (meters); the terrain may sit anywhere.
 *
 *   const y = game.terrain?.heightAt(x, z) ?? 0                 // stand things on the ground
 *   if (game.terrain?.layerAt(p.x, p.z) === 'mud') speed *= 0.6  // slow on mud, footstep sounds
 *   const hit = game.terrain?.raycast(origin, direction)          // the ground only (fast)
 */
import type { Vector3 } from 'three'

export interface TerrainHit {
  point: Vector3
  normal: Vector3
  distance: number
}

export interface TerrainObject {
  /** Scatter type id ("pine", "rock"...). */
  type: string
  /** What it is made of: a built-in shape ("pine", "oak", "rock"...) or a model path. */
  source: string
  /** World position (on the ground). */
  position: Vector3
  /** Turn around the vertical axis, radians. */
  rotation: number
  scale: number
}

export interface Terrain {
  /** True once the terrain's data is loaded (from the first frame when it is in the scene file). */
  readonly ready: boolean
  /** Side length in meters (the terrain is centered on its entity). */
  readonly size: number
  /** Ground height (world Y) at a world X, Z. Outside the terrain: the height at its nearest edge. */
  heightAt(x: number, z: number): number
  /** Unit surface normal at a world X, Z. */
  normalAt(x: number, z: number, target?: Vector3): Vector3
  /** Steepness in degrees (0 flat, 90 vertical). */
  slopeAt(x: number, z: number): number
  /** Id of the paint layer that covers most of the ground at a world X, Z ("grass", "rock", "mud"...). */
  layerAt(x: number, z: number): string
  /** How much of each layer is painted there, 0..1 (layers with none are left out). */
  layersAt(x: number, z: number): Record<string, number>
  /** True when a world point is inside the terrain's square. */
  contains(x: number, z: number): boolean
  /** First hit of a ray with the ground (not trees, not other entities), or null. */
  raycast(origin: Vector3, direction: Vector3, maxDistance?: number): TerrainHit | null
  /** Scattered objects (trees, rocks...) within `radius` meters of a world X, Z, optionally of one type. */
  objectsNear(x: number, z: number, radius: number, type?: string): TerrainObject[]
  /** World height of the water surface, or null without water. */
  readonly waterLevel: number | null
  /** True when a world point is below the water surface (and above the ground). */
  isUnderwater(point: Vector3): boolean
}
