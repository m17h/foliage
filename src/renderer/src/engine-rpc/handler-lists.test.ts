import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BehaviorInfoSchema } from '@shared/behavior'
import { createEmptyScene } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import type { EngineRpcRequest, EngineRpcResponse } from '@shared/engine-rpc'
import { sceneStore } from '@/store/scene'
import { playStore } from '@/store/play'

const viewport = vi.hoisted(() => ({ capture: vi.fn(), focusSelection: vi.fn() }))
vi.mock('@/viewport/handle', () => ({ getViewportHandle: () => viewport }))
let dispatch: (request: EngineRpcRequest) => void
let stop: () => void
const send = vi.fn()
let id = 1
async function call(method: string, params: unknown): Promise<EngineRpcResponse> {
  dispatch({ id: id++, method, params } as EngineRpcRequest)
  await vi.waitFor(() => expect(send).toHaveBeenCalled())
  const response = send.mock.calls.at(-1)?.[1] as EngineRpcResponse
  send.mockClear()
  return response
}

const spawner = BehaviorInfoSchema.parse({
  name: 'Spawner',
  params: {
    waves: { type: 'list', fields: { enemy: { type: 'object' }, count: { type: 'number', default: 3, min: 1 } }, default: [{ count: 2 }] },
    speed: { type: 'number', default: 1 },
  },
})

beforeEach(async () => {
  send.mockReset()
  vi.stubGlobal('window', { bridge: {
    on: (channel: string, listener: (payload: never) => void) => {
      if (channel === 'engine-rpc:request') dispatch = listener as typeof dispatch
      return () => undefined
    },
    send,
  } })
  let doc = createEmptyScene('Test')
  const a = createEntity('box', { id: 'a' })
  doc = addEntity(doc, { ...a, components: { ...a.components, behaviors: { Spawner: { waves: [{ count: 4 }, { count: 5 }], speed: 3 } } } })
  sceneStore.getState().load(doc, 'main.scene.json', 'raw')
  playStore.setState({ behaviors: [spawner], behaviorsLoaded: true })
  // Keep the cold module transform outside the individual response deadline.
  await import('./methods')
  stop = (await import('./handler')).startEngineRpc()
})
afterEach(() => {
  stop()
  sceneStore.getState().unload()
  playStore.setState({ behaviors: [], behaviorsLoaded: false })
  vi.unstubAllGlobals()
})

const behaviorsOf = (entityId: string) => sceneStore.getState().doc?.entities.find((e) => e.id === entityId)?.components.behaviors

describe('list parameters through the AI', () => {
  it('replaces a whole list and keeps the other settings (one undo step)', async () => {
    const response = await call('scene.updateEntity', { id: 'a', patch: { components: { behaviors: { Spawner: { waves: [{ enemy: 'assets/objects/bat.object.json' }] } } } } })
    expect(response.ok).toBe(true)
    expect(behaviorsOf('a')).toEqual({ Spawner: { waves: [{ enemy: 'assets/objects/bat.object.json' }], speed: 3 } })
    sceneStore.getState().undo()
    expect(behaviorsOf('a')).toEqual({ Spawner: { waves: [{ count: 4 }, { count: 5 }], speed: 3 } })
  })

  it('rejects a row with an unknown field, naming the allowed fields, and changes nothing', async () => {
    const doc = sceneStore.getState().doc
    const response = await call('scene.updateEntity', { id: 'a', patch: { components: { behaviors: { Spawner: { waves: [{ enemy: '', amount: 3 }] } } } } })
    expect(response.ok).toBe(false)
    expect(JSON.stringify(response)).toContain(
      'behaviors.Spawner.waves[0] has unknown field \\"amount\\". Allowed fields: enemy (reusable object path), count (number ≥ 1). A list is replaced whole: send every item.',
    )
    expect(sceneStore.getState().doc).toBe(doc)
  })

  it('checks lists on created objects and in batches', async () => {
    const bad = await call('scene.createEntity', { preset: 'empty', components: { behaviors: { Spawner: { waves: { count: 3 } } } } })
    expect(bad.ok).toBe(false)
    expect(JSON.stringify(bad)).toContain('behaviors.Spawner.waves is a list')
    const batch = await call('scene.batch', { update: [{ id: 'a', patch: { components: { behaviors: { Spawner: { waves: [{ count: 'x' }] } } } } }] })
    expect(batch.ok).toBe(false)
    expect(JSON.stringify(batch)).toContain('waves[0].count must be number ≥ 1')
  })

  it('leaves behaviors the editor does not know alone', async () => {
    playStore.setState({ behaviors: [] })
    expect((await call('scene.updateEntity', { id: 'a', patch: { components: { behaviors: { Spawner: { waves: 7 } } } } })).ok).toBe(true)
  })
})
