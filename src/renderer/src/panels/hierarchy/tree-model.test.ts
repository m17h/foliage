import { describe, expect, it } from 'vitest'
import type { Entity } from '@shared/scene'
import { reparentEntity } from '@shared/scene-ops'
import { createEmptyScene } from '@shared/scene'
import { ancestorsOf, flattenTree, getTreeIndex, isWithin, topLevelInOrder } from './tree-model'

function e(id: string, parent: string | null = null, name = id, enabled = true): Entity {
  return { id, name, parent, enabled, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: {} }
}

const entities = [e('a'), e('b', 'a', 'Bravo'), e('c', 'b', 'Charlie'), e('d', null, 'Delta', false), e('f', 'd', 'Foxtrot'), e('g')]

describe('tree model', () => {
  it('flattens in document order with depth and expansion', () => {
    const rows = flattenTree(getTreeIndex(entities), new Set(), '')
    expect(rows.map((r) => `${r.entity.id}:${r.depth}`)).toEqual(['a:0', 'b:1', 'c:2', 'd:0', 'f:1', 'g:0'])
    expect(rows[0]!.hasChildren && rows[0]!.expanded).toBe(true)
  })

  it('hides children of collapsed entities', () => {
    const rows = flattenTree(getTreeIndex(entities), new Set(['b', 'd']), '')
    expect(rows.map((r) => r.entity.id)).toEqual(['a', 'b', 'd', 'g'])
    expect(rows[1]!.expanded).toBe(false)
  })

  it('dims disabled entities and their descendants', () => {
    const rows = flattenTree(getTreeIndex(entities), new Set(), '')
    expect(rows.filter((r) => r.dimmed).map((r) => r.entity.id)).toEqual(['d', 'f'])
  })

  it('filters by name, keeping ancestors (as context) even when collapsed', () => {
    const rows = flattenTree(getTreeIndex(entities), new Set(['a', 'b']), 'char')
    expect(rows.map((r) => r.entity.id)).toEqual(['a', 'b', 'c'])
    expect(rows.map((r) => r.context)).toEqual([true, true, false])
    expect(rows[2]!.match).toEqual([0, 4])
  })

  it('returns no rows when nothing matches', () => {
    expect(flattenTree(getTreeIndex(entities), new Set(), 'zzz')).toEqual([])
  })

  it('shows orphans at the root instead of dropping them', () => {
    const rows = flattenTree(getTreeIndex([e('x', 'missing')]), new Set(), '')
    expect(rows.map((r) => `${r.entity.id}:${r.depth}`)).toEqual(['x:0'])
  })

  it('answers ancestry and top-level queries', () => {
    const index = getTreeIndex(entities)
    expect(ancestorsOf(index, 'c')).toEqual(['b', 'a'])
    expect(isWithin(index, 'c', new Set(['a']))).toBe(true)
    expect(isWithin(index, 'g', new Set(['a']))).toBe(false)
    expect(topLevelInOrder(index, ['c', 'g', 'a', 'b'])).toEqual(['a', 'g'])
  })

  it('composed reparent keeps relative order of a multi-entity move', () => {
    const doc = { ...createEmptyScene(), entities }
    const moved = ['g', 'a'].reduce((d, id) => reparentEntity(d, id, 'd', 'f'), doc)
    const rows = flattenTree(getTreeIndex(moved.entities), new Set(), '')
    expect(rows.map((r) => `${r.entity.id}:${r.depth}`)).toEqual(['d:0', 'g:1', 'a:1', 'b:2', 'c:3', 'f:1'])
  })

  it('memoizes the index by array identity', () => {
    expect(getTreeIndex(entities)).toBe(getTreeIndex(entities))
  })
})
