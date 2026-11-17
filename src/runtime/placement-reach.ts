/**
 * "Unreachable pickups" for the placement lint, from the level generator's
 * reachability check (shared/tilemap/reach.ts): the hero's real jump and run
 * numbers, from where the scene file puts it, over the side-view map it
 * stands in. Tiles only (moving platforms and springs are not counted), so
 * it answers only when the scene is a side-view map with a platformer hero.
 */
import { analyzeReach, DEFAULT_MOVER, sideGridOf, standBelow, type ReachMover } from '@shared/tilemap/reach'
import type { ReachabilityHook } from './placement'

const MOVER_KEYS = Object.keys(DEFAULT_MOVER).filter((k) => k !== 'width' && k !== 'height') as (keyof ReachMover)[]

export const tileReachability: ReachabilityHook = ({ world, player, pickups }) => {
  if (!player) return null
  for (const entity of world.tilemapEntities) {
    const tilemap = entity.tilemap
    const loaded = tilemap?.loaded
    if (!tilemap || !loaded || !entity.active || loaded.doc.view !== 'side' || tilemap.component.collider === false) continue
    const cell = tilemap.cellAt(player.at.x, player.at.y)
    if (!loaded.data.inside(cell.x, cell.y)) continue
    const mover: ReachMover = { ...DEFAULT_MOVER }
    for (const key of MOVER_KEYS) {
      const value = player.params[key]
      if (typeof value === 'number' && Number.isFinite(value)) mover[key] = value
    }
    const grid = sideGridOf(loaded.doc, loaded.data)
    const start = standBelow(grid, cell.x, cell.y, mover)
    if (!start) return null
    const reach = analyzeReach(grid, start, mover)
    if (!reach.start) return null
    const out: string[] = []
    for (const p of pickups) {
      const c = tilemap.cellAt(p.at.x, p.at.y)
      if (loaded.data.inside(c.x, c.y) && !reach.canTouch(c.x, c.y)) out.push(p.id)
    }
    return out
  }
  return null
}
