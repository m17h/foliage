/**
 * B2: the shared history remembers which steps the AI made, so the AI can be
 * allowed to undo its own steps and refused the user's.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createEmptyScene, serializeScene } from '@shared/scene'
import { addEntity, createEntity, updateEntity } from '@shared/scene-ops'
import { sceneStore } from './scene'
import { runAsAi } from './ai-edits'
import { isAiStamp } from './history-stamp'

const state = () => sceneStore.getState()
const top = () => state().past.at(-1)!
const next = () => state().future.at(-1)!

beforeEach(() => {
  state().unload()
  const doc = addEntity(createEmptyScene('Test'), createEntity('box', { id: 'a' }))
  state().load(doc, 'test.scene.json', serializeScene(doc))
})

describe('B2: who made each step', () => {
  it("marks the AI's steps and keeps the mark through undo and redo", async () => {
    state().commit('Rename', (d) => ({ ...d, name: 'Mine' }))
    expect(isAiStamp(top().stamp)).toBe(false)
    await runAsAi(() => state().commit('Agent: rename', (d) => ({ ...d, name: 'Theirs' })))
    expect(isAiStamp(top().stamp)).toBe(true)
    state().undo()
    expect(isAiStamp(next().stamp)).toBe(true)
    expect(isAiStamp(top().stamp)).toBe(false)
    state().redo()
    expect(isAiStamp(top().stamp)).toBe(true)
  })

  it("the user's drag cut short by an AI edit stays the user's step", async () => {
    state().beginGesture()
    state().updateGesture((d) => updateEntity(d, 'a', { transform: { position: [1, 0, 0] } }))
    await runAsAi(() => state().commit('Agent: rename', (d) => ({ ...d, name: 'Theirs' })))
    state().updateGesture((d) => updateEntity(d, 'a', { transform: { position: [2, 0, 0] } }))
    state().endGesture('Move A')
    const [drag, ai, rest] = state().past
    expect([drag!.label, ai!.label, rest!.label]).toEqual(['Edit', 'Agent: rename', 'Move A'])
    expect([isAiStamp(drag!.stamp), isAiStamp(ai!.stamp), isAiStamp(rest!.stamp)]).toEqual([false, true, false])
  })

  it('a reload from disk is never counted as the AI\'s, even during an AI call', async () => {
    await runAsAi(() => state().replaceFromDisk({ ...state().doc!, name: 'From disk' }, 'text'))
    expect(top().label).toBe('External change')
    expect(isAiStamp(top().stamp)).toBe(false)
  })
})
