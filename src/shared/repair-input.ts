/**
 * Reading a tool call the way it was meant. A field named almost right, a number sent as text, one thing where a
 * list belongs, a color by its name, a field nobody knows: none of that is a reason to refuse a whole call. The
 * schema's own complaints say what is wrong and where; each has at most one harmless reading, which is taken and
 * said in a note. What could mean two things stays an error (explained by explainIssues).
 */
import { z } from 'zod'
import { COLOR_NAMES } from './color-names'
import { jsonOf, schemaAt, type Json } from './schema-at'

export type LenientResult<T> = { success: true; data: T; /** What was given, put right (before the schema's own defaults and transforms). */ input: unknown; notes: string[] } | { success: false; error: z.ZodError; data: unknown; notes: string[] }

type Issue = z.core.$ZodIssue
type Holder = Record<PropertyKey, unknown>

const ROUNDS = 12

/** The parts of an object, which belong in its `components` (checked against the scene format by a test). */
export const COMPONENT_WORDS = new Set([
  'mesh', 'model', 'sprite', 'light', 'camera', 'body', 'collider', 'terrain', 'tilemap', 'effect', 'surface', 'decal', 'sound', 'links', 'uiPlace', 'path', 'joint', 'sequence', 'water', 'behaviors',
])

/** The data checked against the schema; when that fails, checked again with what is plainly meant put right (and said in `notes`). */
export function parseLenient<S extends z.ZodType>(schema: S, input: unknown): LenientResult<z.output<S>> {
  const first = schema.safeParse(input)
  if (first.success) return { success: true, data: first.data, input, notes: [] }
  let json: Json | null = null
  const at = (path: readonly PropertyKey[], data: unknown) => {
    try {
      return schemaAt((json ??= jsonOf(schema)), path, data)
    } catch {
      return null
    }
  }
  const fixed = repair((data) => schema.safeParse(data), input, first.error.issues, at, 0)
  const result = schema.safeParse(fixed.data)
  return result.success
    ? { success: true, data: result.data, input: fixed.data, notes: fixed.notes }
    // What was sent, and everything about it: half a repair would hide what else was wrong.
    : { success: false, error: first.error, data: input, notes: [] }
}

interface Fixed { data: unknown; notes: string[] }
type Check = (data: unknown) => { success: boolean; error?: z.ZodError }
type SchemaAt = (path: readonly PropertyKey[], data: unknown) => Json | null

function repair(check: Check, input: unknown, issues: readonly Issue[], at: SchemaAt, depth: number): Fixed {
  let data = clone(input)
  const notes: string[] = []
  let left = issues
  for (let round = 0; round < ROUNDS && left.length; round++) {
    let changed = false
    // Names first: a field that is missing is often there under another name.
    for (const issue of [...left].sort((a, b) => Number(b.code === 'unrecognized_keys') - Number(a.code === 'unrecognized_keys'))) {
      if (issue.code === 'invalid_union' && depth < 3) {
        const branch = bestBranch(check, data, issue, at, depth)
        if (branch) {
          data = branch.data
          notes.push(...branch.notes)
          changed = true
          continue
        }
      }
      const root: Holder = { root: data }
      const note = fix(root, issue, at)
      if (note === null) continue
      data = root.root
      if (note) notes.push(note)
      changed = true
    }
    if (!changed) break
    const again = check(data)
    if (again.success) break
    left = again.error!.issues
  }
  return { data, notes: [...new Set(notes)] }
}

/** A union refused every one of its forms: the first form that a repair makes fit, with the fewest changes. */
function bestBranch(check: Check, data: unknown, issue: Issue & { code: 'invalid_union' }, at: SchemaAt, depth: number): Fixed | null {
  const before = count(check(data))
  let best: Fixed | null = null
  for (const errors of (issue.errors ?? []) as Issue[][]) {
    if (!errors.length) continue
    // Only this form's complaints, put right one after the other; the rest of the call is left as it is.
    let tried: Fixed = { data, notes: [] }
    const root: Holder = { root: clone(data) }
    const notes: string[] = []
    let ok = true
    // Names first: a field that is missing is often there under another name.
    for (const inner of [...errors].sort((a, b) => Number(b.code === 'unrecognized_keys') - Number(a.code === 'unrecognized_keys'))) {
      const placed = { ...inner, path: [...issue.path, ...inner.path] } as Issue
      if (placed.code === 'invalid_union') {
        const deeper = depth < 2 ? bestBranch(check, root.root, placed as Issue & { code: 'invalid_union' }, at, depth + 1) : null
        if (!deeper) { ok = false; break }
        root.root = deeper.data
        notes.push(...deeper.notes)
        continue
      }
      if (inner.code === 'invalid_type' && inner.path.length && given(data, placed.path) === undefined && given(root.root, placed.path) !== undefined) continue
      const note = fix(root, placed, at)
      if (note === null) { ok = false; break }
      if (note) notes.push(note)
    }
    if (!ok) continue
    tried = { data: root.root, notes }
    if (count(check(tried.data)) < before && (!best || notes.length < best.notes.length)) best = tried
  }
  return best
}

const given = (data: unknown, path: readonly PropertyKey[]) => path.reduce<unknown>((d, key) => (d && typeof d === 'object' ? (d as Holder)[key] : undefined), data)
const count = (result: { success: boolean; error?: z.ZodError }) => (result.success ? 0 : result.error!.issues.length)

const clone = (value: unknown): unknown => (Array.isArray(value) ? value.map(clone)
  : value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clone(v)]))
    : value)

const show = (value: unknown) => {
  const text = JSON.stringify(value) ?? String(value)
  return text.length > 60 ? `${text.slice(0, 57)}...` : text
}
const where = (path: readonly PropertyKey[]) => path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`)).join('').replace(/^\./, '') || 'the call'

/** One complaint put right in place. The note, '' for a change not worth a word, null when nothing is plainly meant. */
function fix(root: Holder, issue: Issue, at: SchemaAt): string | null {
  const path = ['root', ...issue.path]
  let holder: Holder = root
  for (const key of path.slice(0, -1)) {
    const next = holder[key]
    if (!next || typeof next !== 'object') return null
    holder = next as Holder
  }
  const key = path.at(-1)!
  const value = holder[key]
  const name = where(issue.path)
  const set = (next: unknown, note: string) => {
    holder[key] = next
    return note
  }
  switch (issue.code) {
    case 'unrecognized_keys': {
      const target = value as Holder
      const allowed = Object.keys((at(issue.path, root.root)?.properties as Json | undefined) ?? {})
      const prefix = issue.path.length ? `${name}: ` : ''
      const free = () => allowed.filter((k) => !(k in target))
      const inside = (wrong: string) => insideOf(allowed, wrong, target, (part) => at([...issue.path, part], root.root))
      // Nothing here is known: leaving it all out would be doing nothing and calling it done.
      if (issue.keys.length === Object.keys(target).length && issue.keys.every((wrong) => !closest(wrong, free()) && !inside(wrong) && !(COMPONENT_WORDS.has(wrong) && (allowed.includes('components') || allowed.includes('patch'))))) return null
      // A part of an object given both beside `components` and in them: which one counts is not ours to choose.
      const own = target.components as Holder | undefined
      if (allowed.includes('components') && own && typeof own === 'object' && issue.keys.some((wrong) => COMPONENT_WORDS.has(wrong) && wrong in own)) return null
      const notes = issue.keys.map((wrong) => {
        const placed = intoComponents(allowed, wrong, target)
        if (placed) return `${prefix}put "${wrong}" in "${placed}"`
        const meant = closest(wrong, free())
        const part = meant ? null : inside(wrong)
        if (part) target[part] = { ...(target[part] as object | undefined), [wrong]: target[wrong] }
        if (meant) target[meant] = target[wrong]
        delete target[wrong]
        return part ? `${prefix}put "${wrong}" in "${part}"` : meant ? `${prefix}read "${wrong}" as "${meant}"` : `${prefix}ignored "${wrong}", not a field here${allowed.length ? ` (fields: ${allowed.slice(0, 24).join(', ')}${allowed.length > 24 ? '...' : ''})` : ''}`
      })
      return notes.join('; ')
    }
    case 'invalid_type':
      return retyped(issue.expected, value, key, holder, set, name, at(issue.path, root.root))
    case 'invalid_value': {
      const words = issue.values.filter((v): v is string => typeof v === 'string')
      if (typeof value !== 'string') {
        const same = issue.values.find((v) => String(v) === String(value))
        return same === undefined ? null : set(same, '')
      }
      const meant = closest(value, words) ?? issue.values.find((v) => String(v) === value)
      return meant === undefined || meant === null ? null : set(meant, `${name}: read ${show(value)} as ${show(meant)}`)
    }
    case 'invalid_format': {
      const pattern = (issue as { pattern?: string }).pattern
      const color = typeof value === 'string' ? hexColor(value) : null
      if (!pattern || !color) return null
      const expression = regexOf(pattern)
      const fits = [color, color.slice(0, 7)].find((c) => expression?.test(c))
      return fits ? set(fits, `${name}: ${show(value)} is ${fits}`) : null
    }
    case 'too_big':
    case 'too_small': {
      if (issue.origin === 'array' && Array.isArray(value) && issue.code === 'too_small') return vector(value, key, set, name, Number(issue.minimum))
      if (typeof value !== 'number') return null
      const bound = Number(issue.code === 'too_big' ? issue.maximum : issue.minimum)
      // A place (x, y) past the edge is another place, and a value far off is another unit: only a near miss is brought in.
      if (issue.code === 'too_small' && bound > 1 && value < bound / 3) return null
      if (issue.inclusive === false || !Number.isFinite(bound) || /^(x|y|z)$/.test(String(key)) || Math.abs(value - bound) > Math.max(1, Math.abs(bound)) * 4) return null
      return set(bound, `${name}: ${value} is ${issue.code === 'too_big' ? 'over' : 'under'} what works here, used ${bound}`)
    }
    default:
      return null
  }
}

function retyped(expected: string, value: unknown, key: PropertyKey, holder: Holder, set: (next: unknown, note: string) => string, name: string, field: Json | null): string | null {
  // "Nothing" said out loud, where leaving the field out says it.
  if (value === null && !Array.isArray(holder) && key !== 'root') {
    delete holder[key]
    return ''
  }
  if (value === undefined) return null
  if (typeof value === 'string' && expected !== 'string' && /^\s*[[{]/.test(value)) {
    try {
      return set(JSON.parse(value), '')
    } catch {
      return null
    }
  }
  switch (expected) {
    case 'number':
    case 'int': {
      if (typeof value === 'number') return Number.isFinite(value) ? set(Math.round(value), `${name}: ${value} rounded to ${Math.round(value)}`) : null
      if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value.trim().replace(/(px|ms|s|m|%|°)$/, ''))) && !value.trim().endsWith('%')) return set(Number(value.trim().replace(/(px|ms|s|m|°)$/, '')), '')
      if (typeof value === 'boolean') return null
      // {"intensity": 0.5} where the strength itself belongs.
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const own = Object.entries(value)
        return own.length === 1 && /^(?:value|amount|strength|intensity|size)$/.test(own[0]![0]) && typeof own[0]![1] === 'number' ? set(own[0]![1], `${name}: read ${own[0]![0]} as the value itself`) : null
      }
      return Array.isArray(value) && value.length === 1 && typeof value[0] === 'number' ? set(value[0], '') : null
    }
    case 'string':
      if (typeof value === 'number' || typeof value === 'boolean') return set(String(value), '')
      return Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string') ? set(value.join('\n'), `${name}: the list was read as lines of text`) : null
    case 'boolean':
      if (value === 'true' || value === 1 || value === 'yes' || value === 'on') return set(true, '')
      return value === 'false' || value === 0 || value === 'no' || value === 'off' ? set(false, '') : null
    case 'array':
    case 'tuple': {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const v = value as Holder
        if (typeof v.x === 'number' && typeof v.y === 'number') return set(typeof v.z === 'number' ? [v.x, v.y, v.z] : [v.x, v.y], '')
      }
      const size = Array.isArray(field?.prefixItems) ? field.prefixItems.length : 0
      if (size && typeof value === 'number') {
        // One number for all three: a size. A turn in a 2D scene is about z.
        if (/scale|size/i.test(String(key))) return set(Array(size).fill(value), '')
        return /rotation/i.test(String(key)) && size === 3 ? set([0, 0, value], `${name}: ${value} read as [0, 0, ${value}]`) : null
      }
      return size ? null : set([value], '')
    }
    case 'object':
    case 'record':
      return Array.isArray(value) && value.length === 1 && value[0] && typeof value[0] === 'object' ? set(value[0], '') : null
    default:
      return null
  }
}

/** [x, y] where three numbers belong: the third is what a flat game leaves out. */
function vector(value: unknown[], key: PropertyKey, set: (next: unknown, note: string) => string, name: string, size: number): string | null {
  if (size !== 3 || value.length !== 2 || !value.every((v) => typeof v === 'number')) return null
  const third = /scale/i.test(String(key)) ? 1 : /position|offset|^at$|^from$/i.test(String(key)) ? 0 : null
  return third === null ? null : set([...value, third], `${name}: read as [${[...value, third].join(', ')}]`)
}

/** Words people use for what is called something else here; only where the other word is one of the choices. */
const SAME: Record<string, readonly string[]> = { origin: ['file'], none: ['off'], off: ['none'], centre: ['center'], middle: ['center', 'middle'], center: ['middle'], grey: ['gray'], circle: ['round', 'sphere'], square: ['box'], cube: ['box'], ball: ['sphere'] }
/** A field one step too high ("position" beside "transform"): the one part here that has it. */
/** A part of an object ("mesh", "behaviors") given beside `components` (or beside the `patch` that holds them): moved into them. Where it went, or null. */
function intoComponents(allowed: readonly string[], field: string, target: Holder): string | null {
  if (!COMPONENT_WORDS.has(field)) return null
  const object = (v: unknown): v is Holder => !!v && typeof v === 'object' && !Array.isArray(v)
  const put = (holder: Holder): boolean => {
    const there = holder.components
    if (there !== undefined && (!object(there) || field in there)) return false
    holder.components = { ...(there as Holder | undefined), [field]: target[field] }
    delete target[field]
    return true
  }
  if (allowed.includes('components')) return put(target) ? 'components' : null
  if (!allowed.includes('patch') || (target.patch !== undefined && !object(target.patch))) return null
  const patch = { ...(target.patch as Holder | undefined) }
  if (!put(patch)) return null
  target.patch = patch
  return 'patch.components'
}

function insideOf(allowed: readonly string[], field: string, target: Holder, at: (part: string) => Json | null): string | null {
  const parts = allowed.filter((part) => {
    const there = target[part]
    if (there !== undefined && (!there || typeof there !== 'object' || Array.isArray(there) || field in there)) return false
    const s = at(part)
    return s?.type === 'object' && field in ((s.properties as Json | undefined) ?? {})
  })
  return parts.length === 1 ? parts[0]! : null
}

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
/** The one known word that `word` can only mean: the same but for case and dashes, a plural, or a slip of the pen. */
export function closest(word: string, known: readonly string[]): string | null {
  const w = plain(word)
  if (!w) return null
  const one = (list: string[]) => (list.length === 1 ? list[0]! : null)
  const same = one(known.filter((k) => plain(k) === w))
  if (same) return same
  const plural = one(known.filter((k) => plain(k) === `${w}s` || `${plain(k)}s` === w))
  if (plural) return plural
  const other = one((SAME[w] ?? []).filter((k) => known.includes(k)))
  if (other) return other
  const allowed = w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0
  return allowed ? one(known.filter((k) => distance(plain(k), w) <= allowed)) : null
}

/** Letters changed, added, left out or swapped with their neighbor. */
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 9
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (__, j) => (i && j ? 0 : i + j)))
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    const same = a[i - 1] === b[j - 1] ? 0 : 1
    d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + same)
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1)
  }
  return d[a.length]![b.length]!
}

/** A color however it is written (a name, "rgb(…)", without its #) as "#rrggbb" ("#rrggbbaa" when see-through), or null. */
export function hexColor(text: string): string | null {
  const t = text.trim().toLowerCase()
  const named = COLOR_NAMES.get(t.replace(/[\s_-]/g, ''))
  if (named) return named
  const bare = /^(?:#|0x)?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(t)?.[1]
  if (bare) return `#${bare.length < 6 ? [...bare].map((c) => c + c).join('') : bare}`
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/.exec(t)
  if (!rgb) return null
  const byte = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
  const alpha = rgb[4] === undefined ? 1 : Number(rgb[4]) / (rgb[5] ? 100 : 1)
  return `#${byte(Number(rgb[1]))}${byte(Number(rgb[2]))}${byte(Number(rgb[3]))}${alpha < 1 ? byte(alpha * 255) : ''}`
}

function regexOf(pattern: string): RegExp | null {
  const parts = /^\/([\s\S]*)\/([a-z]*)$/.exec(pattern)
  try {
    return parts ? new RegExp(parts[1]!, parts[2]!.replace('g', '')) : new RegExp(pattern)
  } catch {
    return null
  }
}

/** The notes of a repaired call as one line for its answer ('' when there are none). */
export function repairNote(notes: readonly string[]): string {
  return notes.length ? `Read as meant: ${notes.slice(0, 12).join('; ')}${notes.length > 12 ? `; and ${notes.length - 12} more` : ''}.` : ''
}

// --- inside a running call --------------------------------------------------------------------------

/** What was read as meant since the last call took it (the editor's side of a call says it with its answer). */
let heard: string[] = []

/** Notes for the answer of the call that runs. */
export function sayRead(notes: readonly string[], name = ''): void {
  heard.push(...notes.map((text) => (name ? `${name}: ${text}` : text)))
}

/** Like `schema.parse`, but read as meant: the notes go with the answer of the call that runs; a readable error when it cannot be read. */
export function parseMeant<S extends z.ZodType>(schema: S, value: unknown, name = ''): z.output<S> {
  return readMeant(schema, value, name).data
}

/** The same, with `input`: what was given, put right, without the schema's defaults (for a change that keeps what it does not mention). */
export function readMeant<S extends z.ZodType>(schema: S, value: unknown, name = ''): { data: z.output<S>; input: unknown } {
  const read = parseLenient(schema, value)
  if (!read.success) {
    throw new Error(read.error.issues.slice(0, 4).map((issue) => {
      const field = issue.path.length ? `${name ? `${name}.` : ''}${issue.path.join('.')}` : name || 'the call'
      const at = schemaAt(jsonOf(schema), issue.path, read.data)
      if (issue.code === 'unrecognized_keys') {
        const here = schemaAt(jsonOf(schema), issue.path, read.data)
        return `${field}: unknown field${issue.keys.length > 1 ? 's' : ''} ${issue.keys.join(', ')}. Allowed: ${Object.keys((here?.properties as Json | undefined) ?? {}).join(', ')}.`
      }
      const words = Array.isArray(at?.enum) ? ` (one of: ${at.enum.join(', ')})` : ''
      return `${field}: ${issue.message}${words && !issue.message.includes('expected one of') ? words : ''}`
    }).join('; '))
  }
  sayRead(read.notes, name)
  return read
}

/** The notes so far, as one line ('' when there are none); they are said once. */
export function takeReadNotes(): string {
  const notes = [...new Set(heard)]
  heard = []
  return repairNote(notes)
}
