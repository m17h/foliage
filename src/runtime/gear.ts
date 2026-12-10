/**
 * Gear on characters in a running game (design: docs/design/2026-12-10-gear.md).
 * Game data's inventories say what an owner has in slots that show
 * (`GameDataHost.dress`); this turns items into what a character draws:
 * a layered character's sprite gets the item's look (its row's `worn`, else
 * its picture, recolored by `wornColors`), a 3D model gets its `wornModel`
 * on a bone.
 */
import { colorSwaps } from '@shared/gear/look'
import type { Entity } from './api'
import { gameDataOf } from './data'
import type { WornSpec } from './render/sprites/rig'
import type { SpriteImpl } from './sprite'

/** The `shows` of a slot with this id in any inventory kind ('' when none shows). */
export function slotHint(game: object, slot: string): string {
  const data = gameDataOf(game)
  if (!data) return ''
  for (const kind of data.kinds.values()) {
    const s = kind.slots.find((x) => x.id === slot && x.shows?.trim())
    if (s) return s.shows!.trim()
  }
  return ''
}

/** How an item of the game's data is worn: its look and colors (null when there is no such item). */
export function wornSpecFor(game: object, item: string, slot: string): WornSpec | null {
  const data = gameDataOf(game)
  if (!data) return null
  const row = data.item(item)
  if (!row) return null
  const table = data.tableOf(row)
  const worn = typeof row.worn === 'string' ? row.worn.trim() : ''
  const look = worn || data.pictureOf(row)
  const colors = colorSwaps(row.wornColors)
  const hint = slotHint(game, slot)
  return { item: table ? `${table}/${row.id}` : row.id, look, ...(colors.length ? { colors } : {}), ...(hint ? { hint } : {}) }
}

/** Model gear: what a 3D character's model wears (slot -> its worn model, the item and the slot's `shows`). */
export interface ModelWorn {
  item: string
  model: string
  hint: string
}

/** Dresses an owner's object in what its inventories have in slots that show. */
export function dressEntity(game: object, entity: Entity, worn: Record<string, { item: string; hint: string }>): void {
  const sprite = entity.sprite as SpriteImpl | null
  if (sprite && typeof (sprite as Partial<SpriteImpl>).dressFromInventories === 'function') sprite.dressFromInventories(worn)
  const model = (entity.model as unknown as { view?: { setGear?(gear: Record<string, ModelWorn>): void } } | null)?.view
  if (model?.setGear) {
    const data = gameDataOf(game)
    const out: Record<string, ModelWorn> = {}
    for (const [slot, w] of Object.entries(worn)) {
      const row = data?.item(w.item)
      const file = row && typeof row.wornModel === 'string' ? row.wornModel.trim() : ''
      if (file) out[slot] = { item: w.item, model: file, hint: w.hint }
    }
    model.setGear(out)
  }
}

/** A table changed (a row's look or colors): every worn thing looks itself up again. */
export function refreshWorn(entities: Iterable<Entity>): void {
  for (const entity of entities) {
    const sprite = entity.sprite as SpriteImpl | null
    if (sprite && typeof (sprite as Partial<SpriteImpl>).refreshGear === 'function' && Object.keys(sprite.worn).length) sprite.refreshGear()
  }
}
