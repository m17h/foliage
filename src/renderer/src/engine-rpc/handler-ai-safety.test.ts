/**
 * The AI must never silently destroy the user's hand-made work: small edits
 * merge (B1), undo takes back only its own steps (B2), late calls never land
 * after Stop or in another scene (B10), the user's selection and camera stay
 * theirs (B27), and describe_scene stays bounded (B28).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import type { EngineRpcRequest, EngineRpcResponse } from '@shared/engine-rpc'
import { sceneStore } from '@/store/scene'
import { parseFilter } from '@shared/filters/format'

const viewport = vi.hoisted(() => ({ capture: vi.fn(), focusSelection: vi.fn() } as Record<string, any>))
vi.mock('@/viewport/handle', () => ({ getViewportHandle: () => viewport }))
let dispatch: (request: EngineRpcRequest) => void
let cancel: (message: { id: number }) => void
let stop: () => void
const send = vi.fn()
let id = 1

async function respond(requestId: number): Promise<EngineRpcResponse> {
  const find = () => send.mock.calls.find((c) => (c[1] as EngineRpcResponse).id === requestId)?.[1] as EngineRpcResponse | undefined
  await vi.waitFor(() => expect(find()).toBeDefined())
  return find()!
}
async function call(method: string, params: unknown, op?: { id: string; turn: string }): Promise<EngineRpcResponse> {
  const requestId = id++
  dispatch({ id: requestId, method, params, ...(op ? { op } : {}) } as EngineRpcRequest)
  return respond(requestId)
}
const doc = () => sceneStore.getState().doc!

beforeEach(async () => {
  send.mockReset()
  vi.stubGlobal('window', { bridge: {
    on: (channel: string, listener: (payload: never) => void) => {
      if (channel === 'engine-rpc:cancel') cancel = listener as typeof cancel
      else dispatch = listener as typeof dispatch
      return () => undefined
    },
    send,
  } })
  let scene = createEmptyScene('Test')
  scene = addEntity(scene, createEntity('box', { id: 'a' }))
  scene = addEntity(scene, createEntity('empty', { id: 'b', parent: 'a' }))
  sceneStore.getState().load(scene, 'main.scene.json', 'raw')
  // Keep the cold module transform outside the individual response deadline.
  await import('./methods')
  stop = (await import('./handler')).startEngineRpc()
  // editor.run looks for toasts and waits a frame or two (some tool modules listen to the document on load).
  vi.stubGlobal('document', { querySelectorAll: () => [] })
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 0))
})
afterEach(() => { stop(); sceneStore.getState().unload(); vi.unstubAllGlobals() })

/** An entity tuned by hand: two behaviors with their own values, a collider and a material. */
function loadTuned(locked = false): void {
  let scene = createEmptyScene('Test')
  scene = addEntity(scene, { ...createEntity('box', { id: 'enemy' }), name: 'Enemy', components: {
    mesh: { ...createEntity('box').components.mesh!, material: 'builtin:stone', color: '#123456' },
    collider: { shape: 'box', size: [2, 1, 2] },
    behaviors: { Enemy: { speed: 2, range: 4 }, Health: { max: 7 } },
    ...(locked ? { locked: true } : {}),
  } } as never)
  scene = addEntity(scene, createEntity('box', { id: 'other' }))
  sceneStore.getState().load(scene, 'main.scene.json', 'raw')
}
const enemy = () => doc().entities.find((e) => e.id === 'enemy')!.components as Record<string, any>

describe('B1: update_entity merges components', () => {
  it('one parameter change keeps the other behaviors, other parameters, collider and material', async () => {
    loadTuned()
    const collider = enemy().collider
    expect((await call('scene.updateEntity', { id: 'enemy', patch: { components: { behaviors: { Enemy: { speed: 5 } } } } })).ok).toBe(true)
    expect(enemy().behaviors).toEqual({ Enemy: { speed: 5, range: 4 }, Health: { max: 7 } })
    expect(enemy().collider).toMatchObject(collider)
    expect(enemy().mesh).toMatchObject({ material: 'builtin:stone', color: '#123456' })
    // Other components merge field by field.
    expect((await call('scene.updateEntity', { id: 'enemy', patch: { components: { mesh: { color: '#ff0000' } } } })).ok).toBe(true)
    expect(enemy().mesh).toMatchObject({ material: 'builtin:stone', color: '#ff0000', shape: 'box' })
    // A new behavior goes after the others (behaviors run in order).
    expect((await call('scene.updateEntity', { id: 'enemy', patch: { components: { behaviors: { Patrol: { distance: 3 } } } } })).ok).toBe(true)
    expect(Object.keys(enemy().behaviors)).toEqual(['Enemy', 'Health', 'Patrol'])
  })

  it('null deletes a behavior, a parameter, a field or a whole component', async () => {
    loadTuned()
    expect((await call('scene.updateEntity', { id: 'enemy', patch: { components: { behaviors: { Health: null, Enemy: { range: null } }, collider: null, mesh: { material: null } } } })).ok).toBe(true)
    expect(enemy().behaviors).toEqual({ Enemy: { speed: 2 } })
    expect(enemy().collider).toBeUndefined()
    expect(enemy().mesh.material).toBeUndefined()
    expect(enemy().mesh.color).toBe('#123456')
  })

  it('replace: true replaces each supplied component whole', async () => {
    loadTuned()
    expect((await call('scene.updateEntity', { id: 'enemy', replace: true, patch: { components: { behaviors: { Enemy: { speed: 5 } } } } })).ok).toBe(true)
    expect(enemy().behaviors).toEqual({ Enemy: { speed: 5 } })
    expect(enemy().collider).toBeDefined()
  })

  it('batches merge too, and a batch with one bad item changes nothing', async () => {
    loadTuned()
    const before = doc()
    const bad = await call('scene.batch', { update: [{ id: 'enemy', patch: { components: { behaviors: { Enemy: { speed: 9 } } } } }, { id: 'missing', patch: { name: 'x' } }] })
    expect(bad).toMatchObject({ ok: false, error: expect.stringContaining('nothing was changed') })
    expect(doc()).toBe(before)
    expect((await call('scene.batch', { update: [{ id: 'enemy', patch: { components: { behaviors: { Enemy: { speed: 9 } } } } }] })).ok).toBe(true)
    expect(enemy().behaviors).toEqual({ Enemy: { speed: 9, range: 4 }, Health: { max: 7 } })
  })

  it('a locked object is still refused', async () => {
    loadTuned(true)
    const before = doc()
    const response = await call('scene.updateEntity', { id: 'enemy', patch: { components: { behaviors: { Enemy: { speed: 5 } } } } })
    expect(response).toMatchObject({ ok: false, error: expect.stringContaining('locked') })
    expect(doc()).toBe(before)
  })
})

describe('B2: the AI undoes and redoes only its own steps', () => {
  // Undo is an editor command: it needs an open project.
  const project = async (open: boolean) => (await import('@/store/project')).projectStore.setState({ project: open ? { path: 'C:/game', name: 'Game', manifest: {} as never } : null })
  beforeEach(() => project(true))
  afterEach(() => project(false))
  const rename = (name: string) => sceneStore.getState().commit('Rename scene', (d) => ({ ...d, name }))

  it("refuses to undo the user's step and says what to do instead", async () => {
    rename('Mine')
    const before = doc()
    const response = await call('editor.run', { id: 'edit.undo' })
    expect(response).toMatchObject({ ok: false, error: expect.stringMatching(/"Rename scene".*user's.*Fix it forward.*ask the user/s) })
    expect(doc()).toBe(before)
  })

  it('undoes and redoes its own last step, and stops at the user\'s', async () => {
    expect((await call('scene.createEntity', { preset: 'sphere', id: 'ball' })).ok).toBe(true)
    expect(await call('editor.run', { id: 'edit.undo' })).toMatchObject({ ok: true })
    expect(doc().entities.some((e) => e.id === 'ball')).toBe(false)
    expect((await call('editor.run', { id: 'edit.redo' })).ok).toBe(true)
    expect(doc().entities.some((e) => e.id === 'ball')).toBe(true)
    rename('Mine')
    expect((await call('editor.run', { id: 'edit.undo' })).ok).toBe(false)
    expect(doc().name).toBe('Mine')
  })

  it('clears saved progress when asked, also when there is none (the menu item is off then)', async () => {
    expect(await call('editor.run', { id: 'play.clearSave' })).toMatchObject({ ok: true, result: { ran: 'play.clearSave' } })
  })

  it('refuses to redo a step the user undid', async () => {
    rename('Mine')
    sceneStore.getState().undo()
    expect((await call('editor.run', { id: 'edit.redo' })).ok).toBe(false)
    expect(doc().name).toBe('Test')
  })
})

describe('B10: agent calls that waited are checked again before they apply', () => {
  const op = (opId: string) => ({ id: opId, turn: 't1' })

  it("a call cancelled while it waited for the user's drag changes nothing", async () => {
    sceneStore.getState().beginGesture()
    const requestId = id++
    dispatch({ id: requestId, method: 'scene.createEntity', params: { preset: 'box', id: 'late' }, op: op('op-cancel') } as EngineRpcRequest)
    await Promise.resolve()
    cancel({ id: requestId })
    sceneStore.getState().endGesture('Move')
    expect(await respond(requestId)).toMatchObject({ ok: false, error: expect.stringContaining('stopped') })
    expect(doc().entities.some((e) => e.id === 'late')).toBe(false)
  })

  it('a call that waited while another scene was opened does not land in it', async () => {
    sceneStore.getState().beginGesture()
    const requestId = id++
    dispatch({ id: requestId, method: 'scene.createEntity', params: { preset: 'box', id: 'late' }, op: op('op-scene') } as EngineRpcRequest)
    await Promise.resolve()
    sceneStore.getState().load(createEmptyScene('Other'), 'other.scene.json', 'raw')
    expect(await respond(requestId)).toMatchObject({ ok: false, error: expect.stringMatching(/open scene changed.*describe_scene/) })
    expect(doc().entities).toEqual([])
    expect(sceneStore.getState().past).toEqual([])
  })

  it('the same operation sent twice is applied once and answered the same', async () => {
    const a = await call('scene.createEntity', { preset: 'box' }, op('op-twice'))
    const b = await call('scene.createEntity', { preset: 'box' }, op('op-twice'))
    expect(a.ok).toBe(true)
    expect({ ...b, id: a.id }).toEqual(a)
    expect(doc().entities).toHaveLength(3)
    expect(sceneStore.getState().past).toHaveLength(1)
  })

  it('a cancel for a call that already finished is ignored, and calls without an identity work as before', async () => {
    const done = await call('scene.createEntity', { preset: 'box', id: 'one' }, op('op-done'))
    cancel({ id: done.id })
    expect((await call('scene.createEntity', { preset: 'box', id: 'two' })).ok).toBe(true)
    expect(doc().entities.map((e) => e.id)).toEqual(['a', 'b', 'one', 'two'])
  })
})

describe("B27: the AI leaves the user's selection and camera alone", () => {
  it('create_entity keeps the selection unless select: true', async () => {
    sceneStore.getState().select('a')
    expect((await call('scene.createEntity', { preset: 'box', id: 'new1' })).ok).toBe(true)
    expect((await call('scene.batch', { create: [{ preset: 'box', id: 'new2' }] })).ok).toBe(true)
    expect(sceneStore.getState().selection).toEqual(['a'])
    expect((await call('scene.createEntity', { preset: 'box', id: 'new3', select: true })).ok).toBe(true)
    expect(sceneStore.getState().selection).toEqual(['new3'])
  })

  it('capture_viewport with a view puts the camera back afterwards, even when the capture fails', async () => {
    const order: string[] = []
    viewport.saveCamera = vi.fn(() => { order.push('save'); return 'pose' })
    viewport.viewFrom = vi.fn(() => { order.push('view') })
    viewport.restoreCamera = vi.fn((saved: unknown) => { order.push(`restore ${String(saved)}`) })
    viewport.capture.mockImplementation(async () => { order.push('capture'); return { base64: '', mimeType: 'image/png', width: 1, height: 1 } })
    expect((await call('viewport.capture', { view: { at: [0, 0, 0], from: [5, 5, 5] } })).ok).toBe(true)
    expect(order).toEqual(['save', 'view', 'capture', 'restore pose'])
    // Shaders are waited for before the camera is borrowed: the person's view does not jump meanwhile.
    order.length = 0
    viewport.prepareCapture = vi.fn(async () => { order.push('prepare'); await new Promise((resolve) => setTimeout(resolve, 5)); order.push('ready') })
    expect((await call('viewport.capture', { view: { at: [0, 0, 0], from: [5, 5, 5] } })).ok).toBe(true)
    expect(order).toEqual(['prepare', 'ready', 'save', 'view', 'capture', 'restore pose'])
    expect(viewport.prepareCapture).toHaveBeenCalledWith({ view: { at: [0, 0, 0], from: [5, 5, 5] }, size: expect.anything() })
    delete viewport.prepareCapture
    order.length = 0
    viewport.capture.mockImplementation(async () => { throw new Error('lost') })
    expect((await call('viewport.capture', { view: { at: [0, 0, 0] } })).ok).toBe(false)
    expect(order).toEqual(['save', 'view', 'restore pose'])
    // Without a view the camera is not touched.
    order.length = 0
    viewport.capture.mockImplementation(async () => ({ base64: '', mimeType: 'image/png', width: 1, height: 1 }))
    expect((await call('viewport.capture', {})).ok).toBe(true)
    expect(order).toEqual([])
    delete viewport.saveCamera
    delete viewport.viewFrom
    delete viewport.restoreCamera
  })

  it('capture_viewport says when screen filters are left out of the editing view (and not when they are shown)', async () => {
    const { useFiltersStore } = await import('@/filters/store')
    const { filtersView } = await import('@/filters/view')
    const parsed = parseFilter(JSON.stringify({ format: 'foliage.filter', label: 'CRT', fragment: 'vec4 effect(vec2 uv) { return texture(tDiffuse, uv); }' }))
    if (!parsed.ok) throw new Error(parsed.error)
    useFiltersStore.setState({ connected: true, filters: [{ id: 'crt', path: 'filters/crt.filter.json', doc: parsed.doc, error: null, compileError: null }] })
    viewport.capture.mockImplementation(async () => ({ base64: '', mimeType: 'image/png', width: 1, height: 1 }))
    try {
      filtersView.getState().setShow(false)
      const hidden = await call('viewport.capture', {})
      expect(hidden.ok && (hidden.result as { note?: string }).note).toMatch(/Screen filters \(CRT\) are not in this picture.*Show screen filters.*play_game capture/)
      filtersView.getState().setShow(true)
      const shown = await call('viewport.capture', {})
      expect(shown.ok && (shown.result as { note?: string }).note).toBeFalsy()
      // A filter that is off changes nothing: no note.
      filtersView.getState().setShow(false)
      useFiltersStore.setState({ filters: [{ id: 'crt', path: 'filters/crt.filter.json', doc: { ...parsed.doc, enabled: false }, error: null, compileError: null }] })
      const off = await call('viewport.capture', {})
      expect(off.ok && (off.result as { note?: string }).note).toBeFalsy()
    } finally {
      useFiltersStore.setState({ connected: false, filters: [] })
      filtersView.getState().setShow(false)
    }
  })
})

describe('B28: describe_scene is bounded', () => {
  it('lists at most 150 entities with behavior names and counts the rest; find narrows', async () => {
    let scene = createEmptyScene('Big')
    for (let i = 0; i < 200; i++) scene = addEntity(scene, createEntity('box', { id: `prop${i}` }))
    scene = addEntity(scene, { ...createEntity('box', { id: 'slime' }), name: 'Slime', components: { behaviors: { Enemy: {}, Health: { max: 2 } }, tags: ['monster'] } } as never)
    sceneStore.getState().load(scene, 'main.scene.json', 'raw')
    const all = await call('scene.describe', {}) as { ok: true; result: { entities: unknown[]; entityCount: number; more?: number } }
    expect(all.result.entities).toHaveLength(150)
    expect(all.result.entityCount).toBe(201)
    expect(all.result.more).toBe(51)
    for (const query of ['enemy', 'MONSTER', 'slime health']) {
      const found = await call('scene.describe', { find: query }) as { ok: true; result: { entities: unknown[]; matched: number; more?: number } }
      expect(found.result.entities).toEqual([expect.objectContaining({ id: 'slime', behaviors: ['Enemy', 'Health'] })])
      expect(found.result.matched).toBe(1)
      expect(found.result.more).toBeUndefined()
    }
  })
})

describe('B32: an agent call stamps its changes with its reply and action', () => {
  it('the undo step it makes carries the reply and action ids', async () => {
    const { stampOrigin } = await import('@/store/history-stamp')
    expect(await call('scene.createEntity', { preset: 'box', id: 'stamped' }, { id: 'act-1', turn: 'reply-9' })).toMatchObject({ ok: true })
    expect(stampOrigin(sceneStore.getState().past.at(-1)!.stamp)).toEqual({ reply: 'reply-9', action: 'act-1' })
    // A user's edit right after is not stamped.
    sceneStore.getState().commit('Move', (d) => ({ ...d, name: 'Mine' }))
    expect(stampOrigin(sceneStore.getState().past.at(-1)!.stamp)).toBeNull()
  })
})
