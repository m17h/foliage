/**
 * Behaviors follow a hand move of their object in the paused game (SceneWorld.setTransform): one that
 * kept where its object started without an `edited` hook starts again from the new place when the move
 * ends; what it subscribed to and made while starting is not doubled; one that hears `edited`, or never
 * read where it is, keeps its state; one that cannot start again is reported for the next play.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Euler, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import type { GameMessage, HostMessage } from '@shared/play'
import { validateScene, type SceneDoc } from '@shared/scene'
import Collectible from '../../test-projects/capsule-rings/behaviors/Collectible'
import Wisp from '../../test-projects/lantern-platformer/behaviors/Wisp'
import Gem from '../../test-projects/lantern-platformer/behaviors/Gem'
import { defineBehavior } from '../behaviors'
import type { EditContext } from '../edit-link'
import { createTestGame, type TestGame } from '../testing'
import { createEditHost } from './host'

let current: TestGame | null = null
afterEach(() => {
  current?.dispose()
  current = null
})

const counts = { setups: 0, pings: 0, ticks: 0 }
let failNext = false

/** Keeps where it starts and stands 1 m right of it (like a bobbing pickup or a drifting light). */
const Hover = defineBehavior({
  name: 'Hover',
  setup({ entity, game }) {
    counts.setups++
    if (failNext && entity.position.x > 5) throw new Error('cannot start here')
    const center = entity.position.clone()
    game.events.on('ping', () => counts.pings++)
    game.spawn({ name: 'Glow', components: {} }, { parent: entity })
    return {
      update() {
        entity.position.x = center.x + 1
      },
    }
  },
})

/** Keeps its start too, but hears `edited` and takes the new place itself. */
const Listener = defineBehavior({
  name: 'Listener',
  setup({ entity }) {
    counts.setups++
    const center = entity.position.clone()
    return {
      edited(change) {
        if (change.transform) center.copy(entity.position)
      },
      update() {
        entity.position.y = center.y + 1
      },
    }
  },
})

/** Never reads where it is: counts frames. */
const Counter = defineBehavior({
  name: 'Counter',
  setup() {
    counts.setups++
    return {
      update() {
        counts.ticks++
      },
    }
  },
})

/** A character that falls and stands (the engine's character controller, no start kept). */
const Walker = defineBehavior({
  name: 'Walker',
  setup({ entity, game }) {
    counts.setups++
    const character = game.physics.addCharacter(entity)
    const velocity = new Vector3()
    return {
      fixedUpdate(dt) {
        velocity.y = character.grounded ? 0 : velocity.y - 20 * dt
        character.move(velocity, dt)
      },
    }
  },
})

/** A character written without `edited` that keeps where it starts: started again when moved by hand. */
const Runner = defineBehavior({
  name: 'Runner',
  setup({ entity, game }) {
    counts.setups++
    const home = entity.position.clone()
    const character = game.physics.addCharacter(entity)
    const velocity = new Vector3()
    return {
      get home() {
        return home
      },
      fixedUpdate(dt) {
        velocity.y = character.grounded ? 0 : velocity.y - 20 * dt
        character.move(velocity, dt)
      },
    }
  },
})

/** Takes its start lazily, in its first update (not while starting): nothing tells the engine it keeps it. */
const Lazy = defineBehavior({
  name: 'Lazy',
  setup({ entity, game }) {
    counts.setups++
    let home: Vector3 | null = null
    return {
      update() {
        home ??= entity.position.clone()
        entity.position.x = home.x + Math.sin(game.time.elapsed * 2) * 0.1
        entity.position.y = home.y
      },
    }
  },
})

/** Reads its start through object3D in setup (not noted), then slides back to it (a lerp home). */
const Homing = defineBehavior({
  name: 'Homing',
  setup({ entity }) {
    counts.setups++
    const home = entity.object3D.position.clone()
    return {
      update(dt) {
        entity.object3D.position.lerp(home, 1 - Math.exp(-12 * dt))
      },
    }
  },
})

/** Walks right forever from wherever it is (ordinary motion, keeps no start). */
const Strider = defineBehavior({
  name: 'Strider',
  setup({ entity }) {
    counts.setups++
    return {
      update(dt) {
        entity.object3D.position.x += 3 * dt
      },
    }
  },
})

/** Turns all the time (a spinning pickup): a hand turn is never taken for a snap back. */
const Spinner = defineBehavior({
  name: 'Spinner',
  setup({ entity }) {
    counts.setups++
    return {
      update(dt) {
        entity.object3D.rotation.y += 4 * dt
      },
    }
  },
})

const MODULES = [
  { path: 'behaviors/Collectible.ts', exports: { default: Collectible } },
  { path: 'behaviors/Wisp.ts', exports: { default: Wisp } },
  { path: 'behaviors/Gem.ts', exports: { default: Gem } },
  { path: 'behaviors/Walker.ts', exports: { default: Walker } },
  { path: 'behaviors/Runner.ts', exports: { default: Runner } },
  { path: 'behaviors/Hover.ts', exports: { default: Hover } },
  { path: 'behaviors/Listener.ts', exports: { default: Listener } },
  { path: 'behaviors/Counter.ts', exports: { default: Counter } },
  { path: 'behaviors/Lazy.ts', exports: { default: Lazy } },
  { path: 'behaviors/Homing.ts', exports: { default: Homing } },
  { path: 'behaviors/Strider.ts', exports: { default: Strider } },
  { path: 'behaviors/Spinner.ts', exports: { default: Spinner } },
]

async function rig(entities: unknown[]) {
  counts.setups = 0
  counts.pings = 0
  counts.ticks = 0
  failNext = false
  const raw = { entities }
  const t = (current = await createTestGame(raw, MODULES))
  const parsed = validateScene(raw)
  if (!parsed.ok) throw new Error(parsed.error)
  const doc: SceneDoc = parsed.doc
  const posted: GameMessage[] = []
  const camera = new PerspectiveCamera(50, 1, 0.1, 100)
  const ctx: EditContext = {
    world: t.world,
    physics: t.physics,
    view: { width: 800, height: 800, look: null } as unknown as EditContext['view'],
    ui: {} as HTMLElement,
    objects: { expandScene: async (d: SceneDoc) => d } as unknown as EditContext['objects'],
    post: (message) => posted.push(message),
    gameCamera: () => camera,
    setEditCamera: () => {},
    requestRender: () => {},
    sceneMode: () => doc.mode,
    scenePath: () => 'scenes/main.scene.json',
    sceneDoc: () => doc,
    paused: () => true,
    placeUi: () => {},
    warn: (message) => t.warnings.push(message),
  }
  const host = createEditHost(ctx)
  const send = async (message: HostMessage) => {
    host.handle(message)
    await host.settled()
  }
  return { t, posted, send }
}

describe('behaviors follow a hand move of their object', () => {
  it('starts a behavior that kept its start again from the new place, once the move ends', async () => {
    const { t, send } = await rig([{ id: 'wisp', components: { behaviors: { Hover: {} } } }])
    t.step(2)
    const wisp = t.world.getEntity('wisp')!
    expect(wisp.position.x).toBe(1)
    // While dragging nothing starts again; at the end it does.
    await send({ type: 'set-transform', entityId: 'wisp', position: [10, 2, 0], final: false })
    expect(counts.setups).toBe(1)
    await send({ type: 'set-transform', entityId: 'wisp', position: [10, 2, 0], final: true })
    expect(counts.setups).toBe(2)
    // Continue: it goes on around the new place, not back to the old one.
    t.step(2)
    expect(wisp.position.x).toBe(11)
    expect(wisp.position.y).toBe(2)
    expect(wisp.get('Hover')).not.toBeNull()
  })

  it('does not double what it subscribed to or made while starting', async () => {
    const { t, send } = await rig([{ id: 'wisp', components: { behaviors: { Hover: {} } } }])
    await send({ type: 'set-transform', entityId: 'wisp', position: [3, 0, 0], final: true })
    await send({ type: 'set-transform', entityId: 'wisp', position: [4, 0, 0], final: true })
    t.events.emit('ping')
    expect(counts.pings).toBe(1)
    const glows = t.world.list.filter((e) => e.name === 'Glow' && !e.destroyed)
    expect(glows).toHaveLength(1)
    expect(glows[0]!.parent?.id).toBe('wisp')
  })

  it('leaves behaviors that hear edited, or never read where they are, as they are', async () => {
    const { t, send } = await rig([
      { id: 'lamp', components: { behaviors: { Listener: {} } } },
      { id: 'clock', components: { behaviors: { Counter: {} } } },
    ])
    t.step(3)
    expect(counts.setups).toBe(2)
    await send({ type: 'set-transform', entityId: 'lamp', position: [0, 5, 0], final: true })
    await send({ type: 'set-transform', entityId: 'clock', position: [7, 0, 0], final: true })
    expect(counts.setups).toBe(2)
    t.step(1)
    expect(t.world.getEntity('lamp')!.position.y).toBe(6)
    expect(counts.ticks).toBe(4)
  })

  it('says the behavior shows only next play when it cannot start again there', async () => {
    const { t, send, posted } = await rig([{ id: 'wisp', name: 'Wisp', components: { behaviors: { Hover: {} } } }])
    failNext = true
    await send({ type: 'set-transform', entityId: 'wisp', position: [9, 0, 0], final: true })
    expect(posted).toContainEqual({ type: 'edit-applied', entityId: 'wisp', later: ['behaviors'] })
    expect(t.errors.some((e) => e.message.includes('cannot start here'))).toBe(true)
    // The rest of the game goes on.
    t.step(2)
    expect(t.world.getEntity('wisp')!.position.x).toBe(9)
  })
})

describe('characters placed by hand', () => {
  const ground = { id: 'ground', transform: { position: [0, -0.5, 0], scale: [40, 1, 40] }, components: { mesh: { shape: 'box' }, collider: {} } }
  const player = (y: number) => ({ id: 'player', transform: { position: [0, y, 0] }, components: { body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.5, 1.8, 0.5] }, behaviors: { Walker: {} } } })

  it('show exactly where they are put ("Start here" finishes) and stand there after Continue', async () => {
    const { t, send } = await rig([ground, player(1.5)])
    t.step(90)
    const entity = t.world.getEntity('player')!
    const rest = entity.position.y
    expect(rest).toBeGreaterThan(0.85)
    expect(rest).toBeLessThan(1)
    // "Start here" sends where it stands: the paused game shows it there, not 4 cm higher, again and again.
    for (let i = 0; i < 3; i++) {
      await send({ type: 'set-transform', entityId: 'player', position: [0, rest, 0], final: true })
      expect(entity.position.y).toBeCloseTo(rest, 6)
      const at = entity.body!.raw.translation()
      expect(at.y).toBeCloseTo(rest, 5)
    }
    // Continue: it stands where it stood.
    t.step(60)
    expect(entity.position.y).toBeCloseTo(rest, 2)
    expect(entity.position.x).toBeCloseTo(0, 4)
    // Its behavior read nothing of where it is (the engine's character did): it was not started again.
    expect(counts.setups).toBe(1)
  })

  it('are freed from the ground at their next move when put into it, and settle on it', async () => {
    const { t, send } = await rig([ground, player(1.5)])
    t.step(90)
    const entity = t.world.getEntity('player')!
    const rest = entity.position.y
    await send({ type: 'set-transform', entityId: 'player', position: [1, 0.5, 0], final: true })
    expect(entity.position.y).toBeCloseTo(0.5, 6)
    t.step(1)
    expect(entity.position.y).toBeGreaterThan(0.85)
    t.step(60)
    expect(entity.position.y).toBeCloseTo(rest, 2)
    expect(entity.position.x).toBeCloseTo(1, 4)
  })

  it('started again by a hand move, still show exactly where they were put', async () => {
    const { t, send } = await rig([ground, { ...player(1.5), components: { ...player(1.5).components, behaviors: { Runner: {} } } }])
    t.step(90)
    const entity = t.world.getEntity('player')!
    const rest = entity.position.y
    await send({ type: 'set-transform', entityId: 'player', position: [3, rest, 0], final: true })
    expect(counts.setups).toBe(2)
    expect(entity.position.y).toBeCloseTo(rest, 6)
    expect((entity.get('Runner') as { home: Vector3 }).home.x).toBe(3)
    t.step(60)
    expect(entity.position.y).toBeCloseTo(rest, 2)
  })
})

describe("the demos' moving things follow a hand move", () => {
  it('a raised ring, a moved wisp and a moved gem go on from their new place after Continue', async () => {
    const { t, send } = await rig([
      { id: 'ring', transform: { position: [0, 1, 0] }, components: { behaviors: { Collectible: {} } } },
      { id: 'wisp', transform: { position: [0, 2, 0] }, components: { behaviors: { Wisp: {} } } },
      { id: 'gem', transform: { position: [5, 1, 0] }, components: { behaviors: { Gem: {} } } },
    ])
    t.step(45)
    const hooks = ['ring', 'wisp', 'gem'].map((id) => t.world.getEntity(id)!.instances[0]!.hooks)
    await send({ type: 'set-transform', entityId: 'ring', position: [0, 2.46, 0], final: true })
    await send({ type: 'set-transform', entityId: 'wisp', position: [8.625, 2.625, 0], final: true })
    await send({ type: 'set-transform', entityId: 'gem', position: [5, 3, 0], final: true })
    // Their own `edited` takes the new place: nothing starts again.
    hooks.forEach((h, i) => expect(t.world.getEntity(['ring', 'wisp', 'gem'][i]!)!.instances[0]!.hooks).toBe(h))
    t.step(1)
    const ring = t.world.getEntity('ring')!.position
    const wisp = t.world.getEntity('wisp')!.position
    const gem = t.world.getEntity('gem')!.position
    // Right after Continue: where they were put (no jump), and they keep moving around there.
    expect(ring.y).toBeCloseTo(2.46, 1)
    expect(wisp.x).toBeCloseTo(8.625, 1)
    expect(wisp.y).toBeCloseTo(2.625, 1)
    expect(gem.y).toBeCloseTo(3, 1)
    for (let i = 0; i < 120; i++) {
      t.step(1)
      expect(Math.abs(ring.y - 2.46)).toBeLessThanOrEqual(0.15 + 1e-9)
      expect(Math.abs(gem.y - 3)).toBeLessThanOrEqual(0.12 + 1e-9)
      expect(Math.abs(wisp.x - 8.625)).toBeLessThanOrEqual(1.5 + 1e-9)
    }
  })
})

describe('behaviors that ignore a hand move are caught after Continue', () => {
  const snaps = (posted: GameMessage[]) => posted.filter((m) => m.type === 'snapped-back')

  it('a behavior that takes its start lazily in update is restarted where it was put, once, and reported', async () => {
    const { t, send, posted } = await rig([{ id: 'lamp', name: 'Lamp', transform: { position: [0, 1, 0] }, components: { behaviors: { Lazy: {} } } }])
    t.step(10)
    const lamp = t.world.getEntity('lamp')!
    // It read nothing while starting: the hand move alone does not restart it.
    await send({ type: 'set-transform', entityId: 'lamp', position: [4, 3, 0], final: true })
    expect(counts.setups).toBe(1)
    // Continue: its first update takes it back, and it stays there; the watch puts it where it was put
    // and starts it there (within a fifth of a second).
    t.step(1)
    expect(lamp.position.y).toBeCloseTo(1, 6)
    t.step(14)
    expect(counts.setups).toBe(2)
    expect(lamp.position.y).toBeCloseTo(3, 6)
    expect(snaps(posted)).toEqual([{ type: 'snapped-back', entityId: 'lamp', entityName: 'Lamp', behavior: 'Lazy', source: 'behaviors/Lazy.ts', restarted: true }])
    t.step(60)
    expect(lamp.position.y).toBeCloseTo(3, 6)
    expect(Math.abs(lamp.position.x - 4)).toBeLessThanOrEqual(0.1 + 1e-9)
    expect(counts.setups).toBe(2)
    expect(snaps(posted)).toHaveLength(1)
  })

  it('a behavior that slides back to a start read through object3D is caught too', async () => {
    const { t, send, posted } = await rig([{ id: 'drone', name: 'Drone', transform: { position: [0, 2, 0] }, components: { behaviors: { Homing: {} } } }])
    t.step(5)
    await send({ type: 'set-transform', entityId: 'drone', position: [0, 2, 6], final: true })
    t.step(30)
    expect(snaps(posted)).toHaveLength(1)
    expect(counts.setups).toBe(2)
    const drone = t.world.getEntity('drone')!
    t.step(60)
    expect(drone.position.z).toBeCloseTo(6, 3)
  })

  it('leaves ordinary motion, physics, spinning and moves that are undone alone', async () => {
    const { t, send, posted } = await rig([
      { id: 'ground', transform: { position: [0, -0.5, 0], scale: [40, 1, 40] }, components: { mesh: { shape: 'box' }, collider: {} } },
      // Walks right: moved left by hand, it walks right again (toward where it was), but by its own speed.
      { id: 'walker', transform: { position: [0, 1, 5] }, components: { behaviors: { Strider: {} } } },
      // A crate lifted by hand falls back toward where it was: physics, not a behavior.
      { id: 'crate', transform: { position: [3, 0.5, 0] }, components: { mesh: { shape: 'box' }, body: { kind: 'dynamic' }, collider: {}, behaviors: { Counter: {} } } },
      // Turned by hand while it spins.
      { id: 'coin', transform: { position: [-3, 1, 0] }, components: { behaviors: { Spinner: {} } } },
      // Moved, then undone (moved back) before Continue.
      { id: 'lamp', transform: { position: [0, 1, -5] }, components: { behaviors: { Lazy: {} } } },
    ])
    t.step(30)
    const walker = t.world.getEntity('walker')!
    await send({ type: 'set-transform', entityId: 'walker', position: [walker.position.x - 0.5, 1, 5], final: true })
    await send({ type: 'set-transform', entityId: 'crate', position: [3, 2.5, 0], final: true })
    const coin = t.world.getEntity('coin')!
    const turned = coin.object3D.quaternion.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -0.4))
    await send({ type: 'set-transform', entityId: 'coin', rotation: [0, (new Euler().setFromQuaternion(turned).y * 180) / Math.PI, 0], final: true })
    const lamp = t.world.getEntity('lamp')!
    const was = lamp.position.toArray()
    await send({ type: 'set-transform', entityId: 'lamp', position: [6, 1, -5], final: true })
    await send({ type: 'set-transform', entityId: 'lamp', position: was, final: true })
    const setups = counts.setups
    t.step(60)
    expect(snaps(posted)).toEqual([])
    expect(counts.setups).toBe(setups)
    expect(t.world.getEntity('crate')!.position.y).toBeLessThan(1)
  })

  it('a hand move while the game plays is watched as well; a behavior with edited keeps its own way', async () => {
    const { t, send, posted } = await rig([
      { id: 'lamp', transform: { position: [0, 1, 0] }, components: { behaviors: { Lazy: {} } } },
      { id: 'light', transform: { position: [0, 1, 3] }, components: { behaviors: { Listener: {} } } },
    ])
    t.step(3)
    await send({ type: 'set-transform', entityId: 'light', position: [2, 4, 3], final: true })
    t.step(2)
    await send({ type: 'set-transform', entityId: 'lamp', position: [-2, 1, 0], final: true })
    t.step(20)
    expect(snaps(posted).map((m) => (m as { entityId: string }).entityId)).toEqual(['lamp'])
    expect(t.world.getEntity('light')!.position.y).toBe(5)
  })
})
