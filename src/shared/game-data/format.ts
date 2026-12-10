/**
 * Game data: the project's own tables (items, weapons, enemies, levels, cars,
 * dialogue lines... whatever the game has) and inventory kinds, as plain files
 * in `data/` (design: docs/design/2026-12-10-game-data.md).
 *
 *   data/weapons.data.json       one table: fields the user named and typed, rows
 *   data/bag.inventory.json      one inventory kind: spaces, named slots, stats
 *
 * The file name is the id code uses (`game.data.get('weapons', 'iron-sword')`);
 * names and labels are what people read and can change freely. Reading never
 * throws: a file that can't be used says why; values that don't fit their field
 * are fixed and the fix is said (warnings), as the file check reports.
 * Pure: the runtime, the editor and the file check read files the same way.
 */
import { isFormat } from '../naming'

export const DATA_DIR = 'data'
export const DATA_SUFFIX = '.data.json'
export const INVENTORY_SUFFIX = '.inventory.json'
export const DATA_FORMAT = 'foliage.data'
export const INVENTORY_FORMAT = 'foliage.inventory'
export const DATA_VERSION = 1
export const INVENTORY_VERSION = 1

export const MAX_FIELDS = 60
export const MAX_ROWS = 5000
export const MAX_LIST_ITEMS = 200
export const MAX_OPTIONS = 100
export const MAX_SLOTS = 40
export const MAX_SPACES = 500

export const FIELD_TYPES = ['text', 'number', 'yesno', 'choice', 'color', 'asset', 'link', 'list'] as const
export type FieldType = (typeof FIELD_TYPES)[number]

/** What an asset field holds: a picture, a sound, a 3D model, a reusable object, an effect, a scene, or any project file. */
export const ASSET_KINDS = ['image', 'sound', 'model', 'object', 'effect', 'scene', 'file'] as const
export type AssetKind = (typeof ASSET_KINDS)[number]

/** Icons a table or inventory can show in the Data screen's side list (the renderer maps them to pictures). */
export const DATA_ICONS = [
  'table', 'box', 'potion', 'sword', 'shield', 'shirt', 'skull', 'sparkles', 'user', 'users', 'map', 'flag', 'message',
  'car', 'wrench', 'coins', 'gem', 'star', 'heart', 'zap', 'book', 'music', 'leaf', 'home', 'store', 'trophy',
  'backpack', 'hand', 'crown', 'key', 'cards', 'dice', 'rocket', 'fish', 'paw', 'flame', 'clock', 'layers',
] as const
export type DataIcon = (typeof DATA_ICONS)[number]

// --- fields ----------------------------------------------------------------------------------------

interface FieldCommon {
  /** What people read ("Attack"); the key when empty. */
  label?: string
  /** One plain sentence: what it means in this game. */
  description?: string
}

/** What a value is, without a key (a list's single values use this). */
export type ValueSpec =
  | { type: 'text'; long?: boolean; default?: string }
  | { type: 'number'; min?: number; max?: number; whole?: boolean; step?: number; unit?: string; default?: number }
  | { type: 'yesno'; default?: boolean }
  | { type: 'choice'; options: string[]; default?: string }
  | { type: 'color'; default?: string }
  | { type: 'asset'; kind?: AssetKind; default?: string }
  | { type: 'link'; table: string; default?: string }
  | { type: 'list'; of?: ValueSpec; fields?: DataField[]; default?: unknown[] }

/** A field of a table (a column of the sheet). `key` is what code reads: `row.attack`. */
export type DataField = FieldCommon & ValueSpec & { key: string }

export type FieldOf<T extends FieldType> = Extract<DataField, { type: T }>

/** A field to add: its key is made from its label when left out. */
export type FieldInput = DataField extends infer F ? (F extends DataField ? Omit<F, 'key'> & { key?: string } : never) : never

/** A row: its id and values by field key. Missing values read as the field's default. */
export type DataRow = { id: string } & Record<string, unknown>

export interface DataTable {
  format: typeof DATA_FORMAT
  version: number
  /** What people call it ("Weapons"). */
  name: string
  /** One of its rows in words ("weapon"): buttons say "Add weapon". Default: from the name. */
  one?: string
  icon?: DataIcon
  description?: string
  /** The field that names a row (default: "name" when there is one, else the first text field). */
  title?: string
  /** The field that is a row's picture (default: the first image field). */
  picture?: string
  /** How many of one row share an inventory space (default 99; 1: each takes its own space). */
  stack?: number
  fields: DataField[]
  rows: DataRow[]
}

// --- inventories -------------------------------------------------------------------------------------

/** A named slot: what it takes (tables, and optionally only rows whose `field` is one of `is`). */
export interface InventorySlot {
  id: string
  name: string
  takes?: { tables?: string[]; field?: string; is?: string[] }
  /** Where what is in it shows on the character ("head", "hand-right"): read by Equipment on characters; nothing draws it yet. */
  shows?: string
}

export const STAT_HOWS = ['add', 'percent', 'highest'] as const
export type StatHow = (typeof STAT_HOWS)[number]

/** What equipped things add up to: the number field `field` of each thing in a slot, and optionally a behavior setting of the owner it changes. */
export interface StatRule {
  field: string
  how: StatHow
  /** Puts base + total onto this behavior setting of the owner (the player's Health max). */
  changes?: { behavior: string; param: string }
}

export interface StartItem {
  /** "table/id" (or an id only one table has). */
  item: string
  count?: number
  /** Put on in this slot instead of a space. */
  slot?: string
}

export interface InventoryKind {
  format: typeof INVENTORY_FORMAT
  version: number
  name: string
  icon?: DataIcon
  description?: string
  /** Spaces for things (0: none, only slots). */
  spaces: number
  /** More spaces are added as needed (`spaces` is how many show when it is empty). */
  grows?: boolean
  /** Tables whose rows go in (empty: any). */
  holds: string[]
  slots: InventorySlot[]
  stats: StatRule[]
  /** Where things taken off go: another inventory kind (default: this one's spaces). */
  bag?: string
  /** What a new game starts with. */
  start: StartItem[]
}

// --- names and ids -------------------------------------------------------------------------------------

export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
export const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/
/** Field keys a row can't use (its own id). */
const RESERVED_KEYS = new Set(['id', '__proto__', 'constructor', 'prototype'])

export const isDataPath = (path: string): boolean => path.toLowerCase().endsWith(DATA_SUFFIX)
export const isInventoryPath = (path: string): boolean => path.toLowerCase().endsWith(INVENTORY_SUFFIX)
export const isGameDataPath = (path: string): boolean => isDataPath(path) || isInventoryPath(path)

/** "data/weapons.data.json" → "weapons" (also for inventories). */
export function dataIdOf(path: string): string {
  const base = path.replaceAll('\\', '/').split('/').pop() ?? ''
  return base.replace(/\.(?:data|inventory)\.json$/i, '')
}
export const tablePath = (id: string): string => `${DATA_DIR}/${id}${DATA_SUFFIX}`
export const inventoryPath = (id: string): string => `${DATA_DIR}/${id}${INVENTORY_SUFFIX}`

/** "Iron sword" → "iron-sword", unique among `taken`. */
export function idFromName(name: string, taken: Iterable<string> = [], fallback = 'row'): string {
  const base = String(name ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || fallback
  return unique(base, taken, '-')
}

/** "Max HP" → "maxHp", "2nd form" → "f2ndForm"; unique among `taken`, never "id". */
export function keyFromLabel(label: string, taken: Iterable<string> = []): string {
  const words = String(label ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
  let key = words.map((w, i) => (i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join('').slice(0, 36) || 'field'
  if (/^[0-9]/.test(key)) key = `f${key}`
  if (RESERVED_KEYS.has(key)) key = `${key}2`
  return unique(key, taken, '')
}

function unique(base: string, taken: Iterable<string>, sep: string): string {
  const used = new Set([...taken].map((t) => t.toLowerCase()))
  if (!used.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) {
    const next = `${base}${sep}${n}`
    if (!used.has(next.toLowerCase())) return next
  }
}

/** "Enemies" → "enemy", "Classes" → "class", "Armor" → "armor". */
export function singular(name: string): string {
  const n = String(name ?? '').trim()
  if (!n) return 'row'
  const lower = n.toLowerCase()
  if (/[^aeiou]ies$/.test(lower)) return `${lower.slice(0, -3)}y`
  if (/(ss|sh|ch|x|z)es$/.test(lower)) return lower.slice(0, -2)
  if (/[^su]s$/.test(lower) && lower.length > 3) return lower.slice(0, -1)
  return lower
}

/** What one row of a table is called ("weapon"). */
export const oneOf = (table: Pick<DataTable, 'one' | 'name'>): string => table.one?.trim() || singular(table.name)

/** The field that names a row, or null (then the id names it). */
export function titleField(table: Pick<DataTable, 'fields' | 'title'>): DataField | null {
  if (table.title) {
    const f = table.fields.find((x) => x.key === table.title)
    if (f) return f
  }
  return table.fields.find((f) => f.key === 'name' && f.type === 'text') ?? table.fields.find((f) => f.type === 'text') ?? null
}

/** The field that is a row's picture, or null. */
export function pictureField(table: Pick<DataTable, 'fields' | 'picture'>): DataField | null {
  if (table.picture) {
    const f = table.fields.find((x) => x.key === table.picture)
    if (f && f.type === 'asset') return f
  }
  return table.fields.find((f) => f.type === 'asset' && (f.kind ?? 'image') === 'image') ?? null
}

/** A row's name in words. */
export function rowTitle(table: Pick<DataTable, 'fields' | 'title'>, row: DataRow): string {
  const f = titleField(table)
  const v = f ? row[f.key] : undefined
  return typeof v === 'string' && v.trim() ? v.trim() : row.id
}

/** A row's picture (a project path), or ''. */
export function rowPicture(table: Pick<DataTable, 'fields' | 'picture'>, row: DataRow): string {
  const f = pictureField(table)
  const v = f ? row[f.key] : undefined
  return typeof v === 'string' ? v : ''
}

export const fieldLabel = (f: { key?: string; label?: string }): string => f.label?.trim() || f.key || ''

// --- values ------------------------------------------------------------------------------------------------

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

/** A new value of a field (or a list item): its default, or the type's. */
export function defaultValue(spec: ValueSpec): unknown {
  switch (spec.type) {
    case 'text':
      return spec.default ?? ''
    case 'number': {
      const d = spec.default ?? (spec.min !== undefined && spec.min > 0 ? spec.min : 0)
      return clampNumber(spec, d)
    }
    case 'yesno':
      return spec.default ?? false
    case 'choice':
      return spec.default !== undefined && spec.options.includes(spec.default) ? spec.default : (spec.options[0] ?? '')
    case 'color':
      return spec.default && HEX.test(spec.default) ? spec.default : '#ffffff'
    case 'asset':
    case 'link':
      return spec.default ?? ''
    case 'list':
      return Array.isArray(spec.default) ? spec.default.map((v) => coerceValue(spec.of ?? { type: 'text' }, v).value) : []
  }
}

/** A new item of a list field: a value (single values) or a record with every field's default. */
export function newListItem(spec: Extract<ValueSpec, { type: 'list' }>): unknown {
  if (spec.fields?.length) return Object.fromEntries(spec.fields.map((f) => [f.key, defaultValue(f)]))
  return defaultValue(spec.of ?? { type: 'text' })
}

function clampNumber(spec: Extract<ValueSpec, { type: 'number' }>, n: number): number {
  let v = n
  if (spec.whole) v = Math.round(v)
  if (spec.min !== undefined) v = Math.max(spec.min, v)
  if (spec.max !== undefined) v = Math.min(spec.max, v)
  return v
}

/**
 * A stored value read as its field says: `ok` false when it had to be fixed (the fixed value is
 * `value`). Numbers in text ("12") are read as numbers; a value of the wrong kind becomes the default.
 */
export function coerceValue(spec: ValueSpec, raw: unknown): { value: unknown; ok: boolean } {
  if (raw === undefined) return { value: defaultValue(spec), ok: true }
  switch (spec.type) {
    case 'text':
      if (typeof raw === 'string') return raw.length > 20000 ? { value: raw.slice(0, 20000), ok: false } : { value: raw, ok: true }
      if (typeof raw === 'number' || typeof raw === 'boolean') return { value: String(raw), ok: false }
      return { value: defaultValue(spec), ok: false }
    case 'number': {
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN
      if (!Number.isFinite(n)) return { value: defaultValue(spec), ok: false }
      const v = clampNumber(spec, n)
      return { value: v, ok: v === raw }
    }
    case 'yesno':
      if (typeof raw === 'boolean') return { value: raw, ok: true }
      if (raw === 'yes' || raw === 'true' || raw === 1) return { value: true, ok: false }
      if (raw === 'no' || raw === 'false' || raw === 0) return { value: false, ok: false }
      return { value: defaultValue(spec), ok: false }
    case 'choice':
      if (typeof raw === 'string' && spec.options.includes(raw)) return { value: raw, ok: true }
      if (typeof raw === 'string') {
        const hit = spec.options.find((o) => o.toLowerCase() === raw.toLowerCase())
        if (hit) return { value: hit, ok: false }
      }
      // An empty choice stays empty (nothing picked yet).
      if (raw === '') return { value: '', ok: true }
      return { value: defaultValue(spec), ok: false }
    case 'color':
      if (typeof raw === 'string' && HEX.test(raw)) return { value: raw, ok: true }
      return { value: defaultValue(spec), ok: false }
    case 'asset':
    case 'link':
      if (typeof raw === 'string') return raw.length > 400 ? { value: '', ok: false } : { value: raw, ok: true }
      return { value: '', ok: false }
    case 'list': {
      if (!Array.isArray(raw)) return { value: defaultValue(spec), ok: false }
      let ok = raw.length <= MAX_LIST_ITEMS
      const items = raw.slice(0, MAX_LIST_ITEMS).map((item) => {
        if (spec.fields?.length) {
          const record = item && typeof item === 'object' && !Array.isArray(item) ? (item as Record<string, unknown>) : null
          if (!record) ok = false
          const out: Record<string, unknown> = {}
          for (const f of spec.fields) {
            const r = coerceValue(f, record?.[f.key])
            if (!r.ok) ok = false
            out[f.key] = r.value
          }
          if (record && Object.keys(record).some((k) => !spec.fields!.some((f) => f.key === k))) ok = false
          return out
        }
        const r = coerceValue(spec.of ?? { type: 'text' }, item)
        if (!r.ok) ok = false
        return r.value
      })
      return { value: items, ok }
    }
  }
}

/** A row's value of a field (its default when the row has none). */
export function valueOf(field: DataField, row: DataRow): unknown {
  return coerceValue(field, row[field.key]).value
}

/** A row with every field's value (defaults filled in), as game code reads it. */
export function fullRow(table: Pick<DataTable, 'fields'>, row: DataRow): DataRow {
  const out: DataRow = { id: row.id }
  for (const f of table.fields) out[f.key] = valueOf(f, row)
  return out
}

// --- reading ---------------------------------------------------------------------------------------------

type Problems = { warnings: string[] }
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

function readSpec(raw: Record<string, unknown>, where: string, p: Problems, depth: number): ValueSpec | string {
  const type = raw.type
  if (typeof type !== 'string' || !(FIELD_TYPES as readonly string[]).includes(type)) {
    return `${where}: "type" must be one of ${FIELD_TYPES.join(', ')}`
  }
  const keep = <K extends string>(spec: ValueSpec, allowed: readonly K[]) => {
    for (const k of Object.keys(raw)) {
      if (!['key', 'label', 'description', 'type', 'default', ...allowed].includes(k)) p.warnings.push(`${where}: "${k}" is not a setting of a ${type} field (ignored)`)
    }
    return spec
  }
  switch (type as FieldType) {
    case 'text':
      return keep({ type: 'text', ...(raw.long === true ? { long: true } : {}), ...(typeof raw.default === 'string' ? { default: raw.default.slice(0, 2000) } : {}) }, ['long'])
    case 'number': {
      const spec: Extract<ValueSpec, { type: 'number' }> = { type: 'number' }
      const min = num(raw.min)
      const max = num(raw.max)
      if (min !== undefined) spec.min = min
      if (max !== undefined) spec.max = max
      if (min !== undefined && max !== undefined && max < min) {
        p.warnings.push(`${where}: "max" was below "min" (swapped)`)
        spec.min = max
        spec.max = min
      }
      if (raw.whole === true) spec.whole = true
      const step = num(raw.step)
      if (step !== undefined && step > 0) spec.step = step
      const unit = str(raw.unit, 16)
      if (unit) spec.unit = unit
      const d = num(raw.default)
      if (d !== undefined) spec.default = clampNumber(spec, d)
      return keep(spec, ['min', 'max', 'whole', 'step', 'unit'])
    }
    case 'yesno':
      return keep({ type: 'yesno', ...(typeof raw.default === 'boolean' ? { default: raw.default } : {}) }, [])
    case 'choice': {
      const options = Array.isArray(raw.options) ? [...new Set(raw.options.filter((o): o is string => typeof o === 'string' && o.trim() !== '').map((o) => o.slice(0, 80)))].slice(0, MAX_OPTIONS) : []
      if (!Array.isArray(raw.options)) p.warnings.push(`${where}: a choice needs "options": ["a", "b"]`)
      const spec: Extract<ValueSpec, { type: 'choice' }> = { type: 'choice', options }
      if (typeof raw.default === 'string' && options.includes(raw.default)) spec.default = raw.default
      return keep(spec, ['options'])
    }
    case 'color':
      return keep({ type: 'color', ...(typeof raw.default === 'string' && HEX.test(raw.default) ? { default: raw.default } : {}) }, [])
    case 'asset': {
      const kind = typeof raw.kind === 'string' && (ASSET_KINDS as readonly string[]).includes(raw.kind) ? (raw.kind as AssetKind) : undefined
      if (raw.kind !== undefined && !kind) p.warnings.push(`${where}: "kind" must be one of ${ASSET_KINDS.join(', ')} (any file is allowed instead)`)
      return keep({ type: 'asset', ...(kind ? { kind } : {}), ...(typeof raw.default === 'string' ? { default: raw.default.slice(0, 400) } : {}) }, ['kind'])
    }
    case 'link': {
      const table = typeof raw.table === 'string' ? raw.table : ''
      if (!table) return `${where}: a link needs "table": the id of the table it points into (its file name)`
      return keep({ type: 'link', table, ...(typeof raw.default === 'string' ? { default: raw.default } : {}) }, ['table'])
    }
    case 'list': {
      if (depth > 0) return `${where}: a list can't hold lists`
      const spec: Extract<ValueSpec, { type: 'list' }> = { type: 'list' }
      if (Array.isArray(raw.fields) && raw.fields.length) {
        const fields = readFields(raw.fields, `${where} fields`, p, depth + 1)
        if (typeof fields === 'string') return fields
        spec.fields = fields
      } else if (isRecord(raw.of)) {
        const of = readSpec(raw.of, `${where} of`, p, depth + 1)
        if (typeof of === 'string') return of
        spec.of = of
      } else spec.of = { type: 'text' }
      if (Array.isArray(raw.default)) spec.default = raw.default.slice(0, MAX_LIST_ITEMS)
      return keep(spec, ['of', 'fields'])
    }
  }
}

function readFields(raw: unknown[], where: string, p: Problems, depth: number): DataField[] | string {
  const out: DataField[] = []
  const keys = new Set<string>()
  for (const [i, f] of raw.slice(0, MAX_FIELDS).entries()) {
    const at = `${where} ${i}`
    if (!isRecord(f)) return `${at}: a field is an object like { "key": "attack", "label": "Attack", "type": "number" }`
    const key = typeof f.key === 'string' ? f.key : ''
    if (!KEY_PATTERN.test(key) || RESERVED_KEYS.has(key)) return `${at}: "key" must be a plain word code can use (letters, digits and _, not starting with a digit, not "id"), like "attack" or "maxHp"; got ${JSON.stringify(f.key)}`
    if (keys.has(key)) return `${at}: the key "${key}" is used twice`
    keys.add(key)
    const spec = readSpec(f, `${where} "${key}"`, p, depth)
    if (typeof spec === 'string') return spec
    const label = str(f.label, 80)
    const description = str(f.description, 400)
    out.push({ key, ...(label !== undefined && label !== '' ? { label } : {}), ...(description ? { description } : {}), ...spec } as DataField)
  }
  if (raw.length > MAX_FIELDS) p.warnings.push(`${where}: at most ${MAX_FIELDS} fields (the rest are left out)`)
  return out
}

function readRows(raw: unknown, fields: DataField[], p: Problems): DataRow[] | string {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return '"rows" must be a list of rows like { "id": "potion", "name": "Potion" }'
  const ids = new Set<string>()
  const rows: DataRow[] = []
  const byKey = new Map(fields.map((f) => [f.key, f]))
  for (const [i, r] of raw.slice(0, MAX_ROWS).entries()) {
    if (!isRecord(r)) return `rows ${i}: a row is an object with an "id"`
    const id = typeof r.id === 'string' ? r.id : typeof r.id === 'number' ? String(r.id) : ''
    if (!ID_PATTERN.test(id)) return `rows ${i}: "id" must be letters, digits, _ or - (up to 64), like "iron-sword"; got ${JSON.stringify(r.id)}`
    if (ids.has(id.toLowerCase())) return `rows ${i}: the id "${id}" is used twice (each row needs its own)`
    ids.add(id.toLowerCase())
    const row: DataRow = { id }
    for (const [k, v] of Object.entries(r)) {
      if (k === 'id') continue
      const f = byKey.get(k)
      if (!f) {
        p.warnings.push(`rows "${id}" ${k}: there is no field "${k}" (add it to "fields" to keep the value)`)
        continue
      }
      const c = coerceValue(f, v)
      if (!c.ok) p.warnings.push(`rows "${id}" ${k}: ${JSON.stringify(v).slice(0, 60)} doesn't fit (${describeSpec(f)}), read as ${JSON.stringify(c.value).slice(0, 60)}`)
      row[k] = c.value
    }
    rows.push(row)
  }
  if (raw.length > MAX_ROWS) p.warnings.push(`rows: at most ${MAX_ROWS} rows (the rest are left out)`)
  return rows
}

/** A field's type in words, for messages ("a whole number from 0 to 99"). */
export function describeSpec(spec: ValueSpec): string {
  switch (spec.type) {
    case 'text':
      return 'text'
    case 'number': {
      const range = spec.min !== undefined && spec.max !== undefined ? ` from ${spec.min} to ${spec.max}` : spec.min !== undefined ? ` of at least ${spec.min}` : spec.max !== undefined ? ` up to ${spec.max}` : ''
      return `${spec.whole ? 'a whole number' : 'a number'}${range}`
    }
    case 'yesno':
      return 'true or false'
    case 'choice':
      return `one of ${spec.options.map((o) => JSON.stringify(o)).join(', ')}`
    case 'color':
      return 'a color like "#ffcc00"'
    case 'asset':
      return `a project file path (${spec.kind ?? 'any file'})`
    case 'link':
      return `the id of a row of "${spec.table}"`
    case 'list':
      return spec.fields?.length ? `a list of { ${spec.fields.map((f) => f.key).join(', ')} }` : `a list of ${describeSpec(spec.of ?? { type: 'text' })}`
  }
}

/** Upgrades a file's object to the current version, step by step (none yet); a newer file is refused. */
function upgrade(raw: unknown, format: string, version: number, migrations: Record<number, (doc: Record<string, unknown>) => Record<string, unknown>>, what: string): { ok: true; doc: Record<string, unknown> } | { ok: false; error: string } {
  if (!isRecord(raw)) return { ok: false, error: `${what} is a JSON object { "format": "${format}", "version": ${version}, ... }` }
  let doc = raw
  if (doc.format !== undefined && !isFormat(doc.format, format)) return { ok: false, error: `"format" must be "${format}"` }
  let v = doc.version === undefined ? version : doc.version
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) return { ok: false, error: `"version" must be ${version}` }
  if (v > version) return { ok: false, error: `it was made by a newer Foliage (version ${v}; this one reads up to ${version})` }
  while (v < version) {
    const step = migrations[v]
    if (!step) return { ok: false, error: `no way to upgrade version ${v}` }
    doc = step(doc)
    v++
  }
  return { ok: true, doc }
}

/** Steps from each older table version to the next (version 1 is the first). */
const DATA_MIGRATIONS: Record<number, (doc: Record<string, unknown>) => Record<string, unknown>> = {}
const INVENTORY_MIGRATIONS: Record<number, (doc: Record<string, unknown>) => Record<string, unknown>> = {}

export type DataTableResult = { ok: true; table: DataTable; warnings: string[] } | { ok: false; error: string }
export type InventoryResult = { ok: true; inventory: InventoryKind; warnings: string[] } | { ok: false; error: string }

const TABLE_KEYS = ['format', 'version', 'name', 'one', 'icon', 'description', 'title', 'picture', 'stack', 'fields', 'rows']

/** Reads a table (an object already parsed from JSON). */
export function readDataTable(raw: unknown): DataTableResult {
  const up = upgrade(raw, DATA_FORMAT, DATA_VERSION, DATA_MIGRATIONS, 'a table')
  if (!up.ok) return up
  const d = up.doc
  const p: Problems = { warnings: [] }
  for (const k of Object.keys(d)) if (!TABLE_KEYS.includes(k)) p.warnings.push(`"${k}" is not part of a table (ignored; a table has ${TABLE_KEYS.join(', ')})`)
  if (d.fields !== undefined && !Array.isArray(d.fields)) return { ok: false, error: '"fields" must be a list of fields like { "key": "attack", "label": "Attack", "type": "number" }' }
  const fields = readFields((d.fields as unknown[] | undefined) ?? [], 'fields', p, 0)
  if (typeof fields === 'string') return { ok: false, error: fields }
  const rows = readRows(d.rows, fields, p)
  if (typeof rows === 'string') return { ok: false, error: rows }
  const table: DataTable = { format: DATA_FORMAT, version: DATA_VERSION, name: str(d.name, 80) ?? '', fields, rows }
  const one = str(d.one, 40)
  if (one) table.one = one
  if (typeof d.icon === 'string') {
    if ((DATA_ICONS as readonly string[]).includes(d.icon)) table.icon = d.icon as DataIcon
    else p.warnings.push(`"icon": "${d.icon}" is not one of ${DATA_ICONS.join(', ')} (left out)`)
  }
  const description = str(d.description, 400)
  if (description) table.description = description
  if (typeof d.title === 'string') {
    if (fields.some((f) => f.key === d.title)) table.title = d.title
    else p.warnings.push(`"title": there is no field "${d.title}"`)
  }
  if (typeof d.picture === 'string') {
    if (fields.some((f) => f.key === d.picture && f.type === 'asset')) table.picture = d.picture
    else p.warnings.push(`"picture": there is no asset field "${d.picture}"`)
  }
  const stack = num(d.stack)
  if (stack !== undefined) table.stack = Math.max(1, Math.min(100000, Math.round(stack)))
  return { ok: true, table, warnings: p.warnings }
}

const INVENTORY_KEYS = ['format', 'version', 'name', 'icon', 'description', 'spaces', 'grows', 'holds', 'slots', 'stats', 'bag', 'start']

/** Reads an inventory kind (an object already parsed from JSON). */
export function readInventory(raw: unknown): InventoryResult {
  const up = upgrade(raw, INVENTORY_FORMAT, INVENTORY_VERSION, INVENTORY_MIGRATIONS, 'an inventory')
  if (!up.ok) return up
  const d = up.doc
  const p: Problems = { warnings: [] }
  for (const k of Object.keys(d)) if (!INVENTORY_KEYS.includes(k)) p.warnings.push(`"${k}" is not part of an inventory (ignored; it has ${INVENTORY_KEYS.join(', ')})`)
  const spaces = num(d.spaces)
  const inv: InventoryKind = {
    format: INVENTORY_FORMAT,
    version: INVENTORY_VERSION,
    name: str(d.name, 80) ?? '',
    spaces: spaces === undefined ? 0 : Math.max(0, Math.min(MAX_SPACES, Math.round(spaces))),
    holds: [],
    slots: [],
    stats: [],
    start: [],
  }
  if (d.grows === true) inv.grows = true
  if (typeof d.icon === 'string' && (DATA_ICONS as readonly string[]).includes(d.icon)) inv.icon = d.icon as DataIcon
  const description = str(d.description, 400)
  if (description) inv.description = description
  if (d.holds !== undefined) {
    if (!Array.isArray(d.holds)) return { ok: false, error: '"holds" must be a list of table ids, like ["items", "weapons"] (empty: any)' }
    inv.holds = [...new Set(d.holds.filter((t): t is string => typeof t === 'string' && ID_PATTERN.test(t)))].slice(0, 40)
  }
  if (d.slots !== undefined) {
    if (!Array.isArray(d.slots)) return { ok: false, error: '"slots" must be a list like [{ "id": "head", "name": "Head" }]' }
    const ids = new Set<string>()
    for (const [i, s] of d.slots.slice(0, MAX_SLOTS).entries()) {
      if (!isRecord(s) || typeof s.id !== 'string' || !ID_PATTERN.test(s.id)) return { ok: false, error: `slots ${i}: a slot needs an "id" (letters, digits, _ or -), like { "id": "head", "name": "Head" }` }
      if (ids.has(s.id.toLowerCase())) return { ok: false, error: `slots ${i}: the id "${s.id}" is used twice` }
      ids.add(s.id.toLowerCase())
      const slot: InventorySlot = { id: s.id, name: str(s.name, 60) || s.id }
      if (s.takes !== undefined) {
        if (!isRecord(s.takes)) return { ok: false, error: `slots "${s.id}" takes: { "tables": ["armor"], "field": "part", "is": ["head"] }` }
        const t = s.takes
        const takes: NonNullable<InventorySlot['takes']> = {}
        if (Array.isArray(t.tables)) takes.tables = t.tables.filter((x): x is string => typeof x === 'string' && ID_PATTERN.test(x)).slice(0, 20)
        if (typeof t.field === 'string' && KEY_PATTERN.test(t.field)) takes.field = t.field
        if (Array.isArray(t.is)) takes.is = t.is.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 80)).slice(0, 40)
        if (takes.tables?.length || takes.field) slot.takes = takes
      }
      const shows = str(s.shows, 60)
      if (shows) slot.shows = shows
      inv.slots.push(slot)
    }
  }
  if (d.stats !== undefined) {
    if (!Array.isArray(d.stats)) return { ok: false, error: '"stats" must be a list like [{ "field": "attack", "how": "add" }]' }
    for (const [i, s] of d.stats.slice(0, 40).entries()) {
      if (!isRecord(s) || typeof s.field !== 'string' || !KEY_PATTERN.test(s.field)) return { ok: false, error: `stats ${i}: a stat needs "field" (the key of a number field), like { "field": "attack", "how": "add" }` }
      const how = typeof s.how === 'string' && (STAT_HOWS as readonly string[]).includes(s.how) ? (s.how as StatHow) : 'add'
      if (s.how !== undefined && how !== s.how) p.warnings.push(`stats ${i}: "how" must be one of ${STAT_HOWS.join(', ')} (read as "add")`)
      const rule: StatRule = { field: s.field, how }
      if (isRecord(s.changes) && typeof s.changes.behavior === 'string' && typeof s.changes.param === 'string' && s.changes.behavior && s.changes.param) {
        rule.changes = { behavior: s.changes.behavior.slice(0, 80), param: s.changes.param.slice(0, 60) }
      }
      inv.stats.push(rule)
    }
  }
  if (typeof d.bag === 'string' && d.bag) {
    if (ID_PATTERN.test(d.bag)) inv.bag = d.bag
    else p.warnings.push(`"bag": "${d.bag}" is not an inventory id`)
  }
  if (d.start !== undefined) {
    if (!Array.isArray(d.start)) return { ok: false, error: '"start" must be a list like [{ "item": "items/potion", "count": 3 }]' }
    for (const [i, s] of d.start.slice(0, 200).entries()) {
      if (!isRecord(s) || typeof s.item !== 'string' || !s.item) return { ok: false, error: `start ${i}: needs "item" ("table/id", like "items/potion")` }
      const item: StartItem = { item: s.item.slice(0, 140) }
      const count = num(s.count)
      if (count !== undefined && count !== 1) item.count = Math.max(1, Math.min(100000, Math.round(count)))
      if (typeof s.slot === 'string' && s.slot) {
        if (inv.slots.some((x) => x.id === s.slot)) item.slot = s.slot
        else p.warnings.push(`start ${i}: there is no slot "${s.slot}" (it goes into a space)`)
      }
      inv.start.push(item)
    }
  }
  return { ok: true, inventory: inv, warnings: p.warnings }
}

const parseJson = (text: string): { ok: true; value: unknown } | { ok: false; error: string } => {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (error) {
    return { ok: false, error: `not valid JSON (${error instanceof Error ? error.message : String(error)})` }
  }
}

/** Reads a table file's text. */
export function parseDataTable(text: string): DataTableResult {
  const j = parseJson(text)
  return j.ok ? readDataTable(j.value) : j
}

/** Reads an inventory file's text. */
export function parseInventory(text: string): InventoryResult {
  const j = parseJson(text)
  return j.ok ? readInventory(j.value) : j
}

// --- writing ----------------------------------------------------------------------------------------------

/** One JSON value on one line, with spaces after colons and commas (easy to read and diff). */
function oneLine(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(oneLine).join(', ')}]`
  if (value && typeof value === 'object') {
    const parts = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).map(([k, v]) => `${JSON.stringify(k)}: ${oneLine(v)}`)
    return parts.length ? `{ ${parts.join(', ')} }` : '{}'
  }
  return JSON.stringify(value) ?? 'null'
}

function lines(items: readonly unknown[]): string {
  return items.length ? `[\n${items.map((i) => `    ${oneLine(i)}`).join(',\n')}\n  ]` : '[]'
}

/** A row with its values in field order (id first), leaving out keys it doesn't have. */
function ordered(row: DataRow, fields: readonly DataField[]): DataRow {
  const out: DataRow = { id: row.id }
  for (const f of fields) if (row[f.key] !== undefined) out[f.key] = row[f.key]
  return out
}

/** A field with its settings in reading order: key, label, type, then the rest. */
function orderedField(f: DataField): Record<string, unknown> {
  const { key, label, type, ...rest } = f as DataField & Record<string, unknown>
  const out: Record<string, unknown> = { key, ...(label !== undefined ? { label } : {}), type, ...rest }
  if (Array.isArray(out.fields)) out.fields = (out.fields as DataField[]).map(orderedField)
  return out
}

/** A table as its file holds it: settings first, then one field and one row per line. */
export function serializeDataTable(table: DataTable): string {
  const head: Record<string, unknown> = { format: DATA_FORMAT, version: DATA_VERSION, name: table.name }
  for (const k of ['one', 'icon', 'description', 'title', 'picture', 'stack'] as const) if (table[k] !== undefined && table[k] !== '') head[k] = table[k]
  const top = Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
  top.push(`  "fields": ${lines(table.fields.map(orderedField))}`)
  top.push(`  "rows": ${lines(table.rows.map((r) => ordered(r, table.fields)))}`)
  return `{\n${top.join(',\n')}\n}\n`
}

/** An inventory kind as its file holds it. */
export function serializeInventory(inv: InventoryKind): string {
  const head: Record<string, unknown> = { format: INVENTORY_FORMAT, version: INVENTORY_VERSION, name: inv.name }
  for (const k of ['icon', 'description'] as const) if (inv[k]) head[k] = inv[k]
  head.spaces = inv.spaces
  if (inv.grows) head.grows = true
  head.holds = inv.holds
  if (inv.bag) head.bag = inv.bag
  const top = Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${oneLine(v)}`)
  top.push(`  "slots": ${lines(inv.slots)}`)
  top.push(`  "stats": ${lines(inv.stats)}`)
  top.push(`  "start": ${lines(inv.start)}`)
  return `{\n${top.join(',\n')}\n}\n`
}

export function emptyTable(name: string): DataTable {
  return { format: DATA_FORMAT, version: DATA_VERSION, name, fields: [{ key: 'name', label: 'Name', type: 'text' }], rows: [] }
}

export function emptyInventory(name: string): InventoryKind {
  return { format: INVENTORY_FORMAT, version: INVENTORY_VERSION, name, spaces: 20, holds: [], slots: [], stats: [], start: [] }
}

// --- items ---------------------------------------------------------------------------------------------

/** "weapons/iron-sword" → { table, id }; an id alone gives table ''. */
export function splitItemRef(ref: string): { table: string; id: string } {
  const s = String(ref ?? '').trim()
  const i = s.indexOf('/')
  return i > 0 ? { table: s.slice(0, i), id: s.slice(i + 1) } : { table: '', id: s }
}

/** Whether a row of `table` fits a slot (its tables, and the field condition). */
export function slotTakes(slot: InventorySlot, table: string, row: Record<string, unknown> | null): boolean {
  const t = slot.takes
  if (!t) return true
  if (t.tables?.length && !t.tables.includes(table)) return false
  if (t.field && t.is?.length) {
    const v = row?.[t.field]
    const values = Array.isArray(v) ? v.map(String) : [String(v ?? '')]
    return values.some((x) => t.is!.some((want) => want.toLowerCase() === x.toLowerCase()))
  }
  return true
}

/** Whether an inventory kind takes rows of `table` at all. */
export const inventoryHolds = (inv: Pick<InventoryKind, 'holds'>, table: string): boolean => !inv.holds.length || inv.holds.includes(table)

// --- types for the type check ---------------------------------------------------------------------

function tsType(spec: ValueSpec): string {
  switch (spec.type) {
    case 'number':
      return 'number'
    case 'yesno':
      return 'boolean'
    case 'choice':
      return spec.options.length ? `${spec.options.map((o) => JSON.stringify(o)).join(' | ')} | ''` : 'string'
    case 'list':
      return spec.fields?.length ? `readonly { ${spec.fields.map((f) => `readonly ${f.key}: ${tsType(f)}`).join('; ')} }[]` : `readonly ${tsType(spec.of ?? { type: 'text' })}[]`
    default:
      return 'string'
  }
}

/**
 * The project's tables as TypeScript (written to `.foliage/types/game-data.d.ts` before a type check),
 * so `game.data.get('weapons', 'iron-sword').attack` is a number and a misspelled field is caught.
 */
export function gameDataTypesText(tables: Readonly<Record<string, Pick<DataTable, 'fields' | 'name'>>>): string {
  const lines = Object.entries(tables)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, t]) => `    /** ${t.name.replace(/\*\//g, '')} (data/${id}.data.json) */\n    ${JSON.stringify(id)}: {\n      readonly id: string\n${t.fields.map((f) => `      /** ${(f.label || f.key).replace(/\*\//g, '')}${f.description ? `: ${f.description.replace(/\*\//g, '')}` : ''} */\n      readonly ${f.key}: ${tsType(f)}`).join('\n')}\n    }`)
  return `// Written by Foliage from data/*.data.json before each type check: do not edit.
// The project's tables, so game code reading game.data gets their fields' types.
export {}
declare module 'engine/runtime/data/types' {
  interface GameDataTables {
${lines.join('\n')}
  }
}
`
}
