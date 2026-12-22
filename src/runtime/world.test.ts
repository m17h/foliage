import { afterEach, describe, expect, it } from 'vitest'
import { OrthographicCamera, Vector3 } from 'three'
import { SNAPSHOT_ENTITY_LIMIT } from '@shared/play'
import { defineBehavior } from './behaviors'
import { createTestGame, type TestGame } from './testing'
import type { Entity } from './api'
import { fitCameraToAspect } from './world'

const ground = {
  id: 'ground',
  name: 'Ground',
  transform: { scale: [40, 1, 40] },
  components: { mesh: { shape: 'plane' }, collider: {} },
}

let current: TestGame | null = null
async function setup(entities: unknown[], modules: Parameters<typeof createTestGame>[1] = []) {
  current = await createTestGame({ entities }, modules)
  return current
}
afterEach(() => {
  current?.dispose()
  current = null
})

describe('physics sync rules', () => {
  it('drops a dynamic box onto a static plane collider (no body = static)', async () => {
    const t = await setup([ground, { id: 'box', transform: { position: [0, 3, 0] }, components: { mesh: { shape: 'box' }, body: {}, collider: {} } }])
    t.step(180)
    const box = t.world.getEntity('box')!
    expect(box.position.y).toBeCloseTo(0.5, 1)
    expect(box.body!.velocity.length()).toBeLessThan(0.05)
    expect(t.world.getEntity('ground')!.body!.kind).toBe('static')
  })

  it('treats a transform write on a dynamic body as a teleport', async () => {
    const t = await setup([ground, { id: 'box', transform: { position: [0, 0.5, 0] }, components: { mesh: { shape: 'box' }, body: {}, collider: {} } }])
    t.step(10)
    const box = t.world.getEntity('box')!
    box.position.set(5, 4, -2)
    t.step(1)
    expect(box.position.x).toBeCloseTo(5, 3)
    expect(box.position.z).toBeCloseTo(-2, 3)
    expect(box.position.y).toBeLessThan(4)
    expect(box.position.y).toBeGreaterThan(3.9)
  })

  it('applies velocity writes and impulses', async () => {
    const t = await setup([{ id: 'ball', components: { mesh: { shape: 'sphere' }, body: { gravityScale: 0 }, collider: {} } }])
    const ball = t.world.getEntity('ball')!
    ball.body!.velocity.set(2, 0, 0)
    t.step(60)
    expect(ball.position.x).toBeCloseTo(2, 1)
    ball.body!.applyImpulse(new Vector3(0, 0, ball.body!.mass * 3))
    expect(ball.body!.velocity.z).toBeCloseTo(3, 3)
    ball.body!.stop()
    t.step(10)
    expect(ball.body!.velocity.length()).toBeLessThan(1e-6)
  })

  it('makes kinematic and static bodies follow their entity, pushing dynamic ones', async () => {
    const t = await setup([
      ground,
      { id: 'pusher', transform: { position: [-2, 0.5, 0] }, components: { mesh: { shape: 'box' }, body: { kind: 'kinematic' }, collider: {} } },
      { id: 'crate', transform: { position: [0, 0.5, 0] }, components: { mesh: { shape: 'box' }, body: { mass: 1 }, collider: {} } },
    ])
    const pusher = t.world.getEntity('pusher')!
    const crate = t.world.getEntity('crate')!
    for (let i = 0; i < 90; i++) {
      pusher.position.x += 3 / 60
      t.step(1)
    }
    expect(pusher.body!.raw.translation().x).toBeCloseTo(pusher.position.x, 3)
    expect(crate.position.x).toBeGreaterThan(0.8)
    const wall = t.world.getEntity('ground')!
    wall.position.y = -1
    t.step(1)
    expect(wall.body!.raw.translation().y).toBeCloseTo(-1, 5)
  })

  it('rebuilds the collider when the entity is scaled', async () => {
    const t = await setup([ground, { id: 'box', transform: { position: [0, 0.5, 0] }, components: { mesh: { shape: 'box' }, body: {}, collider: {} } }])
    t.step(30)
    const box = t.world.getEntity('box')!
    box.scale.set(2, 2, 2)
    t.step(120)
    expect(box.position.y).toBeCloseTo(1, 1)
  })

  it('disables bodies of disabled subtrees and resumes from the current transform', async () => {
    const t = await setup([
      { id: 'parent', name: 'Parent', enabled: true },
      { id: 'ball', parent: 'parent', transform: { position: [0, 10, 0] }, components: { mesh: { shape: 'sphere' }, body: {}, collider: {} } },
    ])
    const parent = t.world.getEntity('parent')!
    const ball = t.world.getEntity('ball')!
    parent.enabled = false
    expect(ball.active).toBe(false)
    t.step(30)
    expect(ball.position.y).toBeCloseTo(10, 5)
    parent.enabled = true
    t.step(30)
    expect(ball.position.y).toBeLessThan(10)
  })
})

describe('collision and trigger events', () => {
  it('reports trigger enter/exit to both sides and collision enter to both bodies', async () => {
    const log: string[] = []
    const Probe = defineBehavior({
      name: 'Probe',
      setup({ entity }) {
        return {
          onTriggerEnter(other: Entity) {
            log.push(`${entity.id} trigger-enter ${other.id}`)
          },
          onTriggerExit(other: Entity) {
            log.push(`${entity.id} trigger-exit ${other.id}`)
          },
          onCollisionEnter(other: Entity) {
            log.push(`${entity.id} collide ${other.id}`)
          },
        }
      },
    })
    const t = await setup(
      [
        { ...ground, components: { ...ground.components, behaviors: { Probe: {} } } },
        { id: 'zone', transform: { position: [0, 2, 0] }, components: { collider: { trigger: true, size: [2, 1, 2] }, behaviors: { Probe: {} } } },
        { id: 'ball', transform: { position: [0, 4, 0] }, components: { mesh: { shape: 'sphere' }, body: {}, collider: {}, behaviors: { Probe: {} } } },
      ],
      [{ path: 'behaviors/Probe.ts', exports: { default: Probe } }],
    )
    t.step(120)
    expect(log).toContain('zone trigger-enter ball')
    expect(log).toContain('ball trigger-enter zone')
    expect(log).toContain('zone trigger-exit ball')
    expect(log).toContain('ball collide ground')
    expect(log).toContain('ground collide ball')
    expect(t.errors).toEqual([])
  })
})

describe('character controller', () => {
  it('walks, climbs a small step, is blocked by a tall wall and stays grounded', async () => {
    const t = await setup([
      ground,
      { id: 'step', transform: { position: [3, 0.1, 0], scale: [2, 0.2, 4] }, components: { mesh: { shape: 'box' }, collider: {} } },
      { id: 'wall', transform: { position: [7, 1, 0], scale: [1, 2, 4] }, components: { mesh: { shape: 'box' }, collider: {} } },
      {
        id: 'player',
        transform: { position: [0, 0.9, 0] },
        components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.5, 1.8, 0.5] } },
      },
    ])
    const player = t.world.getEntity('player')!
    const character = t.physics.addCharacter(player)
    const velocity = new Vector3(3, -1, 0)
    for (let i = 0; i < 60 * 4; i++) {
      character.move(velocity, 1 / 60)
      t.step(1)
    }
    expect(character.grounded).toBe(true)
    // Blocked by the wall at x = 6.5 (capsule radius 0.25).
    expect(player.position.x).toBeGreaterThan(5.5)
    expect(player.position.x).toBeLessThan(6.4)
    // Back on the ground after stepping over the 0.2 m step.
    expect(player.position.y).toBeCloseTo(0.92, 1)
  })

  it('refuses a dynamic body with a clear error', async () => {
    const t = await setup([{ id: 'p', components: { body: { kind: 'dynamic' }, collider: { shape: 'capsule' } } }])
    expect(() => t.physics.addCharacter(t.world.getEntity('p')!)).toThrow(/kinematic/)
  })
})

describe('queries', () => {
  it('raycasts and overlaps, excluding entities and triggers', async () => {
    const t = await setup([
      ground,
      { id: 'box', name: 'Box', transform: { position: [0, 0.5, -5] }, components: { mesh: { shape: 'box' }, collider: {} } },
      { id: 'zone', transform: { position: [0, 0.5, -2] }, components: { collider: { trigger: true } } },
    ])
    t.step(1)
    const hit = t.physics.raycast(new Vector3(0, 0.5, 0), new Vector3(0, 0, -2))
    expect(hit?.entity.id).toBe('box')
    expect(hit?.distance).toBeCloseTo(4.5, 3)
    expect(hit?.normal.z).toBeCloseTo(1, 3)
    const withTriggers = t.physics.raycast(new Vector3(0, 0.5, 0), new Vector3(0, 0, -1), 100, { includeTriggers: true })
    expect(withTriggers?.entity.id).toBe('zone')
    const down = t.physics.raycast(new Vector3(0, 5, -5), new Vector3(0, -1, 0), 100, { exclude: t.world.getEntity('box')! })
    expect(down?.entity.id).toBe('ground')
    const near = t.physics.overlapSphere(new Vector3(0, 0.5, -5), 1)
    expect(near.map((e) => e.id).sort()).toEqual(['box', 'ground'])
  })
})

describe('behaviors in the world', () => {
  it('runs setup in order, start after all setups, and exposes public APIs', async () => {
    const order: string[] = []
    const Health = defineBehavior({
      name: 'Health',
      params: { max: { type: 'number', default: 100, min: 1 } },
      setup({ params }) {
        let hp = params.max
        order.push('health setup')
        return {
          damage(amount: number) {
            hp = Math.max(0, hp - amount)
          },
          get hp() {
            return hp
          },
        }
      },
    })
    const Attacker = defineBehavior({
      name: 'Attacker',
      params: { target: { type: 'entity' } },
      setup({ params }) {
        order.push('attacker setup')
        return {
          start() {
            order.push(`attacker start sees ${params.target?.get(Health) ? 'health' : 'nothing'}`)
            params.target?.get(Health)?.damage(30)
          },
        }
      },
    })
    const t = await setup(
      [
        { id: 'a', components: { behaviors: { Attacker: { target: 'b' } } } },
        { id: 'b', components: { behaviors: { Health: { max: 50 } } } },
      ],
      [
        { path: 'behaviors/Health.ts', exports: { default: Health } },
        { path: 'behaviors/Attacker.ts', exports: { default: Attacker } },
      ],
    )
    expect(order).toEqual(['attacker setup', 'health setup', 'attacker start sees health'])
    expect(t.world.getEntity('b')!.get(Health)!.hp).toBe(20)
    expect(t.world.getEntity('b')!.get('Health')!.hp).toBe(20)
  })

  it('contains a throwing hook: reports once with origin, mutes that instance, keeps others running', async () => {
    let good = 0
    let badCalls = 0
    const Bad = defineBehavior({
      name: 'Bad',
      setup() {
        return {
          update() {
            badCalls++
            throw new Error('boom')
          },
        }
      },
    })
    const Good = defineBehavior({ name: 'Good', setup: () => ({ update: () => void good++ }) })
    const t = await setup(
      [{ id: 'e', name: 'Thing', components: { behaviors: { Bad: {}, Good: {} } } }],
      [{ path: 'behaviors/x.ts', exports: { Bad, Good } }],
    )
    t.step(5)
    expect(badCalls).toBe(1)
    expect(good).toBe(5)
    expect(t.errors).toHaveLength(1)
    expect(t.errors[0]).toMatchObject({ message: 'boom', origin: { behavior: 'Bad', hook: 'update', entityId: 'e', entityName: 'Thing' } })
    expect(t.world.getEntity('e')!.get('Bad')).toBeNull()
  })

  it('reports setup errors and missing behaviors without stopping the scene', async () => {
    const Broken = defineBehavior({
      name: 'Broken',
      setup() {
        throw new Error('bad setup')
      },
    })
    const t = await setup(
      [{ id: 'e', components: { behaviors: { Broken: {}, Missing: {} } } }],
      [{ path: 'behaviors/Broken.ts', exports: { default: Broken } }],
    )
    expect(t.errors.map((e) => e.message)).toEqual(['bad setup', expect.stringContaining('behavior "Missing"')])
    t.step(2)
  })

  it('updates params in place on set-params and keeps them for clones', async () => {
    let seen: { speed: number; offset: Vector3 } | null = null
    const Mover = defineBehavior({
      name: 'Mover',
      params: {
        speed: { type: 'number', default: 1, min: 0, max: 10 },
        offset: { type: 'vec3', default: [0, 1, 0] },
      },
      setup({ params }) {
        seen = params
        return {}
      },
    })
    const t = await setup([{ id: 'm', components: { behaviors: { Mover: { speed: 3 } } } }], [
      { path: 'behaviors/Mover.ts', exports: { default: Mover } },
    ])
    const params = seen!
    const offset = params.offset
    expect(params.speed).toBe(3)
    expect(t.world.setParams('m', 'Mover', { speed: 99, offset: [1, 2, 3] })).toBe(true)
    expect(params.speed).toBe(10)
    expect(params.offset).toBe(offset)
    expect(offset.toArray()).toEqual([1, 2, 3])
    const clone = t.world.getEntity('m')!.clone()
    expect(t.world.resolvedParams(clone.id, 'Mover')).toEqual({ speed: 10, offset: [1, 2, 3] })
  })

  it('cleans up events, timers and children when an entity is destroyed', async () => {
    let heard = 0
    let ticks = 0
    let destroyed = 0
    const Listener = defineBehavior({
      name: 'Listener',
      setup({ game }) {
        game.events.on('ping', () => heard++)
        game.every(0.1, () => ticks++)
        return { destroy: () => void destroyed++ }
      },
    })
    const t = await setup(
      [
        { id: 'p', components: { behaviors: { Listener: {} } } },
        { id: 'c', parent: 'p', components: { behaviors: { Listener: {} } } },
      ],
      [{ path: 'behaviors/Listener.ts', exports: { default: Listener } }],
    )
    t.events.emit('ping')
    expect(heard).toBe(2)
    t.step(13)
    expect(ticks).toBe(4)
    t.world.getEntity('p')!.destroy()
    expect(destroyed).toBe(2)
    expect(t.world.getEntity('c')).toBeNull()
    t.events.emit('ping')
    t.step(30)
    expect(heard).toBe(2)
    expect(ticks).toBe(4)
    expect(t.events.listenerCount()).toBe(0)
    expect(t.timers.count).toBe(0)
  })

  it('spawns entities from specs with children, tags and behaviors', async () => {
    let started = 0
    const Spin = defineBehavior({ name: 'Spin', setup: () => ({ start: () => void started++ }) })
    const t = await setup([ground], [{ path: 'behaviors/Spin.ts', exports: { default: Spin } }])
    const crate = t.game.spawn(
      {
        name: 'Crate',
        transform: { rotation: [0, 90, 0] },
        components: { mesh: { shape: 'box' }, body: {}, collider: {}, tags: ['loot'], behaviors: { Spin: {} } },
        children: [{ name: 'Lid', components: { mesh: { shape: 'plane' } } }],
      },
      { position: new Vector3(0, 2, 0) },
    )
    expect(started).toBe(1)
    expect(crate.rotation.y).toBeCloseTo(Math.PI / 2, 5)
    expect(crate.children.map((c) => c.name)).toEqual(['Lid'])
    expect(t.game.findByTag('loot')).toEqual([crate])
    expect(t.game.findByBehavior('Spin')).toEqual([crate])
    t.step(120)
    expect(crate.position.y).toBeCloseTo(0.5, 1)
    expect(() => t.game.spawn({ components: { mesh: { shape: 'blob' } } } as never)).toThrow(/invalid entity data/)
  })

  it('warns about misspelled hook names', async () => {
    const Typo = defineBehavior({ name: 'Typo', setup: () => ({ Update() {}, onDestroy() {} }) })
    const t = await setup([{ id: 'e', components: { behaviors: { Typo: {} } } }], [{ path: 'behaviors/Typo.ts', exports: { default: Typo } }])
    expect(t.warnings.join('\n')).toMatch(/"Update".*"update"/)
    expect(t.warnings.join('\n')).toMatch(/"onDestroy".*"destroy"/)
  })

  it('reports snapshot data with world transforms in degrees', async () => {
    const t = await setup([{ id: 'p', transform: { position: [1, 2, 3], rotation: [0, 90, 0] } }, { id: 'c', parent: 'p', transform: { position: [0, 0, -1] } }])
    const snap = t.world.snapshot('scenes/main.scene.json', 0, 0, false)
    const child = snap.entities.find((e) => e.id === 'c')!
    expect(child.position[0]).toBeCloseTo(0, 3)
    expect(child.position[2]).toBeCloseTo(3, 3)
    expect(child.rotation[1]).toBeCloseTo(90, 1)
    expect(snap.truncated).toBe(false)
  })

  it('matches watched props by id or name before the snapshot cap, tracking renames and absent targets', async () => {
    const props = Array.from({ length: SNAPSHOT_ENTITY_LIMIT }, (_, i) => ({ id: `prop${i}`, name: 'Stone' }))
    const t = await setup([...props, { id: 'late', name: 'Old oak' }])
    const snapshot = (watch?: string[]) => t.world.snapshot('s', 0, 0, false, watch)
    expect(snapshot().entities).toHaveLength(SNAPSHOT_ENTITY_LIMIT)
    expect(snapshot([]).truncated).toBe(true)
    expect(snapshot(['late', 'Old oak', 'late'])).toMatchObject({ truncated: false, entities: [{ id: 'late' }] })
    t.world.getEntity('late')!.name = 'New oak'
    expect(snapshot(['Old oak'])).toMatchObject({ truncated: false, entities: [] })
    expect(snapshot(['New oak'])).toMatchObject({ truncated: false, entities: [{ id: 'late' }] })
    expect(snapshot(['Stone']).truncated).toBe(false)
  })

  it('reserves watched ids and distinct names despite repeated names, and keeps default player priority', async () => {
    const props = Array.from({ length: SNAPSHOT_ENTITY_LIMIT + 2 }, (_, i) => ({ id: `prop${i}`, name: 'Stone' }))
    const t = await setup([...props, { id: 'late', name: 'Old oak' }, { id: 'hero', components: { tags: ['player'] } }])
    const last = props.at(-1)!.id
    const all = t.world.snapshot('s', 0, 0, false)
    expect(all.entities[0]?.id).toBe('hero')
    expect(all.entities.map((e) => e.id)).not.toContain(last)
    const watched = t.world.snapshot('s', 0, 0, false, ['Stone', last, 'Old oak'])
    expect(watched.truncated).toBe(true)
    expect(new Set(watched.entities.map((e) => e.id)).size).toBe(SNAPSHOT_ENTITY_LIMIT)
    expect(watched.entities.map((e) => e.id)).toEqual(expect.arrayContaining([last, 'late', 'prop0']))
  })
})

describe('fitting a camera to the view', () => {
  it('a zoomed camera made in code shows the same height however often the window changes', () => {
    const camera = new OrthographicCamera(-8, 8, 8, -8)
    camera.zoom = 2
    fitCameraToAspect(camera, 1)
    const height = camera.top
    for (const aspect of [16 / 9, 0.5, 1]) fitCameraToAspect(camera, aspect)
    expect(camera.top).toBe(height)
    // Another size given to it by the game counts from there.
    camera.top = 10
    camera.bottom = -10
    fitCameraToAspect(camera, 1)
    expect(camera.top).toBe(5)
  })
})
