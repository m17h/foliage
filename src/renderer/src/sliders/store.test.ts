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
/** How many onPress handlers the pretend game has for a pressed button. */
let listeners = 1

beforeAll(async () => {
  // `lib/bridge` reads window.bridge at import time.
  vi.stubGlobal('window', { bridge: { invoke: vi.fn(async () => ({ ok: true, value: null })), on: vi.fn(() => () => undefined), send: vi.fn() } })
  vi.doMock('@/play/controller', () => ({
    pressSliderButton: (id: string) => {
      if (!gameRunning) return null
      pressed.push(id)
      return Promise.resolve({ handlers: listeners, failed: [] })
    },
    logEngine: () => undefined,
    behaviorsSettled: async () => undefined,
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
    expect(r.summary).toContain('Pressed respawn: 1 game.sliders.onPress handler ran')
    expect(r.pressed).toEqual(['respawn'])
    // Nothing listens: the answer says so (the reviewer was told it worked), and there is no picture to promise.
    listeners = 0
    const none = await edit({ press: ['respawn'] })
    expect(none.summary).toContain('NOTHING in the game listens')
    expect(none.summary).toContain('game.sliders.onPress("respawn"')
    expect(none.pressed).toEqual([])
    listeners = 1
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

  it('answers: a move lists only what changed; a filter entry without fragment changes an existing filter; uniforms written short', async () => {
    await edit({ make: [
      { id: 'a', label: 'A', min: 0, max: 1, kind: 'number', targets: [] },
      { id: 'b', label: 'B', min: 0, max: 1, kind: 'number', targets: [] },
      { id: 'c', label: 'C', min: 0, max: 1, kind: 'number', targets: [] },
    ] })
    const moved = await edit({ values: { a: 0.5 } })
    expect(moved.summary).toContain('3 controls in the Tuning panel (sliders.json); changed here:')
    expect(moved.summary).toContain('a "A"')
    expect(moved.summary).not.toContain('b "B"')
    expect(moved.summary).toContain('2 others unchanged')
    expect((await edit({})).summary).toContain('c "C"')
    // A new filter needs its fragment; an existing one takes a patch (the reviewer's amount: 0.6).
    // As the engine's RPC hands them over (parsed: short uniforms written out).
    const patch = m.handlers.slidersSchemas['sliders.edit'].parse({ filters: [{ id: 'crt', uniforms: { amount: 0.6 } }] })
    expect(patch.filters![0]!.uniforms).toEqual({ amount: { type: 'number', value: 0.6 } })
    await expect(edit(patch)).rejects.toThrow(/does not exist yet: give its fragment/)
    await edit({ filters: [{ id: 'crt', ...FILTER_EXAMPLES.crt! }] })
    await edit(patch)
    const crt = m.filters.filterDoc('crt')!
    expect(crt.uniforms.amount).toMatchObject({ type: 'number', value: 0.6, min: FILTER_EXAMPLES.crt!.uniforms.amount!.min, max: FILTER_EXAMPLES.crt!.uniforms.amount!.max })
    expect(crt.uniforms.curve).toEqual(FILTER_EXAMPLES.crt!.uniforms.curve)
    expect(crt.fragment).toBe(FILTER_EXAMPLES.crt!.fragment)
  })

  it('rewriting a filter keeps the uniform a control drives following the control (it used to flip the control to an offset)', async () => {
    await edit({ filters: [{ id: 'crt', ...FILTER_EXAMPLES.crt! }], make: [{ id: 'crt-amount', label: 'CRT', min: 0, max: 1, step: 0.01, kind: 'number', targets: [{ on: 'filter:crt', field: 'amount', map: 'set' }] }] })
    await edit({ values: { 'crt-amount': 1 } })
    const crt = FILTER_EXAMPLES.crt!
    const rewritten = await edit({ filters: [{ id: 'crt', ...crt, uniforms: { ...crt.uniforms, amount: { ...crt.uniforms.amount!, value: 0.7 } } }] })
    expect(rewritten.summary).toContain('amount follows the CRT control (1)')
    expect(m.filters.filterDoc('crt')!.uniforms.amount!.value).toBe(1)
    m.store.checkHandEdits()
    expect(m.store.findSlider('crt-amount')!.targets[0]).toMatchObject({ map: 'set' })
    await edit({ values: { 'crt-amount': 0 } })
    expect(m.filters.filterDoc('crt')!.uniforms.amount!.value).toBe(0)
    // The file rewritten from outside: the control's value goes back in.
    const json = JSON.parse(files.get('filters/crt.filter.json')!)
    json.uniforms.amount.value = 0.7
    files.set('filters/crt.filter.json', JSON.stringify(json, null, 2))
    await m.filters.filterFileChanged('filters/crt.filter.json')
    expect(m.filters.filterDoc('crt')!.uniforms.amount!.value).toBe(0)
    m.store.checkHandEdits()
    expect(m.store.findSlider('crt-amount')!).toMatchObject({ value: 0, targets: [{ map: 'set' }] })
  })
})

describe('made by hand from a setting', () => {
  it("is named after the object and the setting (\"Crate color\", not \"Mesh color hue\")", async () => {
    const name = (id: string) => ({ crate: 'Crate', hero: 'Hero' })[id] ?? null
    expect(m.actions.sliderLabelFor({ on: ['object:crate'], field: 'mesh.color', label: 'Mesh color' }, name)).toBe('Crate color')
    expect(m.actions.sliderLabelFor({ on: ['object:hero'], field: 'behaviors.Platformer.runSpeed', label: 'Run speed' }, name)).toBe('Hero run speed')
    expect(m.actions.sliderLabelFor({ on: ['object:crate', 'object:hero'], field: 'mesh.color', label: 'Mesh color' }, name)).toBe('Mesh color')
    expect(m.actions.sliderLabelFor({ on: ['environment'], field: 'fog.amount', label: 'Fog' }, name)).toBe('Fog')
    const id = await m.actions.makeSliderFor({ on: ['object:hero'], field: 'behaviors.Platformer.runSpeed', label: 'Run speed', unit: 'm/s' })
    expect(m.store.findSlider(id!)!.label).toBe('Hero run speed')
  })
})

describe('hand edits of a driven value', () => {
  it('a setting an every-scene target drives shows the driven mark (drivenIndex skipped "*")', async () => {
    await edit({ make: [{ id: 'run', label: 'Run speed', min: 2, max: 20, kind: 'number', targets: [{ on: 'tag:player', field: 'behaviors.Platformer.runSpeed', map: 'set' }] }] })
    const sliders = m.store.slidersStore.getState().doc
    expect(sliders.sliders[0]!.targets[0]!.scene).toBe('*')
    const { drivenIndex, addressKeys } = await import('./driven')
    const index = drivenIndex(sliders, openDoc(), MAIN)
    expect(index.get(addressKeys('object:hero', 'behaviors.Platformer.runSpeed', openDoc())[0]!)).toEqual(['run'])
    // Pinned to another scene: no mark here.
    const pinned = { ...sliders, sliders: [{ ...sliders.sliders[0]!, targets: [{ ...sliders.sliders[0]!.targets[0]!, scene: LEVEL2 }] }] }
    expect(drivenIndex(pinned, openDoc(), MAIN).size).toBe(0)
  })

  it('typing a value into a setting a slider sets moves the slider there (the reviewer: Run speed 14, typed 9)', async () => {
    await edit({ make: [{ id: 'run', label: 'Run speed', min: 2, max: 20, unit: 'm/s', kind: 'number', targets: [{ on: 'object:hero', field: 'behaviors.Platformer.runSpeed', map: 'set' }] }] })
    await edit({ values: { run: 14 } })
    expect(runSpeedIn(openDoc(), 'hero')).toBe(14)
    m.scene.sceneStore.getState().commit('Set run speed', (doc) => ({ ...doc, entities: doc.entities.map((e) => (e.id === 'hero' ? { ...e, components: { ...e.components, behaviors: { Platformer: { runSpeed: 9 } } } } : e)) }))
    m.store.checkHandEdits()
    const run = m.store.findSlider('run')!
    expect(run.value).toBe(9)
    expect(run.targets[0]).toMatchObject({ map: 'set' })
    // Moving it to 2 gives 2 (it gave 0.5 while the panel said 2.0 m/s).
    await edit({ values: { run: 2 } })
    expect(runSpeedIn(openDoc(), 'hero')).toBe(2)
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

describe('Game and Here views', () => {
  const ctx = () => ({ scenePath: MAIN, doc: openDoc() })

  it('a control made from one object is Here; "Use across the game" (everything with the behavior) reaches every scene, keeps the value, one undo step', async () => {
    const { sliderPlace, widenChoices } = await import('@shared/sliders/views')
    const { worldUndoTarget } = await import('@/terrain/store')
    const id = await m.actions.makeSliderFor({ on: ['object:hero'], field: 'behaviors.Platformer.runSpeed', label: 'Run speed', min: 0.5, max: 25, step: 0.1, unit: 'm/s' })
    await settle()
    const made = m.store.findSlider(id!)!
    expect(sliderPlace(made, ctx()).view).toBe('here')
    m.store.setValue(made.id, 9)
    await settle()
    expect(runSpeedIn(openDoc(), 'hero')).toBe(9)
    expect(runSpeedIn(fileScene(LEVEL2), 'hero2')).toBe(5)
    const choices = widenChoices(m.store.findSlider(id!)!, ctx())
    expect(choices.map((c) => c.kind)).toEqual(['behavior', 'tag'])
    expect(m.actions.widenToGame(id!, choices[0]!)).toBe(true)
    await settle()
    const wide = m.store.findSlider(id!)!
    expect(wide.targets).toEqual([expect.objectContaining({ on: 'behavior:Platformer', field: 'behaviors.Platformer.runSpeed', scene: '*' })])
    expect(wide.value).toBe(9)
    expect(sliderPlace(wide, ctx()).view).toBe('game')
    expect(runSpeedIn(openDoc(), 'hero')).toBe(9)
    expect(runSpeedIn(fileScene(LEVEL2), 'hero2')).toBe(9)
    // One undo step: back to this object only, level 2 as it was.
    expect(worldUndoTarget().undoLabel).toBe('Use Run speed across the game')
    worldUndoTarget().undo()
    await settle()
    expect(m.store.findSlider(id!)!.targets[0]!.on).toBe('object:hero')
    expect(runSpeedIn(openDoc(), 'hero')).toBe(9)
    expect(runSpeedIn(fileScene(LEVEL2), 'hero2')).toBe(5)
    worldUndoTarget().redo()
    await settle()
    expect(runSpeedIn(fileScene(LEVEL2), 'hero2')).toBe(9)
  })

  it('"Only here" pins a game-wide control to the selected object; other scenes go back to how they were', async () => {
    const { sliderPlace, canNarrow } = await import('@shared/sliders/views')
    await edit({ make: [{ id: 'run', label: 'Run speed', min: 2, max: 14, kind: 'number', targets: [{ on: 'tag:player', field: 'behaviors.Platformer.runSpeed', map: 'set' }] }] })
    await edit({ values: { run: 12 } })
    await settle()
    expect(runSpeedIn(fileScene(LEVEL2), 'hero2')).toBe(12)
    expect(canNarrow(m.store.findSlider('run')!, ctx())).toBe(true)
    expect(m.actions.narrowToHere('run', ['hero'])).toBe(true)
    await settle()
    const narrow = m.store.findSlider('run')!
    expect(narrow.targets).toEqual([expect.objectContaining({ on: 'object:hero', field: 'behaviors.Platformer.runSpeed', scene: MAIN })])
    expect(sliderPlace(narrow, ctx()).view).toBe('here')
    expect(runSpeedIn(openDoc(), 'hero')).toBe(12)
    expect(runSpeedIn(fileScene(LEVEL2), 'hero2')).toBe(5)
  })

  it('screen filters and code-only controls are Game and cannot be only here', async () => {
    const { sliderPlace, canNarrow } = await import('@shared/sliders/views')
    await edit({ make: [{ id: 'difficulty', label: 'Difficulty', kind: 'choice', options: ['Easy', 'Hard'], value: 'Easy', targets: [] }] })
    const s = m.store.findSlider('difficulty')!
    expect(sliderPlace(s, ctx()).view).toBe('game')
    expect(canNarrow(s, ctx())).toBe(false)
  })

  it('a typed value past the end widens the range (blend ends carried on), one undo step', async () => {
    await edit({ make: [{ id: 'run', label: 'Run speed', min: 2, max: 14, kind: 'number', value: 6, targets: [{ on: 'object:hero', field: 'behaviors.Platformer.runSpeed', map: 'set' }] }] })
    expect(m.actions.parseTyped('20 m/s')).toBe(20)
    expect(m.actions.parseTyped('1,5')).toBe(1.5)
    expect(m.actions.parseTyped('m/s')).toBeNull()
    const r = m.actions.typeValue('run', 20)
    expect(r.widened).toEqual([2, 20])
    await settle()
    const s = m.store.findSlider('run')!
    expect([s.min, s.max, s.value]).toEqual([2, 20, 20])
    expect(runSpeedIn(openDoc(), 'hero')).toBe(20)
    const blend = { ...s, min: 0, max: 10, targets: [{ ...s.targets[0]!, map: 'blend' as const, to: [0, 5] as [number, number] }] }
    expect(m.actions.widenedFor(blend, 20)!.targets[0]!.to).toEqual([0, 10])
  })

  it('a text control drives words, and "Make a slider for this" picks it for a plain words setting', async () => {
    await edit({ make: [{ id: 'title', label: 'Title', kind: 'text', targets: [{ on: 'object:hero', field: 'custom.title', map: 'set' }] }] }).catch(() => undefined)
    m.scene.sceneStore.getState().commit('Title', (doc) => ({ ...doc, entities: doc.entities.map((e) => (e.id === 'hero' ? { ...e, components: { ...e.components, sign: { text: 'Hello' } } as Entity['components'] } : e)) }))
    const id = await m.actions.makeSliderFor({ on: ['object:hero'], field: 'sign.text', label: 'Text' })
    const s = m.store.findSlider(id!)!
    expect(s.kind).toBe('text')
    expect(s.value).toBe('Hello')
    m.store.setValue(s.id, 'Bye')
    await settle()
    expect((openDoc().entities.find((e) => e.id === 'hero')!.components as Record<string, { text?: string }>).sign!.text).toBe('Bye')
  })
})
