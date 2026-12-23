import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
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
  let doc = createEmptyScene('Test')
  doc = addEntity(doc, createEntity('box', { id: 'a' }))
  doc = addEntity(doc, createEntity('empty', { id: 'b', parent: 'a' }))
  sceneStore.getState().load(doc, 'main.scene.json', 'raw')
  // Keep the cold module transform outside the individual response deadline.
  await import('./methods')
  stop = (await import('./handler')).startEngineRpc()
})
afterEach(() => { stop(); sceneStore.getState().unload(); vi.unstubAllGlobals() })

describe('untrusted Engine RPC', () => {
  it.each([
    ['scene.getEntities', { ids: 'a' }],
    ['scene.deleteEntities', { ids: [1] }],
    ['editor.select', { ids: ['a'], focus: 'true' }],
    ['viewport.capture', { maxSize: -1 }],
    ['viewport.capture', { maxSize: Infinity }],
    ['scene.createEntity', { preset: 'eval' }],
    ['scene.createEntity', { preset: 'box', transform: { position: [1, 2] } }],
    ['scene.updateEntity', { id: 'a', patch: { id: 'changed' } }],
    ['scene.updateEntity', { id: 'a', patch: { enabled: 'false' } }],
    ['scene.updateEntity', { id: 'a', patch: null }],
    ['scene.setEnvironment', { environment: { ambientIntensity: -1 } }],
    ['scene.describe', []],
    ['scene.describe', null],
    ['constructor', {}],
    ['game.check', {}],
    ['game.capture', {}],
    ['game.runCheck', { path: '../tests/check.playcheck.json' }],
    ['game.runCheck', { path: 'tests/..\\other.playcheck.json' }],
    ['game.runCheck', { path: 'tests/check.ts' }],
    ['game.play', { waitMs: -1 }],
    ['game.play', { scene: 5 }],
    ['game.play', { watch: [''] }],
    ['game.play', { watch: Array(13).fill('player') }],
    ['game.state', { consoleLimit: 1001 }],
    ['game.state', { extra: true }],
    ['game.input', { steps: [] }],
    ['game.input', { steps: [{ ms: 1 }], watch: ['a'.repeat(201)] }],
    ['game.input', { steps: [{ ms: 1 }], watch: [5] }],
    ['game.input', { steps: [{ keys: ['notacode'], ms: 10 }] }],
    ['game.input', { steps: [{ ms: 5000 }, { ms: 5000 }, { ms: 5000 }, { ms: 1 }] }],
    ['game.input', { steps: [{ look: { dx: Infinity, dy: 0 }, ms: 10 }] }],
    ['game.input', { steps: [{ actions: { Jump: true }, ms: 10 }] }],
    ['game.input', { steps: [{ actions: { throttle: 2 }, ms: 10 }] }],
    ['game.input', { steps: [{ actions: { move: [0, 1, 0] }, ms: 10 }] }],
    ['game.input', { steps: [{ actions: { jump: 'yes' }, ms: 10 }] }],
    ['game.input', { steps: [{ actions: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`a${i}`, true])), ms: 10 }] }],
    ['game.viewRect', { x: 1 }],
    ['__proto__', {}],
  ])('rejects malformed params for %s without editing', async (method, params) => {
    const doc = sceneStore.getState().doc
    expect((await call(method as string, params)).ok).toBe(false)
    expect(sceneStore.getState().doc).toBe(doc)
    expect(sceneStore.getState().past).toEqual([])
  })
  it('rejects cyclic parenting and invalid built-in component replacements atomically', async () => {
    const doc = sceneStore.getState().doc
    expect((await call('scene.updateEntity', { id: 'a', patch: { name: 'bad' }, parent: 'b' })).ok).toBe(false)
    expect(sceneStore.getState().doc).toBe(doc)
    expect((await call('scene.updateEntity', { id: 'a', patch: { components: { mesh: { roughness: 9 } } } })).ok).toBe(false)
    expect(sceneStore.getState().doc).toBe(doc)
  })
  it('installs validated defaults, not the unvalidated partial component', async () => {
    const response = await call('scene.updateEntity', { id: 'a', patch: { components: { mesh: { shape: 'sphere' }, game: { nested: [1, true] } } } })
    expect(response.ok).toBe(true)
    expect(sceneStore.getState().doc?.entities[0]?.components.mesh).toMatchObject({ shape: 'sphere', roughness: 0.65, castShadow: true })
    expect(sceneStore.getState().doc?.entities[0]?.components.game).toEqual({ nested: [1, true] })
    sceneStore.getState().undo()
    expect(sceneStore.getState().doc?.entities[0]?.components.mesh?.shape).toBe('box')
  })
  it('does not autosave empty updates or unchanged environments', async () => {
    const doc = sceneStore.getState().doc
    expect((await call('scene.updateEntity', { id: 'a', patch: {} })).ok).toBe(true)
    expect((await call('scene.setEnvironment', { environment: {} })).ok).toBe(true)
    expect(sceneStore.getState().doc).toBe(doc)
    expect(sceneStore.getState().past).toEqual([])
  })
  it('reports no-scene errors and ignores unusable request ids', async () => {
    sceneStore.getState().unload()
    expect((await call('scene.describe', {})).ok).toBe(false)
    dispatch({ id: NaN, method: 'scene.describe', params: {} })
    await Promise.resolve()
    expect(send).not.toHaveBeenCalled()
  })
})

describe('partial RPC updates', () => {
  it('does not reset omitted transform or environment fields through schema defaults', async () => {
    const doc = sceneStore.getState().doc!
    const edited = {
      ...doc,
      environment: { background: '#123456', ambientColor: '#abcdef', ambientIntensity: 0.7 },
      entities: doc.entities.map((entity) => entity.id === 'a' ? {
        ...entity, transform: { position: [1, 2, 3] as [number, number, number], rotation: [10, 20, 30] as [number, number, number], scale: [2, 3, 4] as [number, number, number] },
      } : entity),
    }
    sceneStore.getState().load(edited, 'main.scene.json', 'raw')
    expect((await call('scene.updateEntity', { id: 'a', patch: { transform: { position: [4, 5, 6] } } })).ok).toBe(true)
    expect(sceneStore.getState().doc?.entities[0]?.transform).toEqual({ position: [4, 5, 6], rotation: [10, 20, 30], scale: [2, 3, 4] })
    expect((await call('scene.setEnvironment', { environment: { ambientIntensity: 0.9 } })).ok).toBe(true)
    expect(sceneStore.getState().doc?.environment).toEqual({ background: '#123456', ambientColor: '#abcdef', ambientIntensity: 0.9 })
    const current = sceneStore.getState().doc
    await call('scene.setEnvironment', { environment: {} })
    expect(sceneStore.getState().doc).toBe(current)
  })
})

describe('play mode RPC', () => {
  it('reports clear errors when the game is not running', async () => {
    expect(await call('game.viewRect', {})).toEqual({ id: expect.any(Number), ok: false, error: 'The game is not running. Start it with play_game first.' })
    expect(await call('game.input', { steps: [{ ms: 10 }] })).toMatchObject({ ok: false, error: expect.stringContaining('play_game') })
    // Valid action steps pass validation (and then fail only because nothing is playing).
    expect(await call('game.input', { steps: [{ actions: { move: [0, 1], jump: true, throttle: -0.5 }, ms: 10 }] })).toMatchObject({ ok: false, error: expect.stringContaining('play_game') })
    expect(await call('game.stop', {})).toMatchObject({ ok: true, result: { status: 'stopped', wasRunning: false } })
    expect(await call('game.state', { entities: false })).toMatchObject({ ok: true, result: { status: 'stopped', snapshot: null, console: [] } })
  })
})

describe('parts of copies of reusable objects', () => {
  it('refuses to move a part out of its copy and names Unlink, but still edits its settings', async () => {
    let doc = createEmptyScene('Test')
    doc = addEntity(doc, { ...createEntity('empty', { id: 'crate' }), name: 'Crate', components: { copyOf: { file: 'assets/objects/crate.object.json' } } } as never)
    doc = addEntity(doc, { ...createEntity('box', { id: 'crate/lid', parent: 'crate' }), name: 'Lid' })
    doc = addEntity(doc, createEntity('empty', { id: 'other' }))
    sceneStore.getState().load(doc, 'main.scene.json', 'raw')
    const moved = await call('scene.updateEntity', { id: 'crate/lid', patch: {}, parent: 'other' })
    expect(moved).toMatchObject({ ok: false, error: expect.stringContaining('Unlink') })
    expect(sceneStore.getState().doc?.entities.find((e) => e.id === 'crate/lid')?.parent).toBe('crate')
    expect((await call('scene.updateEntity', { id: 'crate/lid', patch: {}, parent: null })).ok).toBe(false)
    // Its own settings are differences the copy keeps.
    expect((await call('scene.updateEntity', { id: 'crate/lid', patch: { name: 'Open lid' } })).ok).toBe(true)
    // Moving the whole copy is fine.
    expect((await call('scene.updateEntity', { id: 'crate', patch: {}, parent: 'other' })).ok).toBe(true)
  })
})
