import { describe, expect, it } from 'vitest'
import { checkProjectFile } from '../file-check'
import {
  dataIdOf,
  emptyTable,
  fullRow,
  idFromName,
  keyFromLabel,
  oneOf,
  parseDataTable,
  parseInventory,
  rowTitle,
  serializeDataTable,
  serializeInventory,
  singular,
  slotTakes,
  type DataTable,
} from './format'
import { addField, addRow, changeFieldType, duplicateRows, moveRows, relinkRows, removeField, renameOption, renameRow, searchRows, setCell, updateField } from './ops'
import { INVENTORY_PRESETS, TABLE_PRESETS } from './presets'

const weapons = (): DataTable => TABLE_PRESETS.find((p) => p.id === 'weapons')!.make()

describe('game data files', () => {
  it('reads what it writes, one row per line', () => {
    const t = weapons()
    const text = serializeDataTable(t)
    expect(text).toContain('\n    { "id": "iron-sword", "name": "Iron sword",')
    const back = parseDataTable(text)
    expect(back.ok && back.warnings).toEqual([])
    expect(back.ok && back.table).toEqual(t)
  })

  it('every starting table and inventory reads back without a warning', () => {
    const tables: Record<string, DataTable> = {}
    for (const p of TABLE_PRESETS) {
      const t = p.make(tables)
      const r = parseDataTable(serializeDataTable(t))
      expect(r.ok ? r.warnings : r.error, p.id).toEqual([])
      tables[p.id] = t
    }
    for (const p of INVENTORY_PRESETS) {
      const r = parseInventory(serializeInventory(p.make(tables)))
      expect(r.ok ? r.warnings : r.error, p.id).toEqual([])
    }
  })

  it('fixes values that do not fit and says so', () => {
    const r = parseDataTable(JSON.stringify({ format: 'foliage.data', version: 1, name: 'T', fields: [{ key: 'hp', type: 'number', min: 0, max: 10, whole: true }, { key: 'kind', type: 'choice', options: ['a', 'b'] }], rows: [{ id: 'x', hp: '12', kind: 'B', extra: 1 }] }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.table.rows[0]).toEqual({ id: 'x', hp: 10, kind: 'b' })
    expect(r.warnings.join('\n')).toMatch(/hp: "12" doesn't fit \(a whole number from 0 to 10\)/)
    expect(r.warnings.join('\n')).toMatch(/there is no field "extra"/)
  })

  it('refuses what it cannot use, saying what is allowed', () => {
    expect(parseDataTable('{').ok).toBe(false)
    const dup = parseDataTable(JSON.stringify({ fields: [], rows: [{ id: 'a' }, { id: 'A' }] }))
    expect(!dup.ok && dup.error).toMatch(/used twice/)
    const key = parseDataTable(JSON.stringify({ fields: [{ key: 'max hp', type: 'number' }] }))
    expect(!key.ok && key.error).toMatch(/plain word/)
    const newer = parseDataTable(JSON.stringify({ format: 'foliage.data', version: 9, fields: [] }))
    expect(!newer.ok && newer.error).toMatch(/newer Foliage/)
    const link = parseDataTable(JSON.stringify({ fields: [{ key: 'next', type: 'link' }] }))
    expect(!link.ok && link.error).toMatch(/needs "table"/)
  })

  it('the file check knows tables and inventories', () => {
    expect(checkProjectFile('data/weapons.data.json', serializeDataTable(weapons()))).toBeNull()
    expect(checkProjectFile('data/weapons.data.json', '{"fields": 3}')).toMatch(/is not a valid table/)
    expect(checkProjectFile('data/bag.inventory.json', '{"slots": [{"name": "x"}]}')).toMatch(/is not a valid inventory/)
    expect(checkProjectFile('data/w.data.json', JSON.stringify({ fields: [{ key: 'a', type: 'number' }], rows: [{ id: 'r', a: 'x' }] }))).toMatch(/read with changes/)
  })

  it('missing values read as the field default', () => {
    const t = weapons()
    const row = { id: 'stick' }
    expect(fullRow(t, row)).toMatchObject({ id: 'stick', name: '', attack: 0, speed: 1, kind: 'sword' })
  })

  it('names, ids and keys', () => {
    expect(idFromName('Iron Sword!', ['iron-sword'])).toBe('iron-sword-2')
    expect(keyFromLabel('Max HP')).toBe('maxHp')
    expect(keyFromLabel('2nd form')).toBe('f2ndForm')
    expect(keyFromLabel('ID')).toBe('id2')
    expect(keyFromLabel('Attack', ['attack'])).toBe('attack2')
    expect(singular('Enemies')).toBe('enemy')
    expect(singular('Classes')).toBe('class')
    expect(singular('Armor')).toBe('armor')
    expect(oneOf({ name: 'Weapons' })).toBe('weapon')
    expect(dataIdOf('data/weapons.data.json')).toBe('weapons')
    expect(dataIdOf('data\\bag.inventory.json')).toBe('bag')
  })
})

describe('changing tables', () => {
  it('adds, renames, retypes and removes fields, carrying the values', () => {
    let t = weapons()
    const added = addField(t, { label: 'Weight', type: 'number', unit: 'kg' })
    t = added.table
    expect(added.key).toBe('weight')
    t = setCell(t, 'iron-sword', 'weight', 3.5)
    t = updateField(t, 'weight', { key: 'mass', label: 'Mass' })
    expect(t.rows.find((r) => r.id === 'iron-sword')!.mass).toBe(3.5)
    expect(t.rows.find((r) => r.id === 'iron-sword')!.weight).toBeUndefined()
    t = changeFieldType(t, 'mass', 'text')
    expect(t.rows.find((r) => r.id === 'iron-sword')!.mass).toBe('3.5')
    t = changeFieldType(t, 'mass', 'number')
    expect(t.rows.find((r) => r.id === 'iron-sword')!.mass).toBe(3.5)
    t = changeFieldType(t, 'name', 'choice')
    expect(t.fields.find((f) => f.key === 'name')).toMatchObject({ type: 'choice', options: ['Wooden sword', 'Iron sword'] })
    t = removeField(t, 'mass')
    expect(t.rows.every((r) => !('mass' in r))).toBe(true)
  })

  it('renames a choice option in every row', () => {
    let t = weapons()
    t = renameOption(t, 'kind', 'sword', 'blade')
    expect(t.rows.map((r) => r.kind)).toEqual(['blade', 'blade'])
    expect(t.fields.find((f) => f.key === 'kind')).toMatchObject({ options: ['blade', 'axe', 'bow', 'staff'] })
  })

  it('adds and duplicates rows with good names and ids', () => {
    let t = weapons()
    const a = addRow(t, {}, undefined, 'weapon')
    t = a.table
    expect(rowTitle(t, t.rows.at(-1)!)).toBe('New weapon')
    const b = addRow(t, { name: 'Bow' })
    expect(b.id).toBe('bow')
    const d = duplicateRows(b.table, ['iron-sword'])
    expect(d.ids).toEqual(['iron-sword-2'])
    const rows = d.table.rows
    expect(rows[rows.findIndex((r) => r.id === 'iron-sword') + 1]).toMatchObject({ id: 'iron-sword-2', name: 'Iron sword 2', attack: 5 })
    const again = duplicateRows(d.table, ['iron-sword-2'])
    expect(again.table.rows.find((r) => r.id === 'iron-sword-3')).toMatchObject({ name: 'Iron sword 3' })
  })

  it('moves rows, searches, renames ids and follows links', () => {
    let t = weapons()
    t = addField(t, { label: 'Upgrades to', type: 'link', table: 'weapons' }).table
    t = setCell(t, 'wooden-sword', 'upgradesTo', 'iron-sword')
    t = moveRows(t, ['iron-sword'], 0)
    expect(t.rows.map((r) => r.id)).toEqual(['iron-sword', 'wooden-sword'])
    expect(searchRows(t, 'wood').map((r) => r.id)).toEqual(['wooden-sword'])
    const renamed = renameRow(t, 'iron-sword', 'steel-sword', 'weapons')!
    expect(renamed.rows.find((r) => r.id === 'wooden-sword')!.upgradesTo).toBe('steel-sword')
    expect(renameRow(t, 'iron-sword', 'wooden-sword')).toBeNull()
    const other = relinkRows(emptyTable('Other'), 'weapons', 'a', 'b')
    expect(other.rows).toEqual([])
  })
})

describe('inventories', () => {
  it('slots take what fits', () => {
    const tables = { armor: TABLE_PRESETS.find((p) => p.id === 'armor')!.make(), weapons: weapons() }
    const eq = INVENTORY_PRESETS.find((p) => p.id === 'equipment')!.make(tables)
    const head = eq.slots.find((s) => s.id === 'head')!
    expect(slotTakes(head, 'armor', { part: 'head' })).toBe(true)
    expect(slotTakes(head, 'armor', { part: 'body' })).toBe(false)
    expect(slotTakes(head, 'weapons', { part: 'head' })).toBe(false)
    expect(eq.stats.map((s) => s.field)).toEqual(['attack', 'defense'])
    const r = parseInventory(serializeInventory(eq))
    expect(r.ok && r.inventory).toEqual(eq)
  })

  it('a start item naming a missing slot goes into a space, with a warning', () => {
    const r = parseInventory(JSON.stringify({ spaces: 4, start: [{ item: 'items/potion', count: 3, slot: 'nope' }] }))
    expect(r.ok && r.inventory.start).toEqual([{ item: 'items/potion', count: 3 }])
    expect(r.ok && r.warnings.join()).toMatch(/no slot "nope"/)
  })
})
