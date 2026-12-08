import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, parseScene, serializeScene, type Entity, type SceneDoc } from '@shared/scene'
import type { BehaviorInfo } from '@shared/behavior'
import { EMPTY_SLIDERS, parseSliders } from '@shared/sliders/format'
import { FILTER_EXAMPLES, parseFilter } from '@shared/filters/format'

type Modules = {
  scene: typeof import('@/store/scene')
  play: typeof import('@/store/play')
  store: typeof import('./store')
  handlers: typeof import('./handlers')
  actions: typeof import('./actions')
  filters: typeof import('@/filters/store')
}
let m: Modules

const pressed: string[] = []
let gameRunning = false

beforeAll(async () => {
  // `lib/bridge` reads window.bridge at import time.
  vi.stubGlobal('window', { bridge: { invoke: vi.fn(async () => ({ ok: true, value: null })), on: vi.fn(() => () => undefined), send: vi.fn() } })
  vi.doMock('@/play/controller', () => ({
    pressSliderButton: (id: string) => {
      if (!gameRunning) return false
      pressed.push(id)
      return true
    },
    logEngine: () => undefined,
  }))
  m = {
    scene: await import('@/store/scene'),
    play: await import('@/store/play'),
    store: await import('./store'),
    handlers: await import('./handlers'),
    actions: await import('./actions'),
    filters: await import('@/filters/store'),
  }
})

const MAIN = 'scenes/main.scene.json'
const LEVEL2 = 'scenes/level2.scene.json'

function entity(id: string, name: string, components: Entity['components']): Entity {
  return { id, name, parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components }
}

function sceneWith(hero: string, runSpeed?: number): SceneDoc {
  return {
    ...createEmptyScene('Test'),
    entities: [entity(hero, 'Hero', { tags: ['player'], behaviors: { Platformer: runSpeed === undefined ? {} : { runSpeed } }, body: { kind: 'dynamic' } } as unknown as Entity['components'])],
  }
}

const BEHAVIORS: BehaviorInfo[] = [
  { name: 'Platformer', params: { runSpeed: { type: 'number', default: 6.5, min: 0.5, max: 25, label: 'Run speed', unit: 'm/s' }, jumpHeight: { type: 'number', default: 3 } } },
  { name: 'TopDown', params: { walkSpeed: { type: 'number', default: 0, min: 0, max: 50, zero: 'Automatic', label: 'Walk speed' } } },
] as unknown as BehaviorInfo[]

let files: Map<string, string>
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await flush()
  await m.store.otherScenesSettled()
  for (let i = 0; i < 3; i++) await flush()
}

let disconnect: { disconnect(): void; fileChanged(path: string): void; flush(): Promise<void> } | null = null
let filtersOff: (() => void) | null = null

beforeEach(async () => {
  disconnect?.disconnect()
  filtersOff?.()
  pressed.length = 0
  gameRunning = false
  files = new Map([[LEVEL2, serializeScene(sceneWith('hero2', 5))]])
  const io = {
    read: async (path: string) => files.get(path) ?? null,
    write: async (path: string, text: string) => {
      files.set(path, text)
      return { ok: true as const }
    },
    listScenes: async () => [MAIN, LEVEL2],
  }
  m.play.playStore.setState({ behaviors: BEHAVIORS, behaviorsLoaded: true, status: 'stopped' })
  m.scene.sceneStore.getState().unload()
  const doc = sceneWith('hero', 6)
  m.scene.sceneStore.getState().load(doc, MAIN, serializeScene(doc))
  disconnect = m.store.connectSliders(io)
  filtersOff = m.filters.connectFilters({
    list: async () => [],
    read: async (path) => files.get(path) ?? null,
    write: async (path, text) => {
      files.set(path, text)
      return { ok: true }
    },
    remove: async (path) => {
      files.delete(path)
      return { ok: true }
    },
    report: () => undefined,
  })
  await settle()
  expect(m.store.slidersStore.getState().loading).toBe(false)
})

const edit = (params: Parameters<(typeof m.handlers.slidersHandlers)['sliders.edit']>[0]) => m.handlers.slidersHandlers['sliders.edit'](params)
const openDoc = () => m.scene.sceneStore.getState().doc!
const runSpeedIn = (doc: SceneDoc, id: string) => (doc.entities.find((e) => e.id === id)!.components.behaviors as Record<string, Record<string, unknown>>).Platformer!.runSpeed
const fileScene = (path: string) => {
  const parsed = parseScene(files.get(path)!)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}

describe('every-scene targets', () => {
  it("the AI's game-wide targets apply in every scene: the open one now, other scene files patched, one base per scene", async () => {
    const r = await edit({ make: [{ id: 'run', label: 'Run speed', min: 2, max: 14, step: 0.5, kind: 'number', targets: [{ on: 'tag:player', field: 'behaviors.Platformer.runSpeed', map: 'set' }] }] })
    const slider = m.store.findSlider('run')!
    expect(slider.targets[0]!.scene).toBe('*')
    expect(slider.value).toBe(6)
    expect(r.summary).toContain('[every scene]')
    expect(r.summary).toContain('Check each new control works')
    await edit({ values: { run: 10 } })
    await settle()
    expect(runSpeedIn(openDoc(), 'hero')).toBe(10)
    expect(runSpeedIn(fileScene(LEVEL2), 'hero2')).toBe(10)
    const base = m.store.findSlider('run')!.targets[0]!.base as Record<string, unknown>
    expect(base[`${MAIN}#hero`]).toBe(6)
    expect(base[`${LEVEL2}#hero2`]).toBe(5)
  })

  it('removing with put back restores other scenes too', async () => {
    await edit({ make: [{ id: 'run', label: 'Run speed', min: 2, max: 14, kind: 'number', targets: [{ on: 'tag:player', field: 'behaviors.Platformer.runSpeed', map: 'set' }] }] })
    await edit({ values: { run: 12 } })
    await settle()
    expect(runSpeedIn(fileScene(LEVEL2), 'hero2')).toBe(12)
    m.actions.removeSlider('run', true)
    await settle()
    expect(runSpeedIn(openDoc(), 'hero')).toBe(6)
    expect(runSpeedIn(fileScene(LEVEL2), 'hero2')).toBe(5)
  })

  it('a target pinned to one object, or one the AI gives a scene, stays in that scene', async () => {
    await edit({ make: [{ id: 'one', label: 'Hero speed', min: 0, max: 20, kind: 'number', targets: [{ on: 'object:hero', field: 'behaviors.Platformer.runSpeed', map: 'set' }, { on: 'tag:player', field: 'enabled', map: 'set', scene: MAIN }] }] })
    const targets = m.store.findSlider('one')!.targets
    expect(targets.map((t) => t.scene)).toEqual([MAIN, MAIN])
  })

  it('existing sliders.json files with pinned targets keep working unchanged when replaced by the AI', async () => {
    await edit({ make: [{ id: 'run', label: 'Run speed', min: 2, max: 14, kind: 'number', targets: [{ on: 'tag:player', field: 'behaviors.Platformer.runSpeed', map: 'set', scene: MAIN }] }] })
    await edit({ make: [{ id: 'run', label: 'Faster', min: 2, max: 20, kind: 'number', targets: [{ on: 'tag:player', field: 'behaviors.Platformer.runSpeed', map: 'set' }] }] })
    expect(m.store.findSlider('run')!.targets[0]!.scene).toBe(MAIN)
  })
})

describe('the AI tool', () => {
  it('answers a wrong parameter with the real ones, their labels and what 0 means', async () => {
    await expect(edit({ make: [{ id: 'x', label: 'X', kind: 'number', targets: [{ on: 'tag:player', field: 'behaviors.Platformer.speed', map: 'set' }] }] })).rejects.toThrow(/Its parameters: runSpeed \(Run speed, number 0.5–25 m\/s, default 6.5\); jumpHeight/)
  })

  it('a speed whose 0 means Automatic starts at a real value', async () => {
    const doc = { ...openDoc(), entities: [...openDoc().entities, entity('walker', 'Walker', { behaviors: { TopDown: {} } })] }
    m.scene.sceneStore.getState().load(doc, MAIN, serializeScene(doc))
    const r = await edit({ make: [{ id: 'walk', label: 'Walk speed', min: 1, max: 9, step: 0.5, kind: 'number', targets: [{ on: 'behavior:TopDown', field: 'walkSpeed', map: 'set' }] }] })
    expect(m.store.findSlider('walk')!.value).toBe(5)
    expect(r.summary).toContain('was 0 (Automatic)')
  })

  it('warns about transforms on objects physics moves', async () => {
    const r = await edit({ make: [{ id: 'lift', label: 'Lift', min: 0, max: 5, kind: 'number', targets: [{ on: 'object:hero', field: 'transform.position.y', map: 'set' }] }] })
    expect(r.summary).toMatch(/dynamic body; in Play its physics moves it/)
  })

  it('a toggle + strength: false turns it off (targets get the off value), a number turns it back on', async () => {
    await edit({ make: [{ id: 'bloom', label: 'Bloom', min: 0, max: 1, step: 0.01, kind: 'number', value: 0.6, toggle: { on: true, offValue: 0 }, targets: [{ on: 'environment', field: 'look.bloom', map: 'set' }] }] })
    expect(openDoc().environment.look?.bloom).toBe(0.6)
    await edit({ values: { bloom: false } })
    expect(m.store.findSlider('bloom')!.toggle?.on).toBe(false)
    expect(openDoc().environment.look?.bloom).toBe(0)
    await edit({ values: { bloom: 0.8 } })
    expect(m.store.findSlider('bloom')!.toggle?.on).toBe(true)
    expect(openDoc().environment.look?.bloom).toBe(0.8)
  })

  it('a switch, color or choice made for a setting starts at what it is now', async () => {
    await edit({ make: [{ id: 'bg', label: 'Background', kind: 'color', targets: [{ on: 'environment', field: 'background', map: 'set' }] }] })
    expect(m.store.findSlider('bg')!.value).toBe(openDoc().environment.background)
  })

  it('buttons: no targets, pressed only in a running game', async () => {
    await expect(edit({ make: [{ id: 'b', label: 'B', kind: 'button', targets: [{ on: 'environment', field: 'look.bloom', map: 'set' }] }] })).rejects.toThrow(/buttons drive nothing/)
    await edit({ make: [{ id: 'respawn', label: 'Respawn player', kind: 'button', targets: [] }] })
    expect(parseSliders(JSON.stringify(m.store.slidersStore.getState().doc)).ok).toBe(true)
    await expect(edit({ press: ['respawn'] })).rejects.toThrow(/play_game/)
    gameRunning = true
    const r = await edit({ press: ['respawn'] })
    expect(pressed).toEqual(['respawn'])
    expect(r.summary).toContain('Pressed respawn')
    await expect(edit({ values: { respawn: true } })).rejects.toThrow(/is a button/)
  })

  it('writes a screen filter (checked first) and a slider drives its uniform', async () => {
    await expect(edit({ filters: [{ id: 'bad', label: 'Bad', fragment: 'void main() {}', enabled: true, order: 0, uniforms: {} }] })).rejects.toThrow(/vec4 effect\(vec2 uv\)/)
    expect(files.has('filters/bad.filter.json')).toBe(false)
    await edit({ filters: [{ id: 'crt', ...FILTER_EXAMPLES.crt! }], make: [{ id: 'crt-amount', label: 'CRT', min: 0, max: 1, step: 0.01, kind: 'number', targets: [{ on: 'filter:crt', field: 'amount', map: 'set' }] }] })
    expect(parseFilter(files.get('filters/crt.filter.json')!).ok).toBe(true)
    expect(m.store.findSlider('crt-amount')!.value).toBe(0.7)
    await edit({ values: { 'crt-amount': 0.2 } })
    expect(m.filters.filterDoc('crt')!.uniforms.amount!.value).toBe(0.2)
    await expect(edit({ make: [{ id: 'nope', label: 'Nope', kind: 'number', targets: [{ on: 'filter:crt', field: 'wobble', map: 'set' }] }] })).rejects.toThrow(/Fields: enabled, uniforms.amount, uniforms.curve/)
    const list = await edit({})
    expect(list.summary).toContain('Screen filters (1, drawn in this order)')
  })
})

describe('gestures and history', () => {
  it('undo while a slider is still held: the drag so far is its own step, the rest of the gesture is ignored', async () => {
    await edit({ make: [{ id: 'run', label: 'Run speed', min: 2, max: 14, kind: 'number', targets: [{ on: 'object:hero', field: 'behaviors.Platformer.runSpeed', map: 'set' }] }] })
    const { worldUndoTarget } = await import('@/terrain/store')
    // A scene edit after the slider was made: without the drag counting as newest, undo would take it.
    m.scene.sceneStore.getState().commit('Rename', (doc) => ({ ...doc, name: 'Renamed' }))
    m.store.beginDrag('run')
    m.store.dragTo('run', 9)
    expect(runSpeedIn(openDoc(), 'hero')).toBe(9)
    expect(worldUndoTarget().undoLabel).toBe('Move Run speed')
    worldUndoTarget().undo()
    // The drag became a step and was undone: the value is back; the scene edit stays.
    expect(runSpeedIn(openDoc(), 'hero')).toBe(6)
    expect(m.store.findSlider('run')!.value).toBe(6)
    expect(openDoc().name).toBe('Renamed')
    // The rest of the gesture (the pointer is still down) changes nothing.
    m.store.dragTo('run', 13)
    m.store.endDrag('run')
    expect(m.store.findSlider('run')!.value).toBe(6)
    expect(m.store.slidersStore.getState().dragging).toBe(null)
  })

  it('a change of sliders.json from outside waits until the drag ends', async () => {
    await edit({ make: [{ id: 'run', label: 'Run speed', min: 2, max: 14, kind: 'number', targets: [] }] })
    await disconnect!.flush()
    const written = (await import('@shared/sliders/format')).serializeSliders({ ...m.store.slidersStore.getState().doc, sliders: [...m.store.slidersStore.getState().doc.sliders, { id: 'fog', label: 'Fog', kind: 'number', value: 0.2, min: 0, max: 1, targets: [] }] })
    m.store.beginDrag('run')
    m.store.dragTo('run', 9)
    files.set('sliders.json', written)
    disconnect!.fileChanged('sliders.json')
    await settle()
    expect(m.store.findSlider('fog')).toBeUndefined()
    m.store.endDrag('run')
    await settle()
    await settle()
    expect(m.store.findSlider('fog')).toBeDefined()
  })

  it('the value game code set shows until the user moves the slider, and goes when Play stops', async () => {
    await edit({ make: [{ id: 'run', label: 'Run speed', min: 2, max: 14, kind: 'number', targets: [] }] })
    m.play.playStore.setState({ status: 'playing' })
    m.store.noteGameValue('run', 11)
    expect(m.store.slidersStore.getState().gameValues.run).toBe(11)
    m.store.noteFight('run', 'object:hero transform.position.y', 'Something keeps changing this')
    expect(m.store.slidersStore.getState().fights.run).toHaveLength(1)
    m.store.setValue('run', 8)
    expect(m.store.slidersStore.getState().gameValues.run).toBeUndefined()
    m.store.noteGameValue('run', 3)
    m.play.playStore.setState({ status: 'stopped' })
    expect(m.store.slidersStore.getState().gameValues).toEqual({})
    expect(m.store.slidersStore.getState().fights).toEqual({})
  })
})

describe('editing controls by hand', () => {
  it('changes kind (dropping what cannot follow), choice options and the row switch, each one undo step', async () => {
    await edit({ make: [{ id: 'run', label: 'Run speed', min: 2, max: 14, kind: 'number', targets: [{ on: 'object:hero', field: 'behaviors.Platformer.runSpeed', map: 'multiply' }] }] })
    m.actions.setSliderHasSwitch('run', true)
    expect(m.store.findSlider('run')!.toggle).toEqual({ on: true })
    m.actions.setSliderOn('run', false)
    await settle()
    expect(m.store.findSlider('run')!.toggle?.on).toBe(false)
    m.actions.setSliderKind('run', 'switch')
    const s = m.store.findSlider('run')!
    expect(s.kind).toBe('switch')
    expect(s.targets).toEqual([])
    expect(s.toggle).toBeUndefined()
    m.actions.setSliderKind('run', 'choice')
    m.actions.setChoiceOptions('run', ['Slow', 'Fast', 'Fast', ' '])
    expect(m.store.findSlider('run')!.options).toEqual(['Slow', 'Fast'])
    m.actions.setSliderInPlay('run', true)
    expect(m.store.findSlider('run')!.inPlay).toBe(true)
  })

  it('adds code-only controls (a slider, a switch, a button)', async () => {
    expect(m.store.slidersStore.getState().doc).toEqual(EMPTY_SLIDERS)
    const a = m.actions.addControl('number', 'New slider')
    const b = m.actions.addControl('button', 'New button')
    expect(m.store.slidersStore.getState().doc.sliders.map((s) => [s.id, s.kind])).toEqual([[a, 'number'], [b, 'button']])
  })
})
