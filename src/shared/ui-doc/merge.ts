/**
 * Two people changing one UI document: the user by hand in the editor and
 * Claude through its file tools. Pure helpers the editor's UI-document store
 * uses so neither loses the other's work:
 *
 * - `keepHandFields(theirs, ours)`: a new version from outside (Claude wrote
 *   the file) keeps every field the user set by hand in ours (`hand`);
 * - `revertStep(current, after, before)`: undo (or redo) of a hand edit puts
 *   back only the fields that step changed and nobody changed since, so
 *   Claude's later changes to other fields stay.
 */
import { DOC_KEY, handMarked } from './edit'
import { findNode, readUiDoc, walkNodes, type UiDoc, type UiNode } from './format'

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

/** The document's own fields a step can change (not its nodes, not `hand`). */
const DOC_FIELDS = ['name', 'layer', 'pauses', 'backdrop', 'look', 'style', 'focus', 'back', 'sample'] as const
/** Node fields that hold other nodes (changed through moves, not as values). */
const STRUCTURE = new Set(['children', 'template', 'id'])

/** Writes `value` at a dotted field of a record ("place", "style.textColor"); undefined removes it. */
function setField(target: Record<string, unknown>, field: string, value: unknown): void {
  const keys = field.split('.')
  let at = target
  for (const k of keys.slice(0, -1)) {
    const next = at[k]
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      if (value === undefined) return
      at[k] = {}
    }
    at = at[k] as Record<string, unknown>
  }
  const last = keys[keys.length - 1]!
  if (value === undefined) delete at[last]
  else at[last] = clone(value)
}

function getField(target: Record<string, unknown> | null | undefined, field: string): unknown {
  let at: unknown = target
  for (const k of field.split('.')) {
    if (!at || typeof at !== 'object') return undefined
    at = (at as Record<string, unknown>)[k]
  }
  return at
}

/** Every node of a document by id. */
function nodesById(doc: Pick<UiDoc, 'nodes'>): Map<string, UiNode> {
  const out = new Map<string, UiNode>()
  walkNodes(doc.nodes, (n) => out.set(n.id, n))
  return out
}

/** Each container's children ids in order (the document's own list under ""). */
function orders(doc: Pick<UiDoc, 'nodes'>): Map<string, string[]> {
  const out = new Map<string, string[]>([['', doc.nodes.map((n) => n.id)]])
  walkNodes(doc.nodes, (n) => {
    if (n.children) out.set(n.id, n.children.map((c) => c.id))
  })
  return out
}

/** A valid document, or the fallback when the result does not read (never a broken file). */
function valid(doc: UiDoc, fallback: UiDoc): UiDoc {
  const read = readUiDoc(doc)
  return read.ok ? read.doc : fallback
}

/**
 * `theirs` (a version from outside) with every field the user set by hand in `ours` put back, and
 * marked again. Nodes that are gone in theirs stay gone (their marks too). Returns `theirs` itself
 * when nothing differs.
 */
export function keepHandFields(theirs: UiDoc, ours: UiDoc): UiDoc {
  const marks = ours.hand ?? {}
  if (!Object.keys(marks).length) return theirs
  const out = clone(theirs)
  const theirNodes = nodesById(out)
  const ourNodes = nodesById(ours)
  let changed = false
  for (const [id, fields] of Object.entries(marks)) {
    const target = id === DOC_KEY ? (out as unknown as Record<string, unknown>) : (theirNodes.get(id) as unknown as Record<string, unknown> | undefined)
    const source = id === DOC_KEY ? (ours as unknown as Record<string, unknown>) : (ourNodes.get(id) as unknown as Record<string, unknown> | undefined)
    if (!target || !source) continue
    for (const field of fields) {
      if (field === 'parent') continue
      const value = getField(source, field)
      if (!same(getField(target, field), value)) {
        setField(target, field, value)
        changed = true
      }
      const hand = (out.hand ??= {})
      const list = (hand[id] ??= [])
      if (!handMarked(list, field)) {
        list.push(field)
        changed = true
      }
    }
  }
  return changed ? valid(out, theirs) : theirs
}

/**
 * Undo of a step that turned `before` into `after`, applied to the document as it is now. When nothing else changed it since, the result is `before` exactly; else
 * only what the step changed and nobody changed since goes back (a three-way merge per field), and
 * the step's nodes get their `hand` marks back as they were. Redo is the same with the two swapped.
 */
export function revertStep(current: UiDoc, after: UiDoc, before: UiDoc): UiDoc {
  if (same(current, after)) return clone(before)
  const out = clone(current)
  const target = out as unknown as Record<string, unknown>
  for (const k of DOC_FIELDS) {
    const a = (after as unknown as Record<string, unknown>)[k]
    const b = (before as unknown as Record<string, unknown>)[k]
    if (!same(a, b) && same(target[k], a)) setField(target, k, b)
  }
  const nowNodes = nodesById(out)
  const afterNodes = nodesById(after)
  const beforeNodes = nodesById(before)
  const touched = new Set<string>()
  for (const [id, b] of beforeNodes) {
    const a = afterNodes.get(id)
    const n = nowNodes.get(id)
    if (!a || !n) continue
    const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => !STRUCTURE.has(k)))
    for (const k of keys) {
      const av = (a as unknown as Record<string, unknown>)[k]
      const bv = (b as unknown as Record<string, unknown>)[k]
      const nv = (n as unknown as Record<string, unknown>)[k]
      if (same(av, bv) || !same(nv, av)) continue
      setField(n as unknown as Record<string, unknown>, k, bv)
      touched.add(id)
    }
  }
  // Order inside a container (a part moved up or down): back when the container still has the step's order.
  const afterOrder = orders(after)
  const beforeOrder = orders(before)
  const nowOrder = orders(out)
  for (const [parent, ids] of beforeOrder) {
    const a = afterOrder.get(parent)
    const n = nowOrder.get(parent)
    if (!a || !n || same(a, ids) || !same(n, a)) continue
    const list = parent === '' ? out.nodes : findNode(out, parent)?.children
    if (!list) continue
    const byId = new Map(list.map((c) => [c.id, c]))
    if (ids.every((id) => byId.has(id)) && ids.length === list.length) {
      list.splice(0, list.length, ...ids.map((id) => byId.get(id)!))
      for (const id of ids) touched.add(id)
    }
  }
  // The changed nodes' hand marks as they were before the step.
  for (const id of [...touched, ...(same(after.hand?.[DOC_KEY], before.hand?.[DOC_KEY]) ? [] : [DOC_KEY])]) {
    const marks = before.hand?.[id]
    if (marks?.length) (out.hand ??= {})[id] = [...marks]
    else if (out.hand) delete out.hand[id]
  }
  if (out.hand && !Object.keys(out.hand).length) delete out.hand
  return valid(out, current)
}
