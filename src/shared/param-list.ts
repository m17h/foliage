/**
 * List parameters: a behavior setting that holds several values (a list of
 * numbers, sounds, reusable objects...) or several small records (a table:
 * each row has the same named fields, e.g. a wave list `{ enemy, count, delay }`
 * or a loot table `{ item, chance }`).
 *
 *   waves: { type: 'list', fields: { enemy: { type: 'object' }, count: { type: 'number', default: 3, min: 1 } }, default: [...] }
 *   lines: { type: 'list', item: { type: 'string', multiline: true }, default: ['Hello!'] }
 *
 * Items are the simple parameter types; their `default` is optional and is
 * what a new item (or a missing record field) gets. Stored values are plain
 * JSON arrays in scene files. Reading never throws: invalid items fall back
 * to the item default, a stored value that is not a list falls back to the
 * whole default, and the count is kept within `min`..`max`.
 *
 * Pure, no imports from behavior.ts (it imports this file), so it can be
 * used anywhere.
 */
import { z } from 'zod'
import { Vec3Schema } from './scene'

/** Most items a list may hold (the inspector stays usable, scene files stay small). */
export const LIST_MAX_ITEMS = 2000
/** Most fields a record (table row) may have. */
export const RECORD_MAX_FIELDS = 40

const hex = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/)
const selectOption = z.union([z.string(), z.object({ value: z.string(), label: z.string().max(80) })])
const itemCommon = {
  /** Column heading (records) or shown instead of the field key. */
  label: z.string().max(80).optional(),
  /** One plain sentence explaining the field. */
  description: z.string().max(400).optional(),
}

/** One item of a list, or one field of a record: the simple parameter types. `default`: what a new item gets. */
export const ListItemSpecSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('number'),
    default: z.number().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().positive().optional(),
    unit: z.string().max(12).optional(),
    ...itemCommon,
  }),
  z.object({ type: z.literal('boolean'), default: z.boolean().optional(), ...itemCommon }),
  z.object({ type: z.literal('string'), default: z.string().optional(), multiline: z.boolean().optional(), ...itemCommon }),
  z.object({ type: z.literal('select'), default: z.string().optional(), options: z.array(selectOption).min(1).max(1000), ...itemCommon }),
  z.object({ type: z.literal('color'), default: hex.optional(), ...itemCommon }),
  z.object({ type: z.literal('vec3'), default: Vec3Schema.optional(), ...itemCommon }),
  z.object({ type: z.literal('entity'), default: z.null().optional(), ...itemCommon }),
  z.object({ type: z.literal('key'), default: z.string().optional(), ...itemCommon }),
  z.object({ type: z.literal('action'), default: z.string().optional(), kind: z.enum(['button', 'direction', 'amount']).optional(), ...itemCommon }),
  z.object({ type: z.literal('object'), default: z.string().optional(), ...itemCommon }),
  z.object({ type: z.literal('sound'), default: z.string().optional(), ...itemCommon }),
  z.object({ type: z.literal('effect'), default: z.string().optional(), ...itemCommon }),
])
export type ListItemSpec = z.infer<typeof ListItemSpecSchema>
export type ListItemType = ListItemSpec['type']

/** Fields of the `list` parameter spec (behavior.ts adds label, description, group... and `checkListSpec`). */
export const listParamShape = {
  type: z.literal('list'),
  /** A list of single values: the type of each item. */
  item: ListItemSpecSchema.optional(),
  /** A table: each item is a record with these named fields (in column order). */
  fields: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'field names are plain words like "count"').max(40), ListItemSpecSchema).optional(),
  default: z.array(z.unknown()).max(LIST_MAX_ITEMS).default([]),
  /** Fewest and most items the user can leave (the inspector disables Add/Remove at the limits). */
  min: z.number().int().min(0).max(LIST_MAX_ITEMS).optional(),
  max: z.number().int().min(1).max(LIST_MAX_ITEMS).optional(),
  /** What one item is called ("Wave"): rows read "Wave 1", "Wave 2" and the button "Add wave". */
  itemLabel: z.string().max(40).optional(),
}

/** The list spec as the functions below need it (a `ParamSpec` of type list fits). */
export interface ListSpec {
  type: 'list'
  item?: ListItemSpec
  fields?: Record<string, ListItemSpec>
  default: readonly unknown[]
  min?: number
  max?: number
  itemLabel?: string
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

function selectValues(spec: Extract<ListItemSpec, { type: 'select' }>): string[] {
  return spec.options.map((option) => (typeof option === 'string' ? option : option.value))
}

/** Extra checks on a declared list: one of `item`/`fields`, a valid default, sensible limits. */
export function checkListSpec(spec: ListSpec, ctx: z.RefinementCtx): void {
  const issue = (message: string, path: (string | number)[] = []) => ctx.addIssue({ code: 'custom', message, path })
  if (!spec.item === !spec.fields) {
    issue('a list needs either `item: { type: ... }` (a list of single values) or `fields: { name: { type: ... }, ... }` (a table), not both')
    return
  }
  if (spec.fields) {
    const count = Object.keys(spec.fields).length
    if (count === 0) issue('`fields` needs at least one field', ['fields'])
    if (count > RECORD_MAX_FIELDS) issue(`at most ${RECORD_MAX_FIELDS} fields`, ['fields'])
  }
  const items = spec.fields ? Object.entries(spec.fields) : [['item', spec.item!] as const]
  for (const [key, item] of items) {
    if (item.type === 'select' && item.default !== undefined && !selectValues(item).includes(item.default)) {
      issue(`default "${item.default}" is not one of the options`, spec.fields ? ['fields', key, 'default'] : ['item', 'default'])
    }
  }
  if (spec.min !== undefined && spec.max !== undefined && spec.min > spec.max) issue('`min` is larger than `max`', ['min'])
  // A default shorter than `min` is fine: reading fills it up with new items.
  const problem = listProblem(spec, spec.default, 'default', { ignoreMin: true })
  if (problem) issue(problem, ['default'])
}

// --- reading -----------------------------------------------------------------------------

/** What a new item (or a missing record field) gets: the item's `default`, else 0 / off / empty / the first option. */
export function itemDefault(spec: ListItemSpec): unknown {
  if (spec.default !== undefined) return spec.type === 'vec3' ? [...spec.default] : spec.default
  switch (spec.type) {
    case 'number':
      return Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, 0))
    case 'boolean':
      return false
    case 'select':
      return selectValues(spec)[0]
    case 'color':
      return '#ffffff'
    case 'vec3':
      return [0, 0, 0]
    case 'entity':
      return null
    default:
      return ''
  }
}

/** True when `value` is a valid stored value for the item as it is (numbers out of range still count: they are clamped). */
function itemAccepts(spec: ListItemSpec, value: unknown): boolean {
  switch (spec.type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'select':
      return typeof value === 'string' && selectValues(spec).includes(value)
    case 'color':
      return typeof value === 'string' && hex.safeParse(value).success
    case 'vec3':
      return Array.isArray(value) && value.length === 3 && value.every((v) => typeof v === 'number' && Number.isFinite(v))
    case 'entity':
      return value === null || (typeof value === 'string' && value.length > 0)
    default:
      return typeof value === 'string'
  }
}

/** Value of one item (or record field): the stored value when valid (numbers clamped), else the item default. */
export function resolveItem(spec: ListItemSpec, stored: unknown): unknown {
  if (stored === undefined || !itemAccepts(spec, stored)) return itemDefault(spec)
  if (spec.type === 'number') return Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, stored as number))
  if (spec.type === 'vec3') return [...(stored as number[])]
  return stored
}

/** One record with every field: stored fields when valid, the rest from the field defaults. Extra keys are left out. */
export function resolveRecord(fields: Record<string, ListItemSpec>, stored: unknown): Record<string, unknown> {
  const record = isPlainObject(stored) ? stored : {}
  const out: Record<string, unknown> = {}
  for (const [key, spec] of Object.entries(fields)) out[key] = resolveItem(spec, Object.hasOwn(record, key) ? record[key] : undefined)
  return out
}

/** A fresh item for the list: the item default, or a record of field defaults. */
export function newListItem(spec: ListSpec): unknown {
  return spec.fields ? resolveRecord(spec.fields, undefined) : spec.item ? itemDefault(spec.item) : null
}

function resolveEntry(spec: ListSpec, stored: unknown): unknown {
  if (spec.fields) return resolveRecord(spec.fields, stored)
  return spec.item ? resolveItem(spec.item, stored) : stored
}

/**
 * Value of a list parameter: the stored array (each item resolved) or the
 * default when nothing valid is stored, cut to `max` and filled up to `min`
 * with new items. Always a fresh array. Never throws.
 */
export function resolveList(spec: ListSpec, stored: unknown): unknown[] {
  const source = Array.isArray(stored) ? stored : Array.isArray(spec.default) ? spec.default : []
  const max = Math.min(spec.max ?? LIST_MAX_ITEMS, LIST_MAX_ITEMS)
  const out = source.slice(0, max).map((value) => resolveEntry(spec, value))
  while (out.length < (spec.min ?? 0)) out.push(newListItem(spec))
  return out
}

/**
 * A list as it is written back after an edit: like `resolveList`, but rows
 * keep keys the code no longer declares (so a field that comes back finds its
 * values again).
 */
export function normalizeListValue(spec: ListSpec, value: readonly unknown[]): unknown[] {
  const max = Math.min(spec.max ?? LIST_MAX_ITEMS, LIST_MAX_ITEMS)
  const out = value.slice(0, max).map((entry) => {
    if (!spec.fields) return spec.item ? resolveItem(spec.item, entry) : entry
    const resolved = resolveRecord(spec.fields, entry)
    if (!isPlainObject(entry)) return resolved
    for (const [key, extra] of Object.entries(entry)) if (!Object.hasOwn(spec.fields, key)) Object.defineProperty(resolved, key, { value: extra, enumerable: true, writable: true, configurable: true })
    return resolved
  })
  while (out.length < (spec.min ?? 0)) out.push(newListItem(spec))
  return out
}

// --- messages for the AI ---------------------------------------------------------------

/** Plain description of what an item holds: "number 0–1", "one of: easy, hard", "object id or null". */
export function describeItemType(spec: ListItemSpec): string {
  switch (spec.type) {
    case 'number': {
      const range = spec.min !== undefined && spec.max !== undefined ? ` ${spec.min}–${spec.max}` : spec.min !== undefined ? ` ≥ ${spec.min}` : spec.max !== undefined ? ` ≤ ${spec.max}` : ''
      return `number${range}${spec.unit ? ` ${spec.unit}` : ''}`
    }
    case 'boolean':
      return 'true/false'
    case 'string':
      return 'text'
    case 'select':
      return `one of: ${selectValues(spec).slice(0, 12).join(', ')}`
    case 'color':
      return 'color like "#ff8800"'
    case 'vec3':
      return '[x, y, z]'
    case 'entity':
      return 'object id or null'
    case 'key':
      return 'key code like "Space"'
    case 'action':
      return 'input action id'
    case 'object':
      return 'reusable object path'
    case 'sound':
      return 'sound'
    case 'effect':
      return 'effect'
  }
}

/** "enemy (reusable object path), count (number 1–50)". */
export function describeFields(fields: Record<string, ListItemSpec>): string {
  return Object.entries(fields)
    .map(([key, spec]) => `${key} (${describeItemType(spec)})`)
    .join(', ')
}

function shortJson(value: unknown): string {
  try {
    const text = JSON.stringify(value)
    if (text === undefined) return String(value)
    return text.length > 40 ? `${text.slice(0, 39)}…` : text
  } catch {
    return String(value)
  }
}

/**
 * Why a value cannot be stored for a list parameter, as one plain sentence
 * naming the allowed shape, or null when it fits. Record items may leave
 * fields out (they get the field defaults); numbers out of range are fine
 * (they are clamped when read).
 */
export function listProblem(spec: ListSpec, value: unknown, name: string, options: { ignoreMin?: boolean } = {}): string | null {
  const shape = spec.fields ? `objects with fields ${describeFields(spec.fields)}` : spec.item ? `${describeItemType(spec.item)} values` : 'values'
  if (!Array.isArray(value)) return `${name} is a list: give an array of ${shape}.`
  const max = Math.min(spec.max ?? LIST_MAX_ITEMS, LIST_MAX_ITEMS)
  if (value.length > max) return `${name} has ${value.length} items; at most ${max} are allowed.`
  if (!options.ignoreMin && spec.min !== undefined && value.length < spec.min) return `${name} has ${value.length} items; it needs at least ${spec.min}.`
  for (const [i, entry] of value.entries()) {
    if (spec.fields) {
      if (!isPlainObject(entry)) return `${name}[${i}] must be an object with fields ${describeFields(spec.fields)}; got ${shortJson(entry)}.`
      for (const key of Object.keys(entry)) {
        if (!Object.hasOwn(spec.fields, key)) return `${name}[${i}] has unknown field "${key}". Allowed fields: ${describeFields(spec.fields)}.`
        const field = spec.fields[key]!
        if (!itemAccepts(field, entry[key])) return `${name}[${i}].${key} must be ${describeItemType(field)}; got ${shortJson(entry[key])}.`
      }
    } else if (spec.item && !itemAccepts(spec.item, entry)) {
      return `${name}[${i}] must be ${describeItemType(spec.item)}; got ${shortJson(entry)}.`
    }
  }
  return null
}

/**
 * First list value in a behaviors patch (`{ Spawner: { waves: [...] } }`)
 * that does not fit its behavior's declared list, as a message for the AI;
 * null when all fit or the behaviors are not known. Other parameter types
 * are not checked here (they fall back to their defaults when read).
 */
export function behaviorListProblem(
  behaviors: unknown,
  infoOf: (name: string) => { params: Record<string, { type: string }> } | undefined,
): string | null {
  if (!isPlainObject(behaviors)) return null
  for (const [name, params] of Object.entries(behaviors)) {
    if (!isPlainObject(params)) continue
    const info = infoOf(name)
    if (!info) continue
    for (const [key, value] of Object.entries(params)) {
      const spec = Object.hasOwn(info.params, key) ? info.params[key] : undefined
      if (!spec || spec.type !== 'list' || value === null) continue
      const problem = listProblem(spec as unknown as ListSpec, value, `behaviors.${name}.${key}`)
      if (problem) return problem
    }
  }
  return null
}
