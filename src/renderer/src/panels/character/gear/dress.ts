/**
 * A character dressed in items of the project's game data, outside React
 * (Claude's view_character with `gear`): looks loaded, gear parts added,
 * what they hide. The Gear view does the same with hooks (GearView.tsx).
 */
import type { InventoryKind } from '@shared/game-data/format'
import type { RigImageLookup } from '@shared/rig/compose'
import type { RigDoc, RigSource } from '@shared/rig/format'
import { loadLook, type GearLook } from '@shared/gear/look'
import { hideImages, wearGear, type Dressed, type WornItem } from '@shared/gear/wear'
import type { SlotInfo } from '@shared/gear/describe'
import { inventoryEntries, tablesById } from '@/game-data/store'
import { rigLoadIO } from '@/store/rig'
import { gearItem, gearSlots, lookPath } from './model'

/** The project's inventory slots (for descriptions). */
export function projectSlots(doc: Pick<RigDoc, 'gear'>): SlotInfo[] {
  const inventories = inventoryEntries().map((e) => ({ id: e.id, doc: e.doc as InventoryKind | null }))
  return gearSlots(inventories, doc).map((s) => ({ id: s.id, name: s.name, hint: s.hint }))
}

export interface DressedForView {
  dressed: Dressed
  lookup: RigImageLookup
  overrides: { images: ReturnType<typeof hideImages> } | undefined
  /** Problems that stop an item from showing at all (unknown items, unreadable looks). */
  errors: string[]
}

/** Dresses `doc` in slot -> item ("table/id") of the project's game data. */
export async function dressCharacter(doc: RigDoc, lookup: RigImageLookup, gear: Record<string, string>): Promise<DressedForView> {
  const tables = tablesById()
  const slots = projectSlots(doc)
  const io = rigLoadIO()
  const errors: string[] = []
  const worn: WornItem[] = []
  for (const [slot, ref] of Object.entries(gear)) {
    const item = gearItem(tables, ref)
    if (!item) {
      errors.push(`${slot}: there is no item "${ref}" in the game data (use "table/id")`)
      continue
    }
    let look: GearLook | null = null
    const path = lookPath(item)
    if (path && io) {
      try {
        look = await loadLook(path, io, item.colors)
      } catch (error) {
        errors.push(`${slot}: the look "${path}" of ${ref} could not be read (${error instanceof Error ? error.message : String(error)})`)
      }
    } else if (!path) errors.push(`${slot}: ${ref} has no worn look and no picture to draw`)
    const hint = slots.find((s) => s.id === slot)?.hint || slot
    worn.push({ slot, item: item.ref, look, hint })
  }
  const dressed = wearGear(doc, worn, lookup)
  const combined: RigImageLookup = (source: RigSource) => (typeof source === 'string' ? dressed.images.get(source) : undefined) ?? lookup(source)
  return { dressed, lookup: combined, overrides: dressed.hidden.length ? { images: hideImages(doc, dressed.hidden, lookup) } : undefined, errors }
}
