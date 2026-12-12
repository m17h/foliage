/**
 * Platformer feel where things touch (BUILD-PLAN 4b P2, P3, P6), played
 * headlessly with real physics: walls built from stacked tile rows (the way
 * tile maps merge solid cells, with seams on their faces), corners, ledges,
 * ceilings and enemies.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { PlatformerMotor, PLATFORMER_DEFAULTS } from './character2d'
import { roundedBoxOf } from './physics/colliders'
import { colliderExtent } from './character2d/probe'
import { createTestGame, type TestGame } from './testing'
import { setCheckpoint } from './gameplay'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const SPROUT = { image: 'builtin:sprout', animation: 'idle', order: 10 }
/** The 2D kit hero's side collision: a 0.5 x 1.5 m capsule standing on its feet. */
const HERO = { shape: 'capsule', size: [0.5, 1.5, 0.5], offset: [0, 0.76, 0] }

const box = (id: string, x0: number, y0: number, x1: number, y1: number, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  transform: { position: [(x0 + x1) / 2, (y0 + y1) / 2, 0], scale: [x1 - x0, y1 - y0, 1] },
  components: { collider: { shape: 'box' }, ...extra },
})
/** A wall of 1 m rows stacked like merged tile cells. */
const rows = (id: string, x0: number, y0: number, x1: number, y1: number) => Array.from({ length: Math.ceil(y1 - y0) }, (_, i) => box(`${id}${i}`, x0, y0 + i, x1, Math.min(y1, y0 + i + 1)))
const ground = box('ground', -40, -1, 40, 0)
const enemy = (id: string, x: number, params: Record<string, unknown> = {}) => ({
  id,
  name: id,
  transform: { position: [x, 0.02, 0] },
  components: { sprite: { ...SPROUT, flipX: true }, body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.8, 0.6, 0.8], offset: [0, 0.31, 0] }, behaviors: { Patroller: { walkSpeed: 0, ...params } } },
})

function scene(at: [number, number], extra: unknown[], player: Record<string, unknown> = {}, collider: Record<string, unknown> = HERO) {
  return {
    format: 'foliage.scene',
    name: 'Feel',
    mode: '2d',
    gravity: [0, -9.81, 0],
    entities: [
      { id: 'player', name: 'Player', transform: { position: [at[0], at[1] + 0.02, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider, tags: ['player'], behaviors: { PlatformerCharacter: { footsteps: false, ...player }, Health: { max: 99 } } } },
      ...extra,
    ],
  }
}
const key = (code: string, down: boolean) => t!.input.applySynthetic([{ kind: 'key', code, down }])

async function play(sc: unknown) {
  t = await createTestGame(sc)
  expect(t.errors).toEqual([])
  const p = t.world.getEntity('player')!
  const api = p.get('PlatformerCharacter') as unknown as { velocity: { x: number; y: number }; state: string; on(e: string, f: () => void): () => void }
  const events: { e: string; vy: number; y: number }[] = []
  for (const e of ['land', 'jump', 'air-jump', 'hurt', 'ledge-assist', 'corner-assist']) api.on(e, () => events.push({ e, vy: api.velocity.y, y: p.position.y }))
  const ys: number[] = []
  const run = (n: number, each?: (k: number) => void) => {
    for (let i = 0; i < n; i++) {
      each?.(i)
      t!.step(1)
      ys.push(p.position.y)
    }
  }
  return { p, api, events, ys, run }
}

it('uses a checkpoint after falling, on the player’s plane, while manual restart keeps its original start', async () => {
  const { p, run } = await play(scene([0, 0], [ground], { respawnBelow: -5 }))
  run(10)
  setCheckpoint(t!.game, p.position.clone().set(6, 0.05, 3))
  p.position.y = -6
  run(30)
  expect(p.position.x).toBeCloseTo(6)
  expect(p.position.z).toBeCloseTo(0)
  ;(p.get('PlatformerCharacter') as unknown as { respawn(): void }).respawn()
  run(10)
  expect(p.position.x).toBeCloseTo(0)
  setCheckpoint(t!.game, p.position.clone().set(2, -7, 0))
  p.position.y = -6
  run(30)
  expect(p.position.x).toBeCloseTo(0)
  expect(p.position.y).toBeCloseTo(0, 1)
})

describe('platformer grounding (corners are not ground)', () => {
  it('the motor ignores ground contact while moving up: no landing, no refunded air jump', () => {
    const m = new PlatformerMotor({ ...PLATFORMER_DEFAULTS, airJumps: 1 })
    const none = { x: 0, y: 0, jumpPressed: false, jumpHeld: false, dashPressed: false }
    const contact = (grounded: boolean) => ({ grounded, wall: 0 as const, ladder: false, achieved: { x: 0, y: 0 } })
    m.step(none, contact(true), 1 / 60)
    m.step({ ...none, jumpPressed: true, jumpHeld: true }, contact(true), 1 / 60)
    expect(m.events).toContain('jump')
    m.step({ ...none, jumpHeld: true }, contact(false), 1 / 60)
    m.step({ ...none, jumpPressed: true, jumpHeld: true }, contact(false), 1 / 60)
    expect(m.events).toContain('air-jump')
    // Rising past a corner that physics reports as ground.
    for (let i = 0; i < 3; i++) {
      m.step({ ...none, jumpHeld: true }, contact(true), 1 / 60)
      expect(m.events).not.toContain('land')
      expect(m.state).toBe('air')
      expect(m.velocity.y).toBeGreaterThan(0)
    }
    m.step({ ...none, jumpPressed: true, jumpHeld: true }, contact(false), 1 / 60)
    expect(m.events).not.toContain('air-jump')
  })

  it('jumping again and again beside a tall seamed wall never lands mid-air or climbs it', async () => {
    const s = await play(scene([0, 0], [ground, ...rows('wall', 3, 0, 5, 8)], { airJumps: 1 }))
    s.run(20)
    key('KeyD', true)
    s.run(60, (k) => key('Space', k % 10 < 6))
    key('Space', false)
    key('KeyD', false)
    s.run(60)
    expect(s.events.filter((e) => e.e === 'land' && e.y > 0.3)).toEqual([])
    // One jump and one air jump at most reach about 3 + 2.6 m (feet); refunded air jumps climbed far higher.
    expect(Math.max(...s.ys)).toBeLessThan(6)
  })

  it('falling beside a seamed wall while pushing into it keeps a single air jump', async () => {
    const s = await play(scene([3 - 0.25 - 0.03, 9], [ground, ...rows('wall', 3, 0, 5, 12)], { airJumps: 1 }))
    key('KeyD', true)
    s.run(80, (k) => key('Space', k % 10 === 0))
    // Until it first lands (on the floor): one air jump, however often jump is pressed against the wall.
    const firstLand = s.events.findIndex((e) => e.e === 'land')
    expect(s.events[firstLand]!.y).toBeLessThan(0.05)
    expect(s.events.slice(0, firstLand).filter((e) => e.e === 'air-jump').length).toBe(1)
  })

  it('stands on a rounded box: never perches on a corner beside it, never sinks over a ledge', async () => {
    // A short hop pressed against a 2 m riser comes back down to the floor (a capsule perched on the corner).
    let s = await play(scene([0, 0], [ground, ...rows('riser', 3, 0, 8, 2)]))
    expect(colliderExtent(s.p).halfWidth).toBeCloseTo(0.25, 2)
    expect(colliderExtent(s.p).height).toBeCloseTo(1.5, 2)
    s.run(20)
    key('KeyD', true)
    s.run(60)
    key('KeyD', false)
    s.run(5)
    key('Space', true)
    s.run(8)
    key('Space', false)
    s.run(120)
    expect(s.p.position.y).toBeLessThan(0.05)
    t!.dispose()
    // Walking off a 2 m ledge: the feet stay at the top until it falls.
    s = await play(scene([-3, 2], [box('high', -10, 0, 0, 2), ground]))
    s.run(30)
    key('KeyD', true)
    let lowest = Infinity
    s.run(60, () => {
      if (s.api.state === 'ground' && s.p.position.y > 1) lowest = Math.min(lowest, s.p.position.y)
    })
    key('KeyD', false)
    expect(2 - lowest).toBeLessThan(0.03)
  })

  it('walks up low steps (under 0.2 m) without stalling, at any size', async () => {
    for (const collider of [HERO, { shape: 'capsule', size: [0.62, 0.92, 0.62], offset: [0, 0.47, 0] }, { shape: 'box', size: [1, 2.4, 1], offset: [0, 1.21, 0] }]) {
      for (const rise of [0.1, 0.15, 0.19]) {
        const steps = Array.from({ length: 6 }, (_, i) => box(`s${i}`, 2 + i, 0, 30, rise * (i + 1)))
        const s = await play(scene([0, 0], [ground, ...steps], {}, collider))
        s.run(20)
        key('KeyD', true)
        // Steps that barely moved forward while climbing (at full speed a step is 0.108 m).
        let stalls = 0
        let lastX = 0
        s.run(100, (k) => {
          if (k > 20 && s.p.position.x < 8 && s.p.position.x - lastX < 0.05) stalls++
          lastX = s.p.position.x
        })
        key('KeyD', false)
        expect(s.p.position.y, `${rise} m steps`).toBeCloseTo(rise * 6, 1)
        expect(stalls, `${rise} m steps`).toBe(0)
        t!.dispose()
        t = null
      }
    }
  })

  it('pushing into a wall far from the world origin does not hop (float32 rounding is not a teleport)', async () => {
    const [ox, oy] = [-30, -11]
    const s = await play(scene([ox, oy], [box('g', ox - 40, oy - 1, ox + 40, oy), ...rows('w', ox + 2, oy, ox + 4, oy + 2)]))
    s.run(20)
    key('KeyD', true)
    s.run(40)
    const ys: number[] = []
    for (let i = 0; i < 240; i++) {
      t!.frames(240, 1)
      ys.push(s.p.position.y)
    }
    key('KeyD', false)
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(0.005)
  })

  it('stands on a rounded box by default; "Body shape: its collider" keeps the collider as set', async () => {
    let s = await play(scene([0, 0], [ground]))
    expect(s.p.collider!.raw.shape.type).toBe(t!.physics.RAPIER.ShapeType.RoundCuboid)
    t!.dispose()
    s = await play(scene([0, 0], [ground], { bodyShape: 'collider' }))
    expect(s.p.collider!.raw.shape.type).toBe(t!.physics.RAPIER.ShapeType.Capsule)
    s.run(30)
    expect(s.p.position.y).toBeCloseTo(0, 1)
  })

  it('a rounded box fits the bounds of the shape it replaces', () => {
    const r = roundedBoxOf({ kind: 'capsule', halfHeight: 0.5, radius: 0.25 }, 0.04)!
    expect(r.kind).toBe('roundCuboid')
    if (r.kind !== 'roundCuboid') return
    expect(r.hx + r.radius).toBeCloseTo(0.25)
    expect(r.hy + r.radius).toBeCloseTo(0.75)
    expect(r.radius).toBeCloseTo(0.04)
    expect(roundedBoxOf({ kind: 'hull', points: new Float32Array(9) }, 0.04)).toBeNull()
  })
})

describe('platformer forgiveness (corner correction and ledge help)', () => {
  it('ledge grace (0.12 s by default) still reaches as far past the edge as the old capsule did, at any size', async () => {
    expect(PLATFORMER_DEFAULTS.coyoteTime).toBe(0.12)
    // Pressed this far past a 2 m ledge's edge (hero center), a running jump still happens (the capsule's reach before).
    for (const [collider, reach] of [
      [HERO, 0.85],
      [{ shape: 'capsule', size: [0.62, 0.92, 0.62], offset: [0, 0.47, 0] }, 0.95],
      [{ shape: 'capsule', size: [0.4, 0.5, 0.4], offset: [0, 0.26, 0] }, 0.85],
      [{ shape: 'capsule', size: [1, 2.6, 1], offset: [0, 1.31, 0] }, 1.075],
    ] as const) {
      const s = await play(scene([-3, 2], [box('high', -10, 0, 0, 2), ground], {}, collider))
      s.run(20)
      key('KeyD', true)
      let pressed = false
      s.run(60, () => {
        if (!pressed && s.p.position.x > reach) {
          pressed = true
          key('Space', true)
        }
      })
      key('Space', false)
      key('KeyD', false)
      expect(s.events.some((e) => e.e === 'jump'), `reach ${reach} m`).toBe(true)
      t!.dispose()
      t = null
    }
  })

  /** A running full jump at a wall whose top is `miss` above the feet's highest point. */
  async function nearMiss(miss: number, player: Record<string, unknown> = {}) {
    const top = 3.14 + miss
    const s = await play(scene([0, 0], [ground, ...rows('wall', 4, 0, 12, top)], player))
    s.run(20)
    key('KeyD', true)
    let jumped = false
    let onTop = false
    let speedOnTop = 0
    s.run(200, () => {
      if (!jumped && s.p.position.x > 1.35) {
        jumped = true
        key('Space', true)
      }
      if (s.p.position.x > 4.3 && s.p.position.y > top - 0.05) {
        onTop = true
        speedOnTop = Math.max(speedOnTop, s.api.velocity.x)
      }
    })
    key('Space', false)
    key('KeyD', false)
    return { onTop, speedOnTop, assists: s.events.filter((e) => e.e === 'ledge-assist').length }
  }

  it('a jump whose feet miss a ledge top by 0.25 m lands on it and keeps running speed', async () => {
    const r = await nearMiss(0.25)
    expect(r.onTop).toBe(true)
    expect(r.assists).toBeGreaterThan(0)
    expect(r.speedOnTop).toBeGreaterThan(6)
  })

  it('ledge help is bounded and can be switched off', async () => {
    expect((await nearMiss(0.5)).onTop).toBe(false)
    t!.dispose()
    t = null
    expect((await nearMiss(0.25, { ledgeAssist: 0 })).onTop).toBe(false)
  })

  it('a head clipping a ceiling corner slides around it; a bigger overlap still bumps; 0 switches it off', async () => {
    const jump = async (clip: number, player: Record<string, unknown> = {}) => {
      const s = await play(scene([0, 0], [ground, box('ceiling', 0.25 - clip, 2.5, 6, 4.5)], player))
      s.run(30)
      key('Space', true)
      s.run(50)
      key('Space', false)
      s.run(30)
      const top = Math.max(...s.ys) + 1.5
      t!.dispose()
      t = null
      return top
    }
    expect(await jump(0.12)).toBeGreaterThan(2.5 + 1)
    expect(await jump(0.35)).toBeLessThan(2.5)
    expect(await jump(0.12, { cornerHelp: 0 })).toBeLessThan(2.5)
  })
})

describe('hits that read (knockback, enemies)', () => {
  it('the motor’s knockback is unbraked for its window and travels about the asked distance', () => {
    const m = new PlatformerMotor({ ...PLATFORMER_DEFAULTS })
    const none = { x: 0, y: 0, jumpPressed: false, jumpHeld: false, dashPressed: false }
    const v = m.knockSpeed(1, 0.2)
    m.knock(-v, 7, 0.2)
    let x = 0
    const seen: number[] = []
    for (let i = 0; i < 60; i++) {
      m.step(none, { grounded: false, wall: 0, ladder: false, achieved: { x: m.velocity.x, y: m.velocity.y } }, 1 / 60)
      x += m.velocity.x / 60
      seen.push(m.velocity.x)
    }
    // Unbraked for 0.2 s (12 steps), then braked to a stop.
    expect(seen[10]).toBeCloseTo(-v, 5)
    expect(seen[40]).toBeCloseTo(0, 5)
    expect(Math.abs(x)).toBeGreaterThan(0.85)
    expect(Math.abs(x)).toBeLessThan(1.15)
  })

  it('touching an enemy pushes the hero back about "Pushed back when hurt" meters', async () => {
    for (const [push, lo, hi] of [
      [1, 0.8, 1.2],
      [2, 1.7, 2.3],
      [0, 0, 0.1],
    ] as const) {
      const s = await play(scene([0, 0], [ground, enemy('e', 3)], { hurtPush: push }))
      s.run(10)
      key('KeyD', true)
      let hurtX: number | null = null
      let minX = Infinity
      s.run(100, () => {
        if (hurtX === null && s.events.some((e) => e.e === 'hurt')) {
          hurtX = s.p.position.x
          key('KeyD', false)
        }
        if (hurtX !== null) minX = Math.min(minX, s.p.position.x)
      })
      expect(hurtX).not.toBeNull()
      expect(hurtX! - minX).toBeGreaterThanOrEqual(lo)
      expect(hurtX! - minX).toBeLessThanOrEqual(hi)
      t!.dispose()
      t = null
    }
  })

  it('enemies are not platforms: the hero passes through, still stomps from above, and a stomped enemy stops being solid at once', async () => {
    // Dropped onto an enemy that can't be stomped or hurt: it falls through to the floor.
    let s = await play(scene([3, 3], [ground, enemy('e', 3, { stompable: false, hurts: false })]))
    s.run(90)
    expect(s.p.position.y).toBeLessThan(0.05)
    t!.dispose()
    // Dropped onto it otherwise: a stomp, and the bounce comes back down to the floor, not onto the body.
    s = await play(scene([3, 3], [ground, enemy('e', 3)]))
    let defeated = false
    t!.events.on('enemy-defeated', () => (defeated = true))
    s.run(20)
    expect(defeated).toBe(true)
    expect(t!.world.getEntity('e')!.collider!.trigger).toBe(true)
    s.run(100)
    expect(s.events.filter((e) => e.e === 'land' && e.y > 0.1)).toEqual([])
    expect(s.events.some((e) => e.e === 'hurt')).toBe(false)
  })

  it('pinned between a wall and an enemy, the hero is thrown through the enemy and gets away', async () => {
    const s = await play(scene([0.55, 0], [ground, box('chest', -1, 0, 0, 1), enemy('e', 1.6)]))
    s.run(10)
    key('KeyD', true)
    s.run(240)
    key('KeyD', false)
    expect(s.events.filter((e) => e.e === 'hurt').length).toBe(1)
    expect(s.p.position.x).toBeGreaterThan(t!.world.getEntity('e')!.position.x + 1)
  })

  it('"Enemies are solid" brings back bumping into and standing on enemies', async () => {
    const s = await play(scene([3, 3], [ground, enemy('e', 3, { stompable: false, hurts: false })], { solidEnemies: true }))
    s.run(90)
    expect(s.p.position.y).toBeGreaterThan(0.4)
  })
})
