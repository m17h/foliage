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
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: [PATH], user: [], others: [], actions: { e1: [PATH] } })

    m.turn.beginTurnEdits('thread')
    state().commit('Move', move('a', 2))
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: [], user: [PATH], others: [], actions: {} })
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
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: ['art/hero.pixel.json', PATH], user: [PATH], others: [], actions: { e1: [PATH], e2: ['art/hero.pixel.json'] } })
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
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: [PATH], user: [], others: [PATH], actions: { e3: [PATH] } })
  })

  // Q4 (2026-11-17 quality review): a reusable object file appearing during the reply rebuilds every
  // scene history entry (world/library.ts rebaseStore). The user's hand edits from before the reply
  // looked new, the scene became "changed by both" and the undo left it, platform and all.
  it('a history rebuilt during the reply is not new edits: the user’s earlier hand edits stay before it', async () => {
    const state = () => m.scene.sceneStore.getState()
    state().commit('Move "a" by hand', move('a', 4))
    m.turn.beginTurnEdits('thread')
    await m.ai.runAsAi(() => state().commit('Agent: add platform', move('b', 6)), undefined, call('e1'))
    // What rebaseStore does: the same steps, new entry objects.
    m.scene.sceneStore.setState((s) => ({ past: s.past.map((entry) => ({ ...entry })), future: s.future.map((entry) => ({ ...entry })) }))
    await m.ai.runAsAi(() => state().commit('Agent: add checkpoint', move('b', 8)), undefined, call('e2'))
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: [PATH], user: [], others: [], actions: { e1: [PATH], e2: [PATH] } })
    // An undo or redo is still a new step (its stamp is renewed); undoing Claude's step keeps its stamp's origin.
    m.turn.beginTurnEdits('thread')
    state().undo()
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: [PATH], user: [], others: [], actions: { e2: [PATH] } })
  })

  it('files saved later for a document (tile map chunks, exported images) belong to whoever changed it', async () => {
    const saves = await import('./document-saves')
    const state = () => m.scene.sceneStore.getState()
    m.turn.beginTurnEdits('thread')
    await m.ai.runAsAi(() => state().commit('Agent: move', move('b', 5)), undefined, call('e1'))
    // Saved after the call, outside it (no stamp): files of a document Claude changed are Claude's.
    saves.noteDocumentSave(PATH, 'scenes/main.preview.png')
    // Files of documents this reply did not change are no one's here; neither is a file of no data folder.
    saves.noteDataFileSave('tilemaps/level1.tilemap/1-0.chunk')
    saves.noteDocumentSave('art/hero.pixel.json', 'art/hero.png')
    saves.noteDataFileSave('notes/not-a-data-folder.txt')
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: [PATH, 'scenes/main.preview.png'].sort(), user: [], others: [], actions: { e1: [PATH, 'scenes/main.preview.png'].sort() } })

    // The user's document: its later files are the user's too.
    m.turn.beginTurnEdits('thread')
    state().commit('Move', move('a', 1))
    saves.noteDocumentSave(PATH, 'scenes/main.preview.png')
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: [], user: [PATH, 'scenes/main.preview.png'].sort(), others: [], actions: {} })
  })

  it('follows replies of two conversations at once, each with its own changes and the other’s', async () => {
    const state = () => m.scene.sceneStore.getState()
    m.turn.beginTurnEdits('one')
    await m.ai.runAsAi(() => state().commit('Agent: one', move('a', 5)), undefined, call('e1', 'r1'))
    m.turn.beginTurnEdits('two')
    expect(m.turn.finishTurnEdits('one', 'r1')).toEqual({ ai: [PATH], user: [], others: [], actions: { e1: [PATH] } })
    m.turn.beginTurnEdits('one')
    await m.ai.runAsAi(() => state().commit('Agent: two', move('b', 5)), undefined, call('e2', 'r2'))
    expect(m.turn.finishTurnEdits('two', 'r2')).toEqual({ ai: [PATH], user: [], others: [], actions: { e2: [PATH] } })
    state().commit('Move', move('a', 2))
    expect(m.turn.finishTurnEdits('one', 'r3')).toEqual({ ai: [], user: [PATH], others: [PATH], actions: {} })
    expect(m.turn.finishTurnEdits('one', 'r3')).toBeNull()
  })

  it('does not count a change read from disk as anyone’s', () => {
    m.turn.beginTurnEdits('thread')
    const doc = updateEntity(m.scene.sceneStore.getState().doc!, 'a', { name: 'From disk' })
    m.scene.sceneStore.getState().replaceFromDisk(doc, serializeScene(doc))
    expect(m.turn.finishTurnEdits('thread', 'r1')).toEqual({ ai: [], user: [], others: [], actions: {} })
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
