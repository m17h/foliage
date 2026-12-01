/**
 * The engine behaviors that use list settings: Spawner's "Also spawns" mix
 * and Health's "Also drops" loot table. Both are empty by default, so scenes
 * saved before them work as they did.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { serializeObject, type ObjectDoc } from '@shared/objects/format'
import { kitDoc } from '@shared/objects/kit'
import { createEmptyScene, type SceneDoc } from '@shared/scene'
import { RuntimeObjects } from './objects'
import { createTestGame, type TestGame } from './testing'

const CRATE = kitDoc('Starter kit/crate.object.json')!
const BALL: ObjectDoc = {
  format: 'foliage.object',
  version: 1,
  id: 'obj_ball',
  name: 'Ball',
  entities: [{ id: 'ball', name: 'Ball', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { mesh: { shape: 'sphere', color: '#ff0000', metalness: 0, roughness: 0.5, castShadow: true, receiveShadow: true } } }],
} as ObjectDoc
const FILES: Record<string, string> = {
  'assets/objects/kit/crate.object.json': serializeObject(CRATE),
  'assets/objects/ball.object.json': serializeObject(BALL),
}

let current: TestGame | null = null
afterEach(() => {
  current?.dispose()
  current = null
  vi.unstubAllGlobals()
})

async function start(behaviors: Record<string, Record<string, unknown>>): Promise<TestGame> {
  vi.stubGlobal('fetch', async (url: string) => (FILES[url] ? { ok: true, status: 200, text: async () => FILES[url]! } : { ok: false, status: 404, text: async () => '' }))
  const lib = new RuntimeObjects((path) => path, () => {})
  await lib.load(Object.keys(FILES))
  const scene = {
    ...createEmptyScene('S'),
    entities: [{ id: 'it', name: 'It', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { behaviors } }],
  } as SceneDoc
  current = await createTestGame(scene)
  const game = current.game as unknown as { spawn: (source: unknown, options?: unknown) => unknown }
  const world = current.world
  game.spawn = (source, options) => world.spawn(typeof source === 'string' ? lib.spec(source) : (source as never), options as never)
  return current
}

const named = (t: TestGame, name: string) => t.world.list.filter((e) => e.name === name).length

describe('engine behaviors with lists', () => {
  it('Spawner mixes in the objects of "Also spawns"', async () => {
    const t = await start({ Spawner: { thing: 'assets/objects/kit/crate.object.json', mix: ['assets/objects/ball.object.json'], count: 30, every: 0.02, delay: 0.02, ground: false } })
    t.step(150)
    expect(t.errors).toEqual([])
    expect(named(t, 'Crate') + named(t, 'Ball')).toBe(30)
    expect(named(t, 'Crate')).toBeGreaterThan(0)
    expect(named(t, 'Ball')).toBeGreaterThan(0)
  })

  it('Spawner works from "Also spawns" alone, and as before without it', async () => {
    let t = await start({ Spawner: { thing: '', mix: ['assets/objects/ball.object.json'], count: 3, every: 0.02, delay: 0.02, ground: false } })
    t.step(150)
    expect(named(t, 'Ball')).toBe(3)
    t.dispose()
    t = await start({ Spawner: { thing: 'assets/objects/kit/crate.object.json', count: 2, every: 0.02, delay: 0.02, ground: false } })
    t.step(150)
    expect(named(t, 'Crate')).toBe(2)
  })

  it('Health rolls each row of "Also drops" when removed', async () => {
    const t = await start({
      Health: {
        max: 1,
        atZero: 'remove',
        removeAfter: 0,
        defeatEffect: '',
        drop: 'assets/objects/kit/crate.object.json',
        moreDrops: [{ item: 'assets/objects/ball.object.json', chance: 1 }, { item: 'assets/objects/ball.object.json', chance: 0 }, { item: 'assets/objects/ball.object.json' }],
      },
    })
    t.step(2)
    t.world.getEntity('it')!.health!.damage(1)
    t.step(30)
    expect(t.errors).toEqual([])
    expect(t.world.getEntity('it')).toBeFalsy()
    expect(named(t, 'Crate')).toBe(1)
    // chance 1, chance 0, and a row with no chance (its default: 1).
    expect(named(t, 'Ball')).toBe(2)
  })
})
