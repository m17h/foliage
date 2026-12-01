/**
 * Joints at runtime (physics/joints.ts) with real physics: hinge limits and
 * motors, rope length, sliders, 2D on the plane, spawning and copies,
 * destroying one side, live setting changes, missing targets and bodies,
 * and rope bridges with a character walking across (no NaN, no explosion).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { createTestGame, type TestGame } from '../testing'
import { defineBehavior } from '../behaviors'
import { makeChain } from '@shared/joint/chain'
import type { Entity as SceneEntity } from '@shared/scene'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const scene = (entities: unknown[], mode: '2d' | '3d' = '3d', gravity: [number, number, number] = [0, -9.81, 0]) => ({ format: 'foliage.scene', name: 'Joints', mode, gravity, entities })
const e = (id: string) => t!.world.getEntity(id)!
const at = (id: string) => e(id).getWorldPosition(new Vector3())
const finite = (v: Vector3) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)

const frame = { id: 'frame', name: 'Frame', transform: { position: [0, 1, 0], scale: [0.2, 2, 0.2] }, components: { mesh: { shape: 'box' }, collider: {} } }
const door = (joint: Record<string, unknown>) => ({
  id: 'door', name: 'Door', transform: { position: [0.6, 1, 0], scale: [1, 2, 0.1] },
  components: { mesh: { shape: 'box' }, body: { kind: 'dynamic', mass: 5 }, collider: {}, joint: { kind: 'hinge', to: 'frame', anchor: [-0.5, 0, 0], ...joint } },
})

describe('hinge', () => {
  it('swings a door around its edge and stops at its limits', async () => {
    t = await createTestGame(scene([frame, door({ limits: [-90, 45] })]))
    const joint = e('door').joint!
    expect(joint.connected).toBe(true)
    expect(joint.kind).toBe('hinge')
    expect(joint.target?.id).toBe('frame')
    expect(joint.angle).toBeCloseTo(0, 3)
    // Push it open both ways: it never passes its limits and its edge stays on the frame.
    e('door').body!.angularVelocity.set(0, 6, 0)
    let most = 0
    for (let i = 0; i < 120; i++) {
      t.step()
      most = Math.max(most, e('door').joint!.angle)
    }
    expect(most).toBeLessThan(50)
    expect(most).toBeGreaterThan(40)
    e('door').body!.angularVelocity.set(0, -8, 0)
    let least = 0
    for (let i = 0; i < 120; i++) {
      t.step()
      least = Math.min(least, joint.angle)
    }
    expect(least).toBeGreaterThan(-96)
    expect(least).toBeLessThan(-80)
    const ends = (joint as unknown as { anchors(): [Vector3, Vector3] }).anchors()
    expect(ends[0].distanceTo(ends[1])).toBeLessThan(0.03)
    expect(ends[0].x).toBeCloseTo(0.1, 1)
  })

  it('turns by its motor, and the motor and limits change live from code', async () => {
    t = await createTestGame(scene([frame, door({ motorSpeed: 90, motorStrength: 1000 })], '3d', [0, 0, 0]))
    t.step(30)
    // Half a second at 90°/s.
    expect(e('door').joint!.angle).toBeGreaterThan(30)
    expect(e('door').joint!.angle).toBeLessThan(55)
    const joint = e('door').joint!
    joint.motorSpeed = -90
    t.step(60)
    expect(joint.angle).toBeLessThan(0)
    joint.limits = [-20, 20]
    t.step(60)
    expect(joint.angle).toBeGreaterThan(-25)
    expect(joint.connected).toBe(true)
    expect(t.errors).toEqual([])
  })

  it('a weak motor cannot lift a heavy drawbridge; a strong one can', async () => {
    const bridge = (strength: number) => ({
      id: 'deck', name: 'Deck', transform: { position: [2, 0.5, 0], scale: [4, 0.2, 2] },
      components: { mesh: { shape: 'box' }, body: { kind: 'dynamic', mass: 50 }, collider: {}, joint: { kind: 'hinge', anchor: [-0.5, 0, 0], axis: [0, 0, 1], limits: [0, 80], motorSpeed: 30, motorStrength: strength } },
    })
    t = await createTestGame(scene([bridge(1)]))
    t.step(120)
    expect(e('deck').joint!.angle).toBeLessThan(5)
    t.dispose()
    t = await createTestGame(scene([bridge(100000)]))
    t.step(240)
    expect(e('deck').joint!.angle).toBeGreaterThan(60)
  })

  it('springs back to its rest angle (a saloon door)', async () => {
    t = await createTestGame(scene([frame, door({ spring: 40 })], '3d', [0, 0, 0]))
    e('door').body!.angularVelocity.set(0, 8, 0)
    t.step(10)
    expect(Math.abs(e('door').joint!.angle)).toBeGreaterThan(10)
    t.step(300)
    expect(Math.abs(e('door').joint!.angle)).toBeLessThan(3)
  })

  it('a pendulum hanging from the world swings and keeps its length', async () => {
    // Starts lying flat out from its pivot at (0, 3, 0).
    t = await createTestGame(scene([
      { id: 'bob', name: 'Bob', transform: { position: [1, 3, 0], scale: [2, 0.2, 0.2] }, components: { mesh: { shape: 'box' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'hinge', anchor: [-0.5, 0, 0], axis: [0, 0, 1] } } },
    ]))
    const pivot = new Vector3(0, 3, 0)
    let lowest = Infinity
    for (let i = 0; i < 90; i++) {
      t.step()
      const p = at('bob')
      expect(finite(p)).toBe(true)
      expect(p.distanceTo(pivot)).toBeCloseTo(1, 1)
      lowest = Math.min(lowest, p.y)
    }
    // It swung down through the bottom.
    expect(lowest).toBeLessThan(2.1)
  })
})

describe('rope, spring, ball, weld and slider', () => {
  it('a rope to a world point never gets longer than its length', async () => {
    t = await createTestGame(scene([
      { id: 'ball', name: 'Ball', transform: { position: [1, 4, 0], scale: [0.4, 0.4, 0.4] }, components: { mesh: { shape: 'sphere' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'rope', targetAnchor: [0, 5, 0], length: 3 } } },
    ]))
    const hook = new Vector3(0, 5, 0)
    let longest = 0
    for (let i = 0; i < 240; i++) {
      t.step()
      longest = Math.max(longest, at('ball').distanceTo(hook))
    }
    expect(longest).toBeLessThan(3.08)
    expect(longest).toBeGreaterThan(2.8)
    expect(e('ball').joint!.distance).toBeLessThan(3.08)
  })

  it('a rope to an object ties to its origin; its length defaults to the distance at the start', async () => {
    t = await createTestGame(scene([
      { id: 'hook', name: 'Hook', transform: { position: [0, 6, 0] }, components: { mesh: { shape: 'sphere' }, collider: {} } },
      { id: 'lamp', name: 'Lamp', transform: { position: [0, 4, 0], scale: [0.3, 0.3, 0.3] }, components: { mesh: { shape: 'sphere' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'rope', to: 'hook' } } },
    ]))
    t.step(120)
    expect(at('lamp').y).toBeGreaterThan(3.9)
    expect(at('lamp').distanceTo(new Vector3(0, 6, 0))).toBeLessThan(2.05)
  })

  it('a spring bounces back toward its length', async () => {
    t = await createTestGame(scene([
      { id: 'w', name: 'Weight', transform: { position: [0, 3, 0], scale: [0.3, 0.3, 0.3] }, components: { mesh: { shape: 'sphere' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'spring', targetAnchor: [0, 5, 0], length: 2, spring: 200 } } },
    ]))
    t.step(400)
    const y = at('w').y
    expect(finite(at('w'))).toBe(true)
    // Hangs a little below its relaxed length (gravity), not on the floor.
    expect(y).toBeLessThan(3.05)
    expect(y).toBeGreaterThan(2)
  })

  it('a weld holds two bodies together as they were; a ball joint lets it turn but not part', async () => {
    t = await createTestGame(scene([
      { id: 'a', name: 'A', transform: { position: [0, 5, 0] }, components: { mesh: { shape: 'box' }, body: { kind: 'dynamic' }, collider: {} } },
      { id: 'b', name: 'B', transform: { position: [1, 5, 0], rotation: [0, 0, 30] }, components: { mesh: { shape: 'box' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'fixed', to: 'a' } } },
      { id: 'c', name: 'C', transform: { position: [5, 5, 0], scale: [0.3, 1, 0.3] }, components: { mesh: { shape: 'box' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'ball', anchor: [0, 0.5, 0] } } },
    ], '3d', [0, -9.81, 0]))
    e('c').body!.velocity.set(2, 0, 1)
    t.step(30)
    const offset = at('b').sub(at('a'))
    expect(offset.length()).toBeCloseTo(1, 1)
    expect(at('a').y).toBeLessThan(4.5)
    expect(at('c').distanceTo(new Vector3(5, 5.5, 0))).toBeCloseTo(0.5, 1)
  })

  it('a slider moves only along its axis, within its limits', async () => {
    t = await createTestGame(scene([
      { id: 'lift', name: 'Lift', transform: { position: [0, 2, 0] }, components: { mesh: { shape: 'box' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'slider', axis: [0, 1, 0], limits: [-1, 3], motorSpeed: 1, motorStrength: 500 } } },
    ]))
    t.step(60)
    expect(e('lift').joint!.position).toBeGreaterThan(0.7)
    expect(at('lift').x).toBeCloseTo(0, 2)
    expect(at('lift').z).toBeCloseTo(0, 2)
    t.step(300)
    expect(e('lift').joint!.position).toBeLessThan(3.05)
    e('lift').joint!.motorStrength = 0
    t.step(300)
    // Falls back to its lower limit.
    expect(e('lift').joint!.position).toBeGreaterThan(-1.05)
    expect(e('lift').joint!.position).toBeLessThan(-0.9)
  })
})

describe('2D', () => {
  it('a hinge turns around Z on the plane and a slider stays in the plane', async () => {
    t = await createTestGame(scene([
      { id: 'arm', name: 'Arm', transform: { position: [1, 3, 5], scale: [2, 0.2, 1] }, components: { sprite: { image: '' }, body: { kind: 'dynamic' }, collider: { shape: 'box' }, joint: { kind: 'hinge', anchor: [-0.5, 0, 0], axis: [0, 1, 0] } } },
      { id: 'slide', name: 'Slide', transform: { position: [6, 3, 0] }, components: { sprite: { image: '' }, body: { kind: 'dynamic' }, collider: { shape: 'box' }, joint: { kind: 'slider', axis: [1, -1, 1], limits: [0, 2] } } },
    ], '2d'))
    let lowest = Infinity
    for (let i = 0; i < 60; i++) {
      t.step()
      lowest = Math.min(lowest, at('arm').y)
      const body = e('arm').body!.raw.translation()
      expect(body.z).toBe(0)
    }
    // Swung down around the pivot at (0, 3): the 2D hinge ignores the 3D axis it was given.
    expect(lowest).toBeLessThan(2.2)
    expect(at('arm').distanceTo(new Vector3(0, 3, at('arm').z))).toBeCloseTo(1, 1)
    // Draw order (z) is kept.
    expect(at('arm').z).toBe(5)
    expect(Math.abs(e('arm').joint!.angle)).toBeGreaterThan(45)
    const s = at('slide')
    // Slid down its diagonal (the axis loses its Z), within 2 m.
    expect(e('slide').joint!.position).toBeGreaterThan(1.9)
    expect(e('slide').joint!.position).toBeLessThan(2.05)
    expect(s.x - 6).toBeCloseTo(3 - s.y, 1)
  })
})

describe('lifecycle', () => {
  it('destroying either side lets go without errors', async () => {
    t = await createTestGame(scene([
      { id: 'hook', name: 'Hook', transform: { position: [0, 6, 0] }, components: { mesh: { shape: 'sphere' }, body: { kind: 'kinematic' }, collider: {} } },
      { id: 'lamp', name: 'Lamp', transform: { position: [0, 4, 0] }, components: { mesh: { shape: 'sphere' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'rope', to: 'hook' } } },
      { id: 'lamp2', name: 'Lamp 2', transform: { position: [3, 4, 0] }, components: { mesh: { shape: 'sphere' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'ball', to: 'hook2' } } },
      { id: 'hook2', name: 'Hook 2', transform: { position: [3, 6, 0] }, components: { mesh: { shape: 'sphere' }, collider: {} } },
    ]))
    t.step(30)
    expect(at('lamp').y).toBeGreaterThan(3.9)
    const joint = e('lamp').joint!
    e('hook').destroy()
    expect(joint.connected).toBe(false)
    t.step(60)
    expect(at('lamp').y).toBeLessThan(0)
    // The holder destroyed: its joint goes with it.
    e('lamp2').destroy()
    t.step(10)
    expect(t.world.joints.joints.has(e('hook2') as never)).toBe(false)
    expect([...t.world.joints.joints.keys()].map((k) => k.id)).toEqual(['lamp'])
    expect(t.errors).toEqual([])
  })

  it('a missing target or a missing body warns and does not crash', async () => {
    t = await createTestGame(scene([
      { id: 'a', name: 'Lost', transform: { position: [0, 4, 0] }, components: { mesh: { shape: 'box' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'hinge', to: 'nowhere' } } },
      { id: 'b', name: 'Bodiless', transform: { position: [3, 4, 0] }, components: { mesh: { shape: 'box' }, joint: { kind: 'rope', length: 2 } } },
    ]))
    t.step(10)
    expect(e('a').joint!.connected).toBe(false)
    expect(e('b').joint!.connected).toBe(false)
    expect(t.warnings.some((w) => w.includes('"Lost"') && w.includes('"nowhere"'))).toBe(true)
    expect(t.warnings.some((w) => w.includes('"Bodiless"') && w.includes('no physics body'))).toBe(true)
    expect(t.errors).toEqual([])
  })

  it('copies connect to their own parts; a clone of one piece keeps its partner', async () => {
    const chain = makeChain({ style: 'chain', count: 3, at: [0, 6, 0], newId: (() => { let n = 0; return () => `c${n++}` })() })
    t = await createTestGame(scene(chain))
    t.step(5)
    const copy = e('c0').clone({ position: [10, 6, 0] })
    t.step(60)
    const links = copy.children
    expect(links.length).toBe(3)
    // The copy's second link holds the copy's first, not the original's.
    expect(links[1]!.joint!.target).toBe(links[0])
    expect(links[0]!.getWorldPosition(new Vector3()).x).toBeCloseTo(10, 0)
    expect(links[2]!.getWorldPosition(new Vector3()).y).toBeGreaterThan(2)
    // One piece cloned alone keeps its partner.
    const extra = e('c2').clone()
    expect(extra.joint!.target?.id).toBe('c1')
    // Spawned from code with a joint naming an object in the scene.
    const spawned = t.game.spawn({ name: 'Bell', transform: { position: [0, 2, 3] }, components: { mesh: { shape: 'sphere' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'rope', to: 'c3', length: 1 } } })
    t.step(30)
    expect(spawned.joint!.target?.id).toBe('c3')
    expect(t.errors).toEqual([])
  })

  it('parts of a placed copy of a reusable object connect within their copy', async () => {
    t = await createTestGame(scene([
      { id: 'lamp', name: 'Lamp', transform: { position: [0, 5, 0] }, components: { mesh: { shape: 'box' }, collider: {} } },
      { id: 'lamp/shade', name: 'Shade', parent: 'lamp', transform: { position: [0, -1, 0], scale: [0.4, 0.4, 0.4] }, components: { mesh: { shape: 'sphere' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'rope', to: 'hook' } } },
      { id: 'lamp/hook', name: 'Hook', parent: 'lamp', transform: { position: [0, 0.6, 0] }, components: { mesh: { shape: 'sphere' }, collider: {} } },
      { id: 'hook', name: 'Other hook', transform: { position: [9, 9, 0] }, components: {} },
    ]))
    expect(e('lamp/shade').joint!.target?.id).toBe('lamp/hook')
  })

  it('physics.connect and live changes from the editor remake the joint where things are', async () => {
    t = await createTestGame(scene([
      { id: 'ball', name: 'Ball', transform: { position: [0, 4, 0], scale: [0.4, 0.4, 0.4] }, components: { mesh: { shape: 'sphere' }, body: { kind: 'dynamic' }, collider: {} } },
    ]))
    const joint = t.game.physics.connect(e('ball'), { kind: 'rope', targetAnchor: [0, 6, 0], length: 3 })
    expect(e('ball').joint).toBe(joint)
    t.step(120)
    expect(at('ball').y).toBeGreaterThan(2.9)
    // The editor shortens the rope during Play.
    expect(t.world.setJoint('ball', { kind: 'rope', targetAnchor: [0, 6, 0], length: 1 })).toBe(true)
    expect(joint.connected).toBe(false)
    t.step(240)
    expect(at('ball').y).toBeGreaterThan(4.9)
    expect(e('ball').joint!.distance).toBeLessThan(1.05)
    expect((e('ball').data('joint') as { length: number }).length).toBe(1)
    // joint.set from code: longer again.
    e('ball').joint!.set({ length: 2 })
    t.step(240)
    expect(at('ball').y).toBeLessThan(4.2)
    // Removed: falls.
    t.world.setJoint('ball', null)
    expect(e('ball').joint).toBe(null)
    t.step(60)
    expect(at('ball').y).toBeLessThan(2)
    expect(() => t!.game.physics.connect(e('ball'), { kind: 'wobble' })).toThrow(/Unknown joint kind/)
  })

  it('break() lets go for good', async () => {
    t = await createTestGame(scene([
      { id: 'ball', name: 'Ball', transform: { position: [0, 4, 0] }, components: { mesh: { shape: 'sphere' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'rope', targetAnchor: [0, 6, 0] } } },
    ]))
    t.step(10)
    const joint = e('ball').joint!
    joint.break()
    expect(joint.connected).toBe(false)
    expect(e('ball').joint).toBe(null)
    t.step(60)
    expect(at('ball').y).toBeLessThan(2)
  })
})

/** Walks a character across along +X at `speed` with gravity (its own simple controller). */
const Walker = defineBehavior({
  name: 'Walker',
  setup({ entity, game }) {
    const character = game.physics.addCharacter(entity)
    let fall = 0
    return {
      fixedUpdate(dt: number) {
        fall = character.grounded ? -1 : fall - 9.81 * dt
        character.move(new Vector3(2.5, fall, 0), dt)
      },
    }
  },
})

function bridgeScene(mode: '2d' | '3d', walker: { transform: unknown; components: unknown }, extra: unknown[] = []) {
  let n = 0
  const pieces = makeChain({ style: 'bridge', mode, count: 10, length: 10, at: [0, 0, 0], newId: () => `p${n++}` })
  const ground = (id: string, x: number): SceneEntity => ({ id, name: id, parent: null, enabled: true, transform: { position: [x, -0.5, 0], rotation: [0, 0, 0], scale: [6, 1, 4] }, components: { mesh: { shape: 'box' }, collider: { shape: 'box' } } as never })
  return scene([ground('left-ground', -3.5), ground('right-ground', 13.5), ...pieces, { id: 'walker', name: 'Walker', ...walker }, ...extra], mode)
}

const SIMPLE_WALKER = { transform: { position: [-2, 0.95, 0] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic', mass: 70 }, collider: { shape: 'capsule', size: [0.5, 1.8, 0.5] }, behaviors: { Walker: {} } } }

/** Steps until the walker is across (or 8 s), checking every plank and the walker; returns how it went. */
function crossBridge(stepsBefore?: (i: number) => void) {
  const planks = [...t!.world.entities.values()].filter((p) => p.name.startsWith('Plank'))
  expect(planks.length).toBe(10)
  for (const plank of planks) expect(plank.joint!.connected).toBe(true)
  let lowestWalker = Infinity
  let lowestPlank = Infinity
  let fastest = 0
  // Jitter: how far it moves up and down in one step while on the bridge.
  let bounce = 0
  let lastY = at('walker').y
  for (let i = 0; i < 60 * 8; i++) {
    stepsBefore?.(i)
    t!.step()
    const w = at('walker')
    expect(finite(w)).toBe(true)
    lowestWalker = Math.min(lowestWalker, w.y)
    if (w.x > 0.5 && w.x < 9.5) bounce = Math.max(bounce, Math.abs(w.y - lastY))
    lastY = w.y
    for (const plank of planks) {
      const p = plank.getWorldPosition(new Vector3())
      expect(finite(p)).toBe(true)
      lowestPlank = Math.min(lowestPlank, p.y)
      fastest = Math.max(fastest, plank.body!.velocity.length())
    }
    if (w.x > 11.5) break
  }
  // Every plank is still joined to its neighbor.
  for (const plank of planks) {
    const ends = (plank.joint as unknown as { anchors(): [Vector3, Vector3] }).anchors()
    expect(ends[0].distanceTo(ends[1])).toBeLessThan(0.1)
  }
  return { x: at('walker').x, lowestWalker, lowestPlank, fastest, bounce }
}

describe('rope bridge stability', () => {
  for (const mode of ['3d', '2d'] as const) {
    it(`a 10-plank bridge holds a character walking across (${mode})`, async () => {
      t = await createTestGame(bridgeScene(mode, SIMPLE_WALKER), [{ path: 'behaviors/Walker.ts', exports: { default: Walker } }])
      const run = crossBridge()
      // Across, never fallen through, the deck sagging under it but not torn apart or flung.
      expect(run.x).toBeGreaterThan(11.5)
      expect(run.lowestWalker).toBeGreaterThan(-0.6)
      expect(run.lowestPlank).toBeGreaterThan(-1.5)
      expect(run.fastest).toBeLessThan(6)
      // Its crude controller snaps down a little at the joins; the engine's characters below are smoother.
      expect(run.bounce).toBeLessThan(0.06)
      expect(t.errors).toEqual([])
    })
  }

  it('the engine platformer hero runs across a 2D rope bridge', async () => {
    t = await createTestGame(bridgeScene('2d', { transform: { position: [-2, 0.05, 0] }, components: { body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.5, 1.5, 0.5], offset: [0, 0.75, 0] }, tags: ['player'], behaviors: { PlatformerCharacter: { footsteps: false } } } }))
    t.input.applySynthetic([{ kind: 'key', code: 'KeyD', down: true }])
    const run = crossBridge()
    expect(run.x).toBeGreaterThan(11.5)
    expect(run.lowestWalker).toBeGreaterThan(-1.5)
    expect(run.fastest).toBeLessThan(6)
    expect(run.bounce).toBeLessThan(0.04)
    expect(t.errors).toEqual([])
  })

  it('the engine third-person hero walks across a 3D rope bridge', async () => {
    t = await createTestGame(bridgeScene('3d', { transform: { position: [-2, 0.55, 0], rotation: [0, -90, 0] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { ThirdPersonCharacter: {} } } }, [{ id: 'cam', name: 'Camera', transform: { position: [-8, 3, 0] }, components: { camera: {}, behaviors: { ThirdPersonCamera: {} } } }]))
    t.input.applySynthetic([{ kind: 'action', id: 'move', value: [0, 1] }])
    const run = crossBridge()
    expect(run.x).toBeGreaterThan(11.5)
    expect(run.lowestWalker).toBeGreaterThan(-1.5)
    expect(run.fastest).toBeLessThan(6)
    expect(run.bounce).toBeLessThan(0.04)
    expect(t.errors).toEqual([])
  })

  it('a hanging chain settles straight down', async () => {
    let n = 0
    t = await createTestGame(scene(makeChain({ style: 'chain', count: 8, length: 4, at: [0, 6, 0], newId: () => `l${n++}` })))
    e('l8').body!.velocity.set(4, 0, 2)
    t.step(60 * 6)
    const bottom = at('l8')
    expect(finite(bottom)).toBe(true)
    expect(bottom.y).toBeLessThan(2.5)
    expect(bottom.y).toBeGreaterThan(1.5)
    expect(bottom.distanceTo(new Vector3(0, 6, 0))).toBeLessThan(4.1)
  })
})

describe('2D bodies held by joints', () => {
  it('stay on the plane, keep a flip, and get their plane locks back when the joint goes', async () => {
    t = await createTestGame(scene([
      { id: 'flag', name: 'Flag', transform: { position: [1, 3, 2], rotation: [0, 180, 0], scale: [2, 0.2, 1] }, components: { sprite: { image: '' }, body: { kind: 'dynamic' }, collider: { shape: 'box' }, joint: { kind: 'hinge', anchor: [0.5, 0, 0] } } },
      { id: 'crate', name: 'Crate', transform: { position: [1.5, 1.5, 0] }, components: { sprite: { image: '' }, body: { kind: 'dynamic' }, collider: { shape: 'box' } } },
    ], '2d'))
    const flag = e('flag')
    for (let i = 0; i < 120; i++) {
      t.step()
      const raw = flag.body!.raw
      expect(raw.translation().z).toBe(0)
      const w = raw.angvel()
      expect(Math.abs(w.x) + Math.abs(w.y)).toBe(0)
    }
    // Still flipped (turned only around Z since), swinging around its pivot at (0, 3).
    expect(Math.abs(flag.getRight(new Vector3()).z)).toBeLessThan(1e-4)
    expect(flag.getForward(new Vector3()).z).toBeCloseTo(1, 3)
    expect(at('flag').distanceTo(new Vector3(0, 3, 2))).toBeCloseTo(1, 1)
    expect(Math.abs(flag.joint!.angle)).toBeGreaterThan(20)
    // The joint goes: the usual 2D locks are back.
    flag.joint!.break()
    const raw = flag.body!.raw
    flag.body!.velocity.set(0, 0, 5)
    flag.body!.angularVelocity.set(3, 3, 0)
    t.step(10)
    expect(raw.angvel().x).toBe(0)
    expect(raw.translation().z).toBe(0)
    expect(t.errors).toEqual([])
  })
})

describe('kinematic and static holders', () => {
  it('a lamp hanging from a platform moved by code follows it', async () => {
    t = await createTestGame(scene([
      { id: 'lift', name: 'Lift', transform: { position: [0, 6, 0], scale: [2, 0.2, 2] }, components: { mesh: { shape: 'box' }, body: { kind: 'kinematic' }, collider: {} } },
      { id: 'lamp', name: 'Lamp', transform: { position: [0, 4.5, 0], scale: [0.3, 0.3, 0.3] }, components: { mesh: { shape: 'sphere' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'ball', to: 'lift', anchor: [0, 5, 0] } } },
    ]))
    for (let i = 0; i < 180; i++) {
      e('lift').position.x = i * 0.02
      t.step()
    }
    const lamp = at('lamp')
    expect(finite(lamp)).toBe(true)
    // Trailing a little behind, 1.5 m under the platform's center.
    expect(lamp.x).toBeGreaterThan(2.5)
    expect(lamp.distanceTo(at('lift'))).toBeCloseTo(1.5, 1)
    expect(t.errors).toEqual([])
  })
})
