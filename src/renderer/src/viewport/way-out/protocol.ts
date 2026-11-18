/**
 * What the editor's way-out check sends its worker (way-out.worker.ts) and
 * gets back: the scene's solid colliders as Play will have them (shapes and
 * world poses), terrains as triangles, and the player; back, every way out
 * of the play area the walk (runtime/way-out.ts) found.
 */
import type { ShapeDesc } from '@runtime/physics/colliders'

export type Vec3 = [number, number, number]

/** A solid collider of the scene (static or kinematic, not a character). */
export interface WaySolid {
  /** The object told about (a copy's whole object), its name, and the object the collider is on. */
  id: string
  name: string
  entity: string
  shape: ShapeDesc
  position: Vec3
  rotation: [number, number, number, number]
  /** The top of the object told about (all its solid parts), world y. */
  top: number
}

/** A terrain's ground as world-space triangles. `key` changes when it does. */
export interface WayTerrain {
  key: string
  id: string
  name: string
  positions: Float32Array
  indices: Uint32Array
}

export interface WayPlayer {
  id: string
  name: string
  /** Where the player stands (its object's origin, the feet). */
  at: Vec3
  behavior: 'ThirdPersonCharacter' | 'FirstPersonCharacter'
  params: Record<string, unknown>
  /** Its collider's radius around its middle (m). */
  radius: number
}

export interface WayScene {
  solids: WaySolid[]
  terrains: WayTerrain[]
  player: WayPlayer
}

export interface WayExitFound {
  edge: Vec3
  from: Vec3
  /** The wall jumped over or onto on the way, null when it walks out. */
  over: { id: string; name: string } | null
  /** The walls beside where it leaves, nearest first. */
  near: { id: string; name: string }[]
}

export interface WayResult {
  state: 'open' | 'closed' | 'too big'
  exits: WayExitFound[]
}

export interface WayRequest {
  id: number
  scene: WayScene
}

export interface WayReply {
  id: number
  result: WayResult | null
  error?: string
  ms: number
}
