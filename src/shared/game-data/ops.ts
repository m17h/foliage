/**
 * Changes to tables, as pure functions (the editor's store and tests use them;
 * each returns a new table and leaves the old one as it was). Changing a
 * field's type converts every row's value the closest way it can; renaming a
 * field's key moves its values; removing a field removes them.
 */
import {
  coerceValue,
  defaultValue,
  fieldLabel,
  idFromName,
  keyFromLabel,
  MAX_FIELDS,
  MAX_ROWS,
  rowTitle,
  titleField,
  valueOf,
  type DataField,
  type DataRow,
  type DataTable,
  type FieldInput,
  type ValueSpec,
} from './format'

const withRows = (table: DataTable, rows: DataRow[]): DataTable => ({ ...table, rows })

function move<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list]
  if (from < 0 || from >= out.length) return out
  const [item] = out.splice(from, 1)
  out.splice(Math.max(0, Math.min(out.length, to)), 0, item!)
  return out
}

// --- fields -----------------------------------------------------------------------------------------

/** Adds a field (its key made from the label), at `index` (default: the end). Returns the table and the new key. */
export function addField(table: DataTable, field: FieldInput, index?: number): { table: DataTable; key: string } {
  if (table.fields.length >= MAX_FIELDS) return { table, key: '' }
  const key = field.key && !table.fields.some((f) => f.key === field.key) ? field.key : keyFromLabel(fieldLabel(field) || field.type, table.fields.map((f) => f.key))
  const next = { ...field, key } as DataField
  const fields = [...table.fields]
  fields.splice(index === undefined ? fields.length : Math.max(0, Math.min(fields.length, index)), 0, next)
  return { table: { ...table, fields }, key }
}

/** Removes a field and its values from every row. */
export function removeField(table: DataTable, key: string): DataTable {
  if (!table.fields.some((f) => f.key === key)) return table
  const rows = table.rows.map((r) => {
    if (!(key in r)) return r
    const { [key]: _gone, ...rest } = r
    return rest as DataRow
  })
  return {
    ...table,
    fields: table.fields.filter((f) => f.key !== key),
    rows,
    ...(table.title === key ? { title: undefined } : {}),
    ...(table.picture === key ? { picture: undefined } : {}),
  }
}

export function moveField(table: DataTable, key: string, to: number): DataTable {
  const from = table.fields.findIndex((f) => f.key === key)
  return from < 0 || from === to ? table : { ...table, fields: move(table.fields, from, to) }
}

/** A value converted from one kind of field to another, as close as it can be. */
export function convertValue(from: ValueSpec, to: ValueSpec, value: unknown): unknown {
  if (to.type === 'list') {
    if (from.type === 'list') return coerceValue(to, value).value
    if (value === '' || value === undefined || value === null) return []
    if (to.fields?.length) {
      const first = to.fields[0]!
      return coerceValue(to, [{ [first.key]: convertValue(from, first, value) }]).value
    }
    return coerceValue(to, [convertValue(from, to.of ?? { type: 'text' }, value)]).value
  }
  if (from.type === 'list') {
    const first = Array.isArray(value) ? value[0] : undefined
    if (first === undefined) return defaultValue(to)
    if (from.fields?.length) return convertValue(from.fields[0]!, to, (first as Record<string, unknown>)?.[from.fields[0]!.key])
    return convertValue(from.of ?? { type: 'text' }, to, first)
  }
  if (to.type === 'text') {
    if (typeof value === 'boolean') return value ? 'yes' : 'no'
    return value === undefined || value === null ? '' : String(value)
  }
  if (to.type === 'yesno') {
    if (typeof value === 'number') return value !== 0
    if (typeof value === 'string') return /^(yes|true|on|1|y)$/i.test(value.trim())
    return coerceValue(to, value).value
  }
  if (to.type === 'number') {
    if (typeof value === 'boolean') return coerceValue(to, value ? 1 : 0).value
    if (typeof value === 'string') {
      const n = Number(value.replace(/[^0-9.+-eE]/g, ''))
      return coerceValue(to, Number.isFinite(n) && value.trim() !== '' ? n : undefined).value
    }
    return coerceValue(to, value).value
  }
  if (to.type === 'choice') {
    const text = typeof value === 'boolean' ? (value ? 'yes' : 'no') : value === undefined || value === null ? '' : String(value)
    return to.options.find((o) => o.toLowerCase() === text.toLowerCase()) ?? (text === '' ? '' : defaultValue(to))
  }
  return coerceValue(to, typeof value === 'string' ? value : undefined).value
}

/**
 * Changes a field's settings (label, type, range, options...; `key` renames what code reads and moves
 * the values). A new type converts every row's value; choice options made from text keep the values
 * there were (each becomes an option).
 */
export function updateField(table: DataTable, key: string, patch: Partial<DataField>): DataTable {
  const index = table.fields.findIndex((f) => f.key === key)
  if (index < 0) return table
  const before = table.fields[index]!
  let after = { ...before, ...patch } as DataField
  // Settings of the old type that the new one doesn't have go.
  if (patch.type && patch.type !== before.type) after = cleanForType(after, before)
  const newKey = patch.key && patch.key !== key && !table.fields.some((f) => f.key === patch.key) ? patch.key : key
  after.key = newKey
  const fields = table.fields.map((f, i) => (i === index ? after : f))
  const typeChanged = after.type !== before.type || JSON.stringify(specOf(after)) !== JSON.stringify(specOf(before))
  const rows = table.rows.map((r) => {
    const has = key in r
    if (!has && newKey === key && !typeChanged) return r
    const out: DataRow = { ...r }
    if (newKey !== key) delete out[key]
    if (has) out[newKey] = typeChanged ? convertValue(before, after, r[key]) : r[key]
    return out
  })
  return {
    ...table,
    fields,
    rows,
    ...(table.title === key && newKey !== key ? { title: newKey } : {}),
    ...(table.picture === key && newKey !== key ? { picture: newKey } : {}),
  }
}

/** The parts of a field that decide its values (not label or description). */
function specOf(f: DataField): unknown {
  const { label: _l, description: _d, key: _k, default: _def, ...rest } = f as DataField & { default?: unknown }
  return rest
}

/** A field turned into another type: keeps key, label, description; options from the old values when it becomes a choice. */
function cleanForType(f: DataField, before: DataField, values: unknown[] = []): DataField {
  const base = { key: f.key, ...(f.label ? { label: f.label } : {}), ...(f.description ? { description: f.description } : {}) }
  const keep = f as unknown as Record<string, unknown>
  switch (f.type) {
    case 'text':
      return { ...base, type: 'text', ...(keep.long ? { long: true } : {}) }
    case 'number':
      return { ...base, type: 'number', ...pick(keep, ['min', 'max', 'whole', 'step', 'unit']) }
    case 'yesno':
      return { ...base, type: 'yesno' }
    case 'choice': {
      const given = Array.isArray(keep.options) ? (keep.options as string[]) : []
      const fromValues = before.type === 'choice' ? before.options : values.map((v) => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v ?? ''))).filter(Boolean)
      return { ...base, type: 'choice', options: [...new Set([...given, ...fromValues])].slice(0, 100) }
    }
    case 'color':
      return { ...base, type: 'color' }
    case 'asset':
      return { ...base, type: 'asset', ...(keep.kind ? { kind: keep.kind as never } : {}) }
    case 'link':
      return { ...base, type: 'link', table: typeof keep.table === 'string' ? keep.table : '' }
    case 'list':
      return { ...base, type: 'list', ...(Array.isArray(keep.fields) ? { fields: keep.fields as DataField[] } : { of: (keep.of as ValueSpec | undefined) ?? (before.type !== 'list' ? (specOnly(before) as ValueSpec) : { type: 'text' }) }) }
  }
}

function specOnly(f: DataField): ValueSpec {
  const { key: _k, label: _l, description: _d, ...spec } = f
  return spec as ValueSpec
}

function pick(o: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k]
  return out
}

/** Changes a field's type, converting each row's value (to a choice: every value there was becomes an option). */
export function changeFieldType(table: DataTable, key: string, type: DataField['type'], extra: Record<string, unknown> = {}): DataTable {
  const before = table.fields.find((f) => f.key === key)
  if (!before || before.type === type) return table
  const values = table.rows.map((r) => valueOf(before, r))
  const after = cleanForType({ ...before, ...extra, type } as DataField, before, values)
  return updateField(table, key, after)
}

/** Renames a choice option, and every row that had it. */
export function renameOption(table: DataTable, key: string, from: string, to: string): DataTable {
  const f = table.fields.find((x) => x.key === key)
  const name = to.trim()
  if (!f || f.type !== 'choice' || !name || f.options.includes(name)) return table
  const options = f.options.map((o) => (o === from ? name : o))
  const fields = table.fields.map((x) => (x.key === key ? ({ ...f, options, ...(f.default === from ? { default: name } : {}) } as DataField) : x))
  const rows = table.rows.map((r) => (r[key] === from ? { ...r, [key]: name } : r))
  return { ...table, fields, rows }
}

// --- rows -------------------------------------------------------------------------------------------

/** Adds a row (its id from its name, or "<one>-N"), at `index` (default: the end). Returns the table and the new id. */
export function addRow(table: DataTable, values: Record<string, unknown> = {}, index?: number, one = 'row'): { table: DataTable; id: string } {
  if (table.rows.length >= MAX_ROWS) return { table, id: '' }
  const title = titleField(table)
  const taken = table.rows.map((r) => r.id)
  const named = title && typeof values[title.key] === 'string' && (values[title.key] as string).trim() ? (values[title.key] as string) : ''
  const id = typeof values.id === 'string' && values.id && !taken.some((t) => t.toLowerCase() === (values.id as string).toLowerCase()) ? values.id : named ? idFromName(named, taken, one) : idFromName(`${one}-${table.rows.length + 1}`, taken, one)
  const row: DataRow = { id }
  for (const f of table.fields) row[f.key] = values[f.key] !== undefined ? coerceValue(f, values[f.key]).value : defaultValue(f)
  if (title && !named && title.type === 'text') row[title.key] = newRowName(table, one)
  const rows = [...table.rows]
  rows.splice(index === undefined ? rows.length : Math.max(0, Math.min(rows.length, index)), 0, row)
  return { table: withRows(table, rows), id }
}

/** "New weapon", "New weapon 2"... */
function newRowName(table: DataTable, one: string): string {
  const base = `New ${one}`
  const names = new Set(table.rows.map((r) => rowTitle(table, r).toLowerCase()))
  if (!names.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) if (!names.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
}

/** "Iron sword" → "Iron sword 2" (or the next number free). */
function numbered(name: string, taken: Set<string>): string {
  const m = /^(.*?)(\s+)(\d{1,4})$/.exec(name)
  const base = m ? m[1]! : name
  for (let n = m ? Number(m[3]) + 1 : 2; ; n++) {
    const next = `${base} ${n}`
    if (!taken.has(next.toLowerCase())) return next
  }
}

/** Duplicates rows (each right after its original, named "… 2"). Returns the table and the new ids in order. */
export function duplicateRows(table: DataTable, ids: readonly string[]): { table: DataTable; ids: string[] } {
  const title = titleField(table)
  const taken = new Set(table.rows.map((r) => r.id.toLowerCase()))
  const names = new Set(table.rows.map((r) => rowTitle(table, r).toLowerCase()))
  const made: string[] = []
  const rows: DataRow[] = []
  for (const r of table.rows) {
    rows.push(r)
    if (!ids.includes(r.id) || table.rows.length + made.length >= MAX_ROWS) continue
    const copy: DataRow = structuredClone(r)
    const m = /^(.*?)-(\d{1,4})$/.exec(r.id)
    let id = ''
    for (let n = m ? Number(m[2]) + 1 : 2; ; n++) {
      id = `${m ? m[1] : r.id}-${n}`
      if (!taken.has(id.toLowerCase())) break
    }
    taken.add(id.toLowerCase())
    copy.id = id
    if (title && typeof r[title.key] === 'string' && (r[title.key] as string).trim()) {
      const name = numbered(r[title.key] as string, names)
      names.add(name.toLowerCase())
      copy[title.key] = name
    }
    rows.push(copy)
    made.push(id)
  }
  return { table: withRows(table, rows), ids: made }
}

export function removeRows(table: DataTable, ids: readonly string[]): DataTable {
  const gone = new Set(ids)
  return withRows(table, table.rows.filter((r) => !gone.has(r.id)))
}

/** Moves rows (kept in their order) so the first lands at `to` among the rows that stay. */
export function moveRows(table: DataTable, ids: readonly string[], to: number): DataTable {
  const moving = table.rows.filter((r) => ids.includes(r.id))
  if (!moving.length) return table
  const rest = table.rows.filter((r) => !ids.includes(r.id))
  const at = Math.max(0, Math.min(rest.length, to))
  return withRows(table, [...rest.slice(0, at), ...moving, ...rest.slice(at)])
}

/** Sets one value (fitted to its field). */
export function setCell(table: DataTable, id: string, key: string, value: unknown): DataTable {
  const f = table.fields.find((x) => x.key === key)
  if (!f) return table
  const v = coerceValue(f, value).value
  let changed = false
  const rows = table.rows.map((r) => {
    if (r.id !== id) return r
    if (JSON.stringify(r[key]) === JSON.stringify(v)) return r
    changed = true
    return { ...r, [key]: v }
  })
  return changed ? withRows(table, rows) : table
}

/** Sets several values of one row. */
export function setRow(table: DataTable, id: string, values: Record<string, unknown>): DataTable {
  let t = table
  for (const [k, v] of Object.entries(values)) if (k !== 'id') t = setCell(t, id, k, v)
  return t
}

/**
 * Changes a row's id (what code and links use). Returns null when the new id is taken or not valid.
 * Links to it in this table follow; other tables' links: `relinkRows`.
 */
export function renameRow(table: DataTable, from: string, to: string, tableId?: string): DataTable | null {
  if (from === to) return table
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(to) || table.rows.some((r) => r.id.toLowerCase() === to.toLowerCase() && r.id !== from)) return null
  const renamed = withRows(table, table.rows.map((r) => (r.id === from ? { ...r, id: to } : r)))
  return tableId ? relinkRows(renamed, tableId, from, to) : renamed
}

/** Links (and lists of links) into `target`'s row `from` now point at `to`. Unchanged tables come back as they were. */
export function relinkRows(table: DataTable, target: string, from: string, to: string): DataTable {
  const linkKeys = table.fields.filter((f) => (f.type === 'link' && f.table === target) || (f.type === 'list' && ((f.of?.type === 'link' && f.of.table === target) || f.fields?.some((x) => x.type === 'link' && x.table === target))))
  if (!linkKeys.length) return table
  let changed = false
  const rows = table.rows.map((r) => {
    let out = r
    for (const f of linkKeys) {
      const v = r[f.key]
      let next = v
      if (f.type === 'link' && v === from) next = to
      else if (f.type === 'list' && Array.isArray(v)) {
        if (f.of?.type === 'link') next = v.map((x) => (x === from ? to : x))
        else if (f.fields) {
          const keys = f.fields.filter((x) => x.type === 'link' && x.table === target).map((x) => x.key)
          next = v.map((rec) => (rec && typeof rec === 'object' ? Object.fromEntries(Object.entries(rec as Record<string, unknown>).map(([k, x]) => [k, keys.includes(k) && x === from ? to : x])) : rec))
        }
      }
      if (JSON.stringify(next) !== JSON.stringify(v)) {
        if (out === r) out = { ...r }
        out[f.key] = next
        changed = true
      }
    }
    return out
  })
  return changed ? withRows(table, rows) : table
}

/** Rows whose title, id or text values hold `needle` (any case), in order. */
export function searchRows(table: DataTable, needle: string): DataRow[] {
  const n = needle.trim().toLowerCase()
  if (!n) return table.rows
  return table.rows.filter((r) => {
    if (r.id.toLowerCase().includes(n) || rowTitle(table, r).toLowerCase().includes(n)) return true
    return table.fields.some((f) => {
      const v = r[f.key]
      return (typeof v === 'string' || typeof v === 'number') && String(v).toLowerCase().includes(n)
    })
  })
}
