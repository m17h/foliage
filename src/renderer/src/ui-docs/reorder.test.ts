import { describe, expect, it, vi } from 'vitest'
import type { UiDoc } from '@shared/ui-doc/format'

const replaced: { path: string; doc: UiDoc; label: string }[] = []
vi.mock('./store', () => ({ replaceUiDoc: (path: string, doc: UiDoc, label: string) => replaced.push({ path, doc, label }) }))

const { insertionAt, moveNodeTo, reorderable, startReorder } = await import('./reorder')

const doc = (): UiDoc =>
  ({
    format: 'foliage.ui',
    version: 1,
    name: 'Shop',
    nodes: [
      {
        id: 'panel', type: 'panel', place: { at: 'center', x: 0, y: 0, size: 1 },
        children: [
          { id: 'title', type: 'text', text: 'Shop' },
          { id: 'buy', type: 'button', text: 'Buy' },
          { id: 'close', type: 'button', text: 'Back' },
          { id: 'icons', type: 'row', children: [{ id: 'a', type: 'icon' }, { id: 'b', type: 'icon' }, { id: 'c', type: 'icon' }] },
          { id: 'lone', type: 'row', children: [{ id: 'only', type: 'text', text: 'x' }] },
        ],
      },
    ],
  }) as unknown as UiDoc

/** A column of three 100 × 20 parts with 10 px gaps, from y = 0. */
const column = [
  { id: 'title', rect: { x: 0, y: 0, width: 100, height: 20 } },
  { id: 'buy', rect: { x: 0, y: 30, width: 100, height: 20 } },
  { id: 'close', rect: { x: 0, y: 60, width: 100, height: 20 } },
]

describe('reordering a part among the others in its panel', () => {
  it('knows which parts can be reordered, and how their container flows', () => {
    expect(reorderable(doc(), 'buy')).toMatchObject({ ids: ['title', 'buy', 'close', 'icons', 'lone'], index: 1, flow: 'y' })
    expect(reorderable(doc(), 'b')).toMatchObject({ index: 1, flow: 'x' })
    // A top-level part, or one alone in its container: nothing to reorder.
    expect(reorderable(doc(), 'panel')).toBeNull()
    expect(reorderable(doc(), 'only')).toBeNull()
  })

  it('down a column: the gap nearest the pointer, with a line across the parts', () => {
    expect(insertionAt('y', column, { x: 50, y: -5 })).toEqual({ index: 0, line: { x: 0, y: -2, length: 100, vertical: false } })
    expect(insertionAt('y', column, { x: 50, y: 22 })).toEqual({ index: 1, line: { x: 0, y: 25, length: 100, vertical: false } })
    expect(insertionAt('y', column, { x: 50, y: 99 })).toMatchObject({ index: 3, line: { y: 82 } })
  })

  it('across a row and in a grid (reading order): a vertical line in the gap, or beside the part at a row’s end', () => {
    const row = [0, 1, 2].map((i) => ({ id: `r${i}`, rect: { x: i * 30, y: 0, width: 20, height: 20 } }))
    expect(insertionAt('x', row, { x: 26, y: 10 })).toEqual({ index: 1, line: { x: 25, y: 0, length: 20, vertical: true } })
    expect(insertionAt('x', row, { x: 200, y: 10 })).toMatchObject({ index: 3, line: { x: 83 } })
    // A 2 × 2 grid: the pointer at the start of the second row goes before its first part.
    const grid = [
      { id: 'g0', rect: { x: 0, y: 0, width: 20, height: 20 } },
      { id: 'g1', rect: { x: 30, y: 0, width: 20, height: 20 } },
      { id: 'g2', rect: { x: 0, y: 30, width: 20, height: 20 } },
      { id: 'g3', rect: { x: 30, y: 30, width: 20, height: 20 } },
    ]
    expect(insertionAt('grid', grid, { x: 2, y: 40 })).toEqual({ index: 2, line: { x: -3, y: 30, length: 20, vertical: true } })
    expect(insertionAt('grid', grid, { x: 60, y: 10 })).toEqual({ index: 2, line: { x: 53, y: 0, length: 20, vertical: true } })
  })

  it('moves a part in its container, marks it as placed by hand, and changes nothing for the same place', () => {
    const next = moveNodeTo(doc(), 'close', 0)!
    expect((next.nodes[0]!.children ?? []).map((n) => n.id)).toEqual(['close', 'title', 'buy', 'icons', 'lone'])
    expect(next.hand?.close).toEqual(['parent'])
    expect(moveNodeTo(doc(), 'buy', 1)).toBeNull()
    expect(moveNodeTo(doc(), 'panel', 0)).toBeNull()
  })

  it('a drag: a line while inside its panel, none outside; letting go is one change, labelled', () => {
    const boxes = { panel: { x: 0, y: 0, width: 100, height: 140 }, ...Object.fromEntries(column.map((c) => [c.id, c.rect])), icons: { x: 0, y: 90, width: 100, height: 20 }, lone: { x: 0, y: 120, width: 100, height: 20 } }
    const drag = startReorder('ui/shop.ui.json', doc(), 'close', boxes, { x: 50, y: 70 }, '“Back” button')!
    expect(drag.update({ x: 50, y: 300 })).toBeNull()
    const inside = drag.update({ x: 50, y: 5 })!
    expect(inside.line).toMatchObject({ y: -2, vertical: false })
    expect(inside.ghost).toEqual({ x: 0, y: -5, width: 100, height: 20 })
    expect(drag.end()).toBe(true)
    expect(replaced).toHaveLength(1)
    expect(replaced[0]!.label).toBe('Reorder “Back” button')
    expect((replaced[0]!.doc.nodes[0]!.children ?? []).map((n) => n.id)).toEqual(['close', 'title', 'buy', 'icons', 'lone'])
    // Let go outside its panel (or where it already is): nothing changes.
    const again = startReorder('ui/shop.ui.json', doc(), 'close', boxes, { x: 50, y: 70 }, 'x')!
    again.update({ x: 400, y: 400 })
    expect(again.end()).toBe(false)
    // Boxes the game did not give: no reorder.
    expect(startReorder('ui/shop.ui.json', doc(), 'close', { panel: boxes.panel }, { x: 0, y: 0 }, 'x')).toBeNull()
    // A part not shown now ("shows when") keeps its place: dropped after "Buy", "Back" goes before the hidden title's neighbour, not before the title.
    const hidden = startReorder('ui/shop.ui.json', doc(), 'close', { ...boxes, title: null }, { x: 50, y: 70 }, 'x')!
    hidden.update({ x: 50, y: 5 })
    replaced.length = 0
    expect(hidden.end()).toBe(true)
    expect((replaced[0]!.doc.nodes[0]!.children ?? []).map((n) => n.id)).toEqual(['title', 'close', 'buy', 'icons', 'lone'])
  })
})
