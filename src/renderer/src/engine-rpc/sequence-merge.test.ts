/**
 * The AI changes a sequence through update_entity (the real engine RPC
 * handler): its tracks merge per track, and keys the user set by hand are
 * kept unless the AI says force; a refused change changes nothing and the
 * error names the keys.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import type { EngineRpcRequest, EngineRpcResponse } from '@shared/engine-rpc'
import { sceneStore } from '@/store/scene'

const viewport = vi.hoisted(() => ({ capture: vi.fn(), focusSelection: vi.fn() } as Record<string, any>))
vi.mock('@/viewport/handle', () => ({ getViewportHandle: () => viewport }))
let dispatch: (request: EngineRpcRequest) => void
let stop: () => void
const send = vi.fn()
let id = 1

async function call(method: string, params: unknown): Promise<EngineRpcResponse> {
  const requestId = id++
  dispatch({ id: requestId, method, params } as EngineRpcRequest)
  const find = () => send.mock.calls.find((c) => (c[1] as EngineRpcResponse).id === requestId)?.[1] as EngineRpcResponse | undefined
  await vi.waitFor(() => expect(find()).toBeDefined())
  return find()!
}
const doc = () => sceneStore.getState().doc!
const sequence = () => (doc().entities.find((e) => e.id === 'cut')!.components as Record<string, any>).sequence

beforeEach(async () => {
  send.mockReset()
  vi.stubGlobal('window', { bridge: { on: (channel: string, listener: (payload: never) => void) => {
    if (channel !== 'engine-rpc:cancel') dispatch = listener as typeof dispatch
    return () => undefined
  }, send } })
  let scene = createEmptyScene('Test')
  scene = addEntity(scene, createEntity('box', { id: 'door' }))
  scene = addEntity(scene, { ...createEntity('empty', { id: 'cut' }), name: 'Door opens', components: { sequence: { length: 3, tracks: [
    { target: 'door', property: 'rotation', keys: [{ time: 1.2, value: [0, 95, 0], ease: 'backOut', hand: true }] },
    { target: 'door', property: 'sound', keys: [{ time: 0, sound: 'builtin:door' }] },
  ] } } as never })
  sceneStore.getState().load(scene, 'main.scene.json', 'raw')
  // Keep the cold module transform outside the individual response deadline.
  await import('./methods')
  stop = (await import('./handler')).startEngineRpc()
  vi.stubGlobal('document', { querySelectorAll: () => [] })
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 0))
})
afterEach(() => { stop(); sceneStore.getState().unload(); vi.unstubAllGlobals() })

describe("the AI's sequence edits through update_entity", () => {
  it('changes the tracks it names and keeps the rest', async () => {
    const response = await call('scene.updateEntity', { id: 'cut', patch: { components: { sequence: { loop: true, tracks: [{ target: 'door', property: 'sound', keys: [{ time: 0.3, sound: 'builtin:thud' }] }] } } } })
    expect(response.ok).toBe(true)
    expect(sequence().loop).toBe(true)
    expect(sequence().tracks[0].keys).toEqual([{ time: 1.2, value: [0, 95, 0], ease: 'backOut', hand: true }])
    expect(sequence().tracks[1].keys).toEqual([{ time: 0.3, sound: 'builtin:thud' }])
  })

  it("refuses to undo the user's hand timing (nothing changes) unless forced", async () => {
    const before = doc()
    const stale = { target: 'door', property: 'rotation', keys: [{ time: 0.8, value: [0, 95, 0], ease: 'backOut' }] }
    const refused = await call('scene.updateEntity', { id: 'cut', patch: { components: { sequence: { tracks: [stale] } } } })
    expect(refused).toMatchObject({ ok: false, error: expect.stringMatching(/set these sequence keys by hand.*key at 1.2 s.*"force": true/s) })
    expect(doc()).toBe(before)
    const forced = await call('scene.updateEntity', { id: 'cut', patch: { components: { sequence: { tracks: [{ ...stale, force: true }] } } } })
    expect(forced.ok).toBe(true)
    expect(sequence().tracks[0].keys).toEqual([{ time: 0.8, value: [0, 95, 0], ease: 'backOut' }])
  })

  it('a sequence the scene can not read is refused with the field named', async () => {
    const response = await call('scene.updateEntity', { id: 'cut', patch: { components: { sequence: { tracks: [{ target: 'door', property: 'wobble', keys: [] }] } } } })
    expect(response).toMatchObject({ ok: false, error: expect.stringContaining('not a sequence property') })
  })
})
