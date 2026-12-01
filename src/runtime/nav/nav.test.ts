/**
 * 3D navigation headlessly with real physics: the navmesh baked from static
 * colliders, paths around obstacles, crowd avoidance (two walkers crossing
 * never overlap), rebuilding when a wall goes or a door opens, the grid
 * search taking over when the navmesh can't be made, and everything freed
 * when the scene ends.
 */
import { Vector3 } from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import { createTestGame, type TestGame } from '../testing'
import { blockRecastForTests, loadRecast } from './recast'
import { navWorldOf } from '.'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
  blockRecastForTests(false)
})

const box = (id: string, at: [number, number, number], scale: [number, number, number], extra: Record<string, unknown> = {}) => ({
  id, name: id, transform: { position: at, scale }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {}, ...extra },
})

function scene(extra: unknown[] = [], player: [number, number, number] = [0, 1, 8]) {
  return {
    format: 'foliage.scene',
    name: 'Nav',
    mode: '3d',
    entities: [
      box('ground', [0, -0.5, 0], [40, 1, 40]),
      { id: 'player', name: 'Hero', transform: { position: player }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { ThirdPersonCharacter: {}, Health: { max: 500 } } } },
      ...extra,
    ],
  }
}

const enemy = (id: string, at: [number, number, number], params: Record<string, unknown> = {}) => ({
  id, name: id, transform: { position: at },
  components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { Enemy: { does: 'guard', sight: 60, hearing: 60, reaction: 0, touchDamage: 0, attack: 'none', waitsAtStart: 0, giveUp: 60, ...params }, Health: { max: 3 } } },
})

/** Steps until the navmesh is baked (Recast loads asynchronously). */
async function baked(game: TestGame): Promise<void> {
  for (let i = 0; i < 600 && game.game.nav.status !== 'ready' && game.game.nav.status !== 'failed'; i++) {
    game.step(1)
    await new Promise((r) => setTimeout(r, 0))
  }
}

const v = (x: number, y: number, z: number) => new Vector3(x, y, z)

describe('3D navigation: the navmesh', () => {
  it('loads Recast', async () => {
    expect(await loadRecast()).not.toBeNull()
  })

  it('bakes from static colliders and finds a way around a wall', async () => {
    t = await createTestGame(scene([box('wall', [0, 1.5, 0], [12, 3, 1])]))
    await baked(t)
    expect(t.game.nav.status).toBe('ready')
    const path = t.game.nav.path(v(0, 0, -6), v(0, 0, 6))!
    expect(path).not.toBeNull()
    // Around an end of the wall (it runs from x = -6 to 6).
    expect(Math.max(...path.map((p) => Math.abs(p.x)))).toBeGreaterThan(6)
    expect(t.game.nav.reachable(v(0, 0, -6), v(0, 0, 6))).toBe(true)
    // Inside the wall is not walkable; the top of it is out of reach.
    expect(t.game.nav.closest(v(0, 0, 0), 0.2)).toBeNull()
    expect(t.errors).toEqual([])
  })
})

describe('3D navigation: walkers', () => {
  it('an enemy behind a wall goes round it to the player (crowd steering, not the grid)', async () => {
    t = await createTestGame(scene([box('wall', [0, 1.5, 0], [12, 3, 1]), enemy('e', [0, 1, -4])], [0, 1, 4]))
    await baked(t)
    const nav = navWorldOf(t.game)!
    const e = t.world.getEntity('e')!
    // Behind a wall it neither sees nor hears a player standing still: sent after it.
    ;(e.get('Enemy') as { provoke(): void }).provoke()
    for (let i = 0; i < 600; i++) {
      t.step(1)
      if (Math.hypot(e.position.x, e.position.z - 4) < 2) break
    }
    expect(Math.hypot(e.position.x, e.position.z - 4)).toBeLessThan(2)
    // It walked the navmesh (a crowd member that was on it).
    expect([...nav.members.values()].some((m) => m.agent !== null)).toBe(true)
    expect(t.errors).toEqual([])
  })

  it('a Wanderer that chases goes round a wall too', async () => {
    const w = { id: 'w', name: 'w', transform: { position: [0, 1, -4] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { Wanderer: { mode: 'guard', sight: 30, attackRange: 0 } } } }
    t = await createTestGame(scene([box('wall', [0, 1.5, 0], [12, 3, 1]), w], [0, 1, 4]))
    await baked(t)
    const e = t.world.getEntity('w')!
    for (let i = 0; i < 900; i++) {
      t.step(1)
      if (Math.hypot(e.position.x, e.position.z - 4) < 1.5) break
    }
    expect(Math.hypot(e.position.x, e.position.z - 4)).toBeLessThan(1.5)
    expect(t.errors).toEqual([])
  })

  it('two walkers crossing each other\'s way never overlap', async () => {
    // Companions told to walk a route: a to b's start, b to a's start.
    const stop = (id: string, at: [number, number, number]) => ({ id, name: id, transform: { position: at }, components: {} })
    const walker = (id: string, at: [number, number, number], route: string) => ({
      id, name: id, transform: { position: at }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { Companion: { does: 'route', route, wait: 100, speed: 3 } } },
    })
    t = await createTestGame(scene([stop('to-a', [-6, 0, 0.05]), stop('to-b', [6, 0, -0.05]), walker('a', [6, 1, 0], 'to-a'), walker('b', [-6, 1, 0], 'to-b')], [0, 1, 15]))
    await baked(t)
    const a = t.world.getEntity('a')!
    const b = t.world.getEntity('b')!
    let closest = Infinity
    for (let i = 0; i < 600; i++) {
      t.step(1)
      closest = Math.min(closest, Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z))
    }
    // Both arrived, and never came closer than their two bodies.
    expect(a.position.x).toBeLessThan(-5)
    expect(b.position.x).toBeGreaterThan(5)
    // Two capsules of radius 0.25 touch at 0.5: they kept a gap.
    expect(closest).toBeGreaterThan(0.6)
  })

  it('a removed wall and an opened door are walked through (their tiles are built again)', async () => {
    const door = { id: 'door', name: 'Door', transform: { position: [6, 1.5, 0], scale: [2, 3, 0.5] }, components: { mesh: { shape: 'box' }, collider: {} } }
    // A room: the wall across the middle, closed at both ends (one end a door).
    t = await createTestGame(scene([box('wall', [-1, 1.5, 0], [10, 3, 1]), box('left', [-6.5, 1.5, 0], [1, 3, 1]), door, box('side-l', [-7, 1.5, 0], [1, 3, 41]), box('side-r', [7.5, 1.5, 0], [1, 3, 41])]))
    await baked(t)
    const from = v(0, 0, -5)
    const to = v(0, 0, 5)
    expect(t.game.nav.reachable(from, to)).toBe(false)
    // The door opens (a trigger now): its tiles are rebuilt.
    t.world.getEntity('door')!.collider!.trigger = true
    for (let i = 0; i < 60; i++) t.step(1)
    expect(t.game.nav.reachable(from, to)).toBe(true)
    expect(t.game.nav.path(from, to)!.some((p) => p.x > 4.5)).toBe(true)
    // It closes again; then the middle wall is destroyed: a straight way.
    t.world.getEntity('door')!.collider!.trigger = false
    for (let i = 0; i < 60; i++) t.step(1)
    expect(t.game.nav.reachable(from, to)).toBe(false)
    t.world.getEntity('wall')!.destroy()
    for (let i = 0; i < 60; i++) t.step(1)
    expect(t.game.nav.reachable(from, to)).toBe(true)
    expect(Math.max(...t.game.nav.path(from, to)!.map((p) => Math.abs(p.x)))).toBeLessThan(1)
  })

  it('without the navmesh (Recast can\'t load), enemies still find their way with the grid search', async () => {
    blockRecastForTests(true)
    t = await createTestGame(scene([box('wall', [0, 1.5, 0], [8, 3, 1]), enemy('e', [0, 1, -4])], [0, 1, 4]))
    await baked(t)
    expect(t.game.nav.status).toBe('failed')
    const e = t.world.getEntity('e')!
    // Behind a wall it neither sees nor hears a player standing still: sent after it.
    ;(e.get('Enemy') as { provoke(): void }).provoke()
    for (let i = 0; i < 900; i++) {
      t.step(1)
      if (Math.hypot(e.position.x, e.position.z - 4) < 2) break
    }
    expect(Math.hypot(e.position.x, e.position.z - 4)).toBeLessThan(2)
    // The query API answers from the grid too.
    expect(t.game.nav.path(v(0, 0.5, -4), v(0, 0.5, 4))).not.toBeNull()
  })

  it('frees the navmesh and crowd when the scene ends, and stays the same size over many scenes', async () => {
    const { Raw } = await import('@recast-navigation/core')
    const heap = () => (Raw.Module as unknown as { HEAPU8: Uint8Array }).HEAPU8.byteLength
    let after1 = 0
    for (let round = 0; round < 4; round++) {
      t = await createTestGame(scene([box('wall', [0, 1.5, 0], [12, 3, 1]), enemy('e', [0, 1, -4])]))
      await baked(t)
      t.step(30)
      const nav = navWorldOf(t.game)!
      expect(nav.navMesh).not.toBeNull()
      t.dispose()
      expect(nav.isDisposed).toBe(true)
      expect(nav.navMesh).toBeNull()
      expect(nav.crowd).toBeNull()
      t = null
      if (round === 1) after1 = heap()
    }
    expect(heap()).toBe(after1)
  })
})

describe('3D navigation: geometry, overlay, 2D', () => {
  it('turns colliders into outward-facing triangles in world space (Recast tells floors by the normal)', async () => {
    const { pieceOf, appendPiece, TriangleSink } = await import('./geometry')
    t = await createTestGame(scene([
      { id: 'tilted', name: 'tilted', transform: { position: [3, 1, 2], rotation: [0, 45, 0], scale: [2, 1, 4] }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } },
      { id: 'pole', name: 'pole', transform: { position: [-3, 1, 0], scale: [1, 2, 1] }, components: { mesh: { shape: 'cylinder' }, body: { kind: 'static' }, collider: { shape: 'cylinder' } } },
    ]))
    t.step(1)
    for (const id of ['tilted', 'pole', 'ground']) {
      const body = t.world.getEntity(id)!.body as unknown as { raw: { collider(i: number): import('@dimforge/rapier3d-compat').Collider } }
      const piece = pieceOf(body.raw.collider(0))!
      expect(piece, id).not.toBeNull()
      const sink = new TriangleSink()
      appendPiece(piece, { minX: -100, minZ: -100, maxX: 100, maxZ: 100 }, sink)
      // Faces whose center is at the top point up, at the bottom down.
      let up = 0
      for (let k = 0; k < sink.indices.length; k += 3) {
        const p = (i: number) => new Vector3(sink.positions[sink.indices[k + i]! * 3], sink.positions[sink.indices[k + i]! * 3 + 1], sink.positions[sink.indices[k + i]! * 3 + 2])
        const [a, b, c] = [p(0), p(1), p(2)]
        const n = b.clone().sub(a).cross(c.clone().sub(a))
        const cy = (a.y + b.y + c.y) / 3
        if (Math.abs(cy - piece.box.maxY) < 1e-3 && n.lengthSq() > 1e-9) {
          expect(n.y, id).toBeGreaterThan(0)
          up++
        }
        if (Math.abs(cy - piece.box.minY) < 1e-3 && n.lengthSq() > 1e-9) expect(n.y, id).toBeLessThan(0)
      }
      expect(up, id).toBeGreaterThan(0)
    }
    // The tilted box is turned 45 degrees: its corners reach past its half-width along x.
    const tilted = pieceOf((t.world.getEntity('tilted')!.body as unknown as { raw: { collider(i: number): import('@dimforge/rapier3d-compat').Collider } }).raw.collider(0))!
    expect(tilted.box.maxX - 3).toBeGreaterThan(1.5)
  })

  it('draws the navmesh and where each walker is headed', async () => {
    t = await createTestGame(scene([box('wall', [0, 1.5, 0], [12, 3, 1]), enemy('e', [0, 1, -4])], [0, 1, 4]))
    await baked(t)
    const nav = navWorldOf(t.game)!
    const mesh = nav.meshLines()
    expect(mesh.edges.length).toBeGreaterThan(24)
    expect(mesh.edges.length % 6).toBe(0)
    ;(t.world.getEntity('e')!.get('Enemy') as { provoke(): void }).provoke()
    t.step(20)
    const paths = nav.pathLines()
    expect(paths.length).toBeGreaterThanOrEqual(6)
    // The way leads round an end of the wall.
    let far = 0
    for (let i = 0; i < paths.length; i += 3) far = Math.max(far, Math.abs(paths[i]!))
    expect(far).toBeGreaterThan(5)
  })

  it('2D scenes have no navmesh: game.nav answers from the grid search', async () => {
    t = await createTestGame({
      format: 'foliage.scene', name: '2d', mode: '2d', gravity: [0, 0, 0],
      entities: [{ id: 'wall', name: 'wall', transform: { position: [0, 0, 0], scale: [1, 6, 1] }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } }],
    })
    t.step(3)
    expect(t.game.nav.status).toBe('off')
    expect(navWorldOf(t.game)).toBeNull()
    const path = t.game.nav.path(v(-3, 0, 0), v(3, 0, 0))!
    expect(path).not.toBeNull()
    expect(Math.max(...path.map((p) => Math.abs(p.y)))).toBeGreaterThan(2.5)
    expect(await t.game.nav.ready()).toBe(false)
  })
})

describe('3D navigation: captured-style mesh shells', () => {
  /** A closed box as triangles facing out (corner index = x + 2y + 4z). */
  function boxTris(min: [number, number, number], max: [number, number, number], p: number[], i: number[]): void {
    const base = p.length / 3
    for (const z of [min[2], max[2]]) for (const y of [min[1], max[1]]) for (const x of [min[0], max[0]]) p.push(x, y, z)
    for (const k of [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5]) i.push(base + k)
  }

  /**
   * A room like a capture's collision: one static body of trimeshes. Its floor and ceiling are 12 cm
   * slabs (an underside under the floor, a walkable top over the ceiling), and a 12 cm partition at
   * x = 0 leaves a doorway from z = 0.9 to the +Z wall at z = 2.5. `blobs` hang in the air.
   */
  async function shell(blobs: [[number, number, number], [number, number, number]][] = []) {
    const RAPIER = (await import('@dimforge/rapier3d-compat')).default
    const walker = (id: string, at: [number, number, number]) => ({
      id, name: id, transform: { position: at },
      components: { body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.6, 1.8, 0.6] }, behaviors: { Enemy: { sight: 30, hearing: 30, attack: 'none' } } },
    })
    t = await createTestGame({
      format: 'foliage.scene', name: 'Shell', mode: '3d',
      entities: [{ id: 'shell', name: 'shell', transform: { position: [0, 0, 0] }, components: {} }, walker('e', [2, 1, -1.5])],
    })
    const p: number[] = []
    const i: number[] = []
    boxTris([-3, -0.12, -2.5], [3, 0, 2.5], p, i)
    boxTris([-3, 2.48, -2.5], [3, 2.61, 2.5], p, i)
    const pieces: [number[], number[]][] = [[p, i]]
    for (const [min, max] of [
      [[-3.12, 0, -2.5], [-3, 2.48, 2.5]], [[3, 0, -2.5], [3.12, 2.48, 2.5]], [[-3, 0, -2.62], [3, 2.48, -2.5]], [[-3, 0, 2.5], [3, 2.48, 2.62]],
      [[-0.06, 0, -2.5], [0.06, 2.48, 0.9]],
      ...blobs,
    ] as [[number, number, number], [number, number, number]][]) {
      const q: number[] = []
      const j: number[] = []
      boxTris(min, max, q, j)
      pieces.push([q, j])
    }
    const physics = t.physics
    const body = physics.attachStatic(t.world.getEntity('shell')! as never)
    for (const [q, j] of pieces) physics.addShape(body, RAPIER.ColliderDesc.trimesh(new Float32Array(q), new Uint32Array(j), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)!)
    await baked(t)
    expect(t.game.nav.status).toBe('ready')
    // Can a standing capsule (r 0.3, 1.8 m) pass through the doorway along x at this z?
    const passes = (z: number) => !physics.world.castShape({ x: -1.2, y: 0.95, z }, { x: 0, y: 0, z: 0, w: 1 }, { x: 1, y: 0, z: 0 }, new RAPIER.Capsule(0.6, 0.3), 0, 2.4, true, RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC)
    const doorway = (): boolean => {
      for (let z = 0.95; z < 2.5; z += 0.02) if (passes(z)) return true
      return false
    }
    return { doorway }
  }

  const through = () => {
    const path = t!.game.nav.path(v(1.5, 0, 1.7), v(-1.5, 0, 1.7))
    return !!path && t!.game.nav.reachable(v(1.5, 0, 1.7), v(-1.5, 0, 1.7))
  }

  it('a floor with an underside, a ceiling slab and mesh walls: the way leads through the doorway', async () => {
    const { doorway } = await shell()
    expect(doorway()).toBe(true)
    expect(through()).toBe(true)
    const path = t!.game.nav.path(v(1.5, 0, -1.5), v(-1.5, 0, -1.5))!
    expect(Math.max(...path.map((q) => q.z))).toBeGreaterThan(0.9)
    // Walls and the partition stay closed; the floor (not its underside) is what is walked on.
    expect(Math.abs(t!.game.nav.closest(v(0, 0, -1), 0.5)!.x)).toBeGreaterThan(0.3)
    expect(Math.abs(t!.game.nav.closest(v(1.5, 0.3, 0))!.y)).toBeLessThan(0.15)
    expect(t!.errors).toEqual([])
  })

  it('something hanging in the doorway closes it only when a body cannot get past it', async () => {
    // A 10 cm blob at chest height by the far wall: there is still room beside it.
    let s = await shell([[[0.05, 1.17, 2.3], [0.15, 1.27, 2.4]]])
    expect(s.doorway()).toBe(true)
    expect(through()).toBe(true)
    t!.dispose()
    // A 60 cm one in the middle of it: neither physics nor the navmesh gets through.
    s = await shell([[[-0.3, 0.8, 1.4], [0.3, 1.4, 2.0]]])
    expect(s.doorway()).toBe(false)
    expect(through()).toBe(false)
  })
})
