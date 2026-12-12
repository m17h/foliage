/** Paths through the AI's engine tools: created and updated like any component, mistakes reported. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene } from '@shared/scene'
import type { EngineRpcRequest, EngineRpcResponse } from '@shared/engine-rpc'
import { sceneStore } from '@/store/scene'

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

beforeEach(async () => {
  send.mockReset()
  vi.stubGlobal('window', { bridge: {
    on: (channel: string, listener: (payload: never) => void) => {
      if (channel === 'engine-rpc:request') dispatch = listener as typeof dispatch
      return () => undefined
    },
    send,
  } })
  sceneStore.getState().load(createEmptyScene('Test', '2d'), 'main.scene.json', 'raw')
  // Keep the cold module transform outside the individual response deadline.
  await import('./methods')
  stop = (await import('./handler')).startEngineRpc()
})
afterEach(() => {
  stop()
  sceneStore.getState().unload()
  vi.unstubAllGlobals()
})

const pathOfEntity = (entityId: string) => (sceneStore.getState().doc?.entities.find((e) => e.id === entityId)?.components as Record<string, unknown> | undefined)?.path

describe('paths through the AI', () => {
  it('creates a Path, changes one setting, replaces its points', async () => {
    expect((await call('scene.createEntity', { preset: 'empty', id: 'route', components: { path: { points: [[0, 0], [4, 2]] } } })).ok).toBe(true)
    expect(pathOfEntity('route')).toEqual({ points: [[0, 0, 0], [4, 2, 0]], closed: false, curve: 'straight' })
    expect((await call('scene.updateEntity', { id: 'route', patch: { components: { path: { curve: 'smooth' } } } })).ok).toBe(true)
    expect(pathOfEntity('route')).toMatchObject({ curve: 'smooth', points: [[0, 0, 0], [4, 2, 0]] })
    expect((await call('scene.updateEntity', { id: 'route', patch: { components: { path: { points: [[0, 0, 0], [1, 1, 0], [2, 0, 0]] } } } })).ok).toBe(true)
    expect((pathOfEntity('route') as { points: unknown[] }).points).toHaveLength(3)
  })

  it('reports a broken path instead of keeping it', async () => {
    const response = await call('scene.createEntity', { preset: 'empty', id: 'bad', components: { path: { points: [[0, 0, 0]], curve: 'wiggly' } } })
    expect(response.ok).toBe(false)
    expect(JSON.stringify(response)).toContain('path')
    expect(pathOfEntity('bad')).toBeUndefined()
  })
})
