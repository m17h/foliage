/**
 * Paths at runtime: `entity.path` in world space, PathTravel, and the
 * followers (MovingPlatform carrying a rider along a curved path, loops and
 * back-and-forth, Patroller, Enemy and Wanderer patrol routes), in 2D and 3D
 * with real physics. Old platforms without a path move exactly as before.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Object3D, Quaternion, Vector3 } from 'three'
import { createTestGame, type TestGame } from './testing'
import { defineBehavior } from './behaviors'
import { PathImpl } from './path'
import { PathTravel } from './gameplay/path-travel'
import { PathCurve } from '@shared/path/geometry'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const SPROUT = { image: 'builtin:sprout', animation: 'idle', order: 10 }
const world = (id: string) => t!.world.getEntity(id)!.getWorldPosition(new Vector3())

function side(extra: unknown[], options: { gravity?: [number, number, number]; player?: [number, number, number] | null } = {}) {
  return {
    format: 'foliage.scene',
    name: 'Side',
    mode: '2d',
    gravity: options.gravity ?? [0, -9.81, 0],
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 0, 50] }, components: { camera: { projection: 'orthographic', orthoSize: 8 } } },
      { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [80, 1, 1] }, components: { collider: { shape: 'box' } } },
      ...(options.player === null
        ? []
        : [{ id: 'player', name: 'Player', transform: { position: options.player ?? [-30, 0.02, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, tags: ['player'], behaviors: { PlatformerCharacter: {} } } }]),
      ...extra,
    ],
  }
}

function arena(extra: unknown[]) {
  return {
    format: 'foliage.scene',
    name: 'Arena',
    mode: '3d',
    entities: [
      { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [60, 1, 60] }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } },
      { id: 'player', name: 'Hero', transform: { position: [25, 1, 25] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { ThirdPersonCharacter: {}, Health: { max: 50 } } } },
      ...extra,
    ],
  }
}

const pathEntity = (id: string, points: number[][], extra: Record<string, unknown> = {}, transform: Record<string, unknown> = {}) => ({
  id, name: id, transform, components: { path: { points, ...extra } },
})

describe('entity.path', () => {
  it('is in world space and follows its object (moved, turned, scaled, parented)', async () => {
    t = await createTestGame(arena([
      { id: 'holder', name: 'Holder', transform: { position: [10, 0, 0] }, components: {} },
      { id: 'route', name: 'Route', parent: 'holder', transform: { position: [0, 1, 0], rotation: [0, 90, 0], scale: [2, 2, 2] }, components: { path: { points: [[0, 0, 0], [3, 0, 0]] } } },
    ]))
    const route = t.world.getEntity('route')!
    const path = route.path!
    expect(path).toBeTruthy()
    expect(path.length).toBeCloseTo(6)
    // +X turned 90° about Y points along -Z.
    expect(path.pointAt(0).toArray().map((v) => +v.toFixed(4))).toEqual([10, 1, 0])
    const end = path.pointAt(99)
    expect(end.x).toBeCloseTo(10)
    expect(end.z).toBeCloseTo(-6)
    expect(path.directionAt(1).z).toBeCloseTo(-1)
    // Moving the parent carries the path.
    t.world.getEntity('holder')!.position.x = 20
    expect(path.pointAt(0).x).toBeCloseTo(20)
    const near = path.closest(new Vector3(21, 1, -3))
    expect(near.distance).toBeCloseTo(3)
    expect(near.offset).toBeCloseTo(1)
    expect(path.points).toHaveLength(2)
    expect(path.pointDistances).toEqual([0, 6])
    expect(t.world.getEntity('ground')!.path).toBeNull()
    expect(t.errors).toEqual([])
  })

  it('custom data under "path" is not a path', async () => {
    t = await createTestGame(arena([{ id: 'odd', name: 'Odd', components: { path: 'assets/route.json' } }]))
    expect(t.world.getEntity('odd')!.path).toBeNull()
    expect(t.world.getEntity('odd')!.data('path')).toBe('assets/route.json')
  })

  it('takes new points while playing (the editor dragging a point)', async () => {
    t = await createTestGame(arena([pathEntity('route', [[0, 0, 0], [2, 0, 0]])]))
    const path = t.world.getEntity('route')!.path!
    expect(path.length).toBeCloseTo(2)
    expect(t.world.setPath('route', { points: [[0, 0, 0], [5, 0, 0]], curve: 'smooth' })).toBe(true)
    expect(path.length).toBeCloseTo(5)
    expect(t.world.setPath('route', 'nonsense')).toBe(false)
  })
})

describe('PathTravel', () => {
  const holder = new Object3D()
  holder.updateMatrixWorld()
  const open = new PathImpl(holder, { points: [[0, 0, 0], [4, 0, 0], [4, 4, 0]], closed: false, curve: 'straight' })
  const run = (travel: PathTravel, path: PathImpl, seconds: number, speed = 2, wait = 0, dt = 1 / 60) => {
    const out: number[] = []
    for (let i = 0; i < Math.round(seconds / dt); i++) {
      travel.step(path, dt, speed, wait)
      out.push(travel.distance)
    }
    return out
  }

  it('goes back and forth along an open path, easing and waiting at the ends', () => {
    const travel = new PathTravel()
    travel.start(open, new Vector3(0, 0, 0))
    const d = run(travel, open, 4.1, 2, 0.5)
    expect(Math.max(...d)).toBeCloseTo(8, 3)
    // Eases: slower near the ends than in the middle.
    expect(d[5]! - d[4]!).toBeLessThan(d[120]! - d[119]!)
    // Waits 0.5 s at the end (8 m at 2 m/s = 4 s, so it waits from t = 4 to 4.5).
    const after = run(travel, open, 0.3)
    expect(after.every((v) => v === 8)).toBe(true)
    const back = run(travel, open, 2)
    expect(back[back.length - 1]!).toBeLessThan(8)
    expect(travel.direction).toBe(-1)
  })

  it('goes round a loop at an even speed, wrapping its distance', () => {
    const loop = new PathImpl(holder, { points: [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0]], closed: true, curve: 'straight' })
    const travel = new PathTravel()
    travel.start(loop, new Vector3(0, 0, 0))
    const d = run(travel, loop, 9, 2)
    // 16 m round at 2 m/s: once round in 8 s, then on.
    expect(d[d.length - 1]!).toBeCloseTo(2, 1)
    expect(d[100]! - d[99]!).toBeCloseTo(2 / 60, 5)
    expect(Math.max(...d)).toBeLessThan(16)
  })

  it('stops at every point when asked', () => {
    const travel = new PathTravel({ stopAtPoints: true })
    travel.start(open, new Vector3(0, 0, 0))
    const d = run(travel, open, 2.5, 2, 1)
    // 4 m to the first corner takes 2 s; then it waits there.
    expect(d[d.length - 1]).toBeCloseTo(4, 3)
    expect(travel.waiting).toBeGreaterThan(0)
  })

  it('round and round an open path goes straight back to its start', () => {
    const travel = new PathTravel({ travel: 'loop' })
    travel.start(open, new Vector3(0, 0, 0))
    run(travel, open, 4.5, 2) // 8 m path + 1 m on the way back
    const p = travel.position(open)
    // On the straight way from (4, 4) back to (0, 0).
    expect(p.x).toBeCloseTo(p.y, 3)
    expect(p.x).toBeLessThan(4)
    expect(travel.heading(open).x).toBeLessThan(0)
    run(travel, open, 3.5, 2)
    expect(travel.distance).toBeLessThan(8)
  })

  it('carries on after the path is edited', () => {
    const path = new PathImpl(holder, { points: [[0, 0, 0], [10, 0, 0]], closed: false, curve: 'straight' })
    const travel = new PathTravel()
    travel.start(path, new Vector3(0, 0, 0))
    run(travel, path, 4, 2)
    path.set({ points: [[0, 0, 0], [3, 0, 0]], closed: false, curve: 'straight' })
    run(travel, path, 0.2, 2)
    expect(travel.distance).toBeLessThanOrEqual(3)
    const d = run(travel, path, 5, 2)
    expect(Math.min(...d)).toBeLessThan(0.5)
  })
})

describe('MovingPlatform along a path', () => {
  it('carries a rider along a curved path (2D, side view)', async () => {
    const points = [[0, 1, 0], [4, 2.5, 0], [8, 1, 0]]
    t = await createTestGame(side([
      pathEntity('route', points, { curve: 'smooth' }),
      { id: 'lift', name: 'Lift', transform: { position: [0, 1, 0], scale: [2, 0.3, 1] }, components: { body: { kind: 'kinematic' }, collider: { shape: 'box' }, behaviors: { MovingPlatform: { path: 'route', speed: 1.5, wait: 0 } } } },
    ], { player: [0, 1.4, 0] }))
    const lift = t.world.getEntity('lift')!
    const player = t.world.getEntity('player')!
    const curve = new PathCurve({ points: points as [number, number, number][], curve: 'smooth' })
    t.step(20)
    const offset = player.position.x - lift.position.x
    let highest = -Infinity
    for (let i = 0; i < 180; i++) {
      t.step()
      const p = lift.getWorldPosition(new Vector3())
      expect(curve.closest([p.x, p.y, p.z]).offset).toBeLessThan(0.02)
      highest = Math.max(highest, p.y)
    }
    expect(lift.position.x).toBeGreaterThan(3)
    expect(highest).toBeGreaterThan(2)
    // The rider stayed on top, where it stood.
    expect(player.position.x - lift.position.x).toBeCloseTo(offset, 0)
    expect(player.position.y).toBeGreaterThan(lift.position.y)
    expect(player.position.y - lift.position.y).toBeLessThan(0.6)
    expect(t.errors).toEqual([])
  })

  it('goes back and forth along an open path and round a loop (3D)', async () => {
    t = await createTestGame(arena([
      pathEntity('line', [[0, 1, 0], [6, 1, 0]]),
      pathEntity('ring', [[0, 1, 5], [4, 1, 5], [4, 1, 9], [0, 1, 9]], { closed: true }),
      { id: 'a', name: 'A', transform: { position: [0, 1, 0], scale: [2, 0.3, 2] }, components: { mesh: { shape: 'box' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { MovingPlatform: { path: 'line', speed: 3, wait: 0.2 } } } },
      { id: 'b', name: 'B', transform: { position: [0, 1, 5], scale: [2, 0.3, 2] }, components: { mesh: { shape: 'box' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { MovingPlatform: { path: 'ring', speed: 4, wait: 0 } } } },
    ]))
    const ax: number[] = []
    const b: Vector3[] = []
    for (let i = 0; i < 300; i++) {
      t.step()
      ax.push(world('a').x)
      b.push(world('b'))
    }
    expect(Math.max(...ax)).toBeCloseTo(6, 1)
    expect(ax[ax.length - 1]!).toBeLessThan(6) // came back
    // Round the ring (16 m at 4 m/s = 4 s, 5 s run): it visited every side and never left it.
    expect(Math.max(...b.map((p) => p.x))).toBeCloseTo(4, 1)
    expect(Math.max(...b.map((p) => p.z))).toBeCloseTo(9, 1)
    for (const p of b) expect(Math.min(Math.abs(p.x), Math.abs(p.x - 4), Math.abs(p.z - 5), Math.abs(p.z - 9))).toBeLessThan(0.01)
    expect(t.errors).toEqual([])
  })

  it('carries a 3D hero standing on it along a curved path, and a turning disc carries it round', async () => {
    const spin = defineBehavior({
      name: 'Spin',
      setup({ entity }) {
        // By quaternion: Euler angles read back from physics flip past 90°.
        const turn = new Quaternion()
        return { fixedUpdate(dt: number) { entity.quaternion.premultiply(turn.setFromAxisAngle(new Vector3(0, 1, 0), dt * (Math.PI / 4))) } }
      },
    })
    t = await createTestGame(arena([
      pathEntity('curve', [[0, 1, 0], [5, 1, -3], [10, 1, 0]], { curve: 'smooth' }),
      { id: 'lift', name: 'Lift', transform: { position: [0, 1, 0], scale: [3, 0.3, 3] }, components: { mesh: { shape: 'box' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { MovingPlatform: { path: 'curve', speed: 2, wait: 0 } } } },
      { id: 'hero', name: 'Hero2', transform: { position: [0.5, 2.2, 0.4] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { ThirdPersonCharacter: {} } } },
      { id: 'disc', name: 'Disc', transform: { position: [-15, 0.5, -15], scale: [6, 0.3, 6] }, components: { mesh: { shape: 'cylinder' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { Spin: {} } } },
      { id: 'rider', name: 'Rider', transform: { position: [-13, 1.7, -15] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { ThirdPersonCharacter: {} } } },
    ]), [{ path: 'behaviors/Spin.ts', exports: { default: spin } }])
    t.step(30)
    const lift = () => world('lift')
    const offset = world('hero').sub(lift())
    let worst = 0
    for (let i = 0; i < 150; i++) {
      t.step()
      const d = world('hero').sub(lift())
      worst = Math.max(worst, Math.hypot(d.x - offset.x, d.z - offset.z))
    }
    expect(lift().x).toBeGreaterThan(4)
    expect(worst).toBeLessThan(0.25)
    expect(world('hero').y).toBeGreaterThan(lift().y)
    // The disc: a quarter turn (2 s) later the rider is a quarter of the way round it, still on it.
    const start = world('rider').sub(world('disc'))
    t.step(120)
    const now = world('rider').sub(world('disc'))
    const raw = Math.atan2(-now.z, now.x) - Math.atan2(-start.z, start.x)
    const turned = Math.atan2(Math.sin(raw), Math.cos(raw))
    expect(Math.abs(turned - Math.PI / 2)).toBeLessThan(0.2)
    expect(Math.hypot(now.x, now.z)).toBeCloseTo(Math.hypot(start.x, start.z), 0)
    expect(world('rider').y).toBeGreaterThan(0.6)
    expect(t.errors).toEqual([])
  })

  it('without a path moves exactly as it always did', async () => {
    t = await createTestGame(arena([
      { id: 'old', name: 'Old', transform: { position: [1, 1, 1] }, components: { mesh: { shape: 'box' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { MovingPlatform: { move: [4, 2, 0], speed: 2, wait: 0.5 } } } },
    ]))
    const old = t.world.getEntity('old')!
    // The original motion, step by step.
    const length = Math.hypot(4, 2)
    let s = 0
    let dir = 1
    let waiting = 0
    for (let i = 0; i < 400; i++) {
      t.step()
      if (waiting > 0) waiting -= 1 / 60
      else {
        s += (dir * 2) / 60 / length
        if (s >= 1 || s <= 0) {
          s = Math.min(1, Math.max(0, s))
          dir = -dir
          waiting = 0.5
        }
      }
      const e = s * s * (3 - 2 * s)
      expect(old.position.x).toBeCloseTo(1 + 4 * e, 5)
      expect(old.position.y).toBeCloseTo(1 + 2 * e, 5)
    }
  })
})

describe('patrol routes', () => {
  it('Patroller walks round a loop seen from above', async () => {
    t = await createTestGame(side([
      pathEntity('loop', [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0]], { closed: true }),
      { id: 'bug', name: 'Bug', transform: { position: [0, 0, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { Patroller: { route: 'loop', walkSpeed: 2, hurts: false } } } },
    ], { gravity: [0, 0, 0], player: [-30, 0, 0] }))
    const seen = new Set<string>()
    const curve = new PathCurve({ points: [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0]], closed: true })
    let worst = 0
    for (let i = 0; i < 60 * 9; i++) {
      t.step()
      const p = world('bug')
      worst = Math.max(worst, curve.closest([p.x, p.y, 0]).offset)
      if (p.x > 3.5 && p.y < 0.5) seen.add('right')
      if (p.x > 3.5 && p.y > 3.5) seen.add('top right')
      if (p.x < 0.5 && p.y > 3.5) seen.add('top left')
    }
    expect([...seen].sort()).toEqual(['right', 'top left', 'top right'])
    expect(worst).toBeLessThan(0.6)
    expect(t.errors).toEqual([])
  })

  it('Patroller turns at the ends of an open path in side view (not only at walls)', async () => {
    t = await createTestGame(side([
      pathEntity('beat', [[2, 0, 0], [7, 0, 0]]),
      { id: 'bug', name: 'Bug', transform: { position: [3, 0.02, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { Patroller: { route: 'beat', walkSpeed: 2, hurts: false } } } },
    ]))
    const xs: number[] = []
    for (let i = 0; i < 60 * 8; i++) {
      t.step()
      xs.push(world('bug').x)
    }
    expect(Math.max(...xs)).toBeGreaterThan(6.5)
    expect(Math.max(...xs)).toBeLessThan(7.6)
    expect(Math.min(...xs.slice(120))).toBeLessThan(2.5)
    expect(Math.min(...xs)).toBeGreaterThan(1.4)
  })

  it('Enemy patrols along a Path in 3D', async () => {
    t = await createTestGame(arena([
      pathEntity('beat', [[0, 0, 0], [6, 0, 0], [6, 0, -6]], { curve: 'smooth' }),
      { id: 'guard', name: 'Guard', transform: { position: [0, 1, 0] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { Enemy: { does: 'patrol', route: 'beat', sight: 0, hearing: 0, touchDamage: 0, attack: 'none', speed: 4 }, Health: { max: 3 } } } },
    ]))
    let far = 0
    let back = Infinity
    for (let i = 0; i < 60 * 14; i++) {
      t.step()
      const p = world('guard')
      far = Math.min(far, p.z)
      if (far < -5) back = Math.min(back, p.distanceTo(new Vector3(0, p.y, 0)))
    }
    expect(far).toBeLessThan(-5.3) // reached the far end
    expect(back).toBeLessThan(1.5) // and came back along it
    expect(t.errors).toEqual([])
  })

  it('Wanderer walks along a Path instead of wandering', async () => {
    t = await createTestGame(arena([
      pathEntity('walk', [[0, 0, 0], [8, 0, 0]]),
      { id: 'w', name: 'W', transform: { position: [0, 1, 0] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { Wanderer: { route: 'walk', pause: 0.3, walkSpeed: 2 } } } },
    ]))
    const xs: number[] = []
    let offPath = 0
    for (let i = 0; i < 60 * 14; i++) {
      t.step()
      const p = world('w')
      xs.push(p.x)
      offPath = Math.max(offPath, Math.abs(p.z))
    }
    expect(Math.max(...xs)).toBeGreaterThan(7.5)
    expect(Math.min(...xs.slice(60 * 6))).toBeLessThan(0.6)
    expect(offPath).toBeLessThan(0.5)
    expect(t.errors).toEqual([])
  })
})
