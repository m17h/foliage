/**
 * Editing effect files by hand and by the AI without losing either's work.
 * Pure and unit tested; the inspector's Particles section
 * (renderer/effects/EffectFileSection.tsx) and the AI's `view_effect`
 * `set` both go through here.
 *
 * Edits are made on the file's own JSON (`raw`, as written: only the fields
 * someone chose), never on the parsed document with every default filled
 * in, so a file stays short and readable after a change. A field is named by
 * a `FieldTarget`: the emitter it belongs to (by name; null for the effect
 * itself) and the path inside it (`['forces', 'gravity']`).
 *
 * Curves and gradients are edited as sorted keys (`CurveKey`, `ColorStop`)
 * and written back in the shortest form the format allows: one value, evenly
 * spaced values, or `[time, value]` pairs.
 *
 * The AI's changes are merged (`patchOps`): emitters by name, objects field
 * by field, `null` removes; values the user tuned by hand stay unless the AI
 * says `force` (`protectTuned`).
 */
import { gradientStops, hexToRgb, rgbToHex } from './curves'
import { validateEffect, type Curve, type EffectDoc, type Gradient, type Range } from './format'

/** An effect file's JSON as written. */
export type EffectRaw = Record<string, unknown>

export interface FieldTarget {
  /** The emitter's name, or null for a field of the effect itself (loop, light...). */
  emitter: string | null
  path: readonly string[]
}

/** A change of one field; `value` undefined removes it (the default applies again). */
export interface FieldOp extends FieldTarget {
  value: unknown
}

export const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Emitters without a name are called "main" (the format's default). */
export const emitterNameOf = (emitter: unknown): string => (isPlainObject(emitter) && typeof emitter.name === 'string' ? emitter.name : 'main')

/** Index of the emitter called `name` in a file's JSON, or -1. */
export function emitterIndex(raw: EffectRaw, name: string): number {
  const list = Array.isArray(raw.emitters) ? raw.emitters : []
  return list.findIndex((e) => emitterNameOf(e) === name)
}

/** A stable name for a field: `flames/forces.gravity`, `/loop` for the effect's own. */
export function fieldKey(target: FieldTarget): string {
  return `${target.emitter ?? ''}/${target.path.join('.')}`
}

function readPath(value: unknown, path: readonly string[]): unknown {
  let at = value
  for (const part of path) {
    if (!isPlainObject(at)) return undefined
    at = at[part]
  }
  return at
}

function writePath(value: unknown, path: readonly string[], next: unknown): unknown {
  if (path.length === 0) return next
  const [head, ...rest] = path as [string, ...string[]]
  const base: Record<string, unknown> = isPlainObject(value) ? { ...value } : {}
  const child = writePath(base[head], rest, next)
  if (child === undefined || (rest.length > 0 && isPlainObject(child) && Object.keys(child).length === 0 && !isPlainObject(base[head]))) delete base[head]
  else base[head] = child
  return base
}

/** The field's value as written in the file (undefined: not written, the default applies). */
export function readField(raw: EffectRaw, target: FieldTarget): unknown {
  if (target.emitter === null) return readPath(raw, target.path)
  const i = emitterIndex(raw, target.emitter)
  if (i < 0) return undefined
  return readPath((raw.emitters as unknown[])[i], target.path)
}

/** A copy of the file's JSON with one field changed (undefined removes it). An unknown emitter changes nothing. */
export function writeField(raw: EffectRaw, target: FieldTarget, value: unknown): EffectRaw {
  if (target.emitter === null) return writePath(raw, target.path, value) as EffectRaw
  const i = emitterIndex(raw, target.emitter)
  if (i < 0) return raw
  const emitters = [...(raw.emitters as unknown[])]
  emitters[i] = writePath(emitters[i], target.path, value)
  return { ...raw, emitters }
}

export function applyOps(raw: EffectRaw, ops: readonly FieldOp[]): EffectRaw {
  return ops.reduce((r, op) => writeField(r, op, op.value), raw)
}

/** The ops that put back what `ops` changes (read from `raw` before they apply). */
export function inverseOps(raw: EffectRaw, ops: readonly FieldOp[]): FieldOp[] {
  return ops.map((op) => ({ emitter: op.emitter, path: op.path, value: clone(readField(raw, op)) })).reverse()
}

/** The field's value in effect (defaults filled in), from the parsed document. */
export function docField(doc: EffectDoc, target: FieldTarget): unknown {
  if (target.emitter === null) return readPath(doc, target.path)
  const emitter = doc.emitters.find((e) => e.name === target.emitter)
  return emitter ? readPath(emitter, target.path) : undefined
}

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T))

export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

/** Rounds what a slider or a drag produces (0.30000000000000004 -> 0.3). */
export function tidy(value: number, decimals = 3): number {
  const f = 10 ** decimals
  return Math.round(value * f) / f
}

// --- ranges --------------------------------------------------------------------------------

export function rangeToPair(range: Range): [number, number] {
  return typeof range === 'number' ? [range, range] : [range[0], range[1]]
}

/** [min, max] -> the shortest range: one number when both are the same. */
export function pairToRange(min: number, max: number): Range {
  const a = tidy(Math.min(min, max))
  const b = tidy(Math.max(min, max))
  return a === b ? a : [a, b]
}

// --- curves --------------------------------------------------------------------------------

export interface CurveKey {
  /** 0..1 of a particle's life. */
  t: number
  v: number
}

const isPairList = (v: readonly unknown[]): boolean => v.length > 0 && Array.isArray(v[0])

export function curveToKeys(curve: Curve): CurveKey[] {
  if (typeof curve === 'number') return [{ t: 0, v: curve }]
  if (isPairList(curve)) return (curve as [number, number][]).map(([t, v]) => ({ t, v })).sort((a, b) => a.t - b.t)
  const list = curve as number[]
  return list.map((v, i) => ({ t: list.length === 1 ? 0 : i / (list.length - 1), v }))
}

const evenlySpaced = (ts: readonly number[]): boolean => ts.length > 1 && ts.every((t, i) => Math.abs(t - i / (ts.length - 1)) < 0.002)

/** Keys -> the shortest curve: one value, evenly spaced values, or [time, value] pairs. */
export function keysToCurve(keys: readonly CurveKey[]): Curve {
  const sorted = [...keys].sort((a, b) => a.t - b.t).map((k) => ({ t: tidy(clamp01(k.t)), v: tidy(k.v) }))
  if (sorted.length === 0) return 1
  if (sorted.length === 1 || sorted.every((k) => k.v === sorted[0]!.v)) return sorted[0]!.v
  if (evenlySpaced(sorted.map((k) => k.t))) return sorted.map((k) => k.v)
  return sorted.map((k) => [k.t, k.v] as [number, number])
}

/** The curve's value at life t, as the simulation reads it (smooth between keys). */
export function sampleKeys(keys: readonly CurveKey[], t: number): number {
  if (keys.length === 0) return 0
  if (t <= keys[0]!.t) return keys[0]!.v
  const last = keys[keys.length - 1]!
  if (t >= last.t) return last.v
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]!
    if (t <= b.t) {
      const a = keys[i - 1]!
      const span = b.t - a.t
      const f = span > 0 ? (t - a.t) / span : 1
      return a.v + (b.v - a.v) * f * f * (3 - 2 * f)
    }
  }
  return last.v
}

/** A new key at t on the curve (keeps its shape). */
export function addKey(keys: readonly CurveKey[], t: number): CurveKey[] {
  const at = clamp01(t)
  return [...keys, { t: tidy(at), v: tidy(sampleKeys(keys, at)) }].sort((a, b) => a.t - b.t)
}

const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t)

// --- gradients -----------------------------------------------------------------------------

export interface ColorStop {
  t: number
  color: string
}

const normHex = (hex: string) => rgbToHex(hexToRgb(hex))

export function gradientToStops(gradient: Gradient): ColorStop[] {
  if (typeof gradient === 'string') return [{ t: 0, color: normHex(gradient) }]
  if (isPairList(gradient)) return (gradient as [number, string][]).map(([t, color]) => ({ t, color: normHex(color) })).sort((a, b) => a.t - b.t)
  const list = gradient as string[]
  return list.map((color, i) => ({ t: list.length === 1 ? 0 : i / (list.length - 1), color: normHex(color) }))
}

/** Stops -> the shortest gradient: one color, evenly spaced colors, or [time, color] pairs. */
export function stopsToGradient(stops: readonly ColorStop[]): Gradient {
  const sorted = [...stops].sort((a, b) => a.t - b.t).map((s) => ({ t: tidy(clamp01(s.t)), color: normHex(s.color) }))
  if (sorted.length === 0) return '#ffffff'
  if (sorted.length === 1 || sorted.every((s) => s.color === sorted[0]!.color)) return sorted[0]!.color
  if (evenlySpaced(sorted.map((s) => s.t))) return sorted.map((s) => s.color)
  return sorted.map((s) => [s.t, s.color] as [number, string])
}

/** The color at life t as the simulation mixes it (in linear light), as hex. */
export function sampleGradient(stops: readonly ColorStop[], t: number): string {
  if (stops.length === 0) return '#ffffff'
  const lin = gradientStops(stops.map((s) => [s.t, s.color] as [number, string]))
  const at = clamp01(t)
  let rgb: [number, number, number] = [lin[0]![1], lin[0]![2], lin[0]![3]]
  const last = lin[lin.length - 1]!
  if (at >= last[0]) rgb = [last[1], last[2], last[3]]
  else {
    for (let i = 1; i < lin.length; i++) {
      const b = lin[i]!
      if (at <= b[0]) {
        const a = lin[i - 1]!
        if (at <= a[0]) break
        const f = b[0] - a[0] > 0 ? (at - a[0]) / (b[0] - a[0]) : 1
        rgb = [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f]
        break
      }
    }
  }
  const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)
  return rgbToHex([toSrgb(rgb[0]), toSrgb(rgb[1]), toSrgb(rgb[2])])
}

/** A new stop at t with the color the gradient has there. */
export function addStop(stops: readonly ColorStop[], t: number): ColorStop[] {
  const at = tidy(clamp01(t))
  return [...stops, { t: at, color: sampleGradient(stops, at) }].sort((a, b) => a.t - b.t)
}

// --- the AI's changes ---------------------------------------------------------------------------

export type PatchOp =
  | { kind: 'set'; target: FieldTarget; value: unknown }
  | { kind: 'add-emitter'; emitter: EffectRaw }
  | { kind: 'remove-emitter'; name: string }

/**
 * A partial effect -> the changes it makes to `raw`, merged: objects field by
 * field (where the file has an object there too), anything else replaced,
 * `null` removes. `emitters` is a list of partial emitters matched by name
 * (an effect with one emitter also takes one without a name); a new name adds
 * an emitter, `{ name, remove: true }` removes one.
 */
export function patchOps(raw: EffectRaw, patch: Record<string, unknown>): { ops: PatchOp[] } | { error: string } {
  const ops: PatchOp[] = []
  const walk = (existing: unknown, value: unknown, emitter: string | null, path: string[]) => {
    if (isPlainObject(value) && isPlainObject(existing) && path.length > 0) {
      for (const [key, v] of Object.entries(value)) walk(existing[key], v, emitter, [...path, key])
      return
    }
    ops.push({ kind: 'set', target: { emitter, path }, value: value === null ? undefined : clone(value) })
  }
  for (const [key, value] of Object.entries(patch)) {
    // The record of what the user set by hand is the editor's to keep (markHand), not a setting.
    if (key === 'format' || key === 'version' || key === 'hand') continue
    if (key !== 'emitters') {
      walk(raw[key], value, null, [key])
      continue
    }
    if (!Array.isArray(value)) return { error: 'set.emitters: a list of emitters, each with its name (fields you give are merged into the emitter of that name).' }
    const existing = Array.isArray(raw.emitters) ? raw.emitters : []
    for (const item of value) {
      if (!isPlainObject(item)) return { error: 'set.emitters: each entry is an object with the emitter\'s name.' }
      let name = typeof item.name === 'string' ? item.name : null
      if (name === null) {
        if (existing.length !== 1) return { error: `set.emitters: say which emitter by name (${existing.map(emitterNameOf).join(', ')}).` }
        name = emitterNameOf(existing[0])
      }
      const index = existing.findIndex((e) => emitterNameOf(e) === name)
      if (item.remove === true) {
        if (index < 0) return { error: `set.emitters: there is no emitter "${name}" to remove.` }
        ops.push({ kind: 'remove-emitter', name })
        continue
      }
      if (index < 0) {
        const { remove: _remove, rename: _rename, ...fresh } = item
        void _remove
        void _rename
        ops.push({ kind: 'add-emitter', emitter: clone({ ...fresh, name }) })
        continue
      }
      for (const [field, v] of Object.entries(item)) {
        if (field === 'name' || field === 'remove' || field === 'rename') continue
        walk((existing[index] as Record<string, unknown>)[field], v, name, [field])
      }
    }
  }
  return { ops }
}

export function applyPatchOps(raw: EffectRaw, ops: readonly PatchOp[]): EffectRaw {
  let out = raw
  for (const op of ops) {
    if (op.kind === 'set') out = writeField(out, op.target, op.value)
    else if (op.kind === 'add-emitter') out = { ...out, emitters: [...(Array.isArray(out.emitters) ? out.emitters : []), op.emitter] }
    else out = { ...out, emitters: (Array.isArray(out.emitters) ? out.emitters : []).filter((e) => emitterNameOf(e) !== op.name) }
  }
  return out
}

/** A value the user set by hand: the field and the value they left. */
export interface TunedValue {
  target: FieldTarget
  value: unknown
}

// --- the file's record of what was set by hand ------------------------------------------------

/**
 * The key of the effect's own fields in the file's `hand` record (parts go by their name):
 * `"hand": { "@effect": ["loop"], "flames": ["rate", "forces.gravity"] }`.
 */
export const HAND_EFFECT_KEY = '@effect'

const handKeyOf = (target: FieldTarget) => target.emitter ?? HAND_EFFECT_KEY
const handFieldOf = (target: FieldTarget) => target.path.join('.')
/** Whether `field` is marked in `list`, itself or through a marked field holding it ("forces" holds "forces.gravity"). */
const coveredBy = (list: readonly string[], field: string) => list.some((f) => f === field || field.startsWith(`${f}.`))

/** The file's `hand` record (empty when it has none or it is not a record of lists). */
export function handRecord(raw: EffectRaw): Record<string, string[]> {
  const hand = raw.hand
  if (!isPlainObject(hand)) return {}
  const out: Record<string, string[]> = {}
  for (const [key, list] of Object.entries(hand)) if (Array.isArray(list)) out[key] = list.filter((f): f is string => typeof f === 'string' && f.length > 0)
  return out
}

/** The fields the file says were set by hand, each with the value it has now. */
export function handValues(raw: EffectRaw): TunedValue[] {
  const out: TunedValue[] = []
  for (const [key, fields] of Object.entries(handRecord(raw))) {
    const emitter = key === HAND_EFFECT_KEY ? null : key
    if (emitter !== null && emitterIndex(raw, emitter) < 0) continue
    for (const field of fields) {
      const target = { emitter, path: field.split('.') }
      out.push({ target, value: clone(readField(raw, target)) })
    }
  }
  return out
}

/** Whether the file marks this field as set by hand (itself, or a field holding it). */
export function isHandMarked(raw: EffectRaw, target: FieldTarget): boolean {
  return coveredBy(handRecord(raw)[handKeyOf(target)] ?? [], handFieldOf(target))
}

function withHand(raw: EffectRaw, hand: Record<string, string[]>): EffectRaw {
  const tidy = Object.fromEntries(Object.entries(hand).filter(([, list]) => list.length > 0))
  const { hand: _old, ...rest } = raw
  void _old
  // Kept last in the file: it is bookkeeping, read after the effect itself.
  return Object.keys(tidy).length ? { ...rest, hand: tidy } : rest
}

/** The fields among `targets` the file does not mark yet (each once). */
export function unmarkedFields(raw: EffectRaw, targets: readonly FieldTarget[]): FieldTarget[] {
  const out: FieldTarget[] = []
  for (const t of targets) {
    if (isHandMarked(raw, t) || out.some((o) => fieldKey(o) === fieldKey(t))) continue
    out.push({ emitter: t.emitter, path: [...t.path] })
  }
  return out
}

/** The format's limit on fields marked per part (format.ts `hand`). */
export const MAX_HAND_FIELDS = 100

/**
 * A part's marks within the format's limit: the largest group of fields inside one field
 * ("forces.gravity", "forces.drag") becomes that field ("forces"), again until it fits. A mark
 * on a field covers what is inside it, so nothing set by hand loses its protection.
 */
export function compactHandFields(list: readonly string[], max = MAX_HAND_FIELDS): string[] {
  let out = [...list]
  while (out.length > max) {
    const groups = new Map<string, number>()
    for (const f of out) {
      const parts = f.split('.')
      // Every field that holds this one (deepest first), so the smallest group that helps is merged.
      for (let i = parts.length - 1; i > 0; i--) {
        const head = parts.slice(0, i).join('.')
        groups.set(head, (groups.get(head) ?? 0) + 1)
      }
    }
    const best = [...groups].filter(([, n]) => n > 1).sort((a, b) => b[0].split('.').length - a[0].split('.').length || b[1] - a[1])[0]
    if (!best) {
      // Nothing to merge (more than the limit of separate top fields: never in a valid effect): keep the newest.
      out = out.slice(out.length - max)
      break
    }
    const head = best[0]
    out = [...out.filter((f) => f !== head && !f.startsWith(`${head}.`)), head]
  }
  return out
}

/** Marks fields as set by hand (the AI's later changes keep them); a part's marks stay within the format's limit. */
export function markHand(raw: EffectRaw, targets: readonly FieldTarget[]): EffectRaw {
  if (!targets.length) return raw
  const hand = handRecord(raw)
  for (const t of targets) {
    const key = handKeyOf(t)
    const list = hand[key] ?? []
    if (!coveredBy(list, handFieldOf(t))) hand[key] = compactHandFields([...list, handFieldOf(t)])
  }
  return withHand(raw, hand)
}

/** Takes the hand marks of these fields away (an undone hand change). */
export function unmarkHand(raw: EffectRaw, targets: readonly FieldTarget[]): EffectRaw {
  if (!targets.length || !isPlainObject(raw.hand)) return raw
  const hand = handRecord(raw)
  for (const t of targets) {
    const key = handKeyOf(t)
    if (hand[key]) hand[key] = hand[key].filter((f) => f !== handFieldOf(t))
  }
  return withHand(raw, hand)
}

/**
 * The `hand` record after a change from `before` to `after`: marks of parts that are gone, and
 * (with `changedToo`) of fields whose value changed, are dropped; the user's value is not there
 * any more, so there is nothing of theirs to keep.
 */
export function pruneHand(before: EffectRaw, after: EffectRaw, changedToo: boolean): EffectRaw {
  if (!isPlainObject(after.hand)) return after
  const hand = handRecord(after)
  let changed = false
  for (const [key, fields] of Object.entries(hand)) {
    const emitter = key === HAND_EFFECT_KEY ? null : key
    if (emitter !== null && emitterIndex(after, emitter) < 0) {
      delete hand[key]
      changed = true
      continue
    }
    if (!changedToo) continue
    const keep = fields.filter((f) => {
      const target = { emitter, path: f.split('.') }
      return sameValue(readField(before, target), readField(after, target))
    })
    if (keep.length !== fields.length) {
      hand[key] = keep
      changed = true
    }
  }
  return changed ? withHand(after, hand) : after
}

/**
 * What the user set by hand in `before` that `after` changed or dropped ("flames rate",
 * "smoke (removed)", "flames size (no longer marked as set by hand)"), compared as the engine
 * reads them (defaults filled in). Empty when nothing of theirs was lost.
 */
export function effectHandDropped(before: EffectRaw, after: EffectRaw): string[] {
  const a = validateEffect(before)
  const b = validateEffect(after)
  if (!a.ok || !b.ok) return []
  const out: string[] = []
  for (const [key, fields] of Object.entries(handRecord(before))) {
    const emitter = key === HAND_EFFECT_KEY ? null : key
    if (emitter !== null && !a.doc.emitters.some((e) => e.name === emitter)) continue
    if (emitter !== null && !b.doc.emitters.some((e) => e.name === emitter)) {
      out.push(`${emitter} (removed)`)
      continue
    }
    for (const field of fields) {
      const target = { emitter, path: field.split('.') }
      const words = fieldWords(target)
      if (!sameValue(docField(a.doc, target), docField(b.doc, target))) out.push(words)
      else if (!isHandMarked(after, target)) out.push(`${words} (no longer marked as set by hand)`)
    }
  }
  return out
}

/** Plain words for a field: "flames gravity", "light color". */
export function fieldWords(target: FieldTarget): string {
  return [target.emitter, ...target.path].filter(Boolean).join(' ')
}

/**
 * Drops the AI's changes to values the user tuned by hand (while their value
 * is still in the file): the change itself, a change of a whole object holding
 * one, and removing an emitter holding one. Returns what stays and what was kept.
 */
export function protectTuned(raw: EffectRaw, ops: readonly PatchOp[], tuned: Iterable<TunedValue>): { ops: PatchOp[]; kept: TunedValue[] } {
  const live = [...tuned].filter((t) => sameValue(readField(raw, t.target), t.value))
  const kept: TunedValue[] = []
  const out: PatchOp[] = []
  for (const op of ops) {
    let hits: TunedValue[] = []
    if (op.kind === 'set') {
      const key = fieldKey(op.target)
      // The field itself, an object holding it, or a field inside it (a hand-set turbulence's
      // scale): a hit when the change would leave the user's value different.
      const touches = (k: string) => k === key || k.startsWith(`${key}.`) || key.startsWith(`${k}.`)
      hits = live.filter((t) => t.target.emitter === op.target.emitter && touches(fieldKey(t.target)) && !sameValue(readField(writeField(raw, op.target, op.value), t.target), t.value))
    } else if (op.kind === 'remove-emitter') hits = live.filter((t) => t.target.emitter === op.name)
    if (hits.length) {
      for (const hit of hits) if (!kept.includes(hit)) kept.push(hit)
    } else out.push(op)
  }
  return { ops: out, kept }
}

// --- renaming a part -------------------------------------------------------------------------------

/**
 * A part renamed: its `name`, every chain that starts it (`subEmitters[].emitter`) and its marks in
 * the `hand` record (what was set by hand stays set by hand). The caller checks the new name.
 */
export function renameEmitterRaw(raw: EffectRaw, from: string, to: string): EffectRaw {
  if (from === to || emitterIndex(raw, from) < 0) return raw
  const emitters = (Array.isArray(raw.emitters) ? raw.emitters : []).map((e) => {
    if (!isPlainObject(e)) return e
    const copy: Record<string, unknown> = emitterNameOf(e) === from ? { ...e, name: to } : { ...e }
    if (Array.isArray(copy.subEmitters)) copy.subEmitters = copy.subEmitters.map((l) => (isPlainObject(l) && l.emitter === from ? { ...l, emitter: to } : l))
    return copy
  })
  const next: EffectRaw = { ...raw, emitters }
  if (isPlainObject(raw.hand) && from !== HAND_EFFECT_KEY && Array.isArray(raw.hand[from])) {
    const { [from]: marks, ...rest } = raw.hand
    next.hand = { ...rest, [to]: marks }
  }
  return next
}

/**
 * Renames a patch asks for (`emitters: [{ name: "old", rename: "new", ...fields }]`), done on the
 * file first: the rest of the patch then names the part by its new name. Errors name what is wrong.
 */
export function applyRenames(raw: EffectRaw, patch: Record<string, unknown>): { raw: EffectRaw; patch: Record<string, unknown>; renamed: number } | { error: string } {
  if (!Array.isArray(patch.emitters) || !patch.emitters.some((e) => isPlainObject(e) && e.rename !== undefined)) return { raw, patch, renamed: 0 }
  let out = raw
  let renamed = 0
  const items: unknown[] = []
  for (const item of patch.emitters) {
    if (!isPlainObject(item) || item.rename === undefined) {
      items.push(item)
      continue
    }
    const names = (Array.isArray(out.emitters) ? out.emitters : []).map(emitterNameOf)
    const from = typeof item.name === 'string' ? item.name : names.length === 1 ? names[0]! : null
    const to = typeof item.rename === 'string' ? item.rename.trim() : ''
    if (from === null) return { error: `set.emitters: say which part to rename by its name (${names.join(', ')}).` }
    if (!names.includes(from)) return { error: `set.emitters: there is no part "${from}" to rename (${names.join(', ')}).` }
    if (item.remove === true) return { error: `set.emitters: "${from}" cannot be renamed and removed at once.` }
    if (!to || to.length > 60) return { error: `set.emitters: rename "${from}" to a name of 1-60 letters.` }
    if (to !== from && names.includes(to)) return { error: `set.emitters: there is a part "${to}" already.` }
    if (to !== from) {
      out = renameEmitterRaw(out, from, to)
      renamed++
    }
    const { rename: _rename, ...rest } = item
    void _rename
    items.push({ ...rest, name: to })
  }
  return { raw: out, patch: { ...patch, emitters: items }, renamed }
}

/**
 * The AI's partial effect merged into a file's JSON: the result checked as an
 * effect, which hand-tuned values were kept, and what changed. The fields the
 * file's `hand` record names are kept as well as any `tuned` given; a forced
 * change over one takes its mark away (the value is the AI's now).
 */
export function mergeEffect(
  raw: EffectRaw,
  patch: Record<string, unknown>,
  options: { tuned?: Iterable<TunedValue>; force?: boolean } = {},
): { ok: true; raw: EffectRaw; doc: EffectDoc; kept: TunedValue[]; changed: number; warnings: string[] } | { ok: false; error: string } {
  // Parts renamed first (with their hand marks and chains), so the rest names them by the new name.
  const renamed = applyRenames(raw, patch)
  if ('error' in renamed) return { ok: false, error: renamed.error }
  const base = renamed.raw
  const planned = patchOps(base, renamed.patch)
  if ('error' in planned) return { ok: false, error: planned.error }
  const tuned = [...handValues(base), ...(options.tuned ?? [])]
  const { ops, kept } = options.force ? { ops: planned.ops, kept: [] } : protectTuned(base, planned.ops, tuned)
  const next = pruneHand(base, applyPatchOps(base, ops), true)
  const checked = validateEffect(next)
  if (!checked.ok) return { ok: false, error: checked.error }
  return { ok: true, raw: next, doc: checked.doc, kept, changed: ops.length + renamed.renamed, warnings: checked.warnings }
}

// --- two changes at once ---------------------------------------------------------------------------

/** Field changes from `a` to `b` inside one object (objects field by field, anything else whole). */
function diffFields(a: unknown, b: unknown, emitter: string | null, path: string[], out: FieldOp[]): void {
  if (sameValue(a, b)) return
  if (isPlainObject(a) && isPlainObject(b) && path.length > 0) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) diffFields(a[key], b[key], emitter, [...path, key], out)
    return
  }
  out.push({ emitter, path, value: clone(b) })
}

/**
 * The editor's own change (from `base`, what was last on disk, to `ours`) put on top of a version
 * written meanwhile by someone else (`theirs`: Claude's whole-file write, another program): their
 * fields stay, the fields the editor changed take its values, parts it added or removed are added
 * or removed (by name), and its new hand marks are added (taken-away ones taken away). Used when a
 * write lands while the person drags a slider, so neither change is lost.
 */
export function rebaseEdit(base: EffectRaw, ours: EffectRaw, theirs: EffectRaw): EffectRaw {
  const ops: FieldOp[] = []
  for (const key of new Set([...Object.keys(base), ...Object.keys(ours)])) {
    if (key === 'emitters' || key === 'hand' || key === 'format' || key === 'version') continue
    diffFields(base[key], ours[key], null, [key], ops)
  }
  let out = theirs
  const list = (raw: EffectRaw) => (Array.isArray(raw.emitters) ? raw.emitters.filter(isPlainObject) : [])
  const baseParts = new Map(list(base).map((e) => [emitterNameOf(e), e]))
  const ourParts = new Map(list(ours).map((e) => [emitterNameOf(e), e]))
  for (const [name, part] of ourParts) {
    const was = baseParts.get(name)
    if (!was) {
      // Added by the editor: added to theirs (or in place of theirs of the same name).
      const parts = list(out)
      const at = parts.findIndex((e) => emitterNameOf(e) === name)
      out = { ...out, emitters: at < 0 ? [...parts, clone(part)] : parts.map((e, i) => (i === at ? clone(part) : e)) }
      continue
    }
    for (const key of new Set([...Object.keys(was), ...Object.keys(part)])) if (key !== 'name') diffFields(was[key], part[key], name, [key], ops)
  }
  for (const name of baseParts.keys()) {
    if (ourParts.has(name) || list(out).length <= 1) continue
    out = { ...out, emitters: list(out).filter((e) => emitterNameOf(e) !== name) }
  }
  out = applyOps(out, ops)
  const before = handRecord(base)
  const after = handRecord(ours)
  const targets = (from: Record<string, string[]>, not: Record<string, string[]>) =>
    Object.entries(from).flatMap(([key, fields]) => fields.filter((f) => !(not[key] ?? []).includes(f)).map((f) => ({ emitter: key === HAND_EFFECT_KEY ? null : key, path: f.split('.') })))
  return unmarkHand(markHand(out, targets(after, before)), targets(before, after))
}

// --- sharing -------------------------------------------------------------------------------------

/** Ids of the objects whose effect component plays `ref`. */
export function effectUsers(entities: readonly { id: string; components: Record<string, unknown> }[], ref: string): string[] {
  return entities.filter((e) => isPlainObject(e.components.effect) && e.components.effect.effect === ref).map((e) => e.id)
}

/** The JSON of a copy of an effect, under a new name. */
export function copyEffectRaw(raw: EffectRaw, name: string): EffectRaw {
  return { ...clone(raw), name: name.slice(0, 80) }
}

/** A file name stem for an effect name: "My campfire" -> "my-campfire". */
export function effectSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'effect'
}

/** A path `<dir>/<slug>.effect.json` not in `taken` (adds -2, -3...). */
export function freeEffectPathIn(dir: string, name: string, taken: ReadonlySet<string>): string {
  const base = `${dir}/${effectSlug(name)}`
  for (let i = 1; ; i++) {
    const path = `${base}${i === 1 ? '' : `-${i}`}.effect.json`
    if (!taken.has(path)) return path
  }
}
