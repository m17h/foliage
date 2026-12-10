/**
 * Duplicate as unique and Duplicate in Assets against a project in memory:
 * what is made, what stays linked, one undo step that takes the files away
 * and one redo that brings them back with what was changed in them since.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene, type Entity } from '@shared/scene'
import { duplicateEntities } from '@shared/scene-ops'
import { copyOfEntity } from '@shared/objects/format'
import type { FileNode, NewProjectFile } from '@shared/project'

const files = new Map<string, string>()
const calls: string[] = []
let failMake = false

function tree(): FileNode[] {
  return [...files.keys()].map((path) => ({ name: path.split('/').pop()!, path, kind: 'file', ext: path.split('.').pop()!, size: 1 }) as FileNode)
}

const invoke = vi.fn(async (channel: string, ...args: unknown[]): Promise<unknown> => {
  calls.push(channel)
  if (channel === 'project:listFiles') return tree()
  if (channel === 'project:makeFiles') {
    const [list, replacing] = args as [NewProjectFile[], string[] | null]
    if (failMake) return { ok: false, error: 'The disk is full.' }
    const next = new Map(files)
    for (const p of replacing ?? []) next.delete(p)
    for (const f of list) {
      if (next.has(f.path)) return { ok: false, error: `${f.path} is already there` }
      next.set(f.path, f.text ?? (f.base64 !== undefined ? Buffer.from(f.base64, 'base64').toString('utf8') : files.get(f.from!)!))
    }
    files.clear()
    for (const [k, v] of next) files.set(k, v)
    return { ok: true, value: { files: list.map((f) => f.path), folders: [] } }
  }
  if (channel === 'project:removeFiles') {
    for (const p of args[0] as string[]) files.delete(p)
    return { ok: true, value: null }
  }
  return { ok: true, value: null }
})

let scene: (typeof import('@/store/scene'))['sceneStore']
let library: typeof import('@/world/library')
let fileUndo: typeof import('@/world/file-undo')
let world: typeof import('./world')
let assets: typeof import('./assets')
let project: (typeof import('@/store/project'))['projectStore']
let stop: () => void

beforeAll(async () => {
  vi.stubGlobal('window', { bridge: { invoke, on: () => () => undefined, send: () => undefined } })
  vi.stubGlobal('fetch', async (url: string) => {
    const text = files.get(decodeURIComponent(new URL(url).pathname.replace(/^\/project\//, '')))
    return { ok: text !== undefined, text: async () => text, arrayBuffer: async () => new TextEncoder().encode(text).buffer }
  })
  scene = (await import('@/store/scene')).sceneStore
  library = await import('@/world/library')
  fileUndo = await import('@/world/file-undo')
  world = await import('./world')
  assets = await import('./assets')
  project = (await import('@/store/project')).projectStore
  stop = fileUndo.startFileUndo()
})
afterAll(() => {
  stop()
  vi.unstubAllGlobals()
})

const at = (x: number): Entity['transform'] => ({ position: [x, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] })
const entity = (id: string, name: string, components: object, parent: string | null = null, x = 0) => ({ id, name, parent, enabled: true, transform: at(x), components }) as unknown as Entity
const object = (id: string, name: string, root: object, more: object[] = []) => JSON.stringify({ format: 'foliage.object', version: 1, id, name, entities: [{ id: 'root', name, parent: null, components: root }, ...more] })
const sheet = (image: string) => JSON.stringify({ format: 'foliage.sprite', version: 1, image })
const byName = (name: string) => scene.getState().doc!.entities.find((e) => e.name === name)!
const link = (name: string) => copyOfEntity(byName(name))!
const spriteOf = (e: Entity) => (e.components as { sprite?: { image: string } }).sprite!.image

/** Opens a scene with these entities (as in its file). */
async function open(entities: Entity[]): Promise<void> {
  project.setState({ files: tree(), project: { path: '/p', name: 'P', manifest: { format: 'foliage.project', version: 1, name: 'P', mainScene: 's' } } as never })
  await library.ensureObjects([...files.keys()].filter((p) => p.endsWith('.object.json')))
  const doc = { ...createEmptyScene('World'), entities: library.linkContext().expand(entities).entities }
  scene.getState().unload()
  scene.getState().load(doc, 'scenes/main.scene.json', serializeScene(doc))
}

beforeEach(() => {
  failMake = false
  files.clear()
  files.set('art/bat.sprite.json', sheet('bat.png'))
  files.set('art/bat.png', 'BAT')
  files.set('art/wing.png', 'WING')
  files.set(
    'assets/objects/bat.object.json',
    object('obj_bat', 'Bat', { sprite: { image: 'art/bat.sprite.json' }, behaviors: { Fly: { speed: 1, target: '' } } }, [{ id: 'wing', name: 'Wing', parent: 'root', components: { sprite: { image: 'art/wing.png' } } }]),
  )
  library.objectLibrary.setState({ docs: {}, errors: {} })
  calls.length = 0
})

const batCopy = (id: string, name: string, changes?: object, x = 0) => entity(id, name, { copyOf: { file: 'assets/objects/bat.object.json', id: 'obj_bat', ...(changes ? { changes } : {}) } }, null, x)

describe('Duplicate as unique', () => {
  it('gives a copy of a reusable object a new original, art of its own, and links it to that', async () => {
    await open([batCopy('a', 'Bat'), batCopy('b', 'Bat 2')])
    const original = files.get('assets/objects/bat.object.json')
    const { objects, files: made } = await world.makeUnique({ ids: ['a'] })
    // The object, its original and its files are called the same ("Bat 2" is taken by a plain copy).
    expect(objects).toEqual([{ id: byName('Bat 3').id, name: 'Bat 3' }])
    expect([...made].sort()).toEqual(['art/bat-3.png', 'art/bat-3.sprite.json', 'art/wing-2.png', 'assets/objects/bat-3.object.json'])
    expect(link('Bat 3').file).toBe('assets/objects/bat-3.object.json')
    expect(link('Bat 3').id).not.toBe('obj_bat')
    expect(JSON.parse(files.get('assets/objects/bat-3.object.json')!)).toMatchObject({ name: 'Bat 3', id: link('Bat 3').id })
    expect(spriteOf(byName('Bat 3'))).toBe('art/bat-3.sprite.json')
    expect(spriteOf(scene.getState().doc!.entities.find((e) => e.id === `${objects[0]!.id}/wing`)!)).toBe('art/wing-2.png')
    expect(scene.getState().selection).toEqual([objects[0]!.id])
    // Nothing of the original changed.
    expect(files.get('assets/objects/bat.object.json')).toBe(original)
    expect(link('Bat').file).toBe('assets/objects/bat.object.json')
  })

  it('changes to one original reach only its own copies', async () => {
    await open([batCopy('a', 'Bat')])
    scene.getState().select('a')
    scene.getState().duplicateSelection()
    const plain = scene.getState().selection[0]!
    const { objects } = await world.makeUnique({ ids: ['a'], name: 'Ice bat' })
    const speed = (id: string) => scene.getState().doc!.entities.find((e) => e.id === id)!.components.behaviors!.Fly!.speed
    const edit = (path: string, value: number) => {
      const doc = structuredClone(library.objectLibrary.getState().docs[path]!)
      doc.entities[0]!.components.behaviors = { Fly: { speed: value, target: '' } }
      library.adoptObject(path, doc)
    }
    edit('assets/objects/bat.object.json', 5)
    expect([speed('a'), speed(plain), speed(objects[0]!.id)]).toEqual([5, 5, 1])
    edit('assets/objects/ice-bat.object.json', 9)
    expect([speed('a'), speed(plain), speed(objects[0]!.id)]).toEqual([5, 5, 9])
  })

  it("puts the copy's own changes in its new original, except what names an object of the scene", async () => {
    await open([entity('hero', 'Hero', {}), batCopy('a', 'Bat', { 'behaviors.Fly.speed': 7, 'behaviors.Fly.target': 'hero', 'wing:sprite.image': 'art/bat.png' })])
    await world.makeUnique({ ids: ['a'], name: 'Ice bat' })
    const doc = JSON.parse(files.get('assets/objects/ice-bat.object.json')!)
    expect(doc.entities[0].components.behaviors.Fly).toEqual({ speed: 7, target: '' })
    expect(doc.entities[1].components.sprite.image).toBe('art/ice-bat.png')
    const copy = library.linkContext().changesOf(scene.getState().doc!.entities, byName('Ice bat').id)!
    expect(copy.changes).toEqual({ 'behaviors.Fly.target': 'hero' })
    expect(copy.removed).toEqual([])
  })

  it('several copies of one original share one new original and keep their own changes', async () => {
    await open([batCopy('a', 'Bat', { 'behaviors.Fly.speed': 2 }), batCopy('b', 'Bat 2', { 'behaviors.Fly.speed': 3 })])
    const { objects, files: made } = await world.makeUnique({ ids: ['a', 'b'] })
    expect(made.filter((f) => f.endsWith('.object.json'))).toHaveLength(1)
    expect(objects.map((o) => library.linkContext().changesOf(scene.getState().doc!.entities, o.id)!.changes)).toEqual([{ 'behaviors.Fly.speed': 2 }, { 'behaviors.Fly.speed': 3 }])
    expect(objects.map((o) => o.name)).toEqual(['Bat 3', 'Bat 4'])
  })

  it('gives an ordinary object, and what is inside it, files of its own', async () => {
    await open([entity('camp', 'Camp', {}), entity('flag', 'Flag', { sprite: { image: 'art/wing.png' } }, 'camp'), { ...batCopy('a', 'Bat'), parent: 'camp' }])
    const { objects } = await world.makeUnique({ ids: ['camp'] })
    const doc = scene.getState().doc!
    const inside = doc.entities.filter((e) => e.parent === objects[0]!.id)
    expect(inside.map((e) => e.name)).toEqual(['Flag', 'Bat'])
    expect(spriteOf(inside[0]!)).toBe('art/wing-2.png')
    expect(copyOfEntity(inside[1]!)!.file).toBe('assets/objects/bat-2.object.json')
    // The flag and the bat's wing use one picture: one copy of it.
    expect(spriteOf(doc.entities.find((e) => e.id === `${inside[1]!.id}/wing`)!)).toBe('art/wing-2.png')
    expect(spriteOf(doc.entities.find((e) => e.id === 'flag')!)).toBe('art/wing.png')
  })

  it('is a plain duplicate for something that shares nothing', async () => {
    await open([entity('box', 'Box', { mesh: { shape: 'box' } })])
    expect(world.sharesSomething(scene.getState().doc, ['box'])).toBe(false)
    expect(await world.makeUnique({ ids: ['box'] })).toMatchObject({ objects: [{ name: 'Box 2' }], files: [] })
    expect(calls).not.toContain('project:makeFiles')
    scene.getState().undo()
    expect(scene.getState().doc!.entities).toHaveLength(1)
  })

  it('changes nothing when the files cannot be made', async () => {
    await open([batCopy('a', 'Bat')])
    const before = scene.getState().doc
    failMake = true
    await expect(world.makeUnique({ ids: ['a'] })).rejects.toThrow('The disk is full.')
    expect(scene.getState().doc).toBe(before)
    await expect(world.makeUnique({ ids: ['nope'] })).rejects.toThrow('nope')
  })

  it('undoes in one step, files too, and redoes with what was changed in them since', async () => {
    await open([batCopy('a', 'Bat')])
    const before = new Map(files)
    await world.makeUnique({ ids: ['a'] })
    expect(scene.getState().past).toHaveLength(1)
    expect(files.size).toBe(before.size + 4)
    files.set('art/bat-2.png', 'PAINTED')

    scene.getState().undo()
    await fileUndo.fileStepsSettled()
    expect(scene.getState().doc!.entities.map((e) => e.id)).toEqual(['a', 'a/wing'])
    expect(files).toEqual(before)

    scene.getState().redo()
    await fileUndo.fileStepsSettled()
    expect(files.get('art/bat-2.png')).toBe('PAINTED')
    expect(link('Bat 2').file).toBe('assets/objects/bat-2.object.json')
    expect(spriteOf(byName('Bat 2'))).toBe('art/bat-2.sprite.json')

    // Pressed quickly, the files still end up where the scene is.
    scene.getState().undo()
    scene.getState().redo()
    scene.getState().undo()
    await fileUndo.fileStepsSettled()
    expect(files).toEqual(before)
  })
})

describe('Duplicate (plain)', () => {
  it('stays linked to the same original and files', async () => {
    await open([batCopy('a', 'Bat')])
    const { doc, newIds } = duplicateEntities(scene.getState().doc!, ['a'])
    expect(copyOfEntity(doc.entities.find((e) => e.id === newIds[0])!)!.file).toBe('assets/objects/bat.object.json')
  })
})

describe('Duplicate in Assets', () => {
  it('makes an independent copy, and a typed name renames all of it', async () => {
    await open([])
    const copy = await assets.copyAsset('art/bat.png')
    expect(copy).toMatchObject({ from: 'art/bat.png', path: 'art/bat-2.png' })
    expect([...copy.files].sort()).toEqual(['art/bat-2.png', 'art/bat-2.sprite.json'])
    const named = await assets.nameCopy(copy, ' Ice Bat ')
    expect(named.path).toBe('art/Ice Bat.png')
    expect([...files.keys()].filter((p) => p.startsWith('art/')).sort()).toEqual(['art/Ice Bat.png', 'art/Ice Bat.sprite.json', 'art/bat.png', 'art/bat.sprite.json', 'art/wing.png'])
    expect(JSON.parse(files.get('art/Ice Bat.sprite.json')!).image).toBe('Ice Bat.png')
    // The same name, or none, keeps it.
    expect(await assets.nameCopy(named, 'ice bat')).toBe(named)
    expect(await assets.nameCopy(named, '  ')).toBe(named)
  })

  it('copies a reusable object with a new id and its art', async () => {
    await open([batCopy('a', 'Bat')])
    const copy = await assets.copyAsset('assets/objects/bat.object.json', { name: 'Ice bat' })
    expect(copy.path).toBe('assets/objects/ice-bat.object.json')
    expect(library.objectLibrary.getState().docs[copy.path]).toMatchObject({ name: 'Ice bat' })
    expect(library.objectLibrary.getState().docs[copy.path]!.id).not.toBe('obj_bat')
    expect(files.has('art/ice-bat.png')).toBe(true)
    expect(link('Bat').file).toBe('assets/objects/bat.object.json')
  })

  it('is offered for the files of the game only', async () => {
    files.set('CLAUDE.md', '')
    files.set('sliders.json', '{}')
    files.set('.foliage/art.json', '')
    await open([])
    expect(['art/bat.png', 'CLAUDE.md', 'sliders.json', '.foliage/art.json', 'Starter kit/crate.object.json', 'art', null].map((p) => assets.canDuplicateAsset(p))).toEqual([true, false, false, false, false, false, false])
  })
})
