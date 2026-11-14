/**
 * Dropping images and sprite sheets from the Assets panel into the world
 * (pure helpers, unit tested): which files count, how the new entity is
 * named, and where it lands.
 *
 *   flat 2D view  on the XY plane (z = 0) under the cursor; with grid
 *                 snapping on, its edges land on grid lines like a drag would
 *   3D view       on the surface under the cursor (or the ground plane), with
 *                 the bottom of the sprite resting on that point
 */
import { isImagePath, isSpriteSheetPath, SPRITE_FILE_SUFFIX } from '@shared/sprite'
import { isRigPath, RIG_FILE_SUFFIX } from '@shared/rig/format'
import { gridDelta } from './snap2d'

export function isSpriteAssetPath(path: string): boolean {
  return isImagePath(path) || isSpriteSheetPath(path) || isRigPath(path)
}

/** "art/Hero Idle.sprite.json" -> "Hero Idle"; "tiles/grass_01.png" -> "grass_01". */
export function spriteNameFromPath(path: string): string {
  const file = path.replace(/\\/g, '/').split('/').pop() ?? path
  const lower = file.toLowerCase()
  let base = lower.endsWith(SPRITE_FILE_SUFFIX) ? file.slice(0, -SPRITE_FILE_SUFFIX.length) : lower.endsWith(RIG_FILE_SUFFIX) ? file.slice(0, -RIG_FILE_SUFFIX.length) : file.replace(/\.[^.]+$/, '')
  base = base.trim()
  return base || 'Sprite'
}

/** Quad placement relative to the entity origin (see `quadLayout` in the sprite module). */
export interface DropLayout {
  width: number
  height: number
  centerX: number
  centerY: number
}

/**
 * Position of a sprite dropped in the flat view at world (x, y). With a grid
 * cell, the sprite's edges snap to grid lines (or its position, for a
 * sprite without size).
 */
export function flatDropPosition(x: number, y: number, layout: DropLayout | null, cell: number): [number, number, number] {
  if (!(cell > 0)) return [x, y, 0]
  const cx = layout?.centerX ?? 0
  const cy = layout?.centerY ?? 0
  const hw = (layout?.width ?? 0) / 2
  const hh = (layout?.height ?? 0) / 2
  const dx = hw > 0 ? gridDelta([x + cx - hw, x + cx + hw], cell) : gridDelta([x], cell)
  const dy = hh > 0 ? gridDelta([y + cy - hh, y + cy + hh], cell) : gridDelta([y], cell)
  return [x + dx, y + dy, 0]
}

/** Position of a sprite dropped in the 3D view on a point: its bottom edge rests on the point. */
export function surfaceDropPosition(point: { x: number; y: number; z: number }, layout: DropLayout | null): [number, number, number] {
  const bottom = layout ? layout.centerY - layout.height / 2 : 0
  return [point.x, point.y - bottom, point.z]
}
