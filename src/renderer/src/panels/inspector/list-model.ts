/**
 * Pure rules behind list and table parameters on behavior cards: the edits
 * (set a cell, add, remove, duplicate, move), how they apply to each selected
 * object's own list, multi-selection merging per cell, layout choice, and the
 * short texts rows and summaries show.
 *
 * No React, no stores: unit tested in list-model.test.ts.
 */
import type { ParamSpec } from '@shared/behavior'
import { keyDisplayName } from '@shared/key-names'
import { effectDisplayName } from '@shared/effects/refs'
import { LIST_MAX_ITEMS, itemDefault, newListItem, normalizeListValue, resolveList, type ListItemSpec } from '@shared/param-list'
import type { Entity } from '@shared/scene'
import type { EntityPatch } from '@shared/scene-ops'
import { deepEqual, humanizeParamKey, setParamPatch, storedValue, type Overrides } from './behavior-model'

export type ListParamSpec = Extract<ParamSpec, { type: 'list' }>

export type ListEdit =
  | { kind: 'set'; index: number; field?: string; value: unknown }
  | { kind: 'add' }
  | { kind: 'remove'; index: number }
  | { kind: 'duplicate'; index: number }
  | { kind: 'move'; from: number; to: number }

export function listMax(spec: ListParamSpec): number {
  return Math.min(spec.max ?? LIST_MAX_ITEMS, LIST_MAX_ITEMS)
}

/** An item spec as a full parameter spec (with a default), so the regular controls can edit it. */
export function itemAsParam(item: ListItemSpec): ParamSpec {
  return { ...item, default: itemDefault(item) } as ParamSpec
}

/**
 * The list edits start from: a stored array (rows keep keys the code no
 * longer declares), else what is read (the default when nothing valid is stored).
 */
export function workingList(spec: ListParamSpec, stored: unknown): unknown[] {
  return Array.isArray(stored) ? normalizeListValue(spec, stored) : resolveList(spec, stored)
}

const clone = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T))

/** The list after one edit, or null when it changes nothing or the limits forbid it. */
export function applyListEdit(spec: ListParamSpec, list: readonly unknown[], edit: ListEdit): unknown[] | null {
  const inRange = (i: number) => Number.isInteger(i) && i >= 0 && i < list.length
  const next = list.slice()
  switch (edit.kind) {
    case 'set': {
      if (!inRange(edit.index)) return null
      if (edit.field !== undefined) {
        if (!spec.fields || !Object.hasOwn(spec.fields, edit.field)) return null
        const row = list[edit.index]
        const record = row && typeof row === 'object' && !Array.isArray(row) ? (row as Record<string, unknown>) : {}
        if (deepEqual(record[edit.field], edit.value)) return null
        next[edit.index] = { ...record, [edit.field]: edit.value }
      } else {
        if (spec.fields || deepEqual(list[edit.index], edit.value)) return null
        next[edit.index] = edit.value
      }
      return next
    }
    case 'add':
      if (list.length >= listMax(spec)) return null
      next.push(newListItem(spec))
      return next
    case 'remove':
      if (!inRange(edit.index) || list.length <= (spec.min ?? 0)) return null
      next.splice(edit.index, 1)
      return next
    case 'duplicate':
      if (!inRange(edit.index) || list.length >= listMax(spec)) return null
      next.splice(edit.index + 1, 0, clone(list[edit.index]))
      return next
    case 'move': {
      const to = Math.max(0, Math.min(list.length - 1, edit.to))
      if (!inRange(edit.from) || to === edit.from) return null
      const [item] = next.splice(edit.from, 1)
      next.splice(to, 0, item)
      return next
    }
  }
}

/**
 * Patch applying one edit to an object's own list (multi-selection: each
 * object edits its list; a row it doesn't have is left alone). Null when
 * nothing changes.
 */
export function listEditPatch(entity: Entity, behavior: string, key: string, spec: ListParamSpec, edit: ListEdit): EntityPatch | null {
  const behaviors = entity.components.behaviors
  if (!behaviors || !Object.hasOwn(behaviors, behavior)) return null
  const list = workingList(spec, storedValue(behaviors[behavior], key))
  const next = applyListEdit(spec, list, edit)
  return next ? setParamPatch(entity, behavior, key, spec, next) : null
}

// --- multi-selection --------------------------------------------------------------------

export interface MergedList {
  /** Rows shown: the primary object's (last selected). */
  items: unknown[]
  /** Some selected object has a different list. */
  mixed: boolean
  /** Some selected object has a different number of items. */
  lengthsDiffer: boolean
  /** Cells whose value differs between the selected objects: "2" (simple item) or "2.count". */
  mixedCells: ReadonlySet<string>
  /** At least one object stores its own list. */
  overridden: boolean
}

export function cellKey(index: number, field?: string): string {
  return field === undefined ? String(index) : `${index}.${field}`
}

export function mergeList(spec: ListParamSpec, key: string, overridesList: readonly (Overrides | undefined)[]): MergedList {
  const lists = overridesList.map((o) => resolveList(spec, storedValue(o, key)))
  const items = lists.length ? lists[lists.length - 1]! : resolveList(spec, undefined)
  const mixedCells = new Set<string>()
  const fields = spec.fields ? Object.keys(spec.fields) : null
  for (const list of lists) {
    if (list === items) continue
    items.forEach((item, i) => {
      if (!fields) {
        if (i >= list.length || !deepEqual(list[i], item)) mixedCells.add(cellKey(i))
        return
      }
      const other = list[i] as Record<string, unknown> | undefined
      for (const field of fields) if (!other || !deepEqual(other[field], (item as Record<string, unknown>)[field])) mixedCells.add(cellKey(i, field))
    })
  }
  const lengthsDiffer = lists.some((l) => l.length !== items.length)
  return {
    items,
    mixed: lengthsDiffer || mixedCells.size > 0,
    lengthsDiffer,
    mixedCells,
    overridden: overridesList.some((o) => !!o && Object.hasOwn(o, key)),
  }
}

/** A stored value that is not a list (an older version of the behavior saved something else): shown, kept until the list is edited. */
export function storedMismatch(overrides: Overrides | undefined, key: string): unknown {
  const stored = storedValue(overrides, key)
  return stored === undefined || Array.isArray(stored) ? undefined : stored
}

// --- layout and words ---------------------------------------------------------------------

/**
 * Tables with a few short fields show as columns (one line per row); longer
 * ones (more fields, vectors, long text) fold each row to a one-line summary
 * that opens to the fields.
 */
export function tableLayout(fields: Record<string, ListItemSpec>): 'columns' | 'folded' {
  const specs = Object.values(fields)
  if (specs.length > 3) return 'folded'
  return specs.some((f) => f.type === 'vec3' || (f.type === 'string' && f.multiline)) ? 'folded' : 'columns'
}

/** What one item is called, lower case for buttons: "wave", or "item". */
export function itemWord(spec: ListParamSpec): string {
  const word = spec.itemLabel?.trim()
  return word ? word.charAt(0).toLowerCase() + word.slice(1) : 'item'
}

function plural(word: string): string {
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`
  if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`
  return `${word}s`
}

/** "3 waves", "1 wave", "No items". */
export function countText(spec: ListParamSpec, count: number): string {
  const word = itemWord(spec)
  if (count === 0) return `No ${plural(word)}`
  return `${count} ${count === 1 ? word : plural(word)}`
}

/** Row heading: "Wave 2" with an item label, else just "2". */
export function rowTitle(spec: ListParamSpec, index: number): string {
  const word = spec.itemLabel?.trim()
  return word ? `${word.charAt(0).toUpperCase()}${word.slice(1)} ${index + 1}` : String(index + 1)
}

/** A row in a sentence: "wave 2", "item 3". */
export function rowName(spec: ListParamSpec, index: number): string {
  return `${itemWord(spec)} ${index + 1}`
}

export function fieldLabel(key: string, field: ListItemSpec): string {
  return field.label?.trim() || humanizeParamKey(key)
}

/** A file path's short name: "assets/objects/slime.object.json" -> "slime", "builtin:coin" -> "coin". */
function shortName(path: string): string {
  const base = path.replace(/^builtin:/, '').split('/').pop() ?? path
  return base.replace(/\.(object|sound)\.json$/i, '').replace(/\.[a-z0-9]+$/i, '')
}

/** A value as a row summary shows it ("Slime", "5 s", "On", "Flying"). */
export function itemText(spec: ListItemSpec, value: unknown, entityName?: (id: string) => string | undefined): string {
  switch (spec.type) {
    case 'number': {
      const n = typeof value === 'number' ? Math.round(value * 1000) / 1000 : 0
      const unit = spec.unit ? (/^[°%×]/.test(spec.unit) ? spec.unit : ` ${spec.unit}`) : ''
      return `${n}${unit}`
    }
    case 'boolean':
      return value ? 'On' : 'Off'
    case 'select': {
      const option = spec.options.find((o) => (typeof o === 'string' ? o : o.value) === value)
      if (!option) return String(value ?? '')
      return typeof option === 'string' ? option.charAt(0).toUpperCase() + option.slice(1) : option.label
    }
    case 'vec3':
      return Array.isArray(value) ? value.map((v) => Math.round(Number(v) * 100) / 100).join(', ') : ''
    case 'entity':
      return typeof value === 'string' ? (entityName?.(value) ?? value) : 'None'
    case 'key':
      return typeof value === 'string' && value ? keyDisplayName(value) : 'None'
    case 'object':
    case 'sound':
      return typeof value === 'string' && value ? shortName(value) : 'None'
    case 'effect':
      return typeof value === 'string' && value ? effectDisplayName(value) : 'None'
    default: {
      const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
      if (!text) return spec.type === 'string' ? '(empty)' : 'None'
      return text.length > 28 ? `${text.slice(0, 27)}…` : text
    }
  }
}

/** One-line summary of a folded row: its first few field values. */
export function recordSummary(fields: Record<string, ListItemSpec>, record: unknown, entityName?: (id: string) => string | undefined): string {
  const row = record && typeof record === 'object' ? (record as Record<string, unknown>) : {}
  return Object.entries(fields)
    .slice(0, 3)
    .map(([key, spec]) => itemText(spec, row[key], entityName))
    .join(' · ')
}

/** The default as the reset tooltip says it: "2 waves" or "empty". */
export function defaultText(spec: ListParamSpec): string {
  const count = resolveList(spec, undefined).length
  return count === 0 ? 'empty' : countText(spec, count)
}
