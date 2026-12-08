/**
 * Is there something solid to stand on under a spawn point? Used by
 * "Playable character" (3D: shell/playable-character.ts, 2D:
 * characters2d/playable.ts) to decide whether a ground comes with it: a cube
 * off to the side has Collision but nothing under the character, which then
 * falls forever. An object counts when it has solid Collision (not a trigger,
 * not a dynamic body, not another player), its world box covers the spawn
 * point (3D: x and z; 2D: x) and its top is at most `stepUp` above the spawn
 * and at most `maxDrop` below it. Terrains (3D) and tile maps with collision
 * (2D) count as ground, as before (the caller stands the character on them).
 *
 * Boxes come from the document where the shape is known (explicit collider
 * sizes, mesh primitives, empty objects with a box), through the parents'
 * transforms; models and sprites have their size only once drawn, so the
 * caller can pass `boundsOf` (the viewport's world bounds). An object whose
 * box is not known is not counted. Pure.
 */
import { Box3, Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { Entity, SceneDoc } from '@shared/scene'

export interface WorldBox {
  min: [number, number, number]
  max: [number, number, number]
}

export interface GroundUnderOptions {
  /** World bounds of an object as drawn (models, sprites); undefined/null: not known. */
  boundsOf?: (entity: Entity) => WorldBox | null | undefined
  /** How far below the spawn a floor still counts (meters). */
  maxDrop?: number
  /** How far above the spawn a floor's top may be (the spawn is a little inside it). */
  stepUp?: number
}

export interface GroundUnder {
  /** What it stands on: an object's id, or 'terrain' / 'tilemap'. */
  on: string
  /** The top of that object (world y), or null for terrains and tile maps. */
  top: number | null
}

const DEG = Math.PI / 180

function localMatrix(entity: Entity, out: Matrix4): Matrix4 {
  const t = entity.transform
  const q = new Quaternion().setFromEuler(new Euler(t.rotation[0] * DEG, t.rotation[1] * DEG, t.rotation[2] * DEG, 'XYZ'))
  return out.compose(new Vector3(...t.position), q, new Vector3(...t.scale))
}

function worldMatrix(doc: SceneDoc, entity: Entity): Matrix4 {
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  const m = localMatrix(entity, new Matrix4())
  const seen = new Set([entity.id])
  let parent = entity.parent ? byId.get(entity.parent) : undefined
  while (parent && !seen.has(parent.id)) {
    seen.add(parent.id)
    m.premultiply(localMatrix(parent, new Matrix4()))
    parent = parent.parent ? byId.get(parent.parent) : undefined
  }
  return m
}

/** The collider's box in the object's own space, when the document says it. */
function localColliderBox(entity: Entity): Box3 | null {
  const collider = entity.components.collider
  if (!collider) return null
  // Written by hand or by the AI, a collider may leave out what has a default.
  const [w, h, d] = collider.size ?? [1, 1, 1]
  const [ox, oy, oz] = collider.offset ?? [0, 0, 0]
  const around = (hx: number, hy: number, hz: number) => new Box3(new Vector3(ox - hx, oy - hy, oz - hz), new Vector3(ox + hx, oy + hy, oz + hz))
  const mesh = entity.components.mesh
  switch (collider.shape ?? 'auto') {
    case 'box':
      return around(w / 2, h / 2, d / 2)
    case 'sphere':
      return around(w / 2, w / 2, w / 2)
    case 'cylinder':
    case 'capsule':
      return around(w / 2, h / 2, w / 2)
    default:
      break
  }
  // auto / mesh: the primitive's own size (unit shapes; a plane is flat at its origin).
  if (mesh) return mesh.shape === 'plane' ? new Box3(new Vector3(ox - 0.5, oy - 0.05, oz - 0.5), new Vector3(ox + 0.5, oy, oz + 0.5)) : around(0.5, 0.5, 0.5)
  if (collider.shape === 'mesh' || entity.components.model || entity.components.sprite) return null
  return around(w / 2, h / 2, d / 2)
}

/** The object's collision box in the world, from the document, else as drawn, else null. */
export function solidBox(doc: SceneDoc, entity: Entity, boundsOf?: GroundUnderOptions['boundsOf']): WorldBox | null {
  const local = localColliderBox(entity)
  if (local) {
    const box = local.applyMatrix4(worldMatrix(doc, entity))
    return { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] }
  }
  return boundsOf?.(entity) ?? null
}

function standsOnIt(entity: Entity): boolean {
  if (entity.enabled === false) return false
  const collider = entity.components.collider
  if (!collider || collider.trigger) return false
  if (entity.components.body?.kind === 'dynamic') return false
  const tags: unknown = entity.components.tags
  return !(Array.isArray(tags) && tags.includes('player'))
}

/**
 * What a character at `at` would stand on (the highest such top), or null
 * when nothing solid is under it and it would fall.
 */
export function groundUnder(doc: SceneDoc, at: readonly [number, number, number], options: GroundUnderOptions = {}): GroundUnder | null {
  const flat = doc.mode === '2d'
  const maxDrop = options.maxDrop ?? 20
  const stepUp = options.stepUp ?? 0.6
  const margin = 0.01
  const [x, y, z] = at
  let best: GroundUnder | null = null
  for (const entity of doc.entities) {
    if (entity.enabled === false) continue
    if (!flat && entity.components.terrain?.file && entity.components.terrain.collider !== false) return { on: 'terrain', top: null }
    if (flat && entity.components.tilemap?.file && entity.components.tilemap.collider !== false) return { on: 'tilemap', top: null }
    if (!standsOnIt(entity)) continue
    const box = solidBox(doc, entity, options.boundsOf)
    if (!box) continue
    if (x < box.min[0] - margin || x > box.max[0] + margin) continue
    if (!flat && (z < box.min[2] - margin || z > box.max[2] + margin)) continue
    const top = box.max[1]
    if (top > y + stepUp || top < y - maxDrop) continue
    if (!best || (best.top !== null && top > best.top)) best = { on: entity.id, top }
  }
  return best
}
