/**
 * What a 2D character touches, asked of physics with short rays: walls at
 * its sides, ground or a ledge ahead, the object under its feet.
 */
import { Vector3 } from 'three'
import type { Entity, Game, RaycastHit } from '../api'

const _from = new Vector3()
const _dir = new Vector3()

/** Half the width and the height of an entity's collider (meters), from its shape. */
export function colliderExtent(entity: Entity): { halfWidth: number; height: number; bottom: number } {
  const raw = entity.collider?.raw
  let halfWidth = 0.35
  let halfHeight = 0.5
  let centerY = 0.5
  if (raw) {
    const shape = raw.shape as unknown as { halfExtents?: { x: number; y: number }; borderRadius?: number; radius?: number; halfHeight?: number }
    if (shape.halfExtents) {
      // Rounded boxes: the rounding is outside the half extents.
      halfWidth = shape.halfExtents.x + (shape.borderRadius ?? 0)
      halfHeight = shape.halfExtents.y + (shape.borderRadius ?? 0)
    } else if (shape.radius !== undefined) {
      halfWidth = shape.radius
      halfHeight = (shape.halfHeight ?? 0) + shape.radius
    }
    const t = raw.translation()
    centerY = t.y - entity.getWorldPosition(_from).y
  }
  return { halfWidth, height: halfHeight * 2, bottom: centerY - halfHeight }
}

/**
 * A wall at the left (-1) or right (1) side, or 0: rays at knee and chest
 * height reach `reach` meters past the collider. Triggers and the entity
 * itself are ignored.
 */
export function sideProbe(game: Game, entity: Entity, reach = 0.08): -1 | 0 | 1 {
  const e = colliderExtent(entity)
  const at = entity.getWorldPosition(new Vector3())
  for (const side of [1, -1] as const) {
    let hits = 0
    for (const h of [0.3, 0.7]) {
      _from.set(at.x, at.y + e.bottom + e.height * h, 0)
      _dir.set(side, 0, 0)
      const hit = game.physics.raycast(_from, _dir, e.halfWidth + reach, { exclude: entity })
      if (hit && Math.abs(hit.normal.x) > 0.7) hits++
    }
    if (hits === 2) return side
  }
  return 0
}

/** The first solid thing straight below a point within `distance`, or null. */
export function touching(game: Game, entity: Entity, from: Vector3, distance: number): RaycastHit | null {
  _dir.set(0, -1, 0)
  return game.physics.raycast(_from.copy(from).setZ(0), _dir, distance, { exclude: entity })
}

/** An engine enemy (Patroller or Enemy behavior). */
export function isEnemy(entity: Entity): boolean {
  const b = entity.behaviors
  return b.includes('Patroller') || b.includes('Enemy')
}

/**
 * Whether enemies and this character pass through each other: true for a
 * side-view PlatformerCharacter whose "Enemies are solid" is off (touching
 * still hurts and landing on top still stomps; nobody stands on anybody).
 */
export function passesThroughEnemies(entity: Entity | null | undefined): boolean {
  if (!entity || entity.destroyed) return false
  const api = entity.get('PlatformerCharacter') as { passesThroughEnemies?: boolean } | null
  return api?.passesThroughEnemies === true
}
