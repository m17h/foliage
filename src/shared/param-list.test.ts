import { describe, expect, it } from 'vitest'
import { BehaviorInfoSchema, resolveParam, resolveParams, type ParamSpec } from './behavior'
import { behaviorListProblem, describeFields, listProblem, newListItem, resolveList, type ListSpec } from './param-list'
import { mergeComponentPatch } from './scene-ops'

const waves = {
  type: 'list',
  itemLabel: 'Wave',
  max: 5,
  fields: {
    enemy: { type: 'object', label: 'Enemy' },
    count: { type: 'number', default: 3, min: 1, max: 50 },
    kind: { type: 'select', options: ['walk', 'fly'] },
    boss: { type: 'entity' },
  },
  default: [{ enemy: 'assets/objects/slime.object.json', count: 5 }],
} as const

function parse(params: Record<string, unknown>) {
  return BehaviorInfoSchema.safeParse({ name: 'T', params })
}

function listSpec(params: Record<string, unknown>, key: string): ListSpec {
  const parsed = parse(params)
  if (!parsed.success) throw new Error(parsed.error.message)
  return parsed.data.params[key] as ListSpec
}

describe('list parameter declarations', () => {
  it('accepts simple lists and tables and fills an empty default', () => {
    const parsed = parse({
      lines: { type: 'list', item: { type: 'string', multiline: true } },
      sounds: { type: 'list', item: { type: 'sound' }, default: ['builtin:coin'], min: 1, max: 4, label: 'Sounds', group: 'More' },
      waves,
    })
    expect(parsed.success).toBe(true)
    expect(parsed.data!.params.lines).toMatchObject({ type: 'list', default: [] })
  })

  it('rejects lists without exactly one of item and fields', () => {
    expect(parse({ a: { type: 'list', default: [] } }).success).toBe(false)
    expect(parse({ a: { type: 'list', item: { type: 'number' }, fields: { x: { type: 'number' } } } }).success).toBe(false)
  })

  it('rejects lists of lists, bad field names and too many fields', () => {
    expect(parse({ a: { type: 'list', item: { type: 'list', item: { type: 'number' } } } }).success).toBe(false)
    expect(parse({ a: { type: 'list', fields: { 'two words': { type: 'number' } } } }).success).toBe(false)
    const many = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`f${i}`, { type: 'number' }]))
    expect(parse({ a: { type: 'list', fields: many } }).success).toBe(false)
  })

  it('names the allowed fields when a default row is wrong', () => {
    const parsed = parse({ waves: { ...waves, default: [{ enemy: '', cuont: 2 }] } })
    expect(parsed.success).toBe(false)
    expect(parsed.error!.issues[0]!.message).toBe(
      'default[0] has unknown field "cuont". Allowed fields: enemy (reusable object path), count (number 1–50), kind (one of: walk, fly), boss (object id or null).',
    )
  })

  it('checks select defaults and min/max, but lets a default be shorter than min', () => {
    expect(parse({ a: { type: 'list', item: { type: 'select', options: ['a'], default: 'b' } } }).success).toBe(false)
    expect(parse({ a: { type: 'list', item: { type: 'number' }, min: 3, max: 2 } }).success).toBe(false)
    expect(parse({ a: { type: 'list', item: { type: 'number' }, min: 2 } }).success).toBe(true)
  })
})

describe('reading list values', () => {
  const spec = listSpec({ waves }, 'waves')

  it('fills missing record fields from field defaults (default rows too)', () => {
    expect(resolveParam(spec as ParamSpec, undefined)).toEqual([{ enemy: 'assets/objects/slime.object.json', count: 5, kind: 'walk', boss: null }])
    expect(newListItem(spec)).toEqual({ enemy: '', count: 3, kind: 'walk', boss: null })
  })

  it('resolves stored rows: clamps numbers, invalid fields get the default, extra keys are left out', () => {
    expect(resolveList(spec, [{ count: 99, kind: 'swim', boss: 'b1', old: true }, 'junk'])).toEqual([
      { enemy: '', count: 50, kind: 'walk', boss: 'b1' },
      { enemy: '', count: 3, kind: 'walk', boss: null },
    ])
  })

  it('keeps the count within min and max', () => {
    expect(resolveList(spec, Array.from({ length: 9 }, () => ({})))).toHaveLength(5)
    const atLeast = listSpec({ a: { type: 'list', item: { type: 'number', default: 7 }, min: 3, default: [1] } }, 'a')
    expect(resolveList(atLeast, undefined)).toEqual([1, 7, 7])
  })

  it('reads simple items and copies vectors', () => {
    const vectors = listSpec({ a: { type: 'list', item: { type: 'vec3' } } }, 'a')
    const stored = [[1, 2, 3], 'x']
    const out = resolveList(vectors, stored) as number[][]
    expect(out).toEqual([[1, 2, 3], [0, 0, 0]])
    expect(out[0]).not.toBe(stored[0])
  })

  it('falls back to the default for an old value that is not a list, without touching what is stored', () => {
    const stored = { waves: 4 }
    expect(resolveParams({ name: 'T', description: '', source: '', needs: {}, params: { waves: spec as ParamSpec } }, stored).waves).toEqual(
      resolveParam(spec as ParamSpec, undefined),
    )
    expect(stored).toEqual({ waves: 4 })
  })
})

describe('list problems for the AI', () => {
  const spec = listSpec({ waves }, 'waves')
  const infoOf = (name: string) => (name === 'Spawner' ? { params: { waves: spec, speed: { type: 'number' } } } : undefined)

  it('describes the shape when the value is not a list', () => {
    expect(listProblem(spec, { enemy: 'x' }, 'waves')).toBe(`waves is a list: give an array of objects with fields ${describeFields(spec.fields!)}.`)
  })

  it('points at the wrong row and field', () => {
    expect(listProblem(spec, [{}, { count: 'many' }], 'waves')).toBe('waves[1].count must be number 1–50; got "many".')
    expect(listProblem(spec, [3], 'waves')).toMatch(/^waves\[0\] must be an object with fields enemy/)
    expect(listProblem(spec, Array.from({ length: 6 }, () => ({})), 'waves')).toBe('waves has 6 items; at most 5 are allowed.')
    expect(listProblem(spec, [{ count: 200 }], 'waves')).toBeNull()
  })

  it('checks only list values of known behaviors in a patch', () => {
    expect(behaviorListProblem({ Spawner: { waves: [{ hp: 3 }] } }, infoOf)).toMatch(/^behaviors\.Spawner\.waves\[0\] has unknown field "hp"\. Allowed fields: enemy/)
    expect(behaviorListProblem({ Spawner: { waves: null, speed: 'x' } }, infoOf)).toBeNull()
    expect(behaviorListProblem({ Other: { waves: 3 } }, infoOf)).toBeNull()
    expect(behaviorListProblem({ Spawner: null }, infoOf)).toBeNull()
  })
})

describe('update_entity merge of lists', () => {
  it('replaces a whole list and keeps the other settings', () => {
    const current = { behaviors: { Spawner: { waves: [{ count: 1 }, { count: 2 }], speed: 4 } } }
    const merged = mergeComponentPatch(current as never, { behaviors: { Spawner: { waves: [{ count: 9 }] } } })
    expect(merged.behaviors).toEqual({ Spawner: { waves: [{ count: 9 }], speed: 4 } })
  })
})
