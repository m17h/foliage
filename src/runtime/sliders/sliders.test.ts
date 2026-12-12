import { afterEach, describe, expect, it } from 'vitest'
import type { Environment } from '@shared/scene'
import type { SlidersDoc } from '@shared/sliders/format'
import { defineBehavior } from '../behaviors'
import { createTestGame, type TestGame } from '../testing'
import { loadSliders, SlidersImpl } from './index'

it('releases the missing file response and starts without sliders', async () => {
  const missing = new Response('Not found', { status: 404 })
  expect(await loadSliders('x', async () => missing)).toEqual({ doc: null })
  expect(missing.bodyUsed).toBe(true)
})

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const scene = {
  format: 'foliage.scene',
  name: 'Test',
  entities: [
    { id: 'sun', name: 'Sun', components: { light: { kind: 'directional', intensity: 2, color: '#ffffff' } } },
    { id: 'hero', name: 'Hero', components: { tags: ['player'], behaviors: { Jumper: { height: 3 } } } },
  ],
}

function doc(value: number, extra: Partial<SlidersDoc['sliders'][number]> = {}): SlidersDoc {
  return {
    format: 'foliage.sliders',
    version: 1,
    sliders: [
      { id: 'light', label: 'Light', kind: 'number', min: 0, max: 2, value, targets: [{ on: 'all:light', field: 'light.intensity', map: 'multiply', base: { sun: 2 } }] },
      { id: 'jump', label: 'Jump', kind: 'number', min: 0, max: 10, value: 3, targets: [{ on: 'tag:player', field: 'behaviors.Jumper.height', map: 'set' }], ...extra },
      { id: 'fog', label: 'Fog', kind: 'number', min: 0, max: 1, value: 0.1, targets: [{ on: 'environment', field: 'fog.amount', map: 'set' }] },
      { id: 'mode', label: 'Mode', kind: 'choice', options: ['Easy', 'Hard'], value: 'Easy', targets: [] },
    ],
  }
}

const Jumper = defineBehavior({
  name: 'Jumper',
  params: { height: { type: 'number', default: 2 }, follow: { type: 'number', default: 1, slider: 'jump' } },
  setup: () => ({}),
})

async function setup() {
  t = await createTestGame(scene, [{ path: 'behaviors/Jumper.ts', exports: { default: Jumper } }])
  let environment: Environment = { background: '#000000', ambientColor: '#ffffff', ambientIntensity: 0.35 }
  const warnings: string[] = []
  const sliders = new SlidersImpl({
    world: t.world,
    terrains: null as never,
    scenePath: () => 'scenes/main.scene.json',
    environment: () => environment,
    setEnvironment: (env) => (environment = env),
    setTimeOfDay: () => {},
    own: () => {},
    warn: (message) => warnings.push(message),
    changed: () => {},
  })
  ;(t.game as unknown as { sliders: SlidersImpl }).sliders = sliders
  return { sliders, warnings, env: () => environment }
}

describe('game.sliders', () => {
  it('reads values, lists sliders and warns once about unknown ids', async () => {
    const { sliders, warnings } = await setup()
    sliders.useFile(doc(1))
    expect(sliders.get('light')).toBe(1)
    expect(sliders.get<string>('mode')).toBe('Easy')
    expect(sliders.has('nope')).toBe(false)
    expect(sliders.get('nope', 5)).toBe(5)
    expect(sliders.get('nope')).toBeUndefined()
    sliders.get('nope')
    expect(warnings.filter((w) => w.includes('"nope"'))).toHaveLength(1)
    expect(sliders.list().map((s) => [s.id, s.kind, s.min, s.max])).toEqual([['light', 'number', 0, 2], ['jump', 'number', 0, 10], ['fog', 'number', 0, 1], ['mode', 'choice', null, null]])
  })

  it('applies what moved, live: lights, behavior parameters, the environment', async () => {
    const { sliders, env } = await setup()
    sliders.useFile(doc(1))
    // The file's values are already in the scene: nothing is applied.
    expect(t!.world.getEntity('sun')!.light!.intensity).toBe(2)
    const seen: unknown[] = []
    sliders.on('light', (v) => seen.push(v))
    expect(sliders.fromHost(doc(0.5))).toBeNull()
    expect(t!.world.getEntity('sun')!.light!.intensity).toBe(1)
    expect(seen).toEqual([0.5])
    expect(sliders.fromHost({ ...doc(0.5), sliders: doc(0.5).sliders.map((s) => (s.id === 'jump' ? { ...s, value: 7 } : s.id === 'fog' ? { ...s, value: 0.6 } : s)) })).toBeNull()
    expect(t!.world.resolvedParams('hero', 'Jumper')!.height).toBe(7)
    expect(env().fog?.amount).toBe(0.6)
    // Bad data from the editor is refused with the reason.
    expect(sliders.fromHost({ sliders: [{ id: 'x' }] })).toMatch(/label/)
  })

  it('moves from game code (a settings menu) and refuses wrong values', async () => {
    const { sliders } = await setup()
    sliders.useFile(doc(1))
    sliders.set('light', 2)
    expect(t!.world.getEntity('sun')!.light!.intensity).toBe(4)
    expect(sliders.get('light')).toBe(2)
    expect(() => sliders.set('mode', 'Medium')).toThrow(/not a value/)
    expect(() => sliders.set('nope', 1)).toThrow(/no slider "nope"/)
  })

  it('drives every copy of a reusable object, and words with a text control', async () => {
    const { sliders } = await setup()
    const a = t!.game.spawn({ name: 'Crate', components: { copyOf: { file: 'assets/objects/crate.object.json' }, light: { kind: 'point', intensity: 1, color: '#ffffff' } } as never })
    const b = t!.game.spawn({ name: 'Crate 2', components: { copyOf: { file: 'assets/objects/crate.object.json' }, light: { kind: 'point', intensity: 1, color: '#ffffff' } } as never })
    const file: SlidersDoc = {
      format: 'foliage.sliders',
      version: 1,
      sliders: [
        { id: 'glow', label: 'Crate glow', kind: 'number', min: 0, max: 5, value: 1, targets: [{ on: 'copies:assets/objects/crate.object.json', field: 'light.intensity', map: 'set', scene: '*' }] },
        { id: 'title', label: 'Title', kind: 'text', value: 'Hello', targets: [] },
      ],
    }
    sliders.useFile(file)
    sliders.set('glow', 3)
    expect(t!.world.getEntity(a.id)!.light!.intensity).toBe(3)
    expect(t!.world.getEntity(b.id)!.light!.intensity).toBe(3)
    expect(t!.world.getEntity('sun')!.light!.intensity).toBe(2)
    sliders.set('title', 'Level two')
    expect(sliders.get<string>('title')).toBe('Level two')
  })

  it('updates parameters that follow a slider', async () => {
    const { sliders } = await setup()
    sliders.useFile(doc(1))
    const spawned = t!.game.spawn({ name: 'Twin', components: { behaviors: { Jumper: {} } } })
    expect(t!.world.entities.get(spawned.id)!.instances[0]!.params.values.follow).toBe(3)
    sliders.set('jump', 9)
    expect(t!.world.entities.get(spawned.id)!.instances[0]!.params.values.follow).toBe(9)
  })
})

// --- the Tuning panel: every scene, toggles, buttons, what the game did -----------------------------

const Stubborn = defineBehavior({
  name: 'Stubborn',
  params: { speed: { type: 'number', default: 2 } },
  setup: ({ params }) => ({
    update() {
      // Game code that writes the value back every frame: the slider is fought.
      ;(params as { speed: number }).speed = 2
    },
  }),
})

const tuningScene = {
  format: 'foliage.scene',
  name: 'Level 2',
  entities: [
    { id: 'hero2', name: 'Hero', components: { tags: ['player'], behaviors: { Jumper: { height: 4 }, Stubborn: {} } } },
    { id: 'cam', name: 'Camera', components: { camera: { projection: 'orthographic', orthoSize: 5 } } },
    { id: 'fx', name: 'Sparks', components: { effect: { effect: 'sparkles', amount: 1 } } },
    { id: 'radio', name: 'Radio', components: { sound: { sound: 'coin', volume: 1 } } },
  ],
}

async function setupTuning(scenePath = 'scenes/level2.scene.json') {
  t = await createTestGame(tuningScene, [
    { path: 'behaviors/Jumper.ts', exports: { default: Jumper } },
    { path: 'behaviors/Stubborn.ts', exports: { default: Stubborn } },
  ], { scenePath })
  let environment: Environment = { background: '#000000', ambientColor: '#ffffff', ambientIntensity: 0.35 }
  const warnings: string[] = []
  const calls = { gameSet: [] as [string, unknown][], fought: [] as string[], camera: 0, filters: [] as string[] }
  const filterDocs: Record<string, { enabled: boolean; uniforms: Record<string, { type: 'number'; value: number }> }> = { crt: { enabled: true, uniforms: { amount: { type: 'number', value: 0.5 } } } }
  const sliders = new SlidersImpl({
    world: t.world,
    terrains: null as never,
    scenePath: () => scenePath,
    environment: () => environment,
    setEnvironment: (env) => (environment = env),
    setTimeOfDay: () => {},
    own: () => {},
    warn: (message) => warnings.push(message),
    changed: () => {},
    filters: {
      doc: (id) => (filterDocs[id] ? ({ format: 'foliage.filter', version: 1, order: 0, fragment: '', ...filterDocs[id] } as never) : null),
      setEnabled: (id, on) => {
        calls.filters.push(`${id}.enabled=${on}`)
        return true
      },
      setUniform: (id, name, value) => {
        calls.filters.push(`${id}.${name}=${String(value)}`)
        return true
      },
    },
    cameraChanged: () => void calls.camera++,
    gameSet: (id, value) => void calls.gameSet.push([id, value]),
    fought: (id, target, note) => void calls.fought.push(`${id} ${target}: ${note}`),
  })
  return { sliders, warnings, calls, env: () => environment }
}

const tuning = (sliders: SlidersDoc['sliders']): SlidersDoc => ({ format: 'foliage.sliders', version: 1, sliders })

describe('game.sliders for the Tuning panel', () => {
  it('every-scene targets apply whenever a scene starts, from that scene\'s own values', async () => {
    const { sliders } = await setupTuning()
    // Saved in another scene: the level 2 file never got the value (made after the slider last moved).
    sliders.useFile(tuning([{ id: 'jump', label: 'Jump', kind: 'number', min: 0, max: 10, value: 8, targets: [{ on: 'tag:player', field: 'behaviors.Jumper.height', map: 'set', scene: '*', base: { 'scenes/main.scene.json#hero': 3 } }] }]))
    expect(t!.world.resolvedParams('hero2', 'Jumper')!.height).toBe(4)
    sliders.sceneStarted()
    expect(t!.world.resolvedParams('hero2', 'Jumper')!.height).toBe(8)
  })

  it('a pinned target of another scene stays out of this one', async () => {
    const { sliders } = await setupTuning()
    sliders.useFile(tuning([{ id: 'jump', label: 'Jump', kind: 'number', min: 0, max: 10, value: 8, targets: [{ on: 'tag:player', field: 'behaviors.Jumper.height', map: 'set', scene: 'scenes/main.scene.json' }] }]))
    sliders.fromHost(tuning([{ id: 'jump', label: 'Jump', kind: 'number', min: 0, max: 10, value: 9, targets: [{ on: 'tag:player', field: 'behaviors.Jumper.height', map: 'set', scene: 'scenes/main.scene.json' }] }]))
    expect(t!.world.resolvedParams('hero2', 'Jumper')!.height).toBe(4)
  })

  it('a switched-off slider gives its off value to targets and game code', async () => {
    const { sliders, calls } = await setupTuning()
    const crt = { id: 'crt', label: 'CRT', kind: 'number' as const, min: 0, max: 1, value: 0.8, toggle: { on: true, offValue: 0 }, targets: [{ on: 'filter:crt', field: 'amount', map: 'set' as const }] }
    sliders.useFile(tuning([crt]))
    sliders.fromHost(tuning([{ ...crt, toggle: { on: false, offValue: 0 } }]))
    expect(sliders.get('crt')).toBe(0)
    expect(sliders.list()[0]).toMatchObject({ value: 0, on: false })
    expect(calls.filters.at(-1)).toBe('crt.amount=0')
    // A value set from game code (a settings menu) switches it on.
    sliders.set('crt', 0.4)
    expect(sliders.get('crt')).toBe(0.4)
    expect(calls.filters.at(-1)).toBe('crt.amount=0.4')
    expect(calls.gameSet).toEqual([['crt', 0.4]])
  })

  it('buttons run their handlers (errors are said, not thrown), and say when nothing listens', async () => {
    const { sliders, warnings } = await setupTuning()
    sliders.useFile(tuning([{ id: 'respawn', label: 'Respawn', kind: 'button', value: false, targets: [] }]))
    expect(sliders.press('respawn')).toEqual({ handlers: 0, failed: [] })
    expect(warnings.at(-1)).toContain('game.sliders.onPress("respawn"')
    let n = 0
    sliders.onPress('respawn', () => n++)
    sliders.onPress('respawn', () => {
      throw new Error('boom')
    })
    expect(sliders.press('respawn')).toEqual({ handlers: 2, failed: ['boom'] })
    expect(n).toBe(1)
    expect(warnings.at(-1)).toContain('boom')
    expect(() => sliders.set('respawn', true)).toThrow(/is a button/)
  })

  it("a value game code set survives the editor's other moves, until the editor moves that slider", async () => {
    const { sliders } = await setupTuning()
    const both = (jump: number, fog: number) => tuning([
      { id: 'jump', label: 'Jump', kind: 'number', min: 0, max: 10, value: jump, targets: [] },
      { id: 'fog', label: 'Fog', kind: 'number', min: 0, max: 1, value: fog, targets: [] },
    ])
    sliders.useFile(both(3, 0.1))
    sliders.fromHost(both(3, 0.1))
    sliders.set('jump', 7)
    sliders.fromHost(both(3, 0.5))
    expect(sliders.get('jump')).toBe(7)
    expect(sliders.get('fog')).toBe(0.5)
    sliders.fromHost(both(5, 0.5))
    expect(sliders.get('jump')).toBe(5)
  })

  it('camera zoom, effect amount and sound volume follow live; one failing object never stops the others', async () => {
    const { sliders, warnings, calls } = await setupTuning()
    const list = (v: number) => tuning([
      { id: 'zoom', label: 'Zoom', kind: 'number', min: 1, max: 20, value: v, targets: [{ on: 'object:cam', field: 'camera.orthoSize', map: 'set' }] },
      { id: 'sparks', label: 'Sparks', kind: 'number', min: 0, max: 5, value: v / 4, targets: [{ on: 'object:fx', field: 'effect.amount', map: 'set' }] },
      { id: 'vol', label: 'Volume', kind: 'number', min: 0, max: 2, value: v / 10, targets: [{ on: 'all:sound', field: 'sound.volume', map: 'set' }] },
    ])
    sliders.useFile(list(5))
    sliders.fromHost(list(8))
    expect(calls.camera).toBe(1)
    expect((t!.world.getEntity('cam')!.components.camera as { orthoSize: number }).orthoSize).toBe(8)
    expect((t!.world.getEntity('fx')!.components.effect as { amount: number }).amount).toBe(2)
    expect((t!.world.getEntity('radio')!.components.sound as { volume: number }).volume).toBe(0.8)
    expect(warnings).toEqual([])
  })

  it('notices when something changes a set value right back, and says so once', async () => {
    const { sliders, calls } = await setupTuning()
    const s = (v: number) => tuning([{ id: 'speed', label: 'Speed', kind: 'number', min: 0, max: 10, value: v, targets: [{ on: 'object:hero2', field: 'behaviors.Stubborn.speed', map: 'set' }] }])
    sliders.useFile(s(2))
    sliders.fromHost(s(6))
    for (let i = 0; i < 3; i++) {
      t!.step()
      sliders.afterFrame()
    }
    expect(calls.fought).toHaveLength(1)
    expect(calls.fought[0]).toContain('speed object:hero2 behaviors.Stubborn.speed: Something keeps changing this: game code changes it again (the slider set 6, a frame later it was 2)')
    sliders.fromHost(s(7))
    for (let i = 0; i < 3; i++) {
      t!.step()
      sliders.afterFrame()
    }
    expect(calls.fought).toHaveLength(1)
  })
})
