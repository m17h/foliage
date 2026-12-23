import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene, type Entity, type SceneDoc } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import type { SlidersDoc } from '@shared/sliders/format'

type Modules = {
  hand: typeof import('./hand-edits')
  ai: typeof import('./ai-edits')
  scene: typeof import('./scene')
  history: typeof import('./history-stamp')
  sliders: typeof import('@/sliders/store')
  terrain: typeof import('@/terrain/store')
  pause: typeof import('@/play/edit/store')
}
let m: Modules

beforeAll(async () => {
  // `lib/bridge` reads window.bridge at import time.
  vi.stubGlobal('window', { bridge: { invoke: vi.fn(async () => ({ ok: true, value: null })), on: vi.fn(() => () => undefined), send: vi.fn() } })
  m = {
    hand: await import('./hand-edits'),
    ai: await import('./ai-edits'),
    scene: await import('./scene'),
    history: await import('./history-stamp'),
    sliders: await import('@/sliders/store'),
    terrain: await import('@/terrain/store'),
    pause: await import('@/play/edit/store'),
  }
  const stop = m.hand.startHandEdits()
  return () => stop()
})

const PATH = 'scenes/main.scene.json'
const state = () => m.scene.sceneStore.getState()
const change = (id: string, f: (e: Entity) => Entity) => (doc: SceneDoc): SceneDoc => ({ ...doc, entities: doc.entities.map((e) => (e.id === id ? f(e) : e)) })
const moveTo = (id: string, position: [number, number, number]) => change(id, (e) => ({ ...e, transform: { ...e.transform, position } }))
const speed = (id: string, value: number) => change(id, (e) => ({ ...e, components: { ...e.components, behaviors: { Enemy: { speed: value } } } }))
const asClaude = (fn: () => void, action = 'e1') => m.ai.runAsAi(fn, undefined, { reply: 'r1', action })
/** A message sent in the conversation: what it tells Claude. */
const send = (thread = 'thread') => m.hand.takeHandEdits(thread).lines

beforeEach(() => {
  m.hand.forgetHandEdits()
  m.sliders.slidersStore.setState({ past: [], future: [] })
  m.terrain.terrainStore.setState({ past: [], future: [] })
  state().unload()
  let doc = createEmptyScene('Test')
  for (const [id, name] of [['e1', 'Enemy'], ['w1', 'Well']]) doc = addEntity(doc, createEntity('box', { id, name }))
  doc = speed('e1', 3)(doc)
  state().load(doc, PATH, serializeScene(doc))
})

describe('what the user changed by hand since the last message', () => {
  it('lists a move and a tuned behavior parameter, rounded, one line per object', () => {
    expect(send()).toEqual([]) // the conversation's first message: nothing to tell
    state().commit('Move', moveTo('e1', [3.14159, 0, -2.5]))
    state().commit('Set speed', speed('e1', 5))
    state().commit('Rename', change('w1', (e) => ({ ...e, name: 'Old Well', components: { ...e.components, locked: true } })))
    expect(send()).toEqual([
      'Enemy (e1): moved to [3.14, 0, -2.5]; Enemy.speed 3 → 5',
      'Old Well (w1): renamed "Well" → "Old Well"; locked',
    ])
    // Told once: the next message starts from here.
    expect(send()).toEqual([])
  })

  it('leaves out Claude’s own changes, also when it changes an object the user tuned', async () => {
    send()
    await asClaude(() => state().commit('Agent: move', moveTo('w1', [9, 9, 9])))
    await asClaude(() => state().commit('Agent: add', (doc) => addEntity(doc, createEntity('box', { id: 'c1', name: 'Crate' }))))
    state().commit('Set speed', speed('e1', 5))
    await asClaude(() => state().commit('Agent: move enemy', moveTo('e1', [1, 0, 0])))
    // Claude undoing its own step is its change too.
    await asClaude(() => state().undo())
    expect(send()).toEqual(['Enemy (e1): Enemy.speed 3 → 5'])
  })

  it('counts the user undoing Claude’s step as theirs, and a value set back as no change', async () => {
    send()
    await asClaude(() => state().commit('Agent: add', (doc) => addEntity(doc, createEntity('box', { id: 'c1', name: 'Crate' }))))
    send() // Claude's reply ends; the user's next message
    state().undo()
    state().commit('Set speed', speed('e1', 8))
    state().commit('Set speed', speed('e1', 3))
    expect(send()).toEqual(['Crate (c1): deleted'])
  })

  it('omits the section when nothing changed, and when only Claude or the disk changed things', async () => {
    send()
    expect(send()).toEqual([])
    await asClaude(() => state().commit('Agent: move', moveTo('w1', [2, 0, 0])))
    const disk = moveTo('w1', [4, 0, 0])(state().doc!)
    state().replaceFromDisk(disk, serializeScene(disk))
    expect(send()).toEqual([])
  })

  it('survives "Undo Claude’s changes": what it put back is not told, the user’s edit still is', async () => {
    send()
    await asClaude(() => state().commit('Agent: add', (doc) => addEntity(doc, createEntity('box', { id: 'c1', name: 'Crate' }))))
    send()
    state().commit('Move crate', moveTo('c1', [5, 0, 0]))
    state().commit('Move well', moveTo('w1', [1, 2, 3]))
    // The reply is undone: the scene comes back from disk without the crate.
    const restored = state().doc!
    const withoutCrate = { ...restored, entities: restored.entities.filter((e) => e.id !== 'c1') }
    state().replaceFromDisk(withoutCrate, serializeScene(withoutCrate))
    expect(send()).toEqual(['Well (w1): moved to [1, 2, 3]'])

    // A restore that also put the user's edit back leaves nothing to tell.
    state().commit('Move well', moveTo('w1', [7, 7, 7]))
    const back = moveTo('w1', [1, 2, 3])(state().doc!)
    state().replaceFromDisk(back, serializeScene(back))
    expect(send()).toEqual([])
  })

  it('caps the summary and says how many more there were', () => {
    send()
    state().commit('Add many', (doc) => {
      for (let i = 0; i < 40; i++) doc = addEntity(doc, createEntity('box', { id: `n${i}`, name: `Tree ${i}` }))
      return doc
    })
    const lines = send()
    expect(lines).toHaveLength(m.hand.MAX_LINES)
    expect(lines[0]).toBe('Tree 0 (n0): added')
    expect(lines.at(-1)).toBe('… and 16 more changes')
    expect(lines.every((l) => l.length <= m.hand.MAX_LINE)).toBe(true)
  })

  it('a message that was not sent gives its changes back to the next one', () => {
    send()
    state().commit('Move', moveTo('w1', [1, 0, 0]))
    const taken = m.hand.takeHandEdits('thread')
    expect(taken.lines).toEqual(['Well (w1): moved to [1, 0, 0]'])
    state().commit('Set speed', speed('e1', 4))
    taken.giveBack()
    expect(send()).toEqual(['Well (w1): moved to [1, 0, 0]', 'Enemy (e1): Enemy.speed 3 → 4'])
  })

  it('keeps conversations apart: each is told what changed since its own last message', () => {
    send('a')
    state().commit('Move', moveTo('w1', [1, 0, 0]))
    send('b') // b's first message: nothing
    state().commit('Set speed', speed('e1', 6))
    expect(send('a')).toEqual(['Well (w1): moved to [1, 0, 0]', 'Enemy (e1): Enemy.speed 3 → 6'])
    expect(send('b')).toEqual(['Enemy (e1): Enemy.speed 3 → 6'])
  })

  it('tells slider values and other documents coarsely, never Claude’s steps', () => {
    send()
    const slider = (value: number) => ({ id: 'jump', label: 'Jump height', kind: 'number', value, targets: [] })
    const doc = (value: number) => ({ format: 'foliage-sliders', version: 1, sliders: [slider(value)] }) as unknown as SlidersDoc
    const step = (label: string, a: number, b: number, byAi = false) => ({ label, before: doc(a), after: doc(b), putBackForward: [], putBackBackward: [], stamp: m.history.newEditStamp(byAi) })
    m.sliders.slidersStore.setState({ past: [step('Move Jump height', 4, 5), step('Move Jump height', 5, 6), step('Agent: set', 6, 7, true)] })
    const terrainStep = (label: string, byAi = false) => ({ path: 'terrain/main.terrain.json', label, patch: null, stamp: m.history.newEditStamp(byAi) })
    m.terrain.terrainStore.setState({ past: [terrainStep('Sculpt'), terrainStep('Sculpt'), terrainStep('Paint grass'), terrainStep('Agent: raise', true)] as never })
    expect(send()).toEqual(['Slider "Jump height" (sliders.json): 4 → 6', 'terrain/main.terrain.json: Sculpt ×2, Paint grass'])
    expect(send()).toEqual([])
  })

  it('says which edits were made in the paused game (BUILD-PLAN 4g)', () => {
    send()
    m.pause.pauseEditStore.setState({ editing: true })
    try {
      state().commit('Move', moveTo('e1', [2, 0, 1]))
    } finally {
      m.pause.pauseEditStore.setState({ editing: false })
    }
    state().commit('Move', moveTo('w1', [1, 1, 1]))
    expect(send()).toEqual(['Enemy (e1) (in the paused game): moved to [2, 0, 1]', 'Well (w1): moved to [1, 1, 1]'])
    // Given back (the message was not sent): still told as made in the paused game.
    m.pause.pauseEditStore.setState({ editing: true })
    state().commit('Move', moveTo('e1', [5, 0, 1]))
    m.pause.pauseEditStore.setState({ editing: false })
    m.hand.takeHandEdits('thread').giveBack()
    expect(send()).toEqual(['Enemy (e1) (in the paused game): moved to [5, 0, 1]'])
  })

  it('tells Claude a behavior ignored a hand move (the engine restarted it), so it can add edited()', async () => {
    const snaps = await import('@/play/edit/snap-backs')
    send()
    await new Promise((resolve) => setTimeout(resolve, 3))
    state().commit('Move', moveTo('e1', [2, 0, 1]))
    snaps.noteSnapBack({ type: 'snapped-back', entityId: 'e1', entityName: 'Enemy', behavior: 'Drifter', source: 'behaviors/Drifter.ts', restarted: true })
    await new Promise((resolve) => setTimeout(resolve, 3))
    const lines = send()
    expect(lines[0]).toBe('Enemy (e1): moved to [2, 0, 1]')
    expect(lines[1]).toMatch(/^Drifter \(behaviors\/Drifter\.ts\) ignored a hand move of "Enemy" \(e1\).*it was restarted; add edited\(\) to it/)
    // The person saw a quiet note while the game ran on.
    expect(m.pause.pauseEditStore.getState().runNote?.text).toBe('“Enemy” went back to its old place · restarted its Drifter where you put it')
    // Told once (the next message's window opens later).
    await new Promise((resolve) => setTimeout(resolve, 3))
    expect(send()).toEqual([])
    // Moved by an AI call or a rewritten file: nobody says the person moved it.
    snaps.noteMovers(['e1'], false)
    snaps.noteSnapBack({ type: 'snapped-back', entityId: 'e1', entityName: 'Enemy', behavior: 'Drifter', restarted: true })
    expect(send()).toEqual([])
    snaps.forgetSnapBacks()
  })
})
