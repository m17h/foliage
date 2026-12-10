/**
 * What the Data screen does, each as one undo step with a label that says
 * what changed in plain words ("Iron sword: Attack 5 → 7"); Claude reads the
 * same labels with its next message (store/hand-edits.ts).
 */
import {
  fieldLabel,
  idFromName,
  keyFromLabel,
  oneOf,
  rowTitle,
  tablePath,
  titleField,
  type DataField,
  type DataTable,
  type FieldInput,
  type InventoryKind,
} from '@shared/game-data/format'
import { addField, addRow, changeFieldType, duplicateRows, moveField, moveRows, removeField, removeRows, renameOption, renameRow, setCell, updateField } from '@shared/game-data/ops'
import { BLANK_TABLE, type InventoryPreset, type TablePreset } from '@shared/game-data/presets'
import {
  addInventory,
  addTable,
  beginDataGesture,
  changeInventory,
  changeTable,
  commitData,
  dataGestureBase,
  endDataGesture,
  getTable,
  relinkChanges,
  tablesById,
  updateDataGesture,
  type DataDoc,
} from './store'
import { useDataUi } from './ui-store'

/** A value in a label: short. */
export function valueWords(v: unknown): string {
  if (typeof v === 'boolean') return v ? 'yes' : 'no'
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000)
  if (Array.isArray(v)) return v.length === 1 ? '1 item' : `${v.length} items`
  if (typeof v === 'string') {
    const s = v.includes('/') ? v.slice(v.lastIndexOf('/') + 1) : v
    return s ? `“${s.length > 24 ? `${s.slice(0, 23)}…` : s}”` : 'empty'
  }
  return 'empty'
}

function cellLabel(table: DataTable, id: string, key: string, value: unknown): string {
  const row = table.rows.find((r) => r.id === id)
  const field = table.fields.find((f) => f.key === key)
  const name = row ? rowTitle(table, row) : id
  return `${name}: ${field ? fieldLabel(field) : key} ${valueWords(row?.[key])} → ${valueWords(value)}`
}

/**
 * Rows made on the Data screen since it opened that still have the id they were made with: naming one
 * ("New weapon" → "Fire sword") gives it the id code would expect (`fire-sword`), in the same step.
 */
const freshRows = new Set<string>()

export function setValue(tableId: string, id: string, key: string, value: unknown): void {
  const table = getTable(tableId)
  if (!table) return
  const label = cellLabel(table, id, key, value)
  const next = setCell(table, id, key, value)
  if (next === table) return
  const title = titleField(table)
  if (freshRows.has(`${tableId}/${id}`) && title?.key === key && typeof value === 'string' && value.trim()) {
    const newId = idFromName(value, table.rows.filter((r) => r.id !== id).map((r) => r.id), oneOf(table))
    const renamed = newId !== id ? renameRow(next, id, newId, tableId) : null
    if (renamed) {
      freshRows.delete(`${tableId}/${id}`)
      freshRows.add(`${tableId}/${newId}`)
      commitData(label, [{ path: tablePath(tableId), doc: renamed }, ...relinkChanges(tableId, id, newId)])
      useDataUi.getState().selectRow(tablePath(tableId), newId)
      return
    }
  }
  commitData(label, [{ path: tablePath(tableId), doc: next }])
}

/** A number dragged: live while it moves, one step when it ends. */
export const valueGesture = {
  begin(tableId: string, id: string, key: string): void {
    const table = getTable(tableId)
    if (table) beginDataGesture(tablePath(tableId), cellLabel(table, id, key, table.rows.find((r) => r.id === id)?.[key]))
  },
  update(id: string, key: string, value: unknown): void {
    updateDataGesture((base) => setCell(base as DataTable, id, key, value))
  },
  end(tableId: string, id: string, key: string): void {
    // The label says where it began and where it ended.
    const base = dataGestureBase() as DataTable | null
    const now = getTable(tableId)?.rows.find((r) => r.id === id)?.[key]
    endDataGesture(base ? cellLabel(base, id, key, now) : undefined)
  },
}

export function addRowTo(tableId: string, index?: number, values: Record<string, unknown> = {}): string {
  const table = getTable(tableId)
  if (!table) return ''
  const one = oneOf(table)
  const made = addRow(table, values, index, one)
  if (!made.id) return ''
  commitData(`Add ${one} to ${table.name}`, [{ path: tablePath(tableId), doc: made.table }])
  freshRows.add(`${tableId}/${made.id}`)
  useDataUi.getState().selectRow(tablePath(tableId), made.id)
  return made.id
}

export function duplicateRowsIn(tableId: string, ids: readonly string[]): string[] {
  const table = getTable(tableId)
  if (!table || !ids.length) return []
  const made = duplicateRows(table, ids)
  const names = ids.map((id) => rowTitle(table, table.rows.find((r) => r.id === id) ?? { id })).join(', ')
  commitData(`Duplicate ${names}`, [{ path: tablePath(tableId), doc: made.table }])
  for (const id of made.ids) freshRows.add(`${tableId}/${id}`)
  if (made.ids[0]) useDataUi.getState().selectRow(tablePath(tableId), made.ids.at(-1)!)
  return made.ids
}

export function deleteRowsIn(tableId: string, ids: readonly string[]): void {
  const table = getTable(tableId)
  if (!table || !ids.length) return
  const names = ids.map((id) => rowTitle(table, table.rows.find((r) => r.id === id) ?? { id }))
  // The row after (or before) the first deleted one is selected next.
  const at = table.rows.findIndex((r) => r.id === ids[0])
  const rest = table.rows.filter((r) => !ids.includes(r.id))
  commitData(`Delete ${names.length > 2 ? `${names.length} ${table.name.toLowerCase()}` : names.join(', ')}`, [{ path: tablePath(tableId), doc: removeRows(table, ids) }])
  useDataUi.getState().selectRow(tablePath(tableId), rest[Math.min(at, rest.length - 1)]?.id ?? null)
}

export function moveRowsIn(tableId: string, ids: readonly string[], to: number): void {
  const table = getTable(tableId)
  if (!table) return
  const name = ids.length === 1 ? rowTitle(table, table.rows.find((r) => r.id === ids[0]) ?? { id: ids[0]! }) : `${ids.length} rows`
  changeTable(tableId, `Move ${name}`, (t) => moveRows(t, ids, to))
}

/** Changes a row's id (what code and links use); links elsewhere follow in the same step. False when taken or not valid. */
export function renameRowId(tableId: string, from: string, to: string): boolean {
  const table = getTable(tableId)
  if (!table) return false
  const next = renameRow(table, from, to, tableId)
  if (!next) return false
  if (next === table) return true
  commitData(`Rename ${rowTitle(table, table.rows.find((r) => r.id === from) ?? { id: from })} in code to “${to}”`, [{ path: tablePath(tableId), doc: next }, ...relinkChanges(tableId, from, to)])
  useDataUi.getState().selectRow(tablePath(tableId), to)
  return true
}

// --- fields -----------------------------------------------------------------------------------------

/**
 * Fields made on the Data screen since it opened, whose code name still follows their name: naming
 * one ("Number" → "Top speed") names it in code too (`topSpeed`). Fields that were there before keep
 * their code name when renamed, so game code reading them keeps working.
 */
const freshFields = new Set<string>()
export const forgetFreshFields = () => {
  freshFields.clear()
  freshRows.clear()
}

export function addFieldTo(tableId: string, field: FieldInput, index?: number): string {
  const table = getTable(tableId)
  if (!table) return ''
  const made = addField(table, field, index)
  if (!made.key) return ''
  freshFields.add(`${tableId}/${made.key}`)
  commitData(`Add field “${fieldLabel({ ...field, key: made.key })}” to ${table.name}`, [{ path: tablePath(tableId), doc: made.table }])
  return made.key
}

/** Changes a field; returns its key after (a new field named for the first time gets a code name from it). */
export function updateFieldOf(tableId: string, key: string, patch: Partial<DataField>, what?: string): string {
  const table = getTable(tableId)
  const field = table?.fields.find((f) => f.key === key)
  if (!table || !field) return key
  const label = what ?? (patch.label !== undefined && patch.label !== field.label ? `Rename field “${fieldLabel(field)}” to “${patch.label}”` : `Change field “${fieldLabel(field)}”`)
  let next = patch
  if (patch.label && patch.key === undefined && freshFields.has(`${tableId}/${key}`)) {
    const others = table.fields.filter((f) => f.key !== key).map((f) => f.key)
    const newKey = keyFromLabel(patch.label, others)
    if (newKey !== key) {
      next = { ...patch, key: newKey }
      freshFields.delete(`${tableId}/${key}`)
      freshFields.add(`${tableId}/${newKey}`)
    }
  }
  changeTable(tableId, label, (t) => updateField(t, key, next))
  return getTable(tableId)?.fields.some((f) => f.key === next.key) ? (next.key as string) : key
}

export function changeTypeOf(tableId: string, key: string, type: DataField['type'], extra: Record<string, unknown> = {}): void {
  const table = getTable(tableId)
  const field = table?.fields.find((f) => f.key === key)
  if (!table || !field) return
  changeTable(tableId, `Make “${fieldLabel(field)}” a ${type === 'yesno' ? 'yes or no' : type} field`, (t) => changeFieldType(t, key, type, extra))
}

export function renameOptionOf(tableId: string, key: string, from: string, to: string): void {
  const table = getTable(tableId)
  const field = table?.fields.find((f) => f.key === key)
  if (!table || !field) return
  changeTable(tableId, `Rename “${from}” to “${to}” in ${fieldLabel(field)}`, (t) => renameOption(t, key, from, to))
}

export function deleteFieldOf(tableId: string, key: string): void {
  const table = getTable(tableId)
  const field = table?.fields.find((f) => f.key === key)
  if (!table || !field) return
  changeTable(tableId, `Delete field “${fieldLabel(field)}” from ${table.name}`, (t) => removeField(t, key))
}

export function moveFieldOf(tableId: string, key: string, to: number): void {
  const table = getTable(tableId)
  const field = table?.fields.find((f) => f.key === key)
  if (!table || !field) return
  changeTable(tableId, `Move field “${fieldLabel(field)}”`, (t) => moveField(t, key, to))
}

// --- tables and inventories -------------------------------------------------------------------------------

export function setTableSettings(tableId: string, patch: Partial<DataTable>, label: string): void {
  changeTable(tableId, label, (t) => ({ ...t, ...patch }))
}

/** Makes a table from a start (or a blank one) and shows it. */
export function newTable(preset: TablePreset = BLANK_TABLE): string {
  const table = preset.make(tablesById())
  const id = addTable(table, undefined)
  useDataUi.getState().select(tablePath(id))
  return id
}

export function newInventory(preset: InventoryPreset): string {
  const inv = preset.make(tablesById())
  const id = addInventory(inv)
  useDataUi.getState().select(`data/${id}.inventory.json`)
  return id
}

export function duplicateDataFile(path: string, doc: DataDoc): string {
  const copy = { ...structuredClone(doc), name: `${doc.name} 2` }
  if (path.endsWith('.data.json')) {
    const id = addTable(copy as DataTable)
    useDataUi.getState().select(tablePath(id))
    return id
  }
  const id = addInventory(copy as InventoryKind)
  useDataUi.getState().select(`data/${id}.inventory.json`)
  return id
}

export function setInventory(id: string, label: string, change: (inv: InventoryKind) => InventoryKind): void {
  changeInventory(id, label, change)
}
