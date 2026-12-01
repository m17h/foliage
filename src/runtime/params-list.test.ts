import { describe, expect, expectTypeOf, it } from 'vitest'
import { Vector3 } from 'three'
import type { Entity, Params } from './api'
import { buildRegistry, defineBehavior } from './behaviors'
import { createLiveParams } from './params'
import { sceneWarmList } from './warm'
import { createEmptyScene, type SceneDoc } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'

const Spawner = defineBehavior({
  name: 'Spawner',
  params: {
    waves: {
      type: 'list',
      itemLabel: 'Wave',
      fields: {
        enemy: { type: 'object' },
        count: { type: 'number', default: 3, min: 1 },
        kind: { type: 'select', options: ['walk', { value: 'fly', label: 'Flying' }] },
        spot: { type: 'vec3' },
        guard: { type: 'entity' },
      },
      default: [{ enemy: 'assets/objects/slime.object.json', count: 5 }],
    },
    lines: { type: 'list', item: { type: 'string', multiline: true }, default: ['Hello!'] },
    points: { type: 'list', item: { type: 'vec3' } },
    targets: { type: 'list', item: { type: 'entity' } },
    chances: { type: 'list', item: { type: 'number', min: 0, max: 1 }, default: [0.5] },
    speed: { type: 'number', default: 2 },
  },
  setup: () => ({}),
})

describe('list parameter types', () => {
  it('gives params array and record types', () => {
    type P = Params<typeof Spawner.params>
    expectTypeOf<P['lines']>().toEqualTypeOf<readonly string[]>()
    expectTypeOf<P['points']>().toEqualTypeOf<readonly Vector3[]>()
    expectTypeOf<P['targets']>().toEqualTypeOf<readonly (Entity | null)[]>()
    expectTypeOf<P['chances']>().toEqualTypeOf<readonly number[]>()
    expectTypeOf<P['speed']>().toEqualTypeOf<number>()
    type Wave = P['waves'][number]
    expectTypeOf<Wave['enemy']>().toEqualTypeOf<string>()
    expectTypeOf<Wave['count']>().toEqualTypeOf<number>()
    expectTypeOf<Wave['kind']>().toEqualTypeOf<'walk' | 'fly'>()
    expectTypeOf<Wave['spot']>().toEqualTypeOf<Vector3>()
    expectTypeOf<Wave['guard']>().toEqualTypeOf<Entity | null>()
  })

  it('types params inside setup and rejects a list with both item and fields', () => {
    defineBehavior({
      name: 'Check',
      params: { loot: { type: 'list', fields: { item: { type: 'object' }, chance: { type: 'number', default: 1 } } } },
      setup({ params }) {
        expectTypeOf(params.loot).toEqualTypeOf<readonly { readonly item: string; readonly chance: number }[]>()
        // @ts-expect-error params are read-only
        params.loot[0] = { item: '', chance: 1 }
      },
    })
    defineBehavior({
      name: 'Bad',
      // @ts-expect-error a list has item or fields, not both
      params: { x: { type: 'list', item: { type: 'number' }, fields: { a: { type: 'number' } } } },
      setup: () => {},
    })
  })
})

describe('warming sounds and effects named in lists', () => {
  it('finds sound items and sound / effect fields of rows, defaults included', () => {
    const Barks = defineBehavior({
      name: 'Barks',
      params: {
        sounds: { type: 'list', item: { type: 'sound' }, default: ['builtin:coin'] },
        hits: { type: 'list', fields: { sound: { type: 'sound' }, effect: { type: 'string' }, power: { type: 'number' } } },
      },
      setup: () => ({}),
    })
    const barks = buildRegistry([{ path: 'behaviors/Barks.ts', exports: { default: Barks } }]).infos[0]!
    let doc: SceneDoc = createEmptyScene('Warm')
    const e = createEntity('empty', { id: 'dog' })
    doc = addEntity(doc, { ...e, components: { ...e.components, behaviors: { Barks: { hits: [{ sound: 'builtin:hurt', effect: 'effects/poof.effect.json' }, { sound: '' }] } } } })
    const list = sceneWarmList(doc, (name) => (name === 'Barks' ? barks : undefined))
    expect(list.sounds).toEqual(expect.arrayContaining(['builtin:coin', 'builtin:hurt']))
    expect(list.sounds).not.toContain('')
    expect(list.effects).toContain('effects/poof.effect.json')
  })
})

describe('live list parameters', () => {
  const info = buildRegistry([{ path: 'behaviors/Spawner.ts', exports: { default: Spawner } }]).infos[0]!

  it('registers without problems and resolves defaults', () => {
    const live = createLiveParams(info, undefined, () => null)
    expect(live.values.lines).toEqual(['Hello!'])
    expect(live.values.chances).toEqual([0.5])
    const waves = live.values.waves as Record<string, unknown>[]
    expect(waves).toHaveLength(1)
    expect(waves[0]).toMatchObject({ enemy: 'assets/objects/slime.object.json', count: 5, kind: 'walk', guard: null })
    expect((waves[0]!.spot as Vector3).toArray()).toEqual([0, 0, 0])
  })

  it('changes the same array and row objects in place', () => {
    const entities = new Map<string, unknown>([['g1', { id: 'g1' }]])
    const live = createLiveParams(info, {}, (id) => (entities.get(id) as never) ?? null)
    const waves = live.values.waves as Record<string, unknown>[]
    const lines = live.values.lines as string[]
    const firstRow = waves[0]!
    const spot = firstRow.spot as Vector3

    live.update({ waves: [{ count: 9, spot: [1, 2, 3], guard: 'g1' }, { kind: 'fly' }], lines: ['a', 'b', 'c'], chances: [2, -1] })
    expect(live.values.waves).toBe(waves)
    expect(waves).toHaveLength(2)
    expect(waves[0]).toBe(firstRow)
    expect(firstRow.count).toBe(9)
    expect(firstRow.spot).toBe(spot)
    expect(spot.toArray()).toEqual([1, 2, 3])
    expect(firstRow.guard).toEqual({ id: 'g1' })
    expect(waves[1]).toMatchObject({ count: 3, kind: 'fly', guard: null })
    expect(live.values.lines).toBe(lines)
    expect([...lines]).toEqual(['a', 'b', 'c'])
    expect(live.values.chances).toEqual([1, 0])

    // Entities are looked up when read.
    entities.delete('g1')
    expect(firstRow.guard).toBeNull()

    // Shrinking and going back to the default.
    live.update({ waves: [], lines: ['only'] })
    expect(waves).toHaveLength(0)
    expect([...lines]).toEqual(['only'])
    live.update(undefined)
    expect(waves).toHaveLength(1)
    expect(waves[0]).toMatchObject({ count: 5 })
  })

  it('looks up entity items on read and keeps vectors per item', () => {
    const entities = new Map<string, unknown>()
    const live = createLiveParams(info, { targets: ['a', null, 'b'], points: [[1, 0, 0]] }, (id) => (entities.get(id) as never) ?? null)
    const targets = live.values.targets as unknown[]
    expect(targets).toEqual([null, null, null])
    entities.set('a', { id: 'a' })
    expect(targets[0]).toEqual({ id: 'a' })
    expect(targets.map((t) => (t as { id: string } | null)?.id ?? null)).toEqual(['a', null, null])
    const points = live.values.points as Vector3[]
    const first = points[0]!
    live.update({ points: [[0, 5, 0], [1, 1, 1]] })
    expect(points[0]).toBe(first)
    expect(first.toArray()).toEqual([0, 5, 0])
    expect(points[1]).toBeInstanceOf(Vector3)
  })

  it('keeps an old non-list value stored while reading the default', () => {
    const stored = { lines: 'Hello there' }
    const live = createLiveParams(info, stored, () => null)
    expect([...(live.values.lines as string[])]).toEqual(['Hello!'])
    expect(stored).toEqual({ lines: 'Hello there' })
  })
})
