import { describe, expect, it } from 'vitest'
import { createEmptyScene, parseScene, serializeScene, stringifyPretty, validateScene } from './scene'
import {
  addEntity,
  childrenOf,
  createEntity,
  descendantsOf,
  duplicateEntities,
  findEntity,
  isEmptyWorld,
  removeEntities,
  reparentEntity,
  uniqueName,
  updateEntity,
} from './scene-ops'

function sample() {
  let doc = createEmptyScene('Test')
  doc = addEntity(doc, createEntity('empty', { id: 'root', name: 'Root' }))
  doc = addEntity(doc, createEntity('box', { id: 'a', name: 'A', parent: 'root' }))
  doc = addEntity(doc, createEntity('sphere', { id: 'b', name: 'B', parent: 'root' }))
  doc = addEntity(doc, createEntity('box', { id: 'a1', name: 'A1', parent: 'a' }))
  return doc
}

describe('parseScene', () => {
  it('fills defaults for minimal input', () => {
    const result = parseScene('{"entities":[{"id":"x","components":{"mesh":{}}}]}')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const entity = result.doc.entities[0]!
    expect(entity.transform.scale).toEqual([1, 1, 1])
    expect(entity.components.mesh?.shape).toBe('box')
    expect(result.doc.environment.ambientIntensity).toBeGreaterThan(0)
  })

  it('preserves unknown components', () => {
    const result = parseScene('{"entities":[{"id":"x","components":{"health":{"max":5}}}]}')
    expect(result.ok && result.doc.entities[0]!.components.health).toEqual({ max: 5 })
  })

  it('rejects bad JSON, duplicate ids, unknown parents and cycles', () => {
    expect(parseScene('{').ok).toBe(false)
    expect(parseScene('{"entities":[{"id":"x"},{"id":"x"}]}').ok).toBe(false)
    expect(parseScene('{"entities":[{"id":"x","parent":"nope"}]}').ok).toBe(false)
    expect(parseScene('{"entities":[{"id":"x","parent":"y"},{"id":"y","parent":"x"}]}').ok).toBe(false)
  })

  it('round-trips through serializeScene', () => {
    const doc = sample()
    const text = serializeScene(doc)
    const parsed = parseScene(text)
    expect(parsed.ok && parsed.doc).toEqual(doc)
    expect(parsed.ok && serializeScene(parsed.doc)).toBe(text)
  })
})

describe('stringifyPretty', () => {
  it('keeps vectors on one line', () => {
    expect(stringifyPretty({ position: [1, 2, 3], list: [{ a: 1 }] })).toBe(
      '{\n  "position": [1, 2, 3],\n  "list": [\n    {\n      "a": 1\n    }\n  ]\n}\n',
    )
  })
})

describe('scene-ops', () => {
  it('never mutates the input document', () => {
    const doc = sample()
    const snapshot = structuredClone(doc)
    updateEntity(doc, 'a', { name: 'Renamed', transform: { position: [1, 2, 3] } })
    removeEntities(doc, ['a'])
    reparentEntity(doc, 'b', 'a')
    duplicateEntities(doc, ['a'])
    expect(doc).toEqual(snapshot)
  })

  it('uniqueName counts up', () => {
    expect(uniqueName('Cube', ['Cube'])).toBe('Cube 2')
    expect(uniqueName('Cube 2', ['Cube', 'Cube 2'])).toBe('Cube 3')
    expect(uniqueName('Cube', [])).toBe('Cube')
  })

  it('addEntity makes sibling names unique and rejects bad parents', () => {
    const doc = addEntity(sample(), createEntity('box', { name: 'A', parent: 'root' }))
    expect(childrenOf(doc, 'root').map((e) => e.name)).toEqual(['A', 'B', 'A 2'])
    expect(() => addEntity(sample(), createEntity('box', { parent: 'missing' }))).toThrow()
  })

  it('removeEntities removes descendants', () => {
    const doc = removeEntities(sample(), ['a'])
    expect(doc.entities.map((e) => e.id)).toEqual(['root', 'b'])
  })

  it('updateEntity merges transform and components, null removes a component', () => {
    let doc = updateEntity(sample(), 'a', { transform: { position: [1, 2, 3] }, components: { tag: 'x' } })
    expect(findEntity(doc, 'a')!.transform).toMatchObject({ position: [1, 2, 3], scale: [1, 1, 1] })
    expect(findEntity(doc, 'a')!.components.tag).toBe('x')
    doc = updateEntity(doc, 'a', { components: { mesh: null } })
    expect(findEntity(doc, 'a')!.components.mesh).toBeUndefined()
  })

  it('reparentEntity refuses cycles and honours beforeId', () => {
    const doc = sample()
    expect(reparentEntity(doc, 'root', 'a1')).toBe(doc)
    expect(reparentEntity(doc, 'a', 'a')).toBe(doc)
    const moved = reparentEntity(doc, 'a1', 'root', 'a')
    expect(childrenOf(moved, 'root').map((e) => e.id)).toEqual(['a1', 'a', 'b'])
    expect(reparentEntity(doc, 'a1', null).entities.at(-1)!.parent).toBeNull()
  })

  it('duplicateEntities copies subtrees with fresh ids', () => {
    const { doc, newIds } = duplicateEntities(sample(), ['a', 'a1'])
    expect(newIds).toHaveLength(1)
    const copy = findEntity(doc, newIds[0]!)!
    expect(copy.name).toBe('A 2')
    expect(copy.parent).toBe('root')
    const copyChildren = descendantsOf(doc, copy.id)
    expect(copyChildren).toHaveLength(1)
    expect(copyChildren[0]).not.toBe('a1')
    expect(new Set(doc.entities.map((e) => e.id)).size).toBe(doc.entities.length)
  })
})

describe('schema and serialization regressions', () => {
  it('fills nested defaults with partial objects as well as missing objects', () => {
    const parsed = parseScene(JSON.stringify({ environment: {}, entities: [
      { id: 'a', transform: {}, components: { mesh: {}, light: {}, camera: {} } },
      { id: 'b' },
    ] }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.doc.entities[0]?.transform).toEqual(parsed.doc.entities[1]?.transform)
    expect(parsed.doc.entities[0]?.components.camera).toMatchObject({ projection: 'perspective', near: 0.1, far: 1000 })
    expect(parsed.doc.environment).toMatchObject({ background: '#15171c', ambientIntensity: 0.35 })
  })
  it('never shares mutable defaults between parsed documents or sibling entities', () => {
    const text = '{"entities":[{"id":"a"},{"id":"b"}]}'
    const one = parseScene(text)
    const two = parseScene(text)
    if (!one.ok || !two.ok) throw new Error('Invalid fixture')
    one.doc.entities[0]!.transform.position[0] = 100
    one.doc.entities[0]!.components.health = { value: 5 }
    one.doc.environment.background = '#000'
    one.doc.entities.push(createEntity('empty'))
    expect(one.doc.entities[1]?.transform.position).toEqual([0, 0, 0])
    expect(two.doc.entities[0]?.transform.position).toEqual([0, 0, 0])
    expect(two.doc.entities[0]?.components).toEqual({})
    expect(two.doc.environment.background).toBe('#15171c')
    expect(two.doc.entities).toHaveLength(2)
    const later = parseScene(text)
    expect(later.ok && later.doc.entities[0]?.transform.position).toEqual([0, 0, 0])
  })
  it('preserves nested custom JSON data, strips unknown built-in fields, and round-trips stably', () => {
    const parsed = parseScene('{"extra":1,"entities":[{"id":"x","components":{"mesh":{"unknown":1},"game":{"list":[[],{},[null,true,"x"]],"empty":{}}}}]}')
    if (!parsed.ok) throw new Error(parsed.error)
    expect(parsed.doc).not.toHaveProperty('extra')
    expect(parsed.doc.entities[0]?.components.mesh).not.toHaveProperty('unknown')
    expect(parsed.doc.entities[0]?.components.game).toEqual({ list: [[], {}, [null, true, 'x']], empty: {} })
    const text = serializeScene(parsed.doc)
    const again = parseScene(text)
    expect(again.ok && serializeScene(again.doc)).toBe(text)
  })
  it.each([
    '{"version":2}', '{"format":"other"}', '{"entities":[{"id":""}]}',
    '{"entities":[{"id":"x","parent":"x"}]}',
    '{"entities":[{"id":"x","transform":{"scale":[1,2]}}]}',
    '{"entities":[{"id":"x","transform":{"position":[1e400,0,0]}}]}',
    '{"entities":[{"id":"x","components":{"mesh":{"roughness":2}}}]}',
    '{"entities":[{"id":"x","components":{"camera":{"near":0}}}]}',
  ])('rejects invalid scene %s', (text) => {
    expect(parseScene(text).ok).toBe(false)
  })
  it('uses JSON semantics for undefined, sparse arrays, non-finite values and toJSON', () => {
    const input = { omitted: undefined, values: [undefined, NaN, Infinity, , false], nested: [[undefined], {}], date: new Date('2020-01-01T00:00:00Z') }
    const text = stringifyPretty(input)
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(input)))
    expect(text).toContain('[null, null, null, null, false]')
    expect(stringifyPretty(undefined)).toBe('null\n')
    expect(stringifyPretty({})).toBe('{}\n')
    expect(stringifyPretty([[], {}])).toBe('[\n  [],\n  {}\n]\n')
    expect(stringifyPretty({ z: 1, a: 2 })).toBe('{\n  "z": 1,\n  "a": 2\n}\n')
    expect(() => stringifyPretty(1n)).toThrow()
    const cyclic: { self?: unknown } = {}
    cyclic.self = cyclic
    expect(() => stringifyPretty(cyclic)).toThrow()
  })
  it('handles deep parent chains without recursion or quadratic integrity walks', () => {
    const entities = Array.from({ length: 10_000 }, (_, i) => ({ id: String(i), parent: i ? String(i - 1) : null }))
    const parsed = parseScene(JSON.stringify({ entities }))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(descendantsOf(parsed.doc, '0')).toHaveLength(9999)
  })
  it('preset transforms never alias each other or identity constants', () => {
    const a = createEntity('box')
    const b = createEntity('sphere')
    const c = createEntity('plane')
    a.transform.position[0] = 42
    c.transform.rotation[0] = 50
    expect(b.transform.position).toEqual([0, 0, 0])
    expect(createEntity('box').transform.rotation).toEqual([0, 0, 0])
  })
  it('uniqueName handles huge numeric suffixes without looping on unsafe integers', () => {
    const name = 'Cube 9007199254740992'
    expect(uniqueName(name, [name, 'Cube 9007199254740993'])).toBe('Cube 9007199254740994')
    expect(uniqueName('Cube 0002', ['Cube 0002', 'Cube 3'])).toBe('Cube 4')
    expect(uniqueName('', ['', ' 2'])).toBe(' 3')
  })
  it('duplicates immediately after sibling originals in non-depth-first flat arrays', () => {
    const source = sample()
    const result = duplicateEntities(source, ['a', 'a'])
    expect(result.newIds).toHaveLength(1)
    expect(childrenOf(result.doc, 'root').map((e) => e.id)).toEqual(['a', result.newIds[0], 'b'])
    expect(duplicateEntities(source, []).doc).toBe(source)
    expect(updateEntity(source, 'a', {})).toBe(source)
    expect(updateEntity(source, 'a', { transform: { position: [0, 0, 0] } })).toBe(source)
    expect(reparentEntity(source, 'a', 'root', 'missing')).toBe(source)
  })
  it('adds at the requested sibling position and handles a prototype-named component safely', () => {
    const source = sample()
    const added = addEntity(source, createEntity('empty', { id: 'new', parent: 'root' }), 1)
    expect(childrenOf(added, 'root').map((e) => e.id)).toEqual(['a', 'new', 'b'])
    const patch = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>
    const changed = updateEntity(source, 'a', { components: patch })
    const components = findEntity(changed, 'a')!.components
    expect(Object.getPrototypeOf(components)).toBe(Object.prototype)
    expect(Object.hasOwn(components, '__proto__')).toBe(true)
    expect(Object.prototype).not.toHaveProperty('polluted')
  })
})


describe('custom JSON validity', () => {
  it('rejects non-finite custom values instead of silently changing them to null on save', () => {
    expect(parseScene('{"entities":[{"id":"a","components":{"custom":{"value":1e400}}}]}').ok).toBe(false)
    expect(validateScene({ entities: [{ id: 'a', components: { custom: () => 1 } }] }).ok).toBe(false)
    const cyclic: { self?: unknown } = {}
    cyclic.self = cyclic
    expect(validateScene({ entities: [{ id: 'a', components: { custom: cyclic } }] }).ok).toBe(false)
  })
})

describe('scene serialization integrity', () => {
  it('refuses to serialize invalid editor values rather than writing nulls to disk', () => {
    const doc = sample()
    doc.entities[0]!.transform.position[0] = Infinity
    expect(() => serializeScene(doc)).toThrow('Cannot serialize scene')
  })
  it('rejects inverted camera clipping planes', () => {
    expect(parseScene('{"entities":[{"id":"camera","components":{"camera":{"near":10,"far":1}}}]}').ok).toBe(false)
    expect(parseScene('{"entities":[{"id":"camera","components":{"camera":{"near":10,"far":10}}}]}').ok).toBe(false)
  })
})

describe('isEmptyWorld', () => {
  it('is true only when every entity is just a camera or a light', () => {
    let doc = createEmptyScene('Main')
    expect(isEmptyWorld(doc)).toBe(false) // nothing at all, not even a camera
    doc = addEntity(doc, createEntity('camera', { id: 'cam' }))
    doc = addEntity(doc, createEntity('directional-light', { id: 'sun' }))
    expect(isEmptyWorld(doc)).toBe(true)
    expect(isEmptyWorld(addEntity(doc, createEntity('box')))).toBe(false)
    expect(isEmptyWorld(addEntity(doc, createEntity('empty')))).toBe(false)
    expect(isEmptyWorld(updateEntity(doc, 'cam', { components: { behaviors: { Follow: {} } } }))).toBe(false)
    expect(isEmptyWorld(null)).toBe(false)
  })
})
