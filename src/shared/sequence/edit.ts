/**
 * Changing sequences by hand (the timeline) and by the AI without losing
 * either's work. Pure and unit tested.
 *
 * Hand edits mark the keys they touch (`hand: true`). The AI's changes come
 * as a merge patch (`mergeSequencePatch`, through update_entity): tracks it
 * names change, the others stay; a track's `keys` replace that track's keys,
 * but a key the user set by hand must come back as they left it (same time,
 * value and ease) unless the track says `force: true` (the user asked for
 * that change). Otherwise nothing changes and the AI is told which keys and
 * what to do, so the user's timing is never silently undone.
 */
import {
  isValueProperty,
  PROPERTY_ALIASES,
  PROPERTY_INFO,
  SEQUENCE_MAX_SECONDS,
  SEQUENCE_PROPERTIES,
  sequenceLength,
  trackKey,
  type SequenceComponent,
  type SequenceKey,
  type SequenceProperty,
  type SequenceTrack,
} from './format'

/** A key in a sequence: its track's index and its own. */
export interface KeyRef {
  track: number
  key: number
}

/** Keys closer than this (seconds) are at the same time. */
export const SAME_TIME = 1e-3

/** Times are kept to the millisecond. */
export const tidyTime = (t: number): number => Math.round(Math.max(0, Math.min(SEQUENCE_MAX_SECONDS, t)) * 1000) / 1000

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

function sortKeys(keys: SequenceKey[]): SequenceKey[] {
  return [...keys].sort((a, b) => a.time - b.time)
}

function withTrack(seq: SequenceComponent, index: number, track: SequenceTrack): SequenceComponent {
  return { ...seq, tracks: seq.tracks.map((t, i) => (i === index ? track : t)) }
}

/** Index of the track for an object and property (-1: none). */
export function findTrack(seq: SequenceComponent, target: string | undefined, property: SequenceProperty): number {
  const key = trackKey({ target: PROPERTY_INFO[property].target === 'none' ? undefined : target, property })
  return seq.tracks.findIndex((t) => trackKey(t) === key)
}

/** The sequence with a track for the object and property (an empty one added when it has none), and its index. */
export function ensureTrack(seq: SequenceComponent, target: string | undefined, property: SequenceProperty): { seq: SequenceComponent; index: number } {
  const found = findTrack(seq, target, property)
  if (found >= 0) return { seq, index: found }
  const track: SequenceTrack = { ...(PROPERTY_INFO[property].target !== 'none' && target ? { target } : {}), property, keys: [] }
  return { seq: { ...seq, tracks: [...seq.tracks, track] }, index: seq.tracks.length }
}

export function removeTrack(seq: SequenceComponent, index: number): SequenceComponent {
  return { ...seq, tracks: seq.tracks.filter((_, i) => i !== index) }
}

/**
 * Puts a key at `time` on a track: replaces the fields of a key already
 * there (within a millisecond), else adds one. Marked as set by hand.
 */
export function setKey(seq: SequenceComponent, track: number, time: number, fields: Omit<Partial<SequenceKey>, 'time'>, options: { hand?: boolean } = {}): { seq: SequenceComponent; key: number } {
  const t = seq.tracks[track]
  if (!t) return { seq, key: -1 }
  const at = tidyTime(time)
  const hand = options.hand !== false
  const existing = t.keys.findIndex((k) => Math.abs(k.time - at) < SAME_TIME)
  let key: SequenceKey
  let keys: SequenceKey[]
  if (existing >= 0) {
    key = cleanKey({ ...t.keys[existing]!, ...fields, time: t.keys[existing]!.time, ...(hand ? { hand: true } : {}) })
    keys = t.keys.map((k, i) => (i === existing ? key : k))
  } else {
    key = cleanKey({ ...fields, time: at, ...(hand ? { hand: true } : {}) } as SequenceKey)
    keys = sortKeys([...t.keys, key])
  }
  return { seq: withTrack(seq, track, { ...t, keys }), key: keys.indexOf(key) }
}

/** Drops fields set to undefined (and an ease on a track that has none). */
function cleanKey(key: SequenceKey): SequenceKey {
  const out = {} as SequenceKey
  for (const [k, v] of Object.entries(key)) if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v
  return out
}

/** Changes fields of keys (ease, value, sound...); undefined removes a field. Marked as set by hand. */
export function setKeyFields(seq: SequenceComponent, refs: readonly KeyRef[], fields: Omit<Partial<SequenceKey>, 'time'>): SequenceComponent {
  let out = seq
  for (const ref of refs) {
    const t = out.tracks[ref.track]
    const k = t?.keys[ref.key]
    if (!t || !k) continue
    const next = cleanKey({ ...k, ...fields, time: k.time, hand: true })
    out = withTrack(out, ref.track, { ...t, keys: t.keys.map((x, i) => (i === ref.key ? next : x)) })
  }
  return out
}

/**
 * Moves keys in time by `delta` seconds (never before 0). Returns the
 * sequence and where the keys are now (keys stay in time order, so their
 * indexes may change). Marked as set by hand.
 */
export function moveKeys(seq: SequenceComponent, refs: readonly KeyRef[], delta: number): { seq: SequenceComponent; refs: KeyRef[] } {
  if (!refs.length || delta === 0) return { seq, refs: [...refs] }
  // Never past 0: the whole group stops together.
  const earliest = Math.min(...refs.map((r) => seq.tracks[r.track]?.keys[r.key]?.time ?? Infinity))
  const d = Math.max(-earliest, delta)
  const moved = new Map<number, Set<number>>()
  for (const r of refs) {
    if (!moved.has(r.track)) moved.set(r.track, new Set())
    moved.get(r.track)!.add(r.key)
  }
  const out: KeyRef[] = []
  const tracks = seq.tracks.map((t, ti) => {
    const set = moved.get(ti)
    if (!set) return t
    const marked = t.keys.map((k, ki) => (set.has(ki) ? { ...k, time: tidyTime(k.time + d), hand: true } : k))
    const movedKeys = new Set(marked.filter((_, ki) => set.has(ki)))
    // A moved key lands on a key that stays: the moved one replaces it.
    const kept = marked.filter((k) => movedKeys.has(k) || ![...movedKeys].some((m) => Math.abs(m.time - k.time) < SAME_TIME))
    const keys = sortKeys(kept)
    keys.forEach((k, ki) => {
      if (movedKeys.has(k)) out.push({ track: ti, key: ki })
    })
    return { ...t, keys }
  })
  return { seq: { ...seq, tracks }, refs: out }
}

export function deleteKeys(seq: SequenceComponent, refs: readonly KeyRef[]): SequenceComponent {
  const drop = new Set(refs.map((r) => `${r.track}:${r.key}`))
  return { ...seq, tracks: seq.tracks.map((t, ti) => ({ ...t, keys: t.keys.filter((_, ki) => !drop.has(`${ti}:${ki}`)) })) }
}

/** A new length (seconds); keys after it stay (they show as past the end). */
export function setLength(seq: SequenceComponent, length: number): SequenceComponent {
  return { ...seq, length: Math.max(0.1, tidyTime(length)) }
}

export function setLoop(seq: SequenceComponent, loop: boolean): SequenceComponent {
  const { loop: _drop, ...rest } = seq
  void _drop
  return loop ? { ...rest, loop: true } : rest
}

/** Every key, for "select all". */
export function allKeys(seq: SequenceComponent): KeyRef[] {
  return seq.tracks.flatMap((t, track) => t.keys.map((_, key) => ({ track, key })))
}

/** Plain words for a key: "Door Turn at 1.2 s". */
export function keyWords(track: SequenceTrack, key: SequenceKey, name?: string): string {
  return `${name ?? track.target ?? ''}${name ?? track.target ? ' ' : ''}${PROPERTY_INFO[track.property].label} at ${Number(key.time.toFixed(3))} s`
}

// --- the AI's merge ----------------------------------------------------------------------------

/** The fields that make a key what it is (not the hand mark). */
function keyBody(key: unknown): string {
  if (!isPlainObject(key)) return JSON.stringify(key)
  const { hand: _hand, ...rest } = key
  void _hand
  const ordered: Record<string, unknown> = {}
  for (const k of Object.keys(rest).sort()) {
    const v = rest[k]
    // Times and numbers compared to the millisecond / thousandth (what the timeline shows).
    ordered[k] = typeof v === 'number' ? Math.round(v * 1000) / 1000 : v
  }
  // "smooth" is the default ease: writing it or not is the same key.
  if (ordered.ease === 'smooth') delete ordered.ease
  return JSON.stringify(ordered)
}

function propertyName(value: unknown): SequenceProperty | null {
  if (typeof value !== 'string') return null
  if ((SEQUENCE_PROPERTIES as readonly string[]).includes(value)) return value as SequenceProperty
  return PROPERTY_ALIASES[value] ?? null
}

export class SequenceMergeError extends Error {}

/**
 * The AI's partial sequence over the current one: `length` and `loop`
 * merge (null removes); each track in `tracks` (found by `target` and
 * `property`) gets the fields given, its `keys` replacing the old ones;
 * `remove: true` drops a track; tracks not named stay as they are. Keys the
 * user set by hand must come back unchanged unless the track has `force:
 * true`; otherwise this throws a SequenceMergeError naming them. The result
 * is checked by the scene afterwards.
 */
export function mergeSequencePatch(current: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const base: Record<string, unknown> = isPlainObject(current) ? clone(current) : { tracks: [] }
  const out: Record<string, unknown> = { ...base }
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'tracks') continue
    if (v === null) delete out[k]
    else out[k] = v
  }
  if (!('tracks' in patch)) return out
  if (patch.tracks === null) throw new SequenceMergeError('sequence.tracks: to remove tracks, name each with "remove": true (or send the whole sequence with replace: true).')
  if (!Array.isArray(patch.tracks)) throw new SequenceMergeError('sequence.tracks: a list of tracks ({ target, property, keys }) to change or add.')
  const tracks: Record<string, unknown>[] = Array.isArray(base.tracks) ? (base.tracks as unknown[]).filter(isPlainObject) : []
  const conflicts: string[] = []
  for (const [i, item] of (patch.tracks as unknown[]).entries()) {
    if (!isPlainObject(item)) throw new SequenceMergeError(`sequence.tracks[${i}]: a track is { target, property, keys }.`)
    const property = propertyName(item.property)
    if (!property) throw new SequenceMergeError(`sequence.tracks[${i}].property: "${String(item.property)}" is not a sequence property. Use one of: ${SEQUENCE_PROPERTIES.join(', ')}.`)
    const target = PROPERTY_INFO[property].target === 'none' ? undefined : typeof item.target === 'string' ? item.target : undefined
    const id = trackKey({ target, property })
    const index = tracks.findIndex((t) => {
      const p = propertyName(t.property)
      return !!p && trackKey({ target: PROPERTY_INFO[p].target === 'none' ? undefined : (t.target as string | undefined), property: p }) === id
    })
    const force = item.force === true
    const { force: _force, remove, ...fields } = item
    void _force
    const existing = index >= 0 ? tracks[index]! : null
    const handKeys = existing && Array.isArray(existing.keys) ? (existing.keys as unknown[]).filter((k): k is Record<string, unknown> => isPlainObject(k) && k.hand === true) : []
    const label = `${target ? `"${target}" ` : ''}${PROPERTY_INFO[property].label}`
    if (remove === true) {
      if (index < 0) continue
      if (handKeys.length && !force) conflicts.push(`${label}: removing it drops ${handKeys.length} key${handKeys.length === 1 ? '' : 's'} the user set by hand (at ${handKeys.map((k) => `${k.time} s`).join(', ')})`)
      else tracks.splice(index, 1)
      continue
    }
    const next: Record<string, unknown> = { ...(existing ?? {}), ...fields, property }
    if (target) next.target = target
    else delete next.target
    if (Array.isArray(fields.keys)) {
      const given = (fields.keys as unknown[]).map((k) => (isPlainObject(k) ? { ...k } : k))
      if (!force && handKeys.length) {
        const problem = handConflicts(handKeys, given)
        if (problem.length) {
          conflicts.push(`${label}: ${problem.join('; ')}`)
          continue
        }
      }
      next.keys = given
    } else if (!existing) next.keys = []
    if (index >= 0) tracks[index] = next
    else tracks.push(next)
  }
  if (conflicts.length) {
    throw new SequenceMergeError(
      `Nothing was changed: the user set these sequence keys by hand. ${conflicts.join('. ')}. Send those keys as they are now (read the object first), or add "force": true to the track when the user asked you to change them.`,
    )
  }
  out.tracks = tracks
  return out
}

/**
 * How the AI's keys would change keys the user set by hand (empty: they
 * come back as they are, and keep their mark). Matched by time.
 */
function handConflicts(handKeys: readonly Record<string, unknown>[], given: unknown[]): string[] {
  const out: string[] = []
  for (const hand of handKeys) {
    const time = Number(hand.time)
    const same = given.find((g) => isPlainObject(g) && typeof g.time === 'number' && Math.abs(g.time - time) < SAME_TIME) as Record<string, unknown> | undefined
    if (!same) {
      out.push(`the key at ${time} s is missing (moved or removed)`)
      continue
    }
    if (keyBody(same) !== keyBody(hand)) {
      out.push(`the key at ${time} s would change (${describeChange(hand, same)})`)
      continue
    }
    // Coming back as it was: it stays the user's.
    same.hand = true
  }
  return out
}

function describeChange(before: Record<string, unknown>, after: Record<string, unknown>): string {
  const fields = new Set([...Object.keys(before), ...Object.keys(after)])
  fields.delete('hand')
  fields.delete('time')
  const changed: string[] = []
  for (const f of fields) if (JSON.stringify(before[f]) !== JSON.stringify(after[f])) changed.push(`${f} ${JSON.stringify(before[f]) ?? 'unset'} → ${JSON.stringify(after[f]) ?? 'unset'}`)
  return changed.slice(0, 3).join(', ') || 'its fields'
}

// --- small helpers the editor and the AI's messages share ---------------------------------------

/** One line per track: "Door Turn: 3 keys (0.8 s ... 2 s)". */
export function sequenceSummary(seq: SequenceComponent, nameOf: (id: string) => string | undefined = () => undefined): string[] {
  return seq.tracks.map((t) => {
    const who = t.target ? `${nameOf(t.target) ?? t.target} ` : ''
    const times = t.keys.map((k) => k.time)
    const span = times.length ? ` (${times[0]} s${times.length > 1 ? ` … ${times[times.length - 1]} s` : ''})` : ''
    return `${who}${PROPERTY_INFO[t.property].label}: ${t.keys.length} key${t.keys.length === 1 ? '' : 's'}${span}`
  })
}

/** Value tracks of an object, in the order the timeline lists them. */
export function valueTracksOf(seq: SequenceComponent, target: string): number[] {
  return seq.tracks.map((t, i) => (t.target === target && isValueProperty(t.property) ? i : -1)).filter((i) => i >= 0)
}

export { sequenceLength }
