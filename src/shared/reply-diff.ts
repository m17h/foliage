/** Read-only reply comparison. The experiment merger identifies what the reply
 * changed. Here a later edit is a difference from the reply's END, even if it
 * puts the original value back. Never use MergePart.both for that decision. */
import { choiceFor } from './reply-choices'
import { filePart, isEntryDoc, isScene, partsOfFile, same, type MergePart } from './experiments/merge'
import type { ReplyField, ReplyPart } from './reply-review'

const MAX_PARTS = 200
const MAX_FIELDS = 20
const MAX_TEXT = 160
const MAX_ROWS = 20_000
const clip = (s: string) => s.length > MAX_TEXT ? s.slice(0, MAX_TEXT - 1) + '…' : s
type Doc = Record<string, unknown>
type Comparison = { parts: ReplyPart[]; omitted: number }
const object = (v: unknown): v is Doc => v !== null && typeof v === 'object' && !Array.isArray(v)
const get = (v: unknown, key: string) => object(v) && Object.hasOwn(v, key) ? v[key] : undefined

/** Bound recursion in the merger too. Fall back to a file summary for malformed
 * input and keys that collide with inherited properties of its label tables. */
function inspectable(v: unknown, depth = 0): boolean {
  if (depth > 32) return false
  if (Array.isArray(v)) return v.length <= MAX_ROWS && v.every((child) => inspectable(child, depth + 1))
  if (!object(v)) return true
  const keys = Object.keys(v)
  return keys.length <= MAX_ROWS && keys.every((k) => k.length <= 1024 && !Object.hasOwn(Object.prototype, k) && inspectable(v[k], depth + 1))
}

function indexed(value: unknown, key: string): Map<string, Doc> | null {
  if (!Array.isArray(value)) return null
  const rows = new Map<string, Doc>()
  for (const row of value) {
    if (!object(row) || typeof row[key] !== 'string' || rows.has(row[key])) return null
    rows.set(row[key], row)
  }
  return rows
}

/** Build each lookup once. Never walk a large scene again for every object. */
function values(doc: Doc, scene: boolean) {
  const entities = indexed(doc.entities ?? [], 'id')
  const layers = indexed(doc.layers ?? [], 'id')
  if (scene && (!entities || !layers || (doc.environment !== undefined && !object(doc.environment)))) return null
  const entries = new Map<string, unknown>()
  if (!scene) {
    for (const [key, value] of Object.entries(doc)) {
      const rows = indexed(value, 'id') ?? indexed(value, 'name')
      if (rows?.size) {
        for (const [id, row] of rows) entries.set(key + '/' + id, row)
      } else entries.set(key, value)
    }
  }
  const valueOf = (part: MergePart): unknown => {
    const key = part.key!
    switch (part.kind) {
      case 'object': return entities?.get(key)
      case 'layer': return layers?.get(key)
      case 'entry': return entries.get(key)
      case 'setting': {
        // A single heading can cover several environment settings, e.g. fill light.
        return Object.fromEntries(key.split('+').map((k) => k.startsWith('@')
          ? [k.slice(1), get(doc, k.slice(1))] : [k, get(doc.environment, k)]))
      }
    }
  }
  return { doc, valueOf }
}

const display = (v: unknown): string => {
  if (v === undefined) return '—'
  if (typeof v === 'string') return clip(v) || '""'
  if (Array.isArray(v) && v.length <= 4 && v.every((n) => typeof n === 'number')) return v.join(', ')
  return clip(JSON.stringify(v))
}

function fieldLabel(path: string[]): string {
  const names = path.filter((key, i) => !(i === 0 && (key === 'components' || key === 'transform')) &&
    !(i === 1 && path[0] === 'components' && key === 'behaviors'))
  return clip(names.map((name) => {
    const spaced = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
    return spaced.charAt(0).toUpperCase() + spaced.slice(1)
  }).join(' · ') || 'Value')
}

function compare(part: MergePart, before: unknown, after: unknown, current: unknown, offer: boolean): ReplyPart {
  const fields: ReplyField[] = []
  let omitted = 0
  function visit(a: unknown, b: unknown, now: unknown, path: string[]): void {
    if (same(a, b)) return
    if (path.length < 6 && (object(a) || a === undefined) && (object(b) || b === undefined)) {
      const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])
      if (keys.size) {
        for (const key of keys) visit(get(a, key), get(b, key), get(now, key), [...path, key])
        return
      }
    }
    if (fields.length === MAX_FIELDS) { omitted++; return }
    const choice = offer && part.kind === 'object' && part.change === 'changed' && part.key &&
      same(b, now) && same(get(before, 'parent'), get(after, 'parent')) && same(get(after, 'parent'), get(current, 'parent'))
      ? choiceFor(part.key, path, a, b) : undefined
    fields.push({
      ...(choice && { choice }),
      label: fieldLabel(path), before: display(a), after: display(b),
      ...(!same(b, now) ? { current: display(now) } : {}),
    })
  }
  visit(before, after, current, [])
  return {
    kind: part.kind, key: part.key && part.key.length > MAX_TEXT ? null : part.key,
    title: clip(part.title), words: clip(part.words), change: part.change,
    later: !same(after, current), fields, omitted,
  }
}

/** Show the first changed lines without a quadratic diff or sending the document.
 * Never align subsequent edits by line number when insertions shifted the text. */
function whole(path: string, before: string | null, after: string | null, current: string | null): Comparison {
  const part = filePart(path, before, after, current)
  const fields: ReplyField[] = []
  let omitted = 0
  const summary = (): Comparison => ({ parts: [{
    kind: 'file', key: null, title: clip(part.title), change: part.change, words: part.words,
    later: current !== after, fields, omitted,
  }], omitted: 0 })
  if (/\.(?:[cm]?[jt]sx?|css|lua|glsl|wgsl|py|md|txt)$/i.test(path)) {
    const lines = (s: string | null) => s === null ? [] : s.split(/\r?\n/, MAX_ROWS + 1)
    const a = lines(before), b = lines(after), c = current === after ? b : lines(current)
    // If the last line is unknown, avoid a misleading partial hunk.
    if (Math.max(a.length, b.length, c.length) > MAX_ROWS) return summary()
    let first = 0, endA = a.length, endB = b.length
    while (first < Math.min(endA, endB) && a[first] === b[first]) first++
    while (endA > first && endB > first && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
    for (let i = first; i < Math.max(endA, endB); i++) {
      const x = i < endA ? a[i] : undefined, y = i < endB ? b[i] : undefined
      if (x === y) continue
      if (fields.length === MAX_FIELDS) { omitted++; continue }
      fields.push({
        label: 'Line ' + (i + 1), before: display(x), after: display(y),
        ...(b.length === c.length && y !== undefined && y !== c[i] ? { current: display(c[i]) } : {}),
      })
    }
  }
  return summary()
}

export function replyParts(path: string, before: string | null, after: string | null, current: string | null, offer = false): Comparison {
  if (before === after) return { parts: [], omitted: 0 }
  const scene = isScene(path)
  const fallback = () => whole(path, before, after, current)
  if (!scene && !isEntryDoc(path)) return fallback()
  const read = (s: string | null) => {
    let doc: unknown
    try { doc = JSON.parse(s ?? '{}') } catch { return null }
    return object(doc) && inspectable(doc) ? values(doc, scene) : null
  }
  const a = read(before), b = read(after), c = current === after ? b : read(current)
  if (!a || !b || !c) return fallback()
  // Treat a missing scene as an empty one so new and deleted objects stay visible.
  const parts = partsOfFile(path, before ?? '{}', after ?? '{}', null)
  if (scene) {
    // The experiment merger enumerates root settings on the incoming side
    // only. Include any removed overrides (e.g. gravity) in read-only review.
    const removed = Object.keys(a.doc).filter((k) => !Object.hasOwn(b.doc, k) && !['entities', 'layers', 'environment'].includes(k))
    if (removed.length) {
      const oldSettings = JSON.stringify(Object.fromEntries(removed.map((k) => [k, a.doc[k]])))
      for (const p of partsOfFile(path, '{}', oldSettings, null)) {
        if (p.kind === 'setting') parts.push({ ...p, change: 'removed', words: 'removed' })
      }
    }
  }
  if (!parts.length) return fallback()
  return {
    parts: parts.slice(0, MAX_PARTS).map((p) => compare(p, a.valueOf(p), b.valueOf(p), c.valueOf(p), offer)),
    omitted: Math.max(0, parts.length - MAX_PARTS),
  }
}
