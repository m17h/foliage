import { describe, expect, it } from 'vitest'
import type { Entity } from '@shared/scene'
import { CLIPBOARD_FORMAT, anchorOf, entitiesForPaste, nestedFiles, objectFilesUsed, parseClipboard, referencedFiles, serializeClipboard, type ClipboardDoc } from './clipboard-format'

const entity = (id: string, parent: string | null, components: Record<string, unknown> = {}, position: [number, number, number] = [0, 0, 0]): Entity =>
  ({ id, name: id, parent, enabled: true, transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1] }, components }) as Entity

const crateDoc = { format: 'foliage.object' as const, version: 1 as const, id: 'obj_crate', name: 'Crate', entities: [entity('crate', null, { mesh: { shape: 'box', material: 'materials/wood.material.json' } })] }

function doc(entities: Entity[]): ClipboardDoc {
  return {
    format: CLIPBOARD_FORMAT,
    version: 1,
    from: { root: 'C:/Projects/A', project: 'A', scene: 'scenes/main.scene.json', mode: '3d' },
    anchor: [0, 0, 0],
    entities,
    objects: { 'assets/objects/crate.object.json': crateDoc as never },
    files: [],
  }
}

describe('clipboard format', () => {
  it('round-trips through text and ignores text from elsewhere', () => {
    const d = doc([entity('a', null)])
    const back = parseClipboard(serializeClipboard(d))
    expect(back?.entities[0]!.id).toBe('a')
    expect(back?.objects['assets/objects/crate.object.json']?.name).toBe('Crate')
    expect(parseClipboard('hello')).toBeNull()
    expect(parseClipboard('{"format":"foliage.clipboard"')).toBeNull()
    expect(parseClipboard(JSON.stringify({ ...d, entities: [] }))).toBeNull()
    expect(parseClipboard(JSON.stringify({ ...d, version: 2 }))).toBeNull()
  })

  it('gives every pasted object a new id, children follow, only the top moves', () => {
    let n = 0
    const d = doc([entity('a', null, {}, [1, 0, 2]), entity('b', 'a', {}, [0, 1, 0]), entity('c', null, {}, [3, 0, 0])])
    const { entities, roots } = entitiesForPaste(d, { offset: [10, 0, -1], newId: () => `n${++n}` })
    expect(entities.map((e) => e.id)).toEqual(['n1', 'n2', 'n3'])
    expect(entities.map((e) => e.parent)).toEqual([null, 'n1', null])
    expect(roots).toEqual(['n1', 'n3'])
    expect(entities[0]!.transform.position).toEqual([11, 0, 1])
    expect(entities[1]!.transform.position).toEqual([0, 1, 0])
    expect(entities[2]!.transform.position).toEqual([13, 0, -1])
    // The clipboard itself is not changed.
    expect(d.entities[0]!.id).toBe('a')
  })

  it('keeps copies of reusable objects as copies, pointing where the original is in this project', () => {
    const d = doc([entity('a', null, { copyOf: { file: 'assets/objects/crate.object.json', id: 'obj_crate', changes: { 'transform.scale': [2, 2, 2] } } })])
    const moved = new Map([['assets/objects/crate.object.json', 'assets/objects/crate-2.object.json']])
    const { entities } = entitiesForPaste(d, { offset: [0, 0, 0], newId: () => 'x', moved })
    expect(entities[0]!.components).toEqual({ copyOf: { file: 'assets/objects/crate-2.object.json', id: 'obj_crate', changes: { 'transform.scale': [2, 2, 2] } } })
  })

  it('points behavior settings that named a pasted object at its copy', () => {
    let n = 0
    const d = doc([entity('door', null), entity('lever', null, { behaviors: { Lever: { target: 'door', other: 'elsewhere', speed: 2 } } })])
    const { entities } = entitiesForPaste(d, { offset: [0, 0, 0], newId: () => `n${++n}` })
    expect((entities[1]!.components as Record<string, unknown>).behaviors).toEqual({ Lever: { target: 'n1', other: 'elsewhere', speed: 2 } })
  })

  it('lists the project files and object files the objects use', () => {
    const entities = [
      entity('a', null, { sprite: { image: 'assets/hero.png' }, mesh: { material: 'builtin:mossy-stone' } }),
      entity('b', null, { model: { file: 'assets/models/tree.glb' }, effect: { ref: 'effects/fire.effect.json' }, copyOf: { file: 'assets/objects/crate.object.json' } }),
    ]
    expect(referencedFiles(entities, { 'assets/objects/crate.object.json': crateDoc as never })).toEqual(['assets/hero.png', 'assets/models/tree.glb', 'effects/fire.effect.json', 'materials/wood.material.json'])
    const nested = { ...crateDoc, entities: [entity('crate', null), entity('lid', 'crate', { copyOf: { file: 'assets/objects/lid.object.json' } })] }
    const lookup = (file: string) => (file === 'assets/objects/crate.object.json' ? (nested as never) : undefined)
    expect(objectFilesUsed(entities, lookup)).toEqual(['assets/objects/crate.object.json', 'assets/objects/lid.object.json'])
  })

  it('finds the files an asset file points to, next to it first', () => {
    const exists = (p: string) => ['assets/sprites/hills.png', 'assets/sprites/hills_n.png', 'textures/stone.png'].includes(p)
    expect(nestedFiles('assets/sprites/hills.sprite.json', { image: 'hills.png', normals: 'hills_n.png', pixelsPerUnit: 16 }, exists)).toEqual(['assets/sprites/hills.png', 'assets/sprites/hills_n.png'])
    expect(nestedFiles('materials/stone.material.json', { map: 'textures/stone.png', base: 'builtin:stone' }, exists)).toEqual(['textures/stone.png'])
  })

  it('anchors a group at the middle of its bases', () => {
    expect(anchorOf([[0, 1, 0], [4, 0, 2]], '3d')).toEqual([2, 0, 1])
    expect(anchorOf([[0, 1, 5], [4, 3, 2]], '2d')).toEqual([2, 2, 0])
    expect(anchorOf([], '3d')).toEqual([0, 0, 0])
  })
})
