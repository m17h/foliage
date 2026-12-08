/**
 * Picking rules shared by the editor's viewport (renderer/viewport/engine/picking.ts)
 * and the paused game (edit/pick.ts), so a click finds the same thing in both:
 * the front-most hit wins, sprites are hit only where their image shows, and
 * among things at the same depth the one drawn on top wins.
 */
import type { Intersection, Material, Mesh, Object3D, Texture } from 'three'
import { alphaAt } from '../render/sprites/alpha-mask'

/** Alpha below which a sprite texel does not count as a hit. */
export const PICK_ALPHA = 0.02
/** Hits closer than this (relative) count as the same depth. */
const SAME_DEPTH = 1e-7

/** Front-most first; equal depths go to the higher render order (sprite `order`), then the later-created object. */
export function compareHits(a: Pick<Intersection, 'distance' | 'object'>, b: Pick<Intersection, 'distance' | 'object'>): number {
  const d = a.distance - b.distance
  if (Math.abs(d) > SAME_DEPTH * Math.max(1, Math.abs(a.distance))) return d
  if (a.object.renderOrder !== b.object.renderOrder) return b.object.renderOrder - a.object.renderOrder
  return b.object.id - a.object.id
}

/** A sprite's mesh (the editor marks it `sprite`, the game's view marks it `spriteView`). */
export function isSpriteObject(object: Object3D): boolean {
  return !!(object.userData.sprite || object.userData.spriteView)
}

/** Whether a ray hit lands on a visible part of the object (always true for meshes; sprites: where their image shows). */
export function visibleHit(hit: Pick<Intersection, 'object' | 'uv'>): boolean {
  const object: Object3D = hit.object
  if (!isSpriteObject(object) || !hit.uv) return true
  const map = ((object as Mesh).material as Material & { map?: Texture | null }).map
  if (!map) return true
  return alphaAt(map, hit.uv.x, hit.uv.y) >= PICK_ALPHA
}

/** The object id a hit belongs to: the first `userData.entityId` up from the hit part (submeshes, sprite quads, bone attachments). */
export function hitEntityId(object: Object3D | null): string | null {
  for (let o: Object3D | null = object; o; o = o.parent) {
    const id = o.userData.entityId
    if (typeof id === 'string' && id) return id
  }
  return null
}
