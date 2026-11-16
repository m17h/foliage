import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene, type SceneDoc } from '@shared/scene'
import { addEntity, createEntity, findEntity, removeEntities, reparentEntity, updateEntity } from '@shared/scene-ops'
import { defaultLayer } from '@shared/layers2d/format'
import { sceneStore, waitForGestureEnd } from './scene'
import { isAiEdit, runAsAi } from './ai-edits'

const state = () => sceneStore.getState()
const x = (id: string) => findEntity(state().doc!, id)!.transform.position[0]
const moveTo = (id: string, px: number) => (doc: SceneDoc) => updateEntity(doc, id, { transform: { position: [px, 0, 0] } })
const ai = <T>(fn: () => T) => runAsAi(fn)

function sample(): SceneDoc {
  let doc = createEmptyScene('Test')
  for (const id of ['a', 'b', 'c']) doc = addEntity(doc, createEntity('box', { id, name: id.toUpperCase() }))
  return doc
}
beforeEach(() => {
  state().unload()
  const doc = sample()
  state().load(doc, 'test.scene.json', serializeScene(doc))
})
afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as { event?: unknown }).event
})

describe("the AI's edits never cut off the user's drag", () => {
  it('an AI edit that arrives mid-drag lands as its own undo step and the drag carries on', async () => {
    state().beginGesture()
    state().updateGesture(moveTo('a', 1))
    await ai(() => state().commit('AI: rename B', (d) => updateEntity(d, 'b', { name: 'Bee' })))
    // Still dragging: further moves apply on top of the AI's change.
    expect(state().gestureBase).not.toBeNull()
    state().updateGesture(moveTo('a', 2))
    expect(x('a')).toBe(2)
    expect(findEntity(state().doc!, 'b')!.name).toBe('Bee')
    state().endGesture('Move A')
    expect(state().past.map((e) => e.label)).toEqual(['Edit', 'AI: rename B', 'Move A'])
    state().undo()
    expect(x('a')).toBe(1)
    expect(findEntity(state().doc!, 'b')!.name).toBe('Bee')
    state().undo()
    expect(findEntity(state().doc!, 'b')!.name).toBe('B')
    state().undo()
    expect(x('a')).toBe(0)
  })

  it("the user's own edits mid-drag still end the drag as before", () => {
    state().beginGesture()
    state().updateGesture(moveTo('a', 1))
    state().commit('Rename', (d) => updateEntity(d, 'b', { name: 'Bee' }))
    expect(state().gestureBase).toBeNull()
  })

  it('cancelling the drag afterwards keeps the AI edit', async () => {
    state().beginGesture()
    state().updateGesture(moveTo('a', 1))
    await ai(() => state().commit('AI: rename B', (d) => updateEntity(d, 'b', { name: 'Bee' })))
    state().updateGesture(moveTo('a', 3))
    state().cancelGesture()
    expect(x('a')).toBe(1)
    expect(findEntity(state().doc!, 'b')!.name).toBe('Bee')
  })

  it('AI calls wait for the drag to end, in order, and never forever', async () => {
    vi.useFakeTimers()
    const order: string[] = []
    state().beginGesture()
    void waitForGestureEnd().then(() => order.push('first'))
    void waitForGestureEnd().then(() => order.push('second'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(order).toEqual([])
    state().endGesture('Move')
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(['first', 'second'])
    // A drag that never ends holds a call back for a few seconds at most.
    state().beginGesture()
    let done = false
    void waitForGestureEnd().then(() => { done = true })
    await vi.advanceTimersByTimeAsync(4999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(done).toBe(true)
    expect(state().gestureBase).not.toBeNull()
  })

  it('an AI undo never cancels a drag', async () => {
    state().commit('Rename', (d) => updateEntity(d, 'c', { name: 'Sea' }))
    state().beginGesture()
    state().updateGesture(moveTo('a', 1))
    await expect(ai(() => state().undo())).rejects.toThrow(/dragging/)
    expect(state().gestureBase).not.toBeNull()
    expect(x('a')).toBe(1)
  })
})

describe('the AI respects locks', () => {
  const lock = (id: string) => state().commit('Lock', (d) => updateEntity(d, id, { components: { locked: true } as never }))

  it('refuses to change, move, reparent or delete a locked object, and changes nothing', async () => {
    lock('a')
    const doc = state().doc
    const past = state().past
    const attempts: (() => void)[] = [
      () => state().patchEntity('a', { name: 'Ay' }),
      () => state().commit('AI: move', moveTo('a', 5)),
      () => state().moveEntity('a', 'b'),
      () => state().deleteEntities(['a']),
      () => state().commit('AI: put B inside A', (d) => reparentEntity(d, 'b', 'a')),
      () => state().createFromPreset('box', { parent: 'a', name: 'Child' }),
      // A batch touching a locked object is refused whole.
      () => state().commit('AI: batch', (d) => updateEntity(updateEntity(d, 'c', { name: 'Sea' }), 'a', { name: 'Ay' })),
      // Unlocking is the user's call.
      () => state().commit('AI: unlock', (d) => ({ ...d, entities: d.entities.map((e) => (e.id === 'a' ? { ...e, components: {} } : e)) })),
    ]
    for (const attempt of attempts) {
      await expect(ai(attempt)).rejects.toThrow(/"A" \(locked by the user\).*Ask the user to unlock/)
      expect(state().doc).toBe(doc)
      expect(state().past).toBe(past)
    }
  })

  it('allows reading, selecting and editing other things; the user may still edit locked objects', async () => {
    lock('a')
    await ai(() => state().commit('AI: edit C', (d) => updateEntity(d, 'c', { name: 'Sea' })))
    await ai(() => state().select('a'))
    expect(state().selection).toEqual(['a'])
    expect(findEntity(state().doc!, 'c')!.name).toBe('Sea')
    state().patchEntity('a', { name: 'Ay' })
    expect(findEntity(state().doc!, 'a')!.name).toBe('Ay')
  })

  it("a user action made while an AI call is running stays the user's", async () => {
    lock('a')
    await ai(() => {
      ;(globalThis as { event?: unknown }).event = { type: 'click' }
      expect(isAiEdit()).toBe(false)
      state().patchEntity('a', { name: 'Ay' })
    })
    expect(findEntity(state().doc!, 'a')!.name).toBe('Ay')
  })

  it("the AI cannot undo the user's lock", async () => {
    lock('a')
    await expect(ai(() => state().undo())).rejects.toThrow(/locked by the user/)
    expect((findEntity(state().doc!, 'a')!.components as Record<string, unknown>).locked).toBe(true)
    state().undo()
    expect((findEntity(state().doc!, 'a')!.components as Record<string, unknown>).locked).toBeUndefined()
  })

  it('protects objects on a locked 2D layer', async () => {
    let doc: SceneDoc = { ...createEmptyScene('2D'), mode: '2d', layers: [defaultLayer({ id: 'back', name: 'Back', locked: true }), defaultLayer({ id: 'world', name: 'World' })] }
    doc = addEntity(doc, { ...createEntity('box', { id: 'hill', name: 'Hill' }), layer: 'back' })
    doc = addEntity(doc, createEntity('box', { id: 'hero', name: 'Hero' }))
    state().load(doc, 'two.scene.json', serializeScene(doc))
    await expect(ai(() => state().commit('AI: delete hill', (d) => removeEntities(d, ['hill'])))).rejects.toThrow(/layer "Back"/)
    await expect(ai(() => state().commit('AI: move hero back', (d) => ({ ...d, entities: d.entities.map((e) => (e.id === 'hero' ? { ...e, layer: 'back' } : e)) })))).rejects.toThrow(/layer "Back"/)
    await ai(() => state().commit('AI: rename hero', (d) => updateEntity(d, 'hero', { name: 'Heroine' })))
    expect(findEntity(state().doc!, 'hero')!.name).toBe('Heroine')
  })
})
