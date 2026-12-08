/**
 * The world's shared Ctrl+Z (scene edits, terrain and tilemap strokes,
 * sliders) and the steps that remember other things (file changes) keep
 * their order after the scene history is full (200 steps): order comes from
 * stamps, never from history lengths.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene } from '@shared/scene'
import type { sceneStore as SceneStore } from './scene'
import { newEditStamp } from './history-stamp'

const invoke = vi.fn<(...args: unknown[]) => Promise<unknown>>()
let scene: typeof SceneStore
let terrain: typeof import('@/terrain/store')
let fileUndo: typeof import('@/world/file-undo')
let stopFileUndo: () => void

beforeAll(async () => {
  vi.stubGlobal('window', { bridge: { invoke, on: () => () => undefined, send: () => undefined } })
  vi.stubGlobal('fetch', async () => ({ ok: false }))
  scene = (await import('./scene')).sceneStore
  terrain = await import('@/terrain/store')
  fileUndo = await import('@/world/file-undo')
  stopFileUndo = fileUndo.startFileUndo()
})
afterAll(() => {
  stopFileUndo()
  vi.unstubAllGlobals()
})
beforeEach(() => {
  invoke.mockReset().mockResolvedValue({ ok: true, value: null })
  scene.getState().unload()
  const doc = createEmptyScene('World')
  scene.getState().load(doc, 'world.scene.json', serializeScene(doc))
  terrain.terrainStore.setState({ past: [], future: [] })
})

const fill = (n: number) => {
  for (let i = 0; i < n; i++) scene.getState().commit(`Edit ${i}`, (d) => ({ ...d, name: `n${i}` }))
}

describe('world undo order with a full scene history', () => {
  it('undoes and redoes scene edits and tile strokes in the order they were made', () => {
    fill(205)
    expect(scene.getState().past).toHaveLength(200)
    const strokes: string[] = []
    terrain.pushWorldStep('map.tilemap.json', 'Tile stroke', { undo: () => strokes.push('undo'), redo: () => strokes.push('redo') })
    scene.getState().commit('Later scene edit', (d) => ({ ...d, name: 'later' }))
    expect(scene.getState().past).toHaveLength(200)

    let target = terrain.worldUndoTarget()
    expect(target.undoLabel).toBe('Later scene edit')
    target.undo()
    expect(scene.getState().doc?.name).toBe('n204')
    expect(strokes).toEqual([])
    target = terrain.worldUndoTarget()
    expect(target.undoLabel).toBe('Tile stroke')
    target.undo()
    expect(strokes).toEqual(['undo'])
    expect(terrain.worldUndoTarget().undoLabel).toBe('Edit 204')
    // Redo: the step undone last comes back first.
    target = terrain.worldUndoTarget()
    expect(target.redoLabel).toBe('Tile stroke')
    target.redo()
    expect(strokes).toEqual(['undo', 'redo'])
    target = terrain.worldUndoTarget()
    expect(target.redoLabel).toBe('Later scene edit')
    target.redo()
    expect(scene.getState().doc?.name).toBe('later')
  })

  it('orders a slider-like history by stamps too', () => {
    fill(201)
    // A slider step made now, then a scene edit after it: the scene edit is undone first.
    const slider = { label: 'Slider', stamp: newEditStamp() }
    terrain.registerWorldHistory({ lastUndo: () => slider, nextRedo: () => null, undo: () => undefined, redo: () => undefined })
    expect(terrain.worldUndoTarget().undoLabel).toBe('Slider')
    scene.getState().commit('After the slider', (d) => ({ ...d, name: 'after' }))
    expect(terrain.worldUndoTarget().undoLabel).toBe('After the slider')
    terrain.registerWorldHistory(null)
  })

  it('takes the newest step of several other histories (sliders, UI documents)', () => {
    fill(3)
    const calls: string[] = []
    const make = (name: string, stamp: number) => ({ lastUndo: () => ({ label: name, stamp }), nextRedo: () => null, undo: () => calls.push(name), redo: () => undefined })
    const older = newEditStamp()
    const newer = newEditStamp()
    terrain.registerWorldHistory(make('Slider', newer))
    terrain.addWorldHistory('ui-docs', make('Place HUD', older))
    expect(terrain.worldUndoTarget().undoLabel).toBe('Slider')
    terrain.worldUndoTarget().undo()
    expect(calls).toEqual(['Slider'])
    terrain.registerWorldHistory(null)
    expect(terrain.worldUndoTarget().undoLabel).toBe('Place HUD')
    terrain.addWorldHistory('ui-docs', null)
    expect(terrain.worldUndoTarget().undoLabel).toBe('Edit 2')
  })
})

describe('steps that also changed a file, with a full scene history', () => {
  it('writes the file back when its own step is undone or redone, not another one', async () => {
    fill(205)
    fileUndo.commitWithFile('Apply to the original', (d) => ({ ...d, name: 'applied' }), { path: 'objects/tree.object.json', before: 'old', after: 'new' })
    scene.getState().commit('Later scene edit', (d) => ({ ...d, name: 'later' }))
    const writes = () => invoke.mock.calls.filter(([channel]) => channel === 'project:writeFile').map(([, path, text]) => `${path}=${text}`)
    scene.getState().undo()
    expect(writes()).toEqual([])
    scene.getState().undo()
    expect(writes()).toEqual(['objects/tree.object.json=old'])
    scene.getState().redo()
    expect(writes()).toEqual(['objects/tree.object.json=old', 'objects/tree.object.json=new'])
    scene.getState().redo()
    expect(writes()).toHaveLength(2)
  })
})
