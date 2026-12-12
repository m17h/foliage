/**
 * The UI-document store: hand edits are undo steps in the world's Ctrl+Z
 * (ordered with scene edits by stamps), drags are one step, saves are ours
 * (their watcher echo is skipped), Claude's writes keep what was set by
 * hand, and "Make this screen my own" is one step that keeps the selection.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import { findNode, parseUiDoc, serializeUiDoc, type UiDoc } from '@shared/ui-doc/format'

const invoke = vi.fn<(...args: unknown[]) => Promise<unknown>>()
const disk = new Map<string, string>()
let store: typeof import('./store')
let scene: typeof import('@/store/scene').sceneStore
let terrain: typeof import('@/terrain/store')
let stopFileUndo: () => void

const HUD = 'ui/hud.ui.json'
const hudText = serializeUiDoc({
  format: 'foliage.ui',
  version: 1,
  name: 'HUD',
  layer: 'hud',
  look: 'game',
  nodes: [{ id: 'score', type: 'panel', place: { at: 'top-left', x: 0, y: 0, size: 1 }, children: [{ id: 'count', type: 'text', text: 'Rings: {data.rings}' }] }],
} as UiDoc)

beforeAll(async () => {
  vi.stubGlobal('window', { bridge: { invoke, on: () => () => undefined, send: () => undefined } })
  vi.stubGlobal('fetch', async (url: string) => {
    const path = decodeURIComponent(String(url)).split('/').slice(-2).join('/')
    const text = disk.get(path)
    return text === undefined ? { ok: false } : { ok: true, text: async () => text }
  })
  store = await import('./store')
  scene = (await import('@/store/scene')).sceneStore
  terrain = await import('@/terrain/store')
  const fileUndo = await import('@/world/file-undo')
  const stopUndo = fileUndo.startFileUndo()
  // As ui-docs/sync.ts wires it in the app.
  const stopSteps = fileUndo.onFileStepMove((path, text) => store.fileRestored(path, text))
  stopFileUndo = () => {
    stopUndo()
    stopSteps()
  }
})
afterAll(() => {
  stopFileUndo()
  vi.unstubAllGlobals()
})

const writes = () => invoke.mock.calls.filter(([c]) => c === 'project:writeFile').map(([, path, text]) => ({ path: path as string, text: text as string }))

beforeEach(() => {
  disk.clear()
  disk.set(HUD, hudText)
  invoke.mockReset().mockImplementation(async (channel: unknown, path: unknown, text: unknown) => {
    if (channel === 'project:writeFile') disk.set(path as string, text as string)
    if (channel === 'project:trashFile') disk.delete(path as string)
    return { ok: true, value: null }
  })
  store.connectUiDocs({
    read: async (p) => disk.get(p) ?? null,
    write: async (p, t) => {
      disk.set(p, t)
      await invoke('project:writeFile', p, t)
      return { ok: true }
    },
  })
  scene.getState().unload()
  const doc = createEmptyScene('World')
  scene.getState().load(doc, 'world.scene.json', serializeScene(doc))
  terrain.terrainStore.setState({ past: [], future: [] })
})

const place = () => store.getUiDoc(HUD)!.nodes[0]!.place

describe('hand edits of a UI document', () => {
  it('is one undo step per edit, saved, marked as set by hand, and undone through the world’s Ctrl+Z', async () => {
    await store.loadUiDoc(HUD)
    const r = store.applyUiDoc(HUD, [{ node: 'score', place: { at: 'top', x: 0, y: 0, size: 1.5 } }], { label: 'Size Ring count' })
    expect(r?.errors).toEqual([])
    expect(place()).toEqual({ at: 'top', x: 0, y: 0, size: 1.5 })
    expect(store.getUiDoc(HUD)!.hand).toEqual({ score: ['place'] })
    await store.flushUiDocs()
    expect(parseUiDoc(disk.get(HUD)!).ok && (parseUiDoc(disk.get(HUD)!) as { doc: UiDoc }).doc.nodes[0]!.place?.size).toBe(1.5)
    const target = terrain.worldUndoTarget()
    expect(target.undoLabel).toBe('Size Ring count')
    target.undo()
    expect(place()).toEqual({ at: 'top-left', x: 0, y: 0, size: 1 })
    expect(store.getUiDoc(HUD)!.hand).toBeUndefined()
    terrain.worldUndoTarget().redo()
    expect(place()?.size).toBe(1.5)
  })

  it('orders its steps with the scene’s by when they were made', async () => {
    await store.loadUiDoc(HUD)
    store.applyUiDoc(HUD, [{ node: 'count', text: 'Coins' }], { label: 'Retype count' })
    scene.getState().commit('Scene edit', (d) => ({ ...d, name: 'later' }))
    expect(terrain.worldUndoTarget().undoLabel).toBe('Scene edit')
    terrain.worldUndoTarget().undo()
    expect(terrain.worldUndoTarget().undoLabel).toBe('Retype count')
    terrain.worldUndoTarget().undo()
    expect(store.getUiDoc(HUD)!.nodes[0]!.children![0]!.text).toBe('Rings: {data.rings}')
  })

  it('makes a drag one step, and Esc leaves none', async () => {
    await store.loadUiDoc(HUD)
    expect(store.beginUiGesture(HUD, 'Place Ring count')).toBe(true)
    for (const x of [1, 2, 3]) store.updateUiGesture([{ node: 'score', place: { at: 'top-left', x, y: 0, size: 1 } }])
    expect(place()?.x).toBe(3)
    // The drag going on is what undo takes first.
    expect(terrain.worldUndoTarget().undoLabel).toBe('Place Ring count')
    store.endUiGesture()
    expect(store.uiDocsStore.getState().past).toHaveLength(1)
    store.beginUiGesture(HUD, 'Place Ring count')
    store.updateUiGesture([{ node: 'score', place: { at: 'top-left', x: 9, y: 0, size: 1 } }])
    store.cancelUiGesture()
    expect(place()?.x).toBe(3)
    expect(store.uiDocsStore.getState().past).toHaveLength(1)
  })
})

describe('changes from outside', () => {
  it('skips our own writes coming back and keeps hand-set fields over Claude’s', async () => {
    await store.loadUiDoc(HUD)
    store.applyUiDoc(HUD, [{ node: 'score', place: { at: 'top', x: 4, y: 0, size: 1.25 } }], { label: 'Place Ring count' })
    await store.flushUiDocs()
    const before = store.getUiDoc(HUD)
    await store.fileChanged(HUD)
    expect(store.getUiDoc(HUD)).toBe(before)
    // Claude rewrites the file from its old copy, changing the words.
    const theirs = (parseUiDoc(hudText) as { doc: UiDoc }).doc
    theirs.nodes[0]!.children![0]!.text = 'Rings found: {data.rings}'
    disk.set(HUD, serializeUiDoc(theirs))
    invoke.mockClear()
    await store.fileChanged(HUD)
    const now = store.getUiDoc(HUD)!
    expect(now.nodes[0]!.children![0]!.text).toBe('Rings found: {data.rings}')
    expect(now.nodes[0]!.place).toEqual({ at: 'top', x: 4, y: 0, size: 1.25 })
    await store.flushUiDocs()
    expect(writes().map((w) => w.path)).toEqual([HUD])
    // Undo of the place keeps Claude's words.
    terrain.worldUndoTarget().undo()
    expect(store.getUiDoc(HUD)!.nodes[0]!.place).toEqual({ at: 'top-left', x: 0, y: 0, size: 1 })
    expect(store.getUiDoc(HUD)!.nodes[0]!.children![0]!.text).toBe('Rings found: {data.rings}')
  })

  it('forgets a document whose file went, with its steps', async () => {
    await store.loadUiDoc(HUD)
    store.applyUiDoc(HUD, [{ node: 'count', text: 'X' }], { label: 'Retype count' })
    await store.flushUiDocs()
    disk.delete(HUD)
    await store.fileChanged(HUD)
    expect(store.getUiDoc(HUD)).toBeNull()
    expect(store.uiDocsStore.getState().past).toHaveLength(0)
  })
})

describe('Make this screen my own', () => {
  it('keeps names and hidden totals on conversion and makes a later change one undoable hand edit', async () => {
    const hud = createEntity('empty', { name: 'Bag', components: { behaviors: { Hud: { counters: 'letters', totals: false, showNames: true } } } as never })
    scene.getState().commit('Add HUD', (d) => addEntity(d, hud))
    const { makeScreenOwn } = await import('./own-actions')
    const made = await makeScreenOwn('hud', { part: 'hud' })
    const path = made!.path
    const savedCounters = () => {
      const result = parseUiDoc(disk.get(path)!)
      return result.ok && findNode(result.doc, 'counters')
    }
    expect(savedCounters()).toMatchObject({ counters: ['letters'], totals: false, showNames: true })
    store.applyUiDoc(path, [{ node: 'counters', totals: true }], { label: 'Show totals' })
    await store.flushUiDocs()
    expect(savedCounters()).toMatchObject({ totals: true })
    expect(store.getUiDoc(path)?.hand?.counters).toEqual(['totals'])
    terrain.worldUndoTarget().undo()
    await store.flushUiDocs()
    expect(savedCounters()).toMatchObject({ totals: false, showNames: true })
  })

  it('writes the document, points GameRules at it in one undo step, and finds the piece that was selected', async () => {
    const rules = createEntity('empty', { name: 'Game', components: { behaviors: { GameRules: { startText: 'Go!' } } } as never })
    scene.getState().commit('Add rules', (d) => addEntity(d, rules))
    const { makeScreenOwn } = await import('./own-actions')
    const steps = scene.getState().past.length
    const made = await makeScreenOwn('title', { part: 'card', param: 'startText' })
    expect(made?.path).toBe('ui/title.ui.json')
    expect(made?.node).toBe('start')
    expect(store.getUiDoc('ui/title.ui.json')?.nodes[0]!.id).toBe('card')
    const behaviors = () => (scene.getState().doc!.entities.find((e) => e.id === rules.id)!.components.behaviors as Record<string, Record<string, unknown>>).GameRules
    expect(behaviors()!.titleScreen).toBe('ui/title.ui.json')
    expect(behaviors()!.startText).toBe('Go!')
    expect(scene.getState().past.length).toBe(steps + 1)
    // The node keeps the words the built-in button had.
    const start = store.getUiDoc('ui/title.ui.json')!.nodes[0]!.children!.find((n) => n.id === 'buttons')!.children!.find((n) => n.id === 'start')
    expect(start?.text).toBe('Go!')
    // Undo takes both back: the setting, and the file to the trash.
    scene.getState().undo()
    expect(behaviors()!.titleScreen).toBeUndefined()
    await vi.waitFor(() => expect(invoke.mock.calls.some(([c, p]) => c === 'project:trashFile' && p === 'ui/title.ui.json')).toBe(true))
    // A second time while the first file is still there: never written over.
    disk.set('ui/title.ui.json', 'kept')
    const again = await makeScreenOwn('title', { part: 'card' })
    expect(again?.path).toBe('ui/title-2.ui.json')
    expect(again?.node).toBe('card')
    expect(disk.get('ui/title.ui.json')).toBe('kept')
  })

  it('keeps the hand edits made after it through undo and redo of the whole way back', async () => {
    const rules = createEntity('empty', { name: 'Game', components: { behaviors: { GameRules: {} } } as never })
    scene.getState().commit('Add rules', (d) => addEntity(d, rules))
    const { makeScreenOwn } = await import('./own-actions')
    const made = await makeScreenOwn('title', { part: 'card', param: 'startText' })
    const path = made!.path
    const start = () => store.getUiDoc(path)?.nodes[0]!.children!.find((n) => n.id === 'buttons')!.children!.find((n) => n.id === 'start')
    store.applyUiDoc(path, [{ node: 'start', style: { textSize: 0.8 } }], { label: 'Size “Start” button' })
    expect(start()?.style?.textSize).toBe(0.8)
    await store.flushUiDocs()
    const world = () => terrain.worldUndoTarget()
    world().undo()
    expect(start()?.style?.textSize).toBeUndefined()
    expect(store.uiDocsStore.getState().future).toHaveLength(1)
    world().undo()
    expect(store.getUiDoc(path)).toBeNull()
    expect(store.uiDocsStore.getState().future).toHaveLength(1)
    // The trash reaches the watcher: the steps of the file stay (an undo here took it, not someone else).
    await vi.waitFor(() => expect(disk.has(path)).toBe(false))
    await store.fileChanged(path)
    expect(store.uiDocsStore.getState().future).toHaveLength(1)
    // Redo, twice at once: the file is back and so is the size.
    world().redo()
    expect(store.getUiDoc(path)).not.toBeNull()
    expect(world().redoLabel).toBe('Size “Start” button')
    world().redo()
    expect(start()?.style?.textSize).toBe(0.8)
    await vi.waitFor(() => expect(disk.get(path)).toContain('"textSize": 0.8'))
    await store.fileChanged(path)
    expect(start()?.style?.textSize).toBe(0.8)
    expect(store.uiDocsStore.getState().past.at(-1)?.label).toBe('Size “Start” button')
  })
})
