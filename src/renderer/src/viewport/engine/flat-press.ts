/**
 * What a left-button press starts in the flat 2D view. Kept apart from the
 * engine so the decision can be tested without a renderer.
 *
 * Tile maps and terrains are the ground the level stands on: a press on
 * their body selects them (click) or starts a box selection (drag), never
 * moves them, so a drag over a level cannot carry it away from the coins and
 * enemies on it. Moving them takes the gizmo (or the inspector).
 */
import type { Entity } from '@shared/scene'

export type FlatPressKind = 'pan' | 'pending' | 'pending-body' | 'tiles' | 'world' | 'gizmo'

export interface FlatPressInput {
  space: boolean
  alt: boolean
  /** Each tries to take the press and says whether it did, in this order. */
  tilePainter(): boolean
  placeBrush(): boolean
  gizmo(): boolean
  /** The entity under the pointer, if any. */
  pick(): Pick<Entity, 'id' | 'components'> | null
}

/** True for objects that are the ground of a level (tile maps, terrains): never moved by dragging their body. */
export function isGroundObject(entity: Pick<Entity, 'components'>): boolean {
  return !!(entity.components.tilemap || entity.components.terrain)
}

export function flatPressKind(input: FlatPressInput): { kind: FlatPressKind; hitId: string | null } {
  if (input.space) return { kind: 'pan', hitId: null }
  // Alt: box-select even when the press lands on an object (big backgrounds would always be dragged).
  if (input.alt) return { kind: 'pending', hitId: null }
  // The tile painter paints terrains on the selected tilemap (only with a tile tool on).
  if (input.tilePainter()) return { kind: 'tiles', hitId: null }
  // The place brush paints 2D kit items and other objects on the plane.
  if (input.placeBrush()) return { kind: 'world', hitId: null }
  if (input.gizmo()) return { kind: 'gizmo', hitId: null }
  const hit = input.pick()
  if (!hit) return { kind: 'pending', hitId: null }
  // The ground: a click selects it, a drag draws a box.
  if (isGroundObject(hit)) return { kind: 'pending', hitId: hit.id }
  return { kind: 'pending-body', hitId: hit.id }
}
