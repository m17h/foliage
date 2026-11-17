import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene, type SceneDoc } from '@shared/scene'
import { addEntity, createEntity, updateEntity } from '@shared/scene-ops'

type Modules = {
  turn: typeof import('./turn-edits')
  ai: typeof import('./ai-edits')
  scene: typeof import('./scene')
  bridge: typeof import('@/lib/bridge')
  flush: typeof import('./flush-editor')
  history: typeof import('./history-stamp')
}
let m: Modules
let stop: () => void

beforeAll(async () => {
  // `lib/bridge` reads window.bridge at import time.
  vi.stubGlobal('window', { bridge: { invoke: vi.fn(async () => ({ ok: true, value: null })), on: vi.fn(() => () => undefined), send: vi.fn() } })
  m = {
    turn: await import('./turn-edits'),
    ai: await import('./ai-edits'),
    scene: await import('./scene'),
    bridge: await import('@/lib/bridge'),
    flush: await import('./flush-editor'),
    history: await import('./history-stamp'),
  }
  stop = m.turn.startTurnEdits()
  return () => stop()
})

const PATH = 'scenes/main.scene.json'
const move = (id: string, x: number) => (doc: SceneDoc) => updateEntity(doc, id, { transform: { position: [x, 0, 0] } })
beforeEach(() => {
  const state = m.scene.sceneStore.getState()
  state.unload()
  let doc = createEmptyScene('Test')
  for (const id of ['a', 'b']) doc = addEntity(doc, createEntity('box', { id, name: id }))
  state.load(doc, PATH, serializeScene(doc))
})

describe('what changed during a reply, and for whom (by stamps)', () => {
  const call = (action: string, reply = 'r1') => ({ reply, action })
  it('tells edits stamped for the reply from the user’s own, and ignores what came before the reply', async () => {
    const state = () => m.scene.sceneStore.getState()
    state().commit('Before the reply', move('a', 1))
    m.turn.beginTurnEdits('thread')
    await m.ai.runAsAi(() => state().commit('Agent: move', move('b', 5)), undefined, call('e1'))
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: [PATH], user: [], actions: { e1: [PATH] } })

    m.turn.beginTurnEdits('thread')
    state().commit('Move', move('a', 2))
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: [], user: [PATH], actions: {} })
  })

  it('never counts the user’s edit between two calls as Claude’s; a file an AI call writes carries its action', async () => {
    const state = () => m.scene.sceneStore.getState()
    const invoke = vi.mocked(window.bridge.invoke)
    invoke.mockClear()
    m.turn.beginTurnEdits('thread')
    await m.ai.runAsAi(() => state().commit('Agent: one', move('b', 5)), undefined, call('e1'))
    state().commit('Move', move('a', 3))
    await m.ai.runAsAi(async () => {
      await m.bridge.bridge.invoke('project:writeFile', 'art/hero.pixel.json', '{}')
    }, undefined, call('e2'))
    // The user's own write (outside any AI call) is not Claude's.
    await m.bridge.bridge.invoke('project:writeFile', 'notes/mine.md', 'x')
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: ['art/hero.pixel.json', PATH], user: [PATH], actions: { e1: [PATH], e2: ['art/hero.pixel.json'] } })
    // The write reached main with its reply and action (the editor-write log records them).
    expect(invoke).toHaveBeenCalledWith('project:writeFile', 'art/hero.pixel.json', '{}', { reply: 'r1', action: 'e2' })
    expect(invoke).toHaveBeenCalledWith('project:writeFile', 'notes/mine.md', 'x')
  })

  it('stamps survive undo and redo, and steps of another reply are not this one’s', async () => {
    const state = () => m.scene.sceneStore.getState()
    m.turn.beginTurnEdits('thread')
    await m.ai.runAsAi(() => state().commit('Agent: other', move('b', 7)), undefined, call('x9', 'r0'))
    await m.ai.runAsAi(() => state().commit('Agent: mine', move('a', 7)), undefined, call('e3'))
    expect(m.history.stampOrigin(state().past.at(-1)!.stamp)).toEqual(call('e3'))
    state().undo()
    expect(m.history.stampOrigin(state().future.at(-1)!.stamp)).toEqual(call('e3'))
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: [PATH], user: [], actions: { e3: [PATH] } })
  })

  it('does not count a change read from disk as anyone’s', () => {
    m.turn.beginTurnEdits('thread')
    const doc = updateEntity(m.scene.sceneStore.getState().doc!, 'a', { name: 'From disk' })
    m.scene.sceneStore.getState().replaceFromDisk(doc, serializeScene(doc))
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: [], user: [], actions: {} })
  })
})

describe('saving before Claude works', () => {
  it('reports a document that could not be saved instead of saying all is well', async () => {
    const state = m.scene.sceneStore.getState()
    state.commit('Move', move('a', 9))
    // The write fails; the saver records it and resolves as if done.
    vi.mocked(window.bridge.invoke).mockImplementationOnce(async () => ({ ok: false, error: 'The disk is full.' }) as never)
    const report = await m.flush.flushEditorSaves()
    expect(report.ok).toBe(false)
    expect(report.unsaved).toContainEqual({ what: 'the scene', path: PATH, error: 'The disk is full.' })
    expect(m.flush.describeUnsaved(report)).toBe(`Couldn't save the scene ${PATH} (The disk is full.).`)
  })

  it('waits for a drag to end rather than failing', async () => {
    const state = m.scene.sceneStore.getState()
    state.beginGesture()
    let settled = false
    const pending = m.flush.flushEditorSaves().then((r) => { settled = true; return r })
    await new Promise((r) => setTimeout(r, 20))
    expect(settled).toBe(false)
    m.scene.sceneStore.getState().endGesture('Drag')
    // Nothing else is unsaved once the store marks the document saved.
    const now = m.scene.sceneStore.getState()
    now.markSaved(now.doc!, serializeScene(now.doc!))
    const report = await pending
    expect(report.unsaved.some((u) => u.error === 'something is still being dragged')).toBe(false)
  })
})
