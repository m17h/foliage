import { describe, expect, it } from 'vitest'
import { createEmptyScene, type Entity, type SceneDoc } from '@shared/scene'
import { BATCH_OVER, entityChanges, mergeTransform } from './entity-changes'

const entity = (id: string, patch: Partial<Entity> = {}): Entity => ({
  id,
  name: id,
  parent: null,
  enabled: true,
  transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  components: {},
  ...patch,
})

const doc = (entities: Entity[]): SceneDoc => ({ ...createEmptyScene(), entities })

describe('entityChanges (the live bridge of the paused game)', () => {
  it('sends only the transform channels that changed, final or not', () => {
    const a = entity('crate')
    const b = { ...a, transform: { ...a.transform, position: [1, 2, 3] as [number, number, number] } }
    expect(entityChanges(doc([a]), doc([b]), { final: false })).toEqual([{ type: 'set-transform', entityId: 'crate', position: [1, 2, 3], final: false }])
    const c = { ...a, transform: { ...a.transform, rotation: [0, 45, 0] as [number, number, number], scale: [2, 2, 2] as [number, number, number] } }
    expect(entityChanges(doc([a]), doc([c]))).toEqual([{ type: 'set-transform', entityId: 'crate', rotation: [0, 45, 0], scale: [2, 2, 2], final: true }])
  })

  it('sends every channel and the parent when an object is hung elsewhere', () => {
    const p = entity('shelf')
    const a = entity('crate')
    const b = { ...a, parent: 'shelf', transform: { ...a.transform, position: [0, 1, 0] as [number, number, number] } }
    const [move] = entityChanges(doc([p, a]), doc([p, b]))
    expect(move).toMatchObject({ type: 'set-transform', entityId: 'crate', parent: 'shelf', position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] })
  })

  it('sends name, enabled, layer and changed components; leaves behavior parameters, paths, joints and sequences to their own messages', () => {
    const a = entity('crate', { components: { mesh: { shape: 'box', color: '#fff' }, behaviors: { Spin: { speed: 1 } }, path: { points: [] } } as never })
    const b = {
      ...a,
      name: 'Box',
      enabled: false,
      layer: 'front',
      components: { ...a.components, mesh: { shape: 'box', color: '#f00' }, behaviors: { Spin: { speed: 2 } }, path: { points: [[1, 2, 3]] } } as never,
    }
    expect(entityChanges(doc([a]), doc([b]))).toEqual([
      { type: 'set-components', entityId: 'crate', components: { mesh: { shape: 'box', color: '#f00' } }, name: 'Box', enabled: false, layer: 'front' },
    ])
  })

  it('sends behaviors only when one was added or removed (it shows next play), and null for a removed component', () => {
    const a = entity('crate', { components: { light: { kind: 'point' }, behaviors: { Spin: {} } } as never })
    const b = { ...a, components: { behaviors: { Spin: {}, Bob: {} } } as never }
    expect(entityChanges(doc([a]), doc([b]))).toEqual([{ type: 'set-components', entityId: 'crate', components: { light: null, behaviors: { Spin: {}, Bob: {} } } }])
  })

  it('ignores a new component object with the same values', () => {
    const a = entity('crate', { components: { mesh: { shape: 'box' } } as never })
    const b = { ...a, components: { mesh: { shape: 'box' } } as never }
    expect(entityChanges(doc([a]), doc([b]))).toEqual([])
  })

  it('adds objects parents first with their ids, and removes only the top of what went', () => {
    const shelf = entity('shelf')
    const crate = entity('crate', { parent: 'shelf' })
    const lamp = entity('lamp')
    const added = entityChanges(doc([lamp]), doc([lamp, shelf, crate]))
    expect(added).toEqual([{ type: 'add-entities', entities: [shelf, crate] }])
    const removed = entityChanges(doc([lamp, shelf, crate]), doc([lamp]))
    expect(removed).toEqual([{ type: 'remove-entities', ids: ['shelf'] }])
  })

  it('batches a change of more than 200 objects (a reload from disk) into one set-entities', () => {
    const before = Array.from({ length: BATCH_OVER + 5 }, (_, i) => entity(`e${i}`))
    const after = before.map((e) => ({ ...e, name: `${e.name}!` }))
    const messages = entityChanges(doc(before), doc(after))
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ type: 'set-entities' })
    expect((messages[0] as { entities: Entity[] }).entities).toHaveLength(BATCH_OVER + 5)
  })

  it('sends nothing for the same list of objects', () => {
    const d = doc([entity('a')])
    expect(entityChanges(d, { ...d })).toEqual([])
  })

  it('merges a later move of the same object into an earlier one', () => {
    expect(mergeTransform({ type: 'set-transform', entityId: 'a', position: [1, 0, 0], final: false }, { type: 'set-transform', entityId: 'a', rotation: [0, 9, 0], final: false })).toEqual({
      type: 'set-transform',
      entityId: 'a',
      position: [1, 0, 0],
      rotation: [0, 9, 0],
      final: false,
    })
  })
})
