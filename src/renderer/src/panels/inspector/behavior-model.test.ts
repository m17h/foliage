import { describe, expect, it } from 'vitest'
import { BehaviorInfoSchema } from '@shared/behavior'
import type { ParamSpec } from '@shared/behavior'
import type { Entity } from '@shared/scene'
import {
  addBehaviorPatch,
  addBehaviorWithNeedsPatch,
  missingNeeds,
  addableBehaviors,
  behaviorLayout,
  cardState,
  defaultStep,
  formatStoredValue,
  groupParams,
  humanizeBehaviorName,
  humanizeParamKey,
  mergeParam,
  moveBehaviorPatch,
  paramLabel,
  paramValue,
  removeBehaviorPatch,
  removeParamsPatch,
  selectOptions,
  setParamPatch,
  unitSuffix,
  unusedKeys,
  writeParam,
} from './behavior-model'

const speed: ParamSpec = { type: 'number', default: 5, min: 0, max: 20 }
const tint: ParamSpec = { type: 'color', default: '#ffffff' }
const offset: ParamSpec = { type: 'vec3', default: [0, 1, 0] }
const target: ParamSpec = { type: 'entity', default: null }
const mode: ParamSpec = { type: 'select', default: 'walk', options: ['walk', { value: 'run', label: 'Sprint' }] }

const info = BehaviorInfoSchema.parse({
  name: 'PlayerController',
  description: 'Moves the player.',
  params: {
    speed: { ...speed, group: 'Movement' },
    jumpKey: { type: 'key', default: 'Space', group: 'Controls' },
    tint,
    acceleration: { type: 'number', default: 2, group: 'Movement' },
    godMode: { type: 'boolean', default: false },
  },
})

function entity(id: string, behaviors?: Record<string, Record<string, unknown>>): Entity {
  return {
    id,
    name: id,
    parent: null,
    enabled: true,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    components: behaviors ? { behaviors } : {},
  }
}

describe('names', () => {
  it('humanizes behavior names in title case', () => {
    expect(humanizeBehaviorName('PlayerController')).toBe('Player Controller')
    expect(humanizeBehaviorName('HUDManager')).toBe('HUD Manager')
    expect(humanizeBehaviorName('enemy_spawner')).toBe('Enemy Spawner')
    expect(humanizeBehaviorName('Level2Boss')).toBe('Level 2 Boss')
    expect(humanizeBehaviorName('Spin')).toBe('Spin')
  })

  it('humanizes parameter keys in sentence case', () => {
    expect(humanizeParamKey('jumpHeight')).toBe('Jump height')
    expect(humanizeParamKey('maxHP')).toBe('Max HP')
    expect(humanizeParamKey('move_speed')).toBe('Move speed')
    expect(humanizeParamKey('speed')).toBe('Speed')
  })

  it('prefers the declared label', () => {
    expect(paramLabel('jumpHeight', { type: 'number', default: 1, label: 'How high' })).toBe('How high')
    expect(paramLabel('jumpHeight', { type: 'number', default: 1, label: '  ' })).toBe('Jump height')
  })

  it('labels select options', () => {
    expect(selectOptions(mode as Extract<ParamSpec, { type: 'select' }>)).toEqual([
      { value: 'walk', label: 'Walk' },
      { value: 'run', label: 'Sprint' },
    ])
  })
})

describe('grouping', () => {
  it('puts ungrouped parameters first, then groups in declared order', () => {
    expect(groupParams(info.params)).toEqual([
      { title: null, keys: ['tint', 'godMode'] },
      { title: 'Movement', keys: ['speed', 'acceleration'] },
      { title: 'Controls', keys: ['jumpKey'] },
    ])
  })

  it('handles behaviors without parameters', () => {
    expect(groupParams({})).toEqual([])
  })
})

describe('values', () => {
  it('shows the override when present and valid, else the default', () => {
    expect(paramValue(speed, { speed: 9 }, 'speed')).toBe(9)
    expect(paramValue(speed, {}, 'speed')).toBe(5)
    expect(paramValue(speed, { speed: 'fast' }, 'speed')).toBe(5)
    expect(paramValue(speed, { speed: 99 }, 'speed')).toBe(20)
    expect(paramValue(tint, undefined, 'tint')).toBe('#ffffff')
  })

  it('never reads inherited properties', () => {
    const spec: ParamSpec = { type: 'string', default: 'x' }
    expect(paramValue(spec, {}, 'constructor')).toBe('x')
    expect(paramValue(spec, {}, 'toString')).toBe('x')
  })

  it('stores only values that differ from the default', () => {
    expect(writeParam({}, 'speed', speed, 7)).toEqual({ speed: 7 })
    expect(writeParam({ speed: 7 }, 'speed', speed, 5)).toEqual({})
    expect(writeParam({ speed: 7, other: 1 }, 'speed', speed, 5)).toEqual({ other: 1 })
    expect(writeParam({}, 'speed', speed, 5)).toBeNull()
    expect(writeParam({ speed: 7 }, 'speed', speed, 7)).toBeNull()
  })

  it('clamps numbers and rejects invalid values', () => {
    expect(writeParam({}, 'speed', speed, 50)).toEqual({ speed: 20 })
    expect(writeParam({}, 'speed', speed, Number.NaN)).toBeNull()
    expect(writeParam({}, 'tint', tint, 'red')).toBeNull()
    expect(writeParam({}, 'mode', mode, 'fly')).toBeNull()
    expect(writeParam({}, 'mode', mode, 'run')).toEqual({ mode: 'run' })
  })

  it('compares vectors and entities by value', () => {
    expect(writeParam({ offset: [1, 2, 3] }, 'offset', offset, [0, 1, 0])).toEqual({})
    expect(writeParam({}, 'offset', offset, [0, 2, 0])).toEqual({ offset: [0, 2, 0] })
    expect(writeParam({}, 'target', target, 'enemy')).toEqual({ target: 'enemy' })
    expect(writeParam({ target: 'enemy' }, 'target', target, null)).toEqual({})
    expect(writeParam({}, 'target', target, '')).toBeNull()
  })

  it('finds stored values the code no longer declares', () => {
    expect(unusedKeys(info, { speed: 3, oldThing: 1, legacy: true })).toEqual(['oldThing', 'legacy'])
    expect(unusedKeys(info, undefined)).toEqual([])
  })

  it('formats stored values for display', () => {
    expect(formatStoredValue(true)).toBe('On')
    expect(formatStoredValue(1.23456)).toBe('1.235')
    expect(formatStoredValue([1, 2, 3])).toBe('1, 2, 3')
    expect(formatStoredValue(null)).toBe('None')
    expect(formatStoredValue({ a: 1 })).toBe('{"a":1}')
  })
})

describe('multi-selection', () => {
  it('lists behaviors shared by every entity in the primary order', () => {
    const layout = behaviorLayout([{ A: {}, B: {}, C: {} }, { C: {}, B: {} }, { B: {}, C: {}, D: {} }])
    expect(layout).toEqual({ shared: ['B', 'C'], unshared: 2 })
    expect(behaviorLayout([undefined, { A: {} }])).toEqual({ shared: [], unshared: 1 })
    expect(behaviorLayout([])).toEqual({ shared: [], unshared: 0 })
  })

  it('merges values and flags mixed ones', () => {
    expect(mergeParam(speed, 'speed', [{ speed: 3 }, { speed: 3 }])).toMatchObject({ value: 3, mixed: false, overridden: true })
    expect(mergeParam(speed, 'speed', [{ speed: 3 }, {}])).toMatchObject({ value: 5, mixed: true, overridden: true })
    expect(mergeParam(speed, 'speed', [{}, {}])).toMatchObject({ value: 5, mixed: false, overridden: false })
    expect(mergeParam(offset, 'offset', [{ offset: [0, 1, 4] }, {}]).mixedAxes).toEqual([false, false, true])
  })

  it('offers behaviors not yet attached to every entity', () => {
    const all = [info, BehaviorInfoSchema.parse({ name: 'Spin' })]
    expect(addableBehaviors(all, [{ PlayerController: {} }]).map((b) => b.name)).toEqual(['Spin'])
    expect(addableBehaviors(all, [{ PlayerController: {} }, undefined]).map((b) => b.name)).toEqual(['PlayerController', 'Spin'])
  })
})

describe('card state', () => {
  it('distinguishes loading, broken code and missing behaviors', () => {
    expect(cardState(info, true, 'ok')).toBe('ready')
    expect(cardState(info, true, 'failed')).toBe('ready')
    expect(cardState(undefined, false, 'idle')).toBe('loading')
    expect(cardState(undefined, true, 'building')).toBe('loading')
    expect(cardState(undefined, true, 'failed')).toBe('broken')
    expect(cardState(undefined, true, 'ok')).toBe('missing')
  })
})

describe('entity patches', () => {
  it('sets a parameter and keeps behavior order', () => {
    const e = entity('p', { A: {}, PlayerController: {}, Z: { x: 1 } })
    const patch = setParamPatch(e, 'PlayerController', 'speed', speed, 8)
    const behaviors = patch?.components?.behaviors as Record<string, unknown>
    expect(Object.keys(behaviors)).toEqual(['A', 'PlayerController', 'Z'])
    expect(behaviors.PlayerController).toEqual({ speed: 8 })
    expect(setParamPatch(e, 'PlayerController', 'speed', speed, 5)).toBeNull()
    expect(setParamPatch(e, 'Missing', 'speed', speed, 8)).toBeNull()
  })

  it('resets parameters by removing their overrides', () => {
    const e = entity('p', { PlayerController: { speed: 8, tint: '#000000', oldThing: 1 } })
    const patch = removeParamsPatch(e, 'PlayerController', ['speed', 'tint'])
    expect(patch?.components?.behaviors).toEqual({ PlayerController: { oldThing: 1 } })
    expect(removeParamsPatch(entity('q', { PlayerController: {} }), 'PlayerController', ['speed'])).toBeNull()
  })

  it('adds and removes behaviors, dropping the component when empty', () => {
    expect(addBehaviorPatch(entity('a'), 'Spin')?.components).toEqual({ behaviors: { Spin: {} } })
    expect(addBehaviorPatch(entity('a', { Spin: {} }), 'Spin')).toBeNull()
    expect(addBehaviorPatch(entity('a', { Spin: {} }), 'Bob')?.components?.behaviors).toEqual({ Spin: {}, Bob: {} })
    expect(removeBehaviorPatch(entity('a', { Spin: { x: 1 } }), 'Spin')?.components).toEqual({ behaviors: null })
    expect(removeBehaviorPatch(entity('a', { Spin: {}, Bob: {} }), 'Spin')?.components).toEqual({ behaviors: { Bob: {} } })
  })

  it('reorders behaviors', () => {
    const e = entity('a', { A: {}, B: {}, C: {} })
    expect(Object.keys(moveBehaviorPatch(e, 'B', -1)?.components?.behaviors as object)).toEqual(['B', 'A', 'C'])
    expect(Object.keys(moveBehaviorPatch(e, 'B', 1)?.components?.behaviors as object)).toEqual(['A', 'C', 'B'])
    expect(moveBehaviorPatch(e, 'A', -1)).toBeNull()
    expect(moveBehaviorPatch(e, 'C', 1)).toBeNull()
  })
})

describe('numbers', () => {
  it('picks a step when the code declares none', () => {
    expect(defaultStep({ type: 'number', default: 5, step: 0.25 })).toBe(0.25)
    expect(defaultStep({ type: 'number', default: 100, min: 1, max: 500 })).toBe(1)
    expect(defaultStep({ type: 'number', default: 0.5, min: 0, max: 1 })).toBe(0.01)
    expect(defaultStep({ type: 'number', default: 2, min: 0, max: 5 })).toBe(0.05)
    expect(defaultStep({ type: 'number', default: 3 })).toBe(1)
    expect(defaultStep({ type: 'number', default: 0.15 })).toBe(0.1)
  })

  it('formats units', () => {
    expect(unitSuffix('m/s')).toBe(' m/s')
    expect(unitSuffix('°/s')).toBe('°/s')
    expect(unitSuffix('×')).toBe('×')
    expect(unitSuffix(undefined)).toBeUndefined()
  })
})

describe('behaviors bring what they need', () => {
  const bare = (components: Record<string, unknown> = {}) => ({ ...entity('a'), components } as unknown as Parameters<typeof addBehaviorWithNeedsPatch>[0])
  const needs = { needs: { body: { kind: 'kinematic' }, collider: {} } }

  it('adds the missing parts with the declared settings, with the behavior, in one patch', () => {
    const patch = addBehaviorWithNeedsPatch(bare(), 'ThirdPersonCharacter', needs)
    expect(patch?.components?.behaviors).toEqual({ ThirdPersonCharacter: {} })
    expect((patch?.components?.body as { kind: string }).kind).toBe('kinematic')
    expect((patch?.components?.collider as { shape: string }).shape).toBe('auto')
    expect(missingNeeds(bare(), needs)).toEqual(['body', 'collider'])
  })

  it('leaves parts the object already has alone', () => {
    const own = { body: { kind: 'dynamic' }, collider: { shape: 'box' } }
    const patch = addBehaviorWithNeedsPatch(bare(own), 'ThirdPersonCharacter', needs)
    expect(patch?.components).toEqual({ behaviors: { ThirdPersonCharacter: {} } })
    expect(missingNeeds(bare(own), needs)).toEqual([])
  })

  it('needs nothing when nothing is declared, and falls back to defaults for bad settings', () => {
    expect(addBehaviorWithNeedsPatch(bare(), 'Spin', undefined)?.components).toEqual({ behaviors: { Spin: {} } })
    const patch = addBehaviorWithNeedsPatch(bare(), 'X', { needs: { body: { kind: 'flying' } } })
    expect((patch?.components?.body as { kind: string }).kind).toBe('dynamic')
  })
})

describe('tags', () => {
  it('reads a comma-separated list into clean names', async () => {
    const { parseTags, isTagList } = await import('./TagsSection')
    expect(parseTags(' player, enemy , ,player,boss ')).toEqual(['player', 'enemy', 'boss'])
    expect(parseTags('')).toEqual([])
    expect(isTagList(['a'])).toBe(true)
    expect(isTagList({ a: 1 })).toBe(false)
  })
})

describe('first view of a behavior card', () => {
  const spec = (group?: string) => ({ type: 'number', default: 1, ...(group ? { group } : {}) }) as never
  it('shows the first three settings and puts the rest in More when the code does not group them', async () => {
    const { groupParams } = await import('./behavior-model')
    const six = Object.fromEntries(['run', 'sprint', 'jump', 'gravity', 'turn', 'controls'].map((k) => [k, spec()]))
    expect(groupParams(six)).toEqual([{ title: null, keys: ['run', 'sprint', 'jump'] }, { title: 'More', keys: ['gravity', 'turn', 'controls'] }])
    const four = Object.fromEntries(['a', 'b', 'c', 'd'].map((k) => [k, spec()]))
    expect(groupParams(four)).toEqual([{ title: null, keys: ['a', 'b', 'c', 'd'] }])
  })
  it('leaves cards whose code names its groups or its More alone', async () => {
    const { groupParams } = await import('./behavior-model')
    const named = { a: spec(), b: spec(), c: spec(), d: spec(), e: spec(), f: spec('More') }
    expect(groupParams(named)).toEqual([{ title: null, keys: ['a', 'b', 'c', 'd', 'e'] }, { title: 'More', keys: ['f'] }])
    const grouped = { a: spec(), b: spec(), c: spec(), d: spec(), e: spec(), x: spec('Jumping') }
    expect(groupParams(grouped)).toEqual([{ title: null, keys: ['a', 'b', 'c'] }, { title: 'Jumping', keys: ['x'] }, { title: 'More', keys: ['d', 'e'] }])
  })
})
