import { expect, it, vi } from 'vitest'
import type { EngineRpcRequest } from '@shared/engine-rpc'
import { createEmptyScene } from '@shared/scene'
import { sceneStore } from '@/store/scene'

it('listens before loading tools and rejects cancelled and stale calls during that first load', async () => {
  const send = vi.fn()
  const apply = vi.fn()
  const load = vi.fn()
  let dispatch!: (request: EngineRpcRequest) => void
  let cancel!: (message: { id: number }) => void
  let unlock!: () => void
  const ready = new Promise<void>(resolve => { unlock = resolve })
  vi.doMock('./methods', async () => {
    load()
    await ready
    return { handlers: { 'scene.createEntity': apply }, schemas: { 'scene.createEntity': { parse: (value: unknown) => value } } }
  })
  vi.stubGlobal('window', { bridge: {
    on(channel: string, fn: (payload: never) => void) {
      if (channel === 'engine-rpc:cancel') cancel = fn as typeof cancel
      else dispatch = fn as typeof dispatch
      return () => undefined
    }, send,
  } })
  const scene = sceneStore.getState()
  scene.load(createEmptyScene('First'), 'first.scene.json', 'raw')
  const stop = (await import('./handler')).startEngineRpc()
  try {
    expect(load).not.toHaveBeenCalled()
    for (const id of [1, 2]) dispatch({
      id, method: 'scene.createEntity', params: { preset: 'box' }, op: { id: 'op-' + id, turn: 'turn' },
    } as EngineRpcRequest)
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce())
    cancel({ id: 1 })
    scene.load(createEmptyScene('Second'), 'second.scene.json', 'raw')
    unlock()
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls.map(([, reply]) => reply)).toEqual([
      { id: 1, ok: false, error: expect.stringContaining('stopped') },
      { id: 2, ok: false, error: expect.stringContaining('scene changed') },
    ])
    expect(apply).not.toHaveBeenCalled()
  } finally {
    unlock()
    stop()
    scene.unload()
    vi.doUnmock('./methods')
    vi.unstubAllGlobals()
  }
})
