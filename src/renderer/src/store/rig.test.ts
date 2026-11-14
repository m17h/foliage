import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseRig, readRig, serializeRig, type RigDoc } from '@shared/rig/format'
import { updatePart } from '@shared/rig/ops'
import { art } from '@shared/rig/testing'
import { composeOpenRig, connectRigs, flushRigSaves, rigsStore, type RigsConnection } from './rig'

const PATH = 'art/hero.rig.json'
const BAR = art(['cc', 'cc', 'cc', 'ss'], { c: '#3b8f86', s: '#f4c9a0' })

function hero(): RigDoc {
  const parsed = readRig({
    size: [16, 16],
    parts: [
      { name: 'torso', image: 'bar.png', pivot: [1, 4], at: [0, -4] },
      { name: 'armFront', parent: 'torso', image: 'bar.png', pivot: [1, 0], at: [0, -4], order: 5 },
    ],
    animations: { wave: { fps: 4, frames: 2, tracks: { armFront: { rot: [[0, 0], [1, 60]] } } } },
  })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.rig
}

let disk: Map<string, string>
let writes: string[]
let connection: RigsConnection

beforeEach(() => {
  disk = new Map([[PATH, serializeRig(hero())]])
  writes = []
  connection = connectRigs({
    read: async (path) => disk.get(path) ?? null,
    write: async (path, text) => {
      disk.set(path, text)
      writes.push(path)
      return { ok: true }
    },
    assets: {
      readText: async (path) => {
        const text = disk.get(path)
        if (text === undefined) throw new Error('file not found')
        return text
      },
      readImage: async (path) => {
        if (path === 'art/bar.png') return BAR
        throw new Error('file not found')
      },
    },
  })
})
afterEach(() => connection.disconnect())

describe('rig store', () => {
  it('opens, commits as undo steps, saves, undoes and redoes', async () => {
    const file = await rigsStore.getState().open(PATH)
    expect(file.doc!.parts).toHaveLength(2)
    rigsStore.getState().commit(PATH, 'Move arm', (doc) => updatePart(doc, 'armFront', { at: [1, -4] }))
    await flushRigSaves()
    expect(parseRig(disk.get(PATH)!).ok && (parseRig(disk.get(PATH)!) as { rig: RigDoc }).rig.parts[1]!.at).toEqual([1, -4])
    rigsStore.getState().undo(PATH)
    await flushRigSaves()
    expect((parseRig(disk.get(PATH)!) as { rig: RigDoc }).rig.parts[1]!.at).toEqual([0, -4])
    rigsStore.getState().redo(PATH)
    expect(rigsStore.getState().files[PATH]!.doc!.parts[1]!.at).toEqual([1, -4])
    expect(rigsStore.getState().files[PATH]!.past.map((e) => e.label)).toEqual(['Move arm'])
  })

  it('merges a quick series of commits with the same key into one step and refuses invalid documents', async () => {
    await rigsStore.getState().open(PATH)
    for (const x of [1, 2, 3]) rigsStore.getState().commit(PATH, 'Drag', (doc) => updatePart(doc, 'armFront', { at: [x, -4] }), { merge: 'drag' })
    expect(rigsStore.getState().files[PATH]!.past).toHaveLength(1)
    expect(() => rigsStore.getState().commit(PATH, 'Bad', () => { throw new Error('nope') })).toThrow('nope')
  })

  it('ignores the echo of its own save and merges outside edits, keeping unsaved changes', async () => {
    await rigsStore.getState().open(PATH)
    rigsStore.getState().commit(PATH, 'Order', (doc) => updatePart(doc, 'armFront', { order: 9 }))
    await flushRigSaves()
    const before = rigsStore.getState().files[PATH]!.past.length
    connection.fileChanged(PATH, 'changed')
    await new Promise((r) => setTimeout(r, 0))
    expect(rigsStore.getState().files[PATH]!.past.length).toBe(before)
    // Someone adds an animation to the file.
    const theirs = (parseRig(disk.get(PATH)!) as { rig: RigDoc }).rig
    disk.set(PATH, serializeRig({ ...theirs, animations: { ...theirs.animations, idle: { ...theirs.animations.wave!, fps: 2 } } }))
    connection.fileChanged(PATH, 'changed')
    await vi.waitFor(() => expect(rigsStore.getState().files[PATH]!.doc!.animations.idle).toBeDefined())
    const doc = rigsStore.getState().files[PATH]!.doc!
    expect(doc.parts[1]!.order).toBe(9)
    expect(rigsStore.getState().files[PATH]!.past.at(-1)!.label).toBe('Changes from the file')
  })

  it('reports a broken file without losing the last good document', async () => {
    await rigsStore.getState().open(PATH)
    disk.set(PATH, '{ broken')
    connection.fileChanged(PATH, 'changed')
    await vi.waitFor(() => expect(rigsStore.getState().files[PATH]!.error).toMatch(/Invalid JSON/))
    expect(rigsStore.getState().files[PATH]!.doc).not.toBeNull()
    expect(() => rigsStore.getState().commit(PATH, 'x', (d) => d)).toThrow(/cannot be read/)
  })

  it('creates new characters and refuses to overwrite', async () => {
    await rigsStore.getState().create('art/new.rig.json', hero())
    expect(disk.has('art/new.rig.json')).toBe(true)
    await expect(rigsStore.getState().create(PATH, hero())).rejects.toThrow(/already exists/)
  })

  it('composes the open document, recomposing only changed animations', async () => {
    const first = await composeOpenRig(PATH)
    expect(first.composed.clips.wave!.frames).toHaveLength(2)
    expect(first.warnings).toEqual([])
    rigsStore.getState().commit(PATH, 'fps', (doc) => ({ ...doc, animations: { ...doc.animations, other: { ...doc.animations.wave!, fps: 8 } } }))
    const second = await composeOpenRig(PATH)
    expect(second.composed.stats.reused).toContain('wave')
    expect(second.composed.stats.composed).toEqual(['other'])
  })
})

describe('rig tool handlers', () => {
  it('apply edits: parts, poses, tracks, starter motions, with repairs reported', async () => {
    vi.stubGlobal('window', { bridge: { on: () => () => undefined, send: () => undefined, invoke: async () => ({ ok: true, value: null }) } })
    const { applyRigEdit } = await import('@/engine-rpc/rig-handlers')
    const out = applyRigEdit(hero(), {
      addParts: [{ name: 'head', parent: 'torso', image: 'bar.png', at: [0, -5], order: 10 }],
      updateParts: [{ name: 'armFront', rename: 'armBack' }],
      animations: { wave: { poses: [{ f: 1, parts: { head: 5, ghost: 2 } }] }, nod: { fps: 6, poses: [{ f: 0, parts: { head: { rot: -5 } } }, { f: 2, parts: { head: 5 } }], events: [[2, 'nod']] } },
      starterMotions: { names: ['idle', 'nope'] },
    }, () => BAR)
    expect(out.doc.parts.map((p) => p.name)).toEqual(['torso', 'armBack', 'head'])
    expect(Object.keys(out.doc.animations.wave!.tracks)).toEqual(['armBack'])
    expect(out.doc.animations.nod!.frames).toBe(3)
    expect(out.doc.animations.idle).toBeDefined()
    expect(out.warnings.join()).toMatch(/no humanoid starter motion nope/)
    expect(out.changes.join('; ')).toMatch(/added part head/)
    vi.unstubAllGlobals()
  })
})
