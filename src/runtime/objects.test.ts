import { afterEach, describe, expect, it, vi } from 'vitest'
import { serializeObject, type ObjectDoc } from '@shared/objects/format'
import { kitDoc } from '@shared/objects/kit'
import { createEmptyScene } from '@shared/scene'
import { defineBehavior } from './behaviors'
import { followOriginal } from './follow-original'
import { RuntimeObjects } from './objects'
import { createTestGame, type TestGame } from './testing'

const CRATE = kitDoc('Starter kit/crate.object.json')!
const PICKUP: ObjectDoc = {
  format: 'foliage.object',
  version: 1,
  id: 'obj_pickup',
  name: 'Coin',
  entities: [
    { id: 'coin', name: 'Coin', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { collider: { shape: 'sphere', size: [1, 1, 1], offset: [0, 0, 0], friction: 0.5, bounciness: 0, trigger: true }, behaviors: { Counter: {} } } },
    { id: 'shine', name: 'Shine', parent: 'coin', enabled: true, transform: { position: [0, 0.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { mesh: { shape: 'torus', color: '#ffcc00', metalness: 1, roughness: 0.3, castShadow: true, receiveShadow: true } } },
  ],
} as ObjectDoc

const FILES: Record<string, string> = {
  'assets/objects/kit/crate.object.json': serializeObject(CRATE),
  'assets/objects/coin.object.json': serializeObject(PICKUP),
}

let current: TestGame | null = null
afterEach(() => {
  current?.dispose()
  current = null
  vi.unstubAllGlobals()
})

function objects(): RuntimeObjects {
  vi.stubGlobal('fetch', async (url: string) => (FILES[url] ? { ok: true, status: 200, text: async () => FILES[url]! } : { ok: false, status: 404, text: async () => '' }))
  return new RuntimeObjects((path) => path, () => {})
}

describe('reusable objects in the game', () => {
  it('expands copies in a scene before it is built, with their changes', async () => {
    const lib = objects()
    const scene = { ...createEmptyScene('S'), entities: [{ id: 'c1', name: 'Crate', parent: null, enabled: true, transform: { position: [3, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { copyOf: { file: 'assets/objects/kit/crate.object.json', changes: { 'body:mesh.material': 'builtin:metal' } } } }] } as never
    const doc = await lib.expandScene(scene)
    expect(doc.entities.map((e) => e.id)).toEqual(['c1', 'c1/body', 'c1/band'])
    expect(doc.entities[1]!.components.mesh?.material).toBe('builtin:metal')
    current = await createTestGame(doc)
    expect(current.game.getEntity('c1/body')?.parent?.id).toBe('c1')
  })

  it('copies made while playing follow a change of their original, except what they were given of their own', async () => {
    const lib = objects()
    const path = 'assets/objects/coin.object.json'
    await lib.load(Object.keys(FILES))
    const Counter = defineBehavior({ name: 'Counter', params: { worth: { type: 'number', default: 1 } }, setup: () => ({}) } as never)
    current = await createTestGame({ entities: [] }, [{ path: 'behaviors/Counter.ts', exports: { default: Counter } }])
    const spawn = () => current!.world.spawn(lib.spec(path), { position: [1, 2, 3] }, { template: path }) as never as { id: string; components: Record<string, any>; children: any[]; object3D: { scale: { x: number }; position: { x: number } } }
    const plain = spawn()
    const own = spawn()
    own.children[0].components.mesh.color = '#0000ff'
    const saved = FILES[path]!
    try {
      const change = async (edit: (doc: ObjectDoc) => void) => {
        const doc = JSON.parse(FILES[path]!) as ObjectDoc
        edit(doc)
        FILES[path] = serializeObject(doc)
        const before = lib.spawnedFrom(path)
        await lib.invalidate(path)
        for (const [file, parts] of before) followOriginal(current!.world, file, parts, lib.partsOf(file)!)
      }
      await change((doc) => {
        doc.entities[0]!.components.behaviors = { Counter: { worth: 5 } }
        doc.entities[0]!.transform.scale = [2, 2, 2]
        doc.entities[1]!.components.mesh!.color = '#ff0000'
      })
      expect(current.world.resolvedParams(plain.id, 'Counter')).toEqual({ worth: 5 })
      expect(plain.children[0].components.mesh.color).toBe('#ff0000')
      expect(own.children[0].components.mesh.color).toBe('#0000ff')
      expect(plain.object3D.scale.x).toBe(2)
      expect(plain.object3D.position.x).toBe(1)
      // Again, with no copy made in between.
      await change((doc) => void (doc.entities[0]!.components.behaviors = { Counter: { worth: 7 } }))
      expect(current.world.resolvedParams(plain.id, 'Counter')).toEqual({ worth: 7 })
      expect(current.world.resolvedParams(spawn().id, 'Counter')).toEqual({ worth: 7 })
    } finally {
      FILES[path] = saved
    }
  })

  it('spawns by path with behaviors running, destroys cleanly, and stays cheap for hundreds', async () => {
    const lib = objects()
    await lib.load(Object.keys(FILES))
    let started = 0
    let destroyed = 0
    const Counter = defineBehavior({
      name: 'Counter',
      setup() {
        started++
        return { destroy: () => void destroyed++ }
      },
    })
    current = await createTestGame({ entities: [] }, [{ path: 'behaviors/Counter.ts', exports: { default: Counter } }])
    const coin = current.world.spawn(lib.spec('assets/objects/coin'), { position: [1, 2, 3], rotation: [0, 90, 0], scale: 2 })
    expect(started).toBe(1)
    expect(coin.position.toArray()).toEqual([1, 2, 3])
    expect(coin.object3D.scale.x).toBe(2)
    expect(coin.children.map((c) => c.name)).toEqual(['Shine'])
    expect((coin as unknown as { components: Record<string, any> }).components.copyOf.file).toBe('assets/objects/coin.object.json')
    coin.destroy()
    expect(destroyed).toBe(1)
    expect(current.world.list.length).toBe(0)

    const t0 = performance.now()
    const many = Array.from({ length: 500 }, (_, i) => current!.world.spawn(lib.spec('assets/objects/kit/crate.object.json'), { position: [i % 25, 0, Math.floor(i / 25)] }))
    const ms = performance.now() - t0
    expect(current.world.list.length).toBe(1500)
    for (const e of many) e.destroy()
    expect(current.world.list.length).toBe(0)
    // Generous bound for slow machines; about 0.2 ms each here.
    expect(ms).toBeLessThan(5000)
  })

  it('the engine Spawner makes copies over time, holds back at its limit and stops at its total', async () => {
    const lib = objects()
    await lib.load(Object.keys(FILES))
    const scene = {
      ...createEmptyScene('S'),
      entities: [{ id: 'sp', name: 'Spawner', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { behaviors: { Spawner: { thing: 'assets/objects/kit/crate.object.json', count: 3, every: 0.5, alive: 2, radius: 4, ground: false } } } }],
    }
    current = await createTestGame(scene)
    // The test game spawns specs only: resolve object paths the way the game does.
    const game = current.game as unknown as { spawn: (source: unknown, options?: unknown) => unknown }
    const world = current.world
    game.spawn = (source, options) => world.spawn(typeof source === 'string' ? lib.spec(source) : (source as never), options as never)
    const crates = () => current!.world.list.filter((e) => e.name === 'Crate')
    current.step(60 * 3)
    expect(current.errors).toEqual([])
    expect(crates().length).toBe(2)
    for (const crate of crates()) expect(Math.hypot(crate.position.x, crate.position.z)).toBeLessThanOrEqual(4.0001)
    crates()[0]!.destroy()
    current.step(60)
    expect(crates().length).toBe(2)
    crates()[0]!.destroy()
    current.step(60 * 2)
    // Three made in all: one left after the second was destroyed, no more after.
    expect(crates().length).toBe(1)
  })

  it('explains a path that is not a reusable object', async () => {
    const lib = objects()
    await lib.load(Object.keys(FILES))
    expect(() => lib.spec('assets/objects/missing')).toThrow(/not found.*Reusable objects of this project: .*coin/s)
  })
})
