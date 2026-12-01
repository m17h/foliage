import { describe, expect, it } from 'vitest'
import { BehaviorInfoSchema } from '@shared/behavior'
import { createEntity } from '@shared/scene-ops'
import type { Entity } from '@shared/scene'
import { setParamPatch, writeParam } from './behavior-model'
import {
  applyListEdit,
  countText,
  itemText,
  listEditPatch,
  mergeList,
  recordSummary,
  rowTitle,
  storedMismatch,
  tableLayout,
  workingList,
  type ListParamSpec,
} from './list-model'

const info = BehaviorInfoSchema.parse({
  name: 'Spawner',
  params: {
    waves: {
      type: 'list',
      itemLabel: 'Wave',
      max: 3,
      min: 1,
      fields: {
        enemy: { type: 'object' },
        count: { type: 'number', default: 3, min: 1, max: 50, unit: 'x' },
        kind: { type: 'select', options: ['walk', { value: 'fly', label: 'Flying' }] },
      },
      default: [{ enemy: 'assets/objects/slime.object.json' }],
    },
    lines: { type: 'list', item: { type: 'string' }, default: ['Hi'] },
  },
})
const waves = info.params.waves as ListParamSpec
const lines = info.params.lines as ListParamSpec

function withSpawner(id: string, params: Record<string, unknown>): Entity {
  const e = createEntity('empty', { id })
  return { ...e, components: { ...e.components, behaviors: { Spawner: params } } }
}

describe('list edits', () => {
  const list = workingList(waves, undefined)

  it('starts from the default as read', () => {
    expect(list).toEqual([{ enemy: 'assets/objects/slime.object.json', count: 3, kind: 'walk' }])
  })

  it('sets one field, adds, duplicates, moves and removes within the limits', () => {
    const set = applyListEdit(waves, list, { kind: 'set', index: 0, field: 'count', value: 7 })!
    expect(set[0]).toMatchObject({ count: 7 })
    expect(applyListEdit(waves, list, { kind: 'set', index: 0, field: 'count', value: 3 })).toBeNull()
    expect(applyListEdit(waves, list, { kind: 'set', index: 0, field: 'nope', value: 1 })).toBeNull()
    expect(applyListEdit(waves, list, { kind: 'set', index: 4, field: 'count', value: 1 })).toBeNull()

    const added = applyListEdit(waves, set, { kind: 'add' })!
    expect(added[1]).toEqual({ enemy: '', count: 3, kind: 'walk' })
    const dup = applyListEdit(waves, added, { kind: 'duplicate', index: 0 })!
    expect(dup.map((r) => (r as { count: number }).count)).toEqual([7, 7, 3])
    expect(dup[1]).not.toBe(dup[0])
    expect(applyListEdit(waves, dup, { kind: 'add' })).toBeNull() // max 3
    expect(applyListEdit(waves, dup, { kind: 'duplicate', index: 0 })).toBeNull()

    const moved = applyListEdit(waves, dup, { kind: 'move', from: 2, to: 0 })!
    expect(moved.map((r) => (r as { count: number }).count)).toEqual([3, 7, 7])
    expect(applyListEdit(waves, dup, { kind: 'move', from: 1, to: 1 })).toBeNull()

    const removed = applyListEdit(waves, moved, { kind: 'remove', index: 0 })!
    expect(removed).toHaveLength(2)
    expect(applyListEdit(waves, [removed[0]], { kind: 'remove', index: 0 })).toBeNull() // min 1
  })

  it('sets simple items by index', () => {
    expect(applyListEdit(lines, ['a', 'b'], { kind: 'set', index: 1, value: 'c' })).toEqual(['a', 'c'])
    expect(applyListEdit(lines, ['a'], { kind: 'set', index: 0, field: 'x', value: 'c' })).toBeNull()
  })
})

describe('writing lists to objects', () => {
  it('stores the list, and removes the override when it equals the default', () => {
    const e = withSpawner('a', {})
    const patch = listEditPatch(e, 'Spawner', 'waves', waves, { kind: 'set', index: 0, field: 'count', value: 9 })!
    const stored = (patch.components!.behaviors as Record<string, Record<string, unknown>>).Spawner!
    expect(stored.waves).toEqual([{ enemy: 'assets/objects/slime.object.json', count: 9, kind: 'walk' }])
    const back = listEditPatch(withSpawner('a', stored), 'Spawner', 'waves', waves, { kind: 'set', index: 0, field: 'count', value: 3 })!
    expect((back.components!.behaviors as Record<string, Record<string, unknown>>).Spawner).toEqual({})
  })

  it('clamps cell values and keeps row keys the code no longer declares', () => {
    const e = withSpawner('a', { waves: [{ count: 2, hp: 40 }] })
    const patch = listEditPatch(e, 'Spawner', 'waves', waves, { kind: 'set', index: 0, field: 'count', value: 500 })!
    expect((patch.components!.behaviors as Record<string, Record<string, unknown>>).Spawner!.waves).toEqual([{ enemy: '', count: 50, kind: 'walk', hp: 40 }])
  })

  it('replaces an old non-list value only when the list is edited', () => {
    const e = withSpawner('a', { waves: 4, lines: 'Hello' })
    expect(storedMismatch(e.components.behaviors!.Spawner, 'waves')).toBe(4)
    expect(storedMismatch(e.components.behaviors!.Spawner, 'lines')).toBe('Hello')
    expect(storedMismatch({ waves: [] }, 'waves')).toBeUndefined()
    const patch = listEditPatch(e, 'Spawner', 'lines', lines, { kind: 'add' })!
    expect((patch.components!.behaviors as Record<string, Record<string, unknown>>).Spawner).toEqual({ waves: 4, lines: ['Hi', ''] })
  })

  it('rejects non-arrays through the regular param writer', () => {
    expect(writeParam({}, 'lines', lines, 'x')).toBeNull()
    expect(setParamPatch(withSpawner('a', {}), 'Spawner', 'lines', lines, ['Hi'])).toBeNull()
  })

  it('applies to each selected object by row, leaving rows it lacks alone', () => {
    const short = withSpawner('a', { lines: ['one'] })
    const long = withSpawner('b', { lines: ['one', 'two'] })
    expect(listEditPatch(short, 'Spawner', 'lines', lines, { kind: 'set', index: 1, value: 'x' })).toBeNull()
    expect(listEditPatch(long, 'Spawner', 'lines', lines, { kind: 'set', index: 1, value: 'x' })).not.toBeNull()
  })
})

describe('multi-selection', () => {
  it('marks the cells that differ and lists of other lengths', () => {
    const merged = mergeList(waves, 'waves', [{ waves: [{ count: 1 }, { count: 2 }] }, { waves: [{ count: 1, kind: 'fly' }] }])
    expect(merged.items).toEqual([{ enemy: '', count: 1, kind: 'fly' }])
    expect([...merged.mixedCells]).toEqual(['0.kind'])
    expect(merged.lengthsDiffer).toBe(true)
    expect(merged.mixed).toBe(true)
    expect(merged.overridden).toBe(true)
  })

  it('is not mixed for equal lists, and simple items compare by index', () => {
    expect(mergeList(lines, 'lines', [undefined, {}]).mixed).toBe(false)
    const m = mergeList(lines, 'lines', [{ lines: ['a', 'b'] }, { lines: ['a', 'c'] }])
    expect([...m.mixedCells]).toEqual(['1'])
    expect(m.lengthsDiffer).toBe(false)
  })
})

describe('words and layout', () => {
  it('counts and names rows', () => {
    expect(countText(waves, 0)).toBe('No waves')
    expect(countText(waves, 1)).toBe('1 wave')
    expect(countText(lines, 2)).toBe('2 items')
    expect(countText({ ...waves, itemLabel: 'Enemy' }, 2)).toBe('2 enemies')
    expect(countText({ ...waves, itemLabel: 'Box' }, 2)).toBe('2 boxes')
    expect(rowTitle(waves, 1)).toBe('Wave 2')
    expect(rowTitle(lines, 1)).toBe('2')
  })

  it('summarizes rows in plain words', () => {
    expect(recordSummary(waves.fields!, { enemy: 'assets/objects/slime.object.json', count: 5, kind: 'fly' })).toBe('slime · 5 x · Flying')
    expect(itemText({ type: 'sound' }, 'builtin:coin')).toBe('coin')
    expect(itemText({ type: 'entity' }, 'e1', (id) => (id === 'e1' ? 'Boss' : undefined))).toBe('Boss')
    expect(itemText({ type: 'entity' }, null)).toBe('None')
    expect(itemText({ type: 'boolean' }, true)).toBe('On')
    expect(itemText({ type: 'string' }, '')).toBe('(empty)')
  })

  it('folds tables with many or wide fields', () => {
    expect(tableLayout(waves.fields!)).toBe('columns')
    expect(tableLayout({ ...waves.fields!, extra: { type: 'boolean' } })).toBe('folded')
    expect(tableLayout({ at: { type: 'vec3' } })).toBe('folded')
    expect(tableLayout({ text: { type: 'string', multiline: true } })).toBe('folded')
  })
})
