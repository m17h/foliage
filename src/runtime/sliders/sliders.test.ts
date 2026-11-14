import { afterEach, describe, expect, it } from 'vitest'
import type { Environment } from '@shared/scene'
import type { SlidersDoc } from '@shared/sliders/format'
import { defineBehavior } from '../behaviors'
import { createTestGame, type TestGame } from '../testing'
import { SlidersImpl } from './index'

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

  it('updates parameters that follow a slider', async () => {
    const { sliders } = await setup()
    sliders.useFile(doc(1))
    const spawned = t!.game.spawn({ name: 'Twin', components: { behaviors: { Jumper: {} } } })
    expect(t!.world.entities.get(spawned.id)!.instances[0]!.params.values.follow).toBe(3)
    sliders.set('jump', 9)
    expect(t!.world.entities.get(spawned.id)!.instances[0]!.params.values.follow).toBe(9)
  })
})
