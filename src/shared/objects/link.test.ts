import { describe, expect, it } from 'vitest'
import { EntitySchema, parseScene, type Entity } from '../scene'
import { duplicateEntities } from '../scene-ops'
import { parseObject, serializeObject, type ObjectDoc } from './format'
import { LinkContext, diffEntity, rebase, readSetting, splitChangeKey, writeSetting, type ObjectSource } from './link'

const ent = (value: Record<string, unknown>): Entity => EntitySchema.parse(value) as Entity

function objectDoc(id: string, entities: Record<string, unknown>[], name = 'Thing'): ObjectDoc {
  const parsed = parseObject(JSON.stringify({ format: 'foliage.object', id, name, entities }))
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}

function sourceOf(files: Record<string, ObjectDoc>): ObjectSource {
  return {
    resolve(link) {
      if (files[link.file]) return { path: link.file, doc: files[link.file]! }
      const hit = Object.entries(files).find(([, doc]) => link.id && doc.id === link.id)
      return hit ? { path: hit[0], doc: hit[1] } : null
    },
  }
}

const CRATE = objectDoc('obj_crate', [
  { id: 'crate', name: 'Crate', parent: null, components: { mesh: { shape: 'box', color: '#996633' }, collider: {}, behaviors: { Spin: { speed: 2 } } } },
  { id: 'lid', name: 'Lid', parent: 'crate', transform: { position: [0, 0.55, 0] }, components: { mesh: { shape: 'box', color: '#775522' } } },
])

const copy = (id: string, link: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ent({ id, name: 'Crate', transform: { position: [3, 0, 1] }, components: { copyOf: { file: 'assets/objects/crate.object.json', ...link } }, ...extra })

describe('object files', () => {
  it('round-trips and reports problems plainly', () => {
    const text = serializeObject(CRATE)
    const again = parseObject(text)
    expect(again.ok && again.doc.entities.length).toBe(2)
    expect(text.indexOf('"format"')).toBeLessThan(text.indexOf('"entities"'))
    const two = parseObject(JSON.stringify({ format: 'foliage.object', entities: [{ id: 'a', parent: null }, { id: 'b', parent: null }] }))
    expect(two.ok ? '' : two.error).toContain('exactly one entity')
    // Keys set to undefined (no description yet) are left out, as JSON does.
    expect(serializeObject({ ...CRATE, description: undefined, id: undefined } as never)).not.toContain('description')
    const slash = parseObject(JSON.stringify({ format: 'foliage.object', entities: [{ id: 'a/b', parent: null }] }))
    expect(slash.ok ? '' : slash.error).toContain('cannot contain')
  })
})

describe('linked copies', () => {
  const files = { 'assets/objects/crate.object.json': CRATE }
  const ctx = () => new LinkContext(sourceOf(files))

  it('expand into the root and its parts, and compact back to exactly the same entity', () => {
    const scene = [copy('e1', { id: 'obj_crate' })]
    const { entities, problems } = ctx().expand(scene)
    expect(problems).toEqual([])
    expect(entities.map((e) => e.id)).toEqual(['e1', 'e1/lid'])
    expect(entities[0]!.transform.position).toEqual([3, 0, 1])
    expect(entities[0]!.components.mesh?.color).toBe('#996633')
    expect(entities[1]!.parent).toBe('e1')
    expect(ctx().compact(entities)).toEqual(scene)
  })

  it('stores only what a copy changed, and copies follow everything else when the original changes', () => {
    const { entities } = ctx().expand([copy('e1', {}), copy('e2', {})])
    // Copy 1: red lid and a faster spin.
    let edited = entities.map((e) => (e.id === 'e1/lid' ? writeSetting(e, 'mesh.color', '#ff0000') : e.id === 'e1' ? writeSetting(e, 'behaviors.Spin.speed', 5) : e))
    const compact = ctx().compact(edited)
    expect((compact[0]!.components as Record<string, any>).copyOf.changes).toEqual({ 'behaviors.Spin.speed': 5, 'lid:mesh.color': '#ff0000' })
    expect((compact[1]!.components as Record<string, any>).copyOf.changes).toBeUndefined()
    // The original gets a green body and a taller lid.
    const changed = objectDoc('obj_crate', [
      { ...CRATE.entities[0]!, components: { ...CRATE.entities[0]!.components, mesh: { shape: 'box', color: '#00ff00' } } },
      { ...CRATE.entities[1]!, transform: { position: [0, 0.8, 0] } },
    ])
    const after = new LinkContext(sourceOf({ 'assets/objects/crate.object.json': changed }))
    edited = rebase(edited, ctx(), after).entities
    const byId = new Map(edited.map((e) => [e.id, e]))
    expect(byId.get('e1')!.components.mesh?.color).toBe('#00ff00')
    expect(byId.get('e2')!.components.mesh?.color).toBe('#00ff00')
    expect(byId.get('e1/lid')!.components.mesh?.color).toBe('#ff0000')
    expect(byId.get('e2/lid')!.components.mesh?.color).toBe('#775522')
    expect(byId.get('e1/lid')!.transform.position).toEqual([0, 0.8, 0])
    expect((byId.get('e1')!.components.behaviors as any).Spin.speed).toBe(5)
  })

  it('keeps removed parts removed and ordinary children of parts in place', () => {
    const { entities } = ctx().expand([copy('e1', {})])
    const withChild = [...entities.filter((e) => e.id !== 'e1/lid'), ent({ id: 'e_torch', name: 'Torch', parent: 'e1' })]
    const compact = ctx().compact(withChild)
    expect((compact[0]!.components as any).copyOf.removed).toEqual(['lid'])
    const scene = ctx().compact(entities.concat(ent({ id: 'e_label', name: 'Label', parent: 'e1/lid' })))
    // The scene file is valid before expansion: a part id is an accepted parent.
    const parsed = parseScene(JSON.stringify({ format: 'foliage.scene', entities: scene }))
    expect(parsed.ok).toBe(true)
    const again = ctx().expand(scene).entities
    expect(again.find((e) => e.id === 'e_label')!.parent).toBe('e1/lid')
    expect(again.some((e) => e.id === 'e1/lid')).toBe(true)
  })

  it('nests copies inside reusable objects, with changes at every level', () => {
    const stack = objectDoc('obj_stack', [
      { id: 'stack', name: 'Stack', parent: null },
      { id: 'bottom', name: 'Bottom', parent: 'stack', components: { copyOf: { file: 'assets/objects/crate.object.json' } } },
      { id: 'top', name: 'Top', parent: 'stack', transform: { position: [0, 1, 0] }, components: { copyOf: { file: 'assets/objects/crate.object.json', changes: { 'lid:mesh.color': '#0000ff' } } } },
    ])
    const all = { ...files, 'assets/objects/stack.object.json': stack }
    const c = new LinkContext(sourceOf(all))
    const scene = [ent({ id: 's1', name: 'Stack', components: { copyOf: { file: 'assets/objects/stack.object.json', id: 'obj_stack', changes: { 'top/lid:mesh.color': '#ffffff' } } } })]
    const { entities, problems } = c.expand(scene)
    expect(problems).toEqual([])
    const byId = new Map(entities.map((e) => [e.id, e]))
    expect([...byId.keys()]).toEqual(['s1', 's1/bottom', 's1/bottom/lid', 's1/top', 's1/top/lid'])
    expect(byId.get('s1/top/lid')!.components.mesh?.color).toBe('#ffffff')
    expect(byId.get('s1/bottom/lid')!.components.mesh?.color).toBe('#775522')
    expect((byId.get('s1/top')!.components as any).copyOf.file).toBe('assets/objects/crate.object.json')
    expect(c.compact(entities)).toEqual(scene)
    // A change to the crate reaches the crates inside every stack.
    const greener = objectDoc('obj_crate', [{ ...CRATE.entities[0]!, name: 'Green crate' }, CRATE.entities[1]!])
    const after = new LinkContext(sourceOf({ ...all, 'assets/objects/crate.object.json': greener }))
    const rebased = rebase(entities, c, after).entities
    expect(rebased.find((e) => e.id === 's1/bottom')!.name).toBe('Bottom')
  })

  it('reports a copy of itself instead of looping', () => {
    const loop = objectDoc('obj_loop', [
      { id: 'a', name: 'A', parent: null },
      { id: 'b', name: 'B', parent: 'a', components: { copyOf: { file: 'loop.object.json' } } },
    ])
    const c = new LinkContext(sourceOf({ 'loop.object.json': loop }))
    const { problems } = c.expand([ent({ id: 'x', components: { copyOf: { file: 'loop.object.json' } } })])
    expect(problems[0]?.message).toContain('contains a copy of itself')
  })

  it('finds a renamed or moved original by its id and writes the new path', () => {
    const c = new LinkContext(sourceOf({ 'assets/props/old crate.object.json': CRATE }))
    const { entities, problems } = c.expand([copy('e1', { id: 'obj_crate' })])
    expect(problems).toEqual([])
    expect((c.compact(entities)[0]!.components as any).copyOf.file).toBe('assets/props/old crate.object.json')
  })

  it('keeps a copy whose original is missing exactly as it was, children included', () => {
    const c = new LinkContext(sourceOf({}))
    const scene = [copy('e1', { changes: { 'mesh.color': '#123456' } }), ent({ id: 'e_flag', name: 'Flag', parent: 'e1/lid' })]
    const { entities, problems } = c.expand(scene)
    expect(problems.length).toBe(1)
    expect(entities.find((e) => e.id === 'e1/lid')).toBeTruthy()
    expect(c.compact(entities)).toEqual(scene)
  })

  it('leaves scenes without copies untouched', () => {
    const plain = [ent({ id: 'a', name: 'Ground', components: { mesh: { shape: 'plane' } } }), ent({ id: 'b', name: 'Child', parent: 'a' })]
    expect(ctx().expand(plain).entities).toEqual(plain)
    expect(ctx().compact(plain)).toEqual(plain)
  })

  it('duplicating a copy makes another copy with the same parts', () => {
    const { entities } = ctx().expand([copy('e1', {})])
    const doc = { format: 'foliage.scene' as const, version: 1 as const, name: 'S', mode: '3d' as const, gravity: [0, -9.81, 0] as [number, number, number], environment: { background: '#000000', ambientColor: '#ffffff', ambientIntensity: 1 }, entities }
    const { doc: next, newIds } = duplicateEntities(doc, ['e1'])
    const id = newIds[0]!
    expect(next.entities.some((e) => e.id === `${id}/lid` && e.parent === id)).toBe(true)
    expect(ctx().compact(next.entities).length).toBe(2)
  })
})

describe('settings', () => {
  it('reads, writes and diffs component fields, whole components and behavior params', () => {
    const base = ent({ id: 'a', components: { mesh: { shape: 'box' }, behaviors: { Spin: { speed: 1 } } } })
    expect(readSetting(base, 'mesh.shape')).toBe('box')
    expect(readSetting(base, 'behaviors.Spin.speed')).toBe(1)
    const changed = writeSetting(writeSetting(base, 'light', { kind: 'point' }), 'behaviors.Spin', null)
    expect(diffEntity(changed, base, true)).toEqual({ light: { kind: 'point' }, 'behaviors.Spin': null })
    expect(splitChangeKey('top/lid:mesh.color')).toEqual({ part: 'top/lid', setting: 'mesh.color' })
  })
})
