/**
 * Pure tree helpers for the hierarchy: an index over the flat entity list
 * (memoized by array identity) and flattening into visible rows.
 */
import type { Entity } from '@shared/scene'

export interface TreeIndex {
  byId: Map<string, Entity>
  /** Children per parent id (null = root), in document order. */
  children: Map<string | null, Entity[]>
  /** Position of each entity in `doc.entities`. */
  order: Map<string, number>
}

const indexCache = new WeakMap<readonly Entity[], TreeIndex>()

export function getTreeIndex(entities: readonly Entity[]): TreeIndex {
  let index = indexCache.get(entities)
  if (index) return index
  const byId = new Map<string, Entity>()
  const children = new Map<string | null, Entity[]>()
  const order = new Map<string, number>()
  entities.forEach((entity, i) => {
    byId.set(entity.id, entity)
    order.set(entity.id, i)
  })
  for (const entity of entities) {
    // Orphans (unknown parent) are shown at the root rather than disappearing.
    const parent = entity.parent !== null && byId.has(entity.parent) ? entity.parent : null
    const list = children.get(parent)
    if (list) list.push(entity)
    else children.set(parent, [entity])
  }
  index = { byId, children, order }
  indexCache.set(entities, index)
  return index
}

export function ancestorsOf(index: TreeIndex, id: string): string[] {
  const out: string[] = []
  const seen = new Set<string>([id])
  let cursor = index.byId.get(id)?.parent ?? null
  while (cursor !== null && index.byId.has(cursor) && !seen.has(cursor)) {
    out.push(cursor)
    seen.add(cursor)
    cursor = index.byId.get(cursor)?.parent ?? null
  }
  return out
}

/** True when `id` is `ancestor` or lies below it. */
export function isWithin(index: TreeIndex, id: string, ancestors: ReadonlySet<string>): boolean {
  if (ancestors.has(id)) return true
  return ancestorsOf(index, id).some((a) => ancestors.has(a))
}

/** Drops ids whose ancestor is also in the list; returns them in document order. */
export function topLevelInOrder(index: TreeIndex, ids: readonly string[]): string[] {
  const set = new Set(ids.filter((id) => index.byId.has(id)))
  return [...set]
    .filter((id) => !ancestorsOf(index, id).some((a) => set.has(a)))
    .sort((a, b) => (index.order.get(a) ?? 0) - (index.order.get(b) ?? 0))
}

export interface TreeRow {
  entity: Entity
  depth: number
  hasChildren: boolean
  expanded: boolean
  /** The entity or one of its ancestors is disabled. */
  dimmed: boolean
  /** Shown only because a descendant matches the filter. */
  context: boolean
  /** [start, end) of the filter match in the name. */
  match: readonly [number, number] | null
}

/**
 * Flattens the tree into rows. Without a query, collapsed entities hide their
 * children. With a query, matches and their ancestors are shown (expanded),
 * regardless of the collapsed state.
 */
export function flattenTree(index: TreeIndex, collapsed: ReadonlySet<string>, query: string): TreeRow[] {
  const rows: TreeRow[] = []
  const needle = query.trim().toLowerCase()

  let visible: Set<string> | null = null
  let matches: Map<string, readonly [number, number]> | null = null
  if (needle) {
    visible = new Set()
    matches = new Map()
    for (const entity of index.byId.values()) {
      const at = entity.name.toLowerCase().indexOf(needle)
      if (at < 0) continue
      matches.set(entity.id, [at, at + needle.length])
      if (visible.has(entity.id)) continue
      visible.add(entity.id)
      for (const a of ancestorsOf(index, entity.id)) {
        if (visible.has(a)) break
        visible.add(a)
      }
    }
    if (visible.size === 0) return rows
  }

  // Iterative DFS; the stack holds [entity, depth, parentDimmed].
  const roots = index.children.get(null) ?? []
  const stack: Array<[Entity, number, boolean]> = []
  for (let i = roots.length - 1; i >= 0; i--) stack.push([roots[i]!, 0, false])
  const seen = new Set<string>()

  while (stack.length) {
    const [entity, depth, parentDimmed] = stack.pop()!
    if (seen.has(entity.id)) continue
    seen.add(entity.id)
    if (visible && !visible.has(entity.id)) continue
    const kids = index.children.get(entity.id) ?? []
    const shownKids = visible ? kids.filter((k) => visible.has(k.id)) : kids
    const hasChildren = kids.length > 0
    const expanded = visible ? shownKids.length > 0 : hasChildren && !collapsed.has(entity.id)
    const dimmed = parentDimmed || !entity.enabled
    const match = matches?.get(entity.id) ?? null
    rows.push({ entity, depth, hasChildren, expanded, dimmed, context: !!visible && !match, match })
    if (expanded) {
      for (let i = shownKids.length - 1; i >= 0; i--) stack.push([shownKids[i]!, depth + 1, dimmed])
    }
  }
  return rows
}
