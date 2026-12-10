/**
 * A ready-made inventory screen as a UI document (menus as data): the
 * inventory's spaces as a grid of tiles with pictures and counts (the first
 * one picked when it opens), the slots of what is worn beside them, the stats they add up to, and the keys. Every
 * part is an ordinary node the user moves, sizes and retypes by hand, and
 * Claude changes with `ui_screen`; the buttons equip, take off and use with
 * the `item` action.
 */
import { UI_DOC_FORMAT, UI_DOC_VERSION, type UiDoc, type UiNode } from '../ui-doc/format'
import { fieldLabel, rowPicture, rowTitle, splitItemRef, type DataTable, type InventoryKind } from './format'

/** The inventory whose spaces show and the one whose slots show (the same, or a bag and the gear that takes from it). */
export function screenParts(id: string, kinds: Readonly<Record<string, InventoryKind>>): { spaces: string | null; slots: string | null } {
  const inv = kinds[id]
  if (!inv) return { spaces: null, slots: null }
  const hasSpaces = (k: InventoryKind | undefined) => !!k && (k.spaces > 0 || !!k.grows)
  if (inv.slots.length) {
    const bag = inv.bag && hasSpaces(kinds[inv.bag]) ? inv.bag : hasSpaces(inv) ? id : null
    return { spaces: bag, slots: id }
  }
  const gear = Object.entries(kinds).find(([, k]) => k.slots.length && k.bag === id)?.[0] ?? null
  return { spaces: id, slots: gear }
}

/** Made-up contents for previews: what the inventories start with. */
function sampleOf(id: string | null, kinds: Readonly<Record<string, InventoryKind>>, tables: Readonly<Record<string, DataTable>>, which: 'spaces' | 'slots'): unknown[] {
  const inv = id ? kinds[id] : null
  if (!inv) return []
  const view = (ref: string, count: number) => {
    const { table, id: rowId } = splitItemRef(ref)
    const t = tables[table]
    const row = t?.rows.find((r) => r.id === rowId)
    return t && row ? { ...row, empty: false, item: ref, label: rowTitle(t, row), picture: rowPicture(t, row), count, countText: count > 1 ? String(count) : '' } : null
  }
  if (which === 'slots') {
    return inv.slots.map((s) => {
      const start = inv.start.find((x) => x.slot === s.id)
      const v = start ? view(start.item, 1) : null
      return { ...(v ?? { empty: true, item: '', label: 'empty', picture: '', count: 0, countText: '' }), index: s.id, slot: s.id, slotName: s.name }
    })
  }
  const out: unknown[] = []
  for (const s of inv.start) if (!s.slot) out.push({ ...view(s.item, s.count ?? 1), index: out.length })
  const size = Math.min(40, Math.max(inv.spaces, inv.grows ? 10 : 0))
  while (out.length < size) out.push({ index: out.length, empty: true, item: '', label: '', picture: '', count: 0, countText: '' })
  return out
}

export function inventoryScreen(id: string, kinds: Readonly<Record<string, InventoryKind>>, tables: Readonly<Record<string, DataTable>>): UiDoc {
  const inv = kinds[id]
  const { spaces, slots } = screenParts(id, kinds)
  const gear = slots ? kinds[slots] : null
  const bag = spaces ? kinds[spaces] : null
  const name = inv?.name || 'Inventory'
  const columns = Math.max(4, Math.min(8, Math.ceil(Math.sqrt(Math.max(bag?.spaces ?? 0, 16)))))
  const children: UiNode[] = []
  if (spaces && bag) {
    children.push({
      id: 'carried',
      type: 'column',
      gap: 0.35,
      align: 'start',
      children: [
        ...(spaces !== id ? [{ id: 'carried-title', type: 'text' as const, role: 'subtitle' as const, text: bag.name }] : []),
        {
          id: 'spaces',
          type: 'list',
          items: `inventories.${spaces}.spaces`,
          columns,
          gap: 0.25,
          empty: 'Nothing here yet.',
          template: { id: 'space', type: 'button', width: '3.2em', height: '3.2em', icon: '{item.picture}', text: '{item.countText}', action: { do: 'item', act: slots ? 'equip' : 'use', inventory: spaces, at: '{index}' } },
        },
      ],
    })
  }
  if (slots && gear) {
    children.push({
      id: 'worn',
      type: 'column',
      gap: 0.35,
      align: 'stretch',
      width: '17em',
      children: [
        ...(slots !== id ? [{ id: 'worn-title', type: 'text' as const, role: 'subtitle' as const, text: gear.name }] : []),
        {
          id: 'slots',
          type: 'list',
          items: `inventories.${slots}.slots`,
          gap: 0.3,
          template: { id: 'slot', type: 'button', icon: '{item.picture}', text: '{item.slotName}: {item.label}', action: { do: 'item', act: 'unequip', inventory: slots, at: '{item.slot}' } },
        },
        ...(gear.stats.length
          ? [{ id: 'stats', type: 'text' as const, role: 'line' as const, text: gear.stats.map((s) => `${statLabel(s.field, tables)} {inventories.${slots}.stats.${s.field}}`).join('\n') }]
          : []),
      ],
    })
  }
  const doc: UiDoc = {
    format: UI_DOC_FORMAT,
    version: UI_DOC_VERSION,
    name,
    layer: 'screen',
    look: 'game',
    pauses: true,
    backdrop: '#0b0814',
    back: { do: 'close' },
    nodes: [
      {
        id: 'inventory',
        type: 'panel',
        frame: 'card',
        place: { at: 'center', x: 0, y: 0, size: 1 },
        gap: 0.7,
        children: [
          { id: 'title', type: 'text', role: 'title', text: name },
          { id: 'parts', type: 'row', gap: 1.4, align: 'start', children },
          {
            id: 'hints',
            type: 'row',
            gap: 1,
            children: [
              { id: 'hint-pick', type: 'keys', key: 'pick', text: slots ? (spaces ? 'Put on or take off' : 'Take off') : 'Use' },
              { id: 'hint-back', type: 'keys', key: 'back', text: 'Close' },
            ],
          },
        ],
      },
    ],
    sample: {
      ...(spaces ? { [`inventories.${spaces}.spaces`]: sampleOf(spaces, kinds, tables, 'spaces') } : {}),
      ...(slots ? { [`inventories.${slots}.slots`]: sampleOf(slots, kinds, tables, 'slots') } : {}),
      ...(slots && gear ? Object.fromEntries(gear.stats.map((s) => [`inventories.${slots}.stats.${s.field}`, 0])) : {}),
    },
  }
  return doc
}

function statLabel(key: string, tables: Readonly<Record<string, DataTable>>): string {
  for (const t of Object.values(tables)) {
    const f = t.fields.find((x) => x.key === key)
    if (f) return fieldLabel(f)
  }
  return key
}
