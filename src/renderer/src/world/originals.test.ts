/** Changing a reusable object's own file from the paused game (world/originals.ts, panels/inspector/edit.ts). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseObject, serializeObject, type ObjectDoc } from '@shared/objects/format'
import { createEmptyScene, serializeScene } from '@shared/scene'
import { sceneStore } from '@/store/scene'
import { setParamPatch } from '@/panels/inspector/behavior-model'
import { applyToEntities, commitEntities, describeEntities, entityById, makeGesture } from '@/panels/inspector/edit'
import { startFileUndo } from './file-undo'
import { adoptObject, objectLibrary } from './library'
import { originalId, originalRootId, originalsSettled, useOriginals } from './originals'

const files = vi.hoisted(() => new Map<string, string>())
vi.mock('@/components/ui', () => ({ toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn(), success: vi.fn() }) }))
vi.mock('@/lib/project-files', () => ({ readProjectText: async (path: string) => files.get(path) ?? null }))
vi.mock('@/lib/bridge', () => ({
  bridge: {
    invoke: async (channel: string, path: string, text: string) => {
      if (channel === 'project:writeFile') files.set(path, text)
      return { ok: true }
    },
    on: () => () => {},
  },
}))

const FILE = 'assets/objects/robot.object.json'
const place = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }
const ROBOT = {
  format: 'foliage.object', version: 1, id: 'obj_robot', name: 'Robot',
  entities: [
    { id: 'root', name: 'Robot', parent: null, enabled: true, transform: place, components: { behaviors: { Hunt: { health: 100 } } } },
    { id: 'eye', name: 'Eye', parent: 'root', enabled: true, transform: place, components: { mesh: { shape: 'sphere', color: '#ff0000' } } },
  ],
} as unknown as ObjectDoc

const health = { type: 'number', default: 50 } as const
const onDisk = () => {
  const parsed = parseObject(files.get(FILE)!)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc.entities
}

let stop: () => void
beforeEach(() => {
  files.set(FILE, serializeObject(ROBOT))
  const doc = createEmptyScene('Yard')
  sceneStore.getState().load(doc, 'scenes/yard.scene.json', serializeScene(doc))
  adoptObject(FILE, ROBOT)
  stop = startFileUndo()
})
afterEach(() => {
  stop()
  sceneStore.getState().unload()
  objectLibrary.setState({ docs: {}, errors: {} })
  useOriginals.setState({ drafts: {} })
})

it('a card given the original’s id reads and writes its file, as one undo step', async () => {
  const root = originalRootId(FILE)!
  expect(root).toBe(originalId(FILE, 'root'))
  expect(entityById(null, root)?.components.behaviors).toEqual({ Hunt: { health: 100 } })
  expect(describeEntities([originalId(FILE, 'eye')])).toBe('Eye')
  commitEntities('Change Health', [root], (e) => setParamPatch(e, 'Hunt', 'health', health, 40))
  // It shows at once; the file follows.
  expect(entityById(null, root)?.components.behaviors?.Hunt).toEqual({ health: 40 })
  await originalsSettled()
  expect(onDisk()[0]!.components.behaviors).toEqual({ Hunt: { health: 40 } })
  expect(sceneStore.getState().past.at(-1)?.label).toBe('Change Health')
  sceneStore.getState().undo()
  await vi.waitFor(() => expect(onDisk()[0]!.components.behaviors).toEqual({ Hunt: { health: 100 } }))
  await vi.waitFor(() => expect(entityById(null, root)?.components.behaviors?.Hunt).toEqual({ health: 100 }))
})

it('a drag shows every value and writes once; one that ends where it began writes nothing', async () => {
  const eye = [originalId(FILE, 'eye')]
  const color = () => entityById(null, eye[0]!)?.components.mesh?.color
  const gesture = makeGesture<string>({ ids: eye, label: () => 'Edit Eye', apply: (doc, value) => applyToEntities(doc, eye, (e) => ({ components: { mesh: { ...e.components.mesh!, color: value } } })) })
  const steps = sceneStore.getState().past.length
  gesture.begin()
  gesture.live('#00ff00')
  expect(color()).toBe('#00ff00')
  gesture.end('#0000ff')
  await originalsSettled()
  expect(onDisk()[1]!.components.mesh?.color).toBe('#0000ff')
  expect(sceneStore.getState().past.length).toBe(steps + 1)
  gesture.begin()
  gesture.live('#123456')
  gesture.end('#0000ff')
  await originalsSettled()
  expect(color()).toBe('#0000ff')
  expect(sceneStore.getState().past.length).toBe(steps + 1)
  expect(useOriginals.getState().drafts).toEqual({})
})
