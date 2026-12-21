/**
 * The Gear view's data (pure): which slots a character can wear things in
 * (the project's inventory slots, and any the character has itself), what
 * each slot takes, items' looks, and the document changes the view makes
 * (where a slot sits, an item's fit). Design: docs/design/2026-12-10-gear.md.
 */
import { pictureField, rowTitle, slotTakes, splitItemRef, type DataTable, type InventoryKind } from '@shared/game-data/format'
import { emptyFit, type GearFit, type GearMount, type RigGear } from '@shared/gear/format'
import { colorSwaps, type ColorSwap } from '@shared/gear/look'
import type { RigDoc, RigView } from '@shared/rig/format'

export interface GearSlot {
  id: string
  name: string
  /** The inventory slot's `shows` ('' : not shown on characters). */
  hint: string
  /** Inventory kinds it is a slot of ("equipment"). */
  kinds: string[]
  takes?: { tables?: string[]; field?: string; is?: string[] }
}

/** Slots of the project's inventories (showing ones first), then slots only the character has. */
export function gearSlots(inventories: readonly { id: string; doc: InventoryKind | null }[], doc: Pick<RigDoc, 'gear'>): GearSlot[] {
  const out = new Map<string, GearSlot>()
  for (const inv of inventories) {
    for (const s of inv.doc?.slots ?? []) {
      const had = out.get(s.id)
      if (had) {
        had.kinds.push(inv.id)
        if (!had.hint && s.shows?.trim()) had.hint = s.shows.trim()
        continue
      }
      out.set(s.id, { id: s.id, name: s.name || s.id, hint: s.shows?.trim() ?? '', kinds: [inv.id], ...(s.takes ? { takes: s.takes } : {}) })
    }
  }
  for (const id of Object.keys(doc.gear ?? {})) if (!out.has(id)) out.set(id, { id, name: id, hint: id, kinds: [] })
  const list = [...out.values()]
  return [...list.filter((s) => s.hint), ...list.filter((s) => !s.hint)]
}

export interface GearItem {
  /** "table/id". */
  ref: string
  table: string
  id: string
  name: string
  picture: string
  /** Its worn look ('' : none, its picture is used). */
  worn: string
  colors: ColorSwap[]
}

/** An item of game data with what the Gear view needs; null when it is gone. */
export function gearItem(tables: Readonly<Record<string, DataTable>>, ref: string): GearItem | null {
  const { table, id } = splitItemRef(ref)
  const t = tables[table]
  const row = t?.rows.find((r) => r.id === id)
  if (!t || !row) return null
  const pic = pictureField(t)
  const picture = pic && typeof row[pic.key] === 'string' ? (row[pic.key] as string) : ''
  return { ref: `${table}/${id}`, table, id, name: rowTitle(t, row), picture, worn: typeof row.worn === 'string' ? row.worn : '', colors: colorSwaps(row.wornColors) }
}

/** What a slot takes, as items (tables in order, rows in order). */
export function slotItems(slot: GearSlot, tables: Readonly<Record<string, DataTable>>): GearItem[] {
  const ids = slot.takes?.tables?.length ? slot.takes.tables : Object.keys(tables)
  const out: GearItem[] = []
  for (const tableId of ids) {
    const t = tables[tableId]
    if (!t) continue
    for (const row of t.rows) {
      if (!slotTakes({ id: slot.id, name: slot.name, ...(slot.takes ? { takes: slot.takes } : {}) }, tableId, row)) continue
      const item = gearItem(tables, `${tableId}/${row.id}`)
      if (item) out.push(item)
    }
  }
  return out
}

/** The look drawn for an item: its worn look, else its picture. */
export const lookPath = (item: GearItem): string => item.worn || item.picture

// --- changes to the character -----------------------------------------------------------------

/** The document with a slot's place changed (a guess becomes the character's own on the first change). */
export function withMount(doc: RigDoc, slot: string, base: GearMount, patch: Partial<GearMount>): RigDoc {
  const mount: GearMount = { ...base, ...(doc.gear?.[slot] ?? {}), ...patch }
  for (const k of Object.keys(mount) as (keyof GearMount)[]) if (mount[k] === undefined) delete mount[k]
  if (mount.hides && !mount.hides.length) delete mount.hides
  return { ...doc, gear: { ...(doc.gear ?? {}), [slot]: mount } }
}

/** The document with a slot's place in one facing changed. */
export function withViewPlace(doc: RigDoc, slot: string, base: GearMount, view: RigView, patch: Partial<NonNullable<GearMount['views']>[RigView]>): RigDoc {
  const mount: GearMount = { ...base, ...(doc.gear?.[slot] ?? {}) }
  const v = { ...(mount.views?.[view] ?? {}), ...patch }
  for (const k of Object.keys(v) as (keyof typeof v)[]) if (v[k] === undefined) delete v[k]
  const views = { ...(mount.views ?? {}), [view]: v }
  if (!Object.keys(v).length) delete views[view]
  return withMount(doc, slot, base, { views: Object.keys(views).length ? views : undefined })
}

/** The document with an item's fit changed (for every facing, or one facing). */
export function withFit(doc: RigDoc, slot: string, base: GearMount, item: string, view: RigView | null, patch: { x?: number; y?: number; rot?: number; behind?: boolean | undefined }): RigDoc {
  const mount: GearMount = { ...base, ...(doc.gear?.[slot] ?? {}) }
  const fit: GearFit = { ...(mount.fits?.[item] ?? {}) }
  if (view) {
    const v = { ...(fit.views?.[view] ?? {}), ...patch }
    for (const k of Object.keys(v) as (keyof typeof v)[]) if (v[k] === undefined || v[k] === 0) delete v[k]
    const views = { ...(fit.views ?? {}), [view]: v }
    if (!Object.keys(v).length) delete views[view]
    fit.views = Object.keys(views).length ? views : undefined
  } else {
    Object.assign(fit, patch)
  }
  for (const k of ['x', 'y', 'rot'] as const) if (!fit[k]) delete fit[k]
  if (fit.behind === undefined) delete fit.behind
  if (!fit.views) delete fit.views
  const fits = { ...(mount.fits ?? {}) }
  if (emptyFit(fit)) delete fits[item]
  else fits[item] = fit
  return withMount(doc, slot, base, { fits: Object.keys(fits).length ? fits : undefined })
}

/** An item's nudges as the fields show them (for every facing, or one facing's own). */
export function fitValues(gear: RigGear | undefined, slot: string, item: string, view: RigView | null): { x: number; y: number; rot: number; behind?: boolean } {
  const fit = gear?.[slot]?.fits?.[item]
  const src = view ? fit?.views?.[view] : fit
  return { x: src?.x ?? 0, y: src?.y ?? 0, rot: src?.rot ?? 0, ...(src?.behind !== undefined ? { behind: src.behind } : {}) }
}

/** What the AI is told about a slot and what it wears ("Ask AI about this" tags it). */
export function gearFacts(path: string, slot: GearSlot, item: GearItem | null, views: (RigView | null)[]): Record<string, unknown> {
  const facings = views.filter(Boolean)
  return {
    is: 'gear on a layered character', name: item?.name ?? slot.name, character: path, slot: { id: slot.id, name: slot.name },
    ...(item ? { item: item.ref } : {}), ...(facings.length ? { facings } : {}),
    lookAtIt: `view_character with gear: { "${slot.id}": "${item?.ref ?? '…'}" }, in every facing and animation`,
  }
}
