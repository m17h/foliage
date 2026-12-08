/**
 * Dragging a part of a UI document to another place in its row, column, panel or grid (BUILD-PLAN 4g,
 * "Rough edges, round 2"), the Figma way: while the pointer is inside the part's container, a line
 * shows where it lands among the others; let go and it goes there (one undo step, marked as set by
 * hand); Esc goes back. Out of the container the drag is no reorder (the paused game moves the whole
 * card then, as before). Used by the paused game (play/edit/ui-drag.ts, boxes from the game) and
 * Preview screens (DocPreview.tsx, boxes from its own drawing). The inspector's Order buttons use
 * `moveNodeTo` too.
 */
import type { UiRect } from '@shared/play'
import { walkNodes, type UiDoc, type UiNode } from '@shared/ui-doc/format'
import { replaceUiDoc } from './store'

/** How a container lays out its parts: across (row), down (column, panel), or in reading order (grid). */
export type Flow = 'x' | 'y' | 'grid'

const FLOWS: Record<string, Flow> = { row: 'x', column: 'y', panel: 'y', grid: 'grid' }

/** A part's container and its place there, when it can be reordered (a row, column, panel or grid with others in it). */
export function reorderable(doc: UiDoc, id: string): { parent: UiNode; ids: string[]; index: number; flow: Flow } | null {
  let out: { parent: UiNode; ids: string[]; index: number; flow: Flow } | null = null
  walkNodes(doc.nodes, (n) => {
    if (out || !n.children) return
    const index = n.children.findIndex((c) => c.id === id)
    const flow = FLOWS[n.type]
    if (index >= 0 && flow && n.children.length > 1) out = { parent: n, ids: n.children.map((c) => c.id), index, flow }
  })
  return out
}

/** The line where a dragged part would land (view px): a vertical line between parts across, a horizontal one between parts down. */
export interface InsertLine {
  x: number
  y: number
  length: number
  vertical: boolean
}

const mid = (r: UiRect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })

/**
 * Where a part dragged to `pointer` lands among the others (`others`: the container's other parts in
 * order, with their boxes): the index it takes among them, and the line to draw there.
 */
export function insertionAt(flow: Flow, others: readonly { id: string; rect: UiRect }[], pointer: { x: number; y: number }): { index: number; line: InsertLine } | null {
  if (!others.length) return null
  let index: number
  if (flow === 'y') index = others.filter((o) => mid(o.rect).y < pointer.y).length
  else if (flow === 'x') index = others.filter((o) => mid(o.rect).x < pointer.x).length
  else {
    // Reading order: parts on rows above the pointer, then those left of it on its row.
    index = others.filter((o) => {
      const m = mid(o.rect)
      if (pointer.y > o.rect.y + o.rect.height) return true
      if (pointer.y < o.rect.y) return false
      return m.x < pointer.x
    }).length
  }
  const before = others[index - 1]?.rect ?? null
  const after = others[index]?.rect ?? null
  if (flow === 'y') {
    const x = Math.min(...others.map((o) => o.rect.x))
    const right = Math.max(...others.map((o) => o.rect.x + o.rect.width))
    const y = before && after ? (before.y + before.height + after.y) / 2 : after ? after.y - 2 : before!.y + before!.height + 2
    return { index, line: { x, y, length: right - x, vertical: false } }
  }
  // Across (and grids): a vertical line in the gap it goes into, or beside the part at a row's end.
  const sameRow = (a: UiRect, b: UiRect) => Math.abs(mid(a).y - mid(b).y) < Math.min(a.height, b.height) / 2
  if (before && after && sameRow(before, after)) {
    const top = Math.min(before.y, after.y)
    return { index, line: { x: (before.x + before.width + after.x) / 2, y: top, length: Math.max(before.y + before.height, after.y + after.height) - top, vertical: true } }
  }
  if (after && (!before || Math.abs(mid(after).y - pointer.y) <= Math.abs(mid(before).y - pointer.y))) return { index, line: { x: after.x - 3, y: after.y, length: after.height, vertical: true } }
  return { index, line: { x: before!.x + before!.width + 3, y: before!.y, length: before!.height, vertical: true } }
}

/** The document with a part moved to `index` among its container's other parts (null: not in a container, or no change). Marks its place as set by hand. */
export function moveNodeTo(doc: UiDoc, id: string, index: number): UiDoc | null {
  const next = JSON.parse(JSON.stringify(doc)) as UiDoc
  let list: UiNode[] | null = null
  walkNodes(next.nodes, (n) => {
    if (!list && n.children?.some((c) => c.id === id)) list = n.children
  })
  if (!list) return null
  const children = list as UiNode[]
  const from = children.findIndex((c) => c.id === id)
  const to = Math.max(0, Math.min(children.length - 1, index))
  if (from < 0 || from === to) return null
  const [moved] = children.splice(from, 1)
  children.splice(to, 0, moved!)
  const hand = (next.hand ??= {})
  const marks = (hand[id] ??= [])
  if (!marks.includes('parent')) marks.push('parent')
  return next
}

/** A reorder drag in progress. */
export interface ReorderDrag {
  /** The container's box (the drag is a reorder while the pointer is in it). */
  readonly area: UiRect
  /** The pointer moved: where the part would land (null: out of its container). */
  update(pointer: { x: number; y: number }): { line: InsertLine; ghost: UiRect } | null
  /** Let go: moves the part there in one undo step; false when nothing changed. */
  end(): boolean
}

/** How far outside its container the pointer may go and still reorder (view px). */
const REACH = 16

/**
 * Starts a reorder of `id` from `start` (view px). `boxes`: where the container and its parts are
 * drawn. Null when the part is not in a reorderable container or the boxes are not known.
 */
export function startReorder(path: string, doc: UiDoc, id: string, boxes: Readonly<Record<string, UiRect | null | undefined>>, start: { x: number; y: number }, name: string): ReorderDrag | null {
  const info = reorderable(doc, id)
  const area = info ? boxes[info.parent.id] : null
  const own = boxes[id]
  if (!info || !area || !own) return null
  // Parts not shown now (hidden by "shows when") keep their place; the line goes between the ones shown.
  const rest = info.ids.filter((n) => n !== id)
  const others = rest.map((n) => ({ id: n, rect: boxes[n] })).filter((o): o is { id: string; rect: UiRect } => !!o.rect)
  if (!others.length) return null
  const fullIndex = (index: number) => (index < others.length ? rest.indexOf(others[index]!.id) : rest.indexOf(others.at(-1)!.id) + 1)
  let landing: number | null = null
  return {
    area,
    update(p) {
      const inside = p.x >= area.x - REACH && p.x <= area.x + area.width + REACH && p.y >= area.y - REACH && p.y <= area.y + area.height + REACH
      if (!inside) {
        landing = null
        return null
      }
      const at = insertionAt(info.flow, others, p)
      if (!at) return null
      landing = fullIndex(at.index)
      return { line: at.line, ghost: { ...own, x: own.x + p.x - start.x, y: own.y + p.y - start.y } }
    },
    end() {
      if (landing === null) return false
      const next = moveNodeTo(doc, id, landing)
      if (!next) return false
      replaceUiDoc(path, next, `Reorder ${name}`)
      return true
    },
  }
}
