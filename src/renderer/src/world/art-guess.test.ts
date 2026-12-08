import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'

type Modules = {
  guess: typeof import('./art-guess')
  choices: typeof import('./art-choices')
  scene: typeof import('@/store/scene')
  project: typeof import('@/store/project')
}
let m: Modules
const writes: { path: string; text: string }[] = []

beforeAll(async () => {
  // `lib/bridge` reads window.bridge at import time.
  vi.stubGlobal('window', {
    bridge: {
      invoke: vi.fn(async (channel: string, ...args: unknown[]) => {
        if (channel === 'project:writeFile') writes.push({ path: args[0] as string, text: args[1] as string })
        if (channel === 'project:readDataFile') return writes.at(-1)?.text ?? null
        return { ok: true, value: null }
      }),
      on: vi.fn(() => () => undefined),
      send: vi.fn(),
    },
  })
  m = {
    guess: await import('./art-guess'),
    choices: await import('./art-choices'),
    scene: await import('@/store/scene'),
    project: await import('@/store/project'),
  }
})

beforeEach(() => {
  writes.length = 0
  m.choices.resetArtChoices()
  m.project.projectStore.setState({ project: { path: '/p', name: 'P', manifest: {} as never } } as never)
  const ledge = createEntity('empty', { id: 'ledge', name: 'Ledge', components: { sprite: { image: 'art/ledge.png' } as never, collider: { shape: 'auto' } as never } })
  const cloud = createEntity('empty', { id: 'cloud', name: 'Cloud', components: { sprite: { image: 'art/cloud.png' } as never } })
  const doc = addEntity(addEntity({ ...createEmptyScene('Main'), mode: '2d' }, ledge), cloud)
  m.scene.sceneStore.getState().unload()
  m.scene.sceneStore.getState().load(doc, 'scenes/main.scene.json', serializeScene(doc))
})

const items = (solid: boolean) => [{ id: 'ledge', name: 'Ledge', file: 'art/ledge.png', kind: 'sprite' as const, guess: { solid, reason: 'solid-looking' as const } }]

describe('the guess after a drop, one click to change', () => {
  it('says what was decided and offers the other way, for one or several objects', () => {
    expect(m.guess.artGuessText([{ name: 'Ledge', solid: true }])).toEqual({ text: 'Ledge is solid', action: 'Make it scenery' })
    expect(m.guess.artGuessText([{ name: 'Cloud', solid: false }])).toEqual({ text: 'Cloud is scenery', action: 'Make it solid' })
    expect(m.guess.artGuessText([{ name: 'A', solid: true }, { name: 'B', solid: true }])).toEqual({ text: 'A and 1 more are solid', action: 'Make them scenery' })
    expect(m.guess.artGuessText([{ name: 'A', solid: true }, { name: 'B', solid: false }]).action).toBe('Make all scenery')
  })

  it('changing it is one undo step, is remembered for the file, and the note shows the new state', async () => {
    m.guess.noteArtGuess(items(true))
    const before = m.scene.sceneStore.getState().past.length
    m.guess.flipArtGuess()
    const state = m.scene.sceneStore.getState()
    expect(state.past.length).toBe(before + 1)
    expect(state.doc!.entities.find((e) => e.id === 'ledge')!.components.collider).toBeUndefined()
    expect(m.guess.artGuessStore.getState().note!.items[0]).toMatchObject({ solid: false, reason: 'remembered' })
    await vi.waitFor(() => expect(writes.length).toBe(1))
    expect(writes[0]!.path).toBe('.foliage/art.json')
    expect(JSON.parse(writes[0]!.text)).toEqual({ format: 'foliage.art', version: 1, solid: { 'art/ledge.png': false } })
    expect(m.choices.rememberedSolid('art/ledge.png')).toBe(false)
    // And back: solid again, with a collider matching the image.
    m.guess.flipArtGuess()
    expect(m.scene.sceneStore.getState().doc!.entities.find((e) => e.id === 'ledge')!.components.collider).toMatchObject({ shape: 'auto' })
    await vi.waitFor(() => expect(m.choices.rememberedSolid('art/ledge.png')).toBe(true))
  })

  it('reads remembered choices once per project; broken files remember nothing', async () => {
    expect(m.choices.parseArtChoices('{"format":"foliage.art","version":1,"solid":{"a.png":true}}').get('a.png')).toBe(true)
    expect(m.choices.parseArtChoices('not json').size).toBe(0)
    expect(m.choices.parseArtChoices(null).size).toBe(0)
    writes.push({ path: '.foliage/art.json', text: m.choices.serializeArtChoices(new Map([['art/cloud.png', true]])) })
    expect(m.choices.rememberedSolid('art/cloud.png')).toBeUndefined()
    await m.choices.loadArtChoices()
    expect(m.choices.rememberedSolid('art/cloud.png')).toBe(true)
  })

  it('a note whose objects are gone changes nothing', () => {
    m.guess.noteArtGuess([{ id: 'gone', name: 'Gone', file: 'x.png', kind: 'sprite', guess: { solid: true, reason: 'model' } }])
    const before = m.scene.sceneStore.getState().past.length
    m.guess.flipArtGuess()
    expect(m.scene.sceneStore.getState().past.length).toBe(before)
    expect(m.guess.artGuessStore.getState().note).toBeNull()
  })
})
