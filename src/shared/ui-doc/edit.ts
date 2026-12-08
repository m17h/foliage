/**
 * Changing a UI document field by field (Claude's `ui_screen` tool, the
 * editor's hand edits): set fields of nodes (or of the document, "@doc"),
 * add nodes, move them, remove them. What the user set by hand (`hand`) is
 * kept unless the change is forced; a hand edit marks what it changed.
 * Pure: a document in, a new document out.
 */
import { findNode, readUiDoc, walkNodes, type UiDoc, type UiNode } from './format'

/** The document's own fields in `hand` and in `set` ({ node: "@doc", name: "Shop" }). */
export const DOC_KEY = '@doc'

/** One change: the node (an id; "@doc" for the document) and the fields to set (null removes one). */
export type NodeSet = { node: string; parent?: string | null; index?: number; remove?: boolean } & Record<string, unknown>

export interface SetResult {
  doc: UiDoc
  /** "buy.text", "@doc.name", "+shop-title" (added), "-old" (removed). */
  changed: string[]
  /** Fields left as they are because the user set them by hand ("buy.text"). */
  refused: string[]
  /** Why nothing was changed (an invalid result); empty when it was fine. */
  errors: string[]
}

const DOC_FIELDS = ['name', 'layer', 'pauses', 'backdrop', 'look', 'style', 'focus', 'back', 'sample'] as const
/** Fields merged key by key (others are replaced). */
const MERGED = new Set(['place', 'style', 'props', 'sample'])
const META = new Set(['node', 'parent', 'index', 'remove'])

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** A field of a node or the document ("place", "style.textColor"). */
export function fieldValue(target: Record<string, unknown> | null | undefined, field: string): unknown {
  let at: unknown = target
  for (const k of field.split('.')) {
    if (!at || typeof at !== 'object') return undefined
    at = (at as Record<string, unknown>)[k]
  }
  return at
}

function handOf(doc: UiDoc, id: string): string[] {
  return doc.hand?.[id] ?? []
}

/**
 * Hand marks are per key where keys stand alone: a hand edit of a style's text size marks
 * "style.textSize" (so Claude can still change the accent color), of a widget prop "props.speed".
 * A mark of the whole field ("style", older files) covers all its keys. `place` stays whole (its
 * anchor and offsets mean something only together); `sample`'s keys hold dots themselves.
 */
const PER_KEY = new Set(['style', 'props'])
const SIMPLE_KEY = /^[A-Za-z0-9_-]+$/

/** Whether mark `m` covers `field` (the field itself, or a field holding it). */
const covers = (m: string, field: string): boolean => m === field || field.startsWith(`${m}.`)

/** The marks that keep `field` as the user set it: it, a part of it, or what holds it. */
function handSet(marks: readonly string[], field: string): string[] {
  return marks.filter((m) => covers(m, field) || m.startsWith(`${field}.`))
}

/** Whether a field's hand mark is still there (itself, or a mark of the field holding it). */
export function handMarked(marks: readonly string[], field: string): boolean {
  return marks.some((m) => covers(m, field))
}

function merge(before: unknown, patch: unknown): unknown {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch
  const out: Record<string, unknown> = before && typeof before === 'object' && !Array.isArray(before) ? { ...(before as Record<string, unknown>) } : {}
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (v === null) delete out[k]
    else out[k] = v
  }
  return Object.keys(out).length ? out : undefined
}

/** Finds a node and the list it is in. */
function locate(nodes: UiNode[], id: string): { list: UiNode[]; index: number; node: UiNode } | null {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!
    if (n.id === id) return { list: nodes, index: i, node: n }
    const inner = (n.children && locate(n.children, id)) || null
    if (inner) return inner
  }
  return null
}

function marksInside(doc: UiDoc, node: UiNode): string[] {
  const out: string[] = []
  walkNodes([node], (n) => {
    for (const f of handOf(doc, n.id)) out.push(`${n.id}.${f}`)
  })
  return out
}

/**
 * Applies changes. `force`: hand-set fields change too; `byHand`: the change is the user's (the
 * fields it sets are marked as set by hand).
 */
export function applySets(source: UiDoc, sets: readonly NodeSet[], options: { force?: boolean; byHand?: boolean } = {}): SetResult {
  const doc = clone(source)
  const changed: string[] = []
  const refused: string[] = []
  const errors: string[] = []
  const mark = (id: string, field: string) => {
    if (!options.byHand) return
    const hand = (doc.hand ??= {})
    const list = (hand[id] ??= [])
    if (handMarked(list, field)) return
    // A mark of the whole field takes the place of its keys' marks.
    hand[id] = [...list.filter((m) => !m.startsWith(`${field}.`)), field]
  }
  /**
   * Sets one field of a node or the document, key by key for fields marked per key: the keys the
   * user set by hand stay (refused), the others change. `label`: the node id or "@doc".
   */
  const setField = (target: Record<string, unknown>, label: string, marks: readonly string[], k: string, v: unknown, known: boolean) => {
    const keys = PER_KEY.has(k) && v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v as object) : null
    if (keys && keys.every((key) => SIMPLE_KEY.test(key))) {
      const patch: Record<string, unknown> = {}
      for (const key of keys) {
        const by = known ? handSet(marks, `${k}.${key}`) : []
        if (by.length && !options.force) {
          for (const m of by) if (!refused.includes(`${label}.${m}`)) refused.push(`${label}.${m}`)
          continue
        }
        patch[key] = (v as Record<string, unknown>)[key]
      }
      const done = Object.keys(patch)
      if (!done.length) return
      const next = merge(target[k], patch)
      if (next === null || next === undefined) delete target[k]
      else target[k] = next
      for (const key of done) {
        if (known) changed.push(`${label}.${k}.${key}`)
        mark(label, `${k}.${key}`)
      }
      return
    }
    const by = known ? handSet(marks, k) : []
    if (by.length && !options.force) {
      for (const m of by) refused.push(`${label}.${m}`)
      return
    }
    const next = MERGED.has(k) ? merge(target[k], v) : v
    if (next === null || next === undefined) delete target[k]
    else target[k] = next
    if (known) changed.push(`${label}.${k}`)
    mark(label, k)
  }
  for (const set of sets) {
    const id = String(set.node ?? '')
    if (!id) {
      errors.push('each change needs "node": a node id, or "@doc" for the document')
      continue
    }
    const fields = Object.entries(set).filter(([k, v]) => !META.has(k) && v !== undefined)
    if (id === DOC_KEY) {
      const marks = handOf(doc, DOC_KEY)
      for (const [k, v] of fields) {
        if (!(DOC_FIELDS as readonly string[]).includes(k)) {
          errors.push(`"${k}" is not a field of the document (${DOC_FIELDS.join(', ')}; nodes are changed by id)`)
          continue
        }
        setField(doc as unknown as Record<string, unknown>, DOC_KEY, marks, k, v, true)
      }
      continue
    }
    const found = locate(doc.nodes, id)
    if (set.remove === true) {
      if (!found) {
        errors.push(`there is no node "${id}" to remove`)
        continue
      }
      const marks = marksInside(doc, found.node)
      if (marks.length && !options.force) {
        refused.push(...marks)
        continue
      }
      found.list.splice(found.index, 1)
      walkNodes([found.node], (n) => {
        if (doc.hand) delete doc.hand[n.id]
      })
      changed.push(`-${id}`)
      continue
    }
    let node: UiNode
    let list: UiNode[]
    let index: number
    if (found) {
      node = found.node
      list = found.list
      index = found.index
    } else {
      if (typeof set.type !== 'string') {
        errors.push(`there is no node "${id}": to add one, give its "type" (and "parent" to put it inside another)`)
        continue
      }
      node = { id, type: set.type as UiNode['type'] }
      list = doc.nodes
      index = -1
      changed.push(`+${id}`)
    }
    const marks = handOf(doc, id)
    for (const [k, v] of fields) {
      if (k === 'id' || (k === 'type' && !found)) continue
      if (k === 'children' || k === 'template') {
        errors.push(`"${id}": add nodes inside it one by one ({node, type, parent: "${id}"}) rather than writing "${k}"`)
        continue
      }
      setField(node as unknown as Record<string, unknown>, id, marks, k, v, !!found)
    }
    // Where it goes: into a container ("parent"), at a place in it ("index").
    const moving = set.parent !== undefined || set.index !== undefined
    if (moving || !found) {
      const parentId = set.parent === undefined ? (found ? undefined : null) : set.parent
      const by = found ? handSet(marks, 'parent') : []
      if (by.length && !options.force && moving) {
        refused.push(`${id}.parent`)
      } else {
        let into = list
        if (parentId !== undefined) {
          if (parentId === null || parentId === '') into = doc.nodes
          else {
            const p = locate(doc.nodes, parentId)
            if (found && findNode({ nodes: [node] }, parentId)) {
              errors.push(`"${id}" can't go inside "${parentId}": that is inside it`)
              continue
            }
            if (!p) {
              errors.push(`"${id}": there is no node "${parentId}" to put it in`)
              continue
            }
            if (!['panel', 'column', 'row', 'grid'].includes(p.node.type)) {
              errors.push(`"${id}": "${parentId}" is a ${p.node.type}; nodes go inside a panel, column, row or grid`)
              continue
            }
            into = p.node.children ??= []
          }
        }
        if (found) list.splice(index, 1)
        const at = set.index === undefined ? into.length : Math.max(0, Math.min(into.length, Math.round(set.index)))
        into.splice(at, 0, node)
        if (found) changed.push(`${id}.parent`)
        if (found) mark(id, 'parent')
      }
    }
  }
  if (errors.length) return { doc: source, changed: [], refused, errors }
  const read = readUiDoc(doc)
  if (!read.ok) return { doc: source, changed: [], refused, errors: [read.error] }
  return { doc: read.doc, changed, refused, errors: [] }
}

/**
 * What the user set by hand in `before` that `after` changed or dropped ("buy.text", "buy (removed)",
 * "hand"): a write by Claude that does this loses the user's work.
 */
export function handDropped(before: UiDoc, after: UiDoc): string[] {
  const out: string[] = []
  for (const [id, fields] of Object.entries(before.hand ?? {})) {
    const a = id === DOC_KEY ? (before as unknown as Record<string, unknown>) : (findNode(before, id) as unknown as Record<string, unknown> | null)
    if (!a) continue
    const b = id === DOC_KEY ? (after as unknown as Record<string, unknown>) : (findNode(after, id) as unknown as Record<string, unknown> | null)
    if (!b) {
      out.push(`${id} (removed)`)
      continue
    }
    const kept = after.hand?.[id] ?? []
    for (const f of fields) {
      if (JSON.stringify(fieldValue(a, f)) !== JSON.stringify(fieldValue(b, f))) out.push(`${id}.${f}`)
      else if (!handMarked(kept, f)) out.push(`${id}.${f} (no longer marked as set by hand)`)
    }
  }
  return out
}

/**
 * Refused fields ("buy-potion.style.textSize") in words for Claude: "style.textSize on buy-potion,
 * text on close" (the document's own: "name of the document").
 */
export function describeRefused(refused: readonly string[]): string {
  const byNode = new Map<string, string[]>()
  for (const r of refused) {
    const dot = r.indexOf('.')
    const id = dot < 0 ? r : r.slice(0, dot)
    const field = dot < 0 ? '' : r.slice(dot + 1)
    const list = byNode.get(id) ?? []
    if (field && !list.includes(field)) list.push(field)
    byNode.set(id, list)
  }
  return [...byNode].map(([id, fields]) => `${fields.join(', ') || 'it'} on ${id === DOC_KEY ? 'the document' : id}`).join('; ')
}

/** Every node id in a document, in order. */
export function nodeIds(doc: UiDoc): string[] {
  const out: string[] = []
  walkNodes(doc.nodes, (n) => out.push(n.id))
  return out
}

/** An id not used in the document yet, from a base ("button" → "button-2"). */
export function freeId(doc: UiDoc, base: string): string {
  const used = new Set(nodeIds(doc))
  const clean = base.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'node'
  if (!used.has(clean)) return clean
  for (let i = 2; ; i++) if (!used.has(`${clean}-${i}`)) return `${clean}-${i}`
}
