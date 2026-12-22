/**
 * Measurements of 3D navigation on several kinds of scene (run with
 * NAV_BENCH=1): bake time, the crowd's cost per step, the whole step with and
 * without the navmesh, and how walkers fare (reach the player, never overlap,
 * don't wedge). Prints a line per scene; the checks are loose (the numbers
 * are what matters).
 */
import { Vector3 } from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import { TerrainData } from '@shared/terrain/data'
import { serializeTerrainDoc, TerrainDocSchema, type TerrainDoc } from '@shared/terrain/format'
import { allTiles } from '@shared/terrain/tiles'
import { createTestGame, type TestGame } from '../testing'
import { blockRecastForTests } from './recast'
import { BUDGET_MS, setNavBakeBudget } from './navmesh'
import { navWorldOf } from '.'
import capsuleRings from '../../test-projects/capsule-rings/scenes/main.scene.json'
import Collectible from '../../test-projects/capsule-rings/behaviors/Collectible'
import FollowCamera from '../../test-projects/capsule-rings/behaviors/FollowCamera'
import PlayerController from '../../test-projects/capsule-rings/behaviors/PlayerController'
import ScoreKeeper from '../../test-projects/capsule-rings/behaviors/ScoreKeeper'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
  blockRecastForTests(false)
})

type V3 = [number, number, number]
const solid = (id: string, at: V3, scale: V3, rot = 0, shape = 'box') => ({
  id, name: id, transform: { position: at, scale, rotation: [0, rot, 0] }, components: { mesh: { shape }, body: { kind: 'static' }, collider: { shape: shape === 'cylinder' ? 'cylinder' : 'box' } },
})
/** A character-sized walker (origin at its feet, like the built-in hero). */
const walker = (id: string, at: V3, enemy: Record<string, unknown> = {}) => ({
  id, name: id, transform: { position: at },
  components: { body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.7, 1.8, 0.7], offset: [0, 0.9, 0] }, behaviors: { Enemy: { does: 'guard', sight: 80, hearing: 0, reaction: 0, touchDamage: 0, attack: 'none', waitsAtStart: 0, giveUp: 600, ...enemy }, Health: { max: 3 } } },
})
const hero = (at: V3) => ({ id: 'player', name: 'Hero', transform: { position: at }, components: { body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.7, 1.8, 0.7], offset: [0, 0.9, 0] }, behaviors: { ThirdPersonCharacter: {}, Health: { max: 100000 } } } })
const scene = (entities: unknown[]) => ({ format: 'foliage.scene', name: 'Bench', mode: '3d', entities })

/** Pseudo-random, the same every run. */
function rng(seed: number) {
  let s = seed
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)
}

async function settle(game: TestGame): Promise<number> {
  // Baked a few ms a frame as in a game (the test harness bakes all at once), so "to use" and "all" differ.
  setNavBakeBudget(BUDGET_MS)
  const world = navWorldOf(game.game, false)
  if (world) world.budgetMs = BUDGET_MS
  let frames = 0
  for (; frames < 4000 && game.game.nav.status !== 'ready' && game.game.nav.status !== 'failed'; frames++) {
    game.step(1)
    await new Promise((r) => setTimeout(r, 0))
  }
  return frames
}

interface Run {
  stepMs: number
  crowdMs: number
  minGap: number
  overlaps: number
  reached: number
  enemies: number
  /** Distances (m) of those that didn't reach, and how fast each moved in the last second. */
  missed: string
  turns: number
  turnsNear: number
}

/** Provokes every enemy, runs `steps`, and watches them. */
function run(game: TestGame, steps: number, reach: number, chase = true): Run {
  const enemies = game.world.list.filter((e) => e.get('Enemy'))
  if (chase) for (const e of enemies) (e.get('Enemy') as { provoke(): void }).provoke()
  const player = game.world.getEntity('player')!
  const nav = navWorldOf(game.game, false)
  const crowd0 = nav?.stats.crowdMs ?? 0
  let minGap = Infinity
  let overlaps = 0
  // Jitter: sharp turns (over 90 degrees between 5-step samples) of walkers that are moving.
  let turns = 0
  let turnsNear = 0
  const prev = enemies.map((e) => e.position.clone())
  const heading: (number | null)[] = enemies.map(() => null)
  const start = performance.now()
  for (let i = 0; i < steps; i++) {
    game.step(1)
    if (i % 5) continue
    enemies.forEach((e, k) => {
      const dx = e.position.x - prev[k]!.x
      const dz = e.position.z - prev[k]!.z
      prev[k]!.copy(e.position)
      if (Math.hypot(dx, dz) < 0.05) return
      const h = Math.atan2(dz, dx)
      const before = heading[k] ?? null
      const near = Math.hypot(e.position.x - player.position.x, e.position.z - player.position.z) < 4
      if (before !== null && Math.abs(Math.atan2(Math.sin(h - before), Math.cos(h - before))) > Math.PI / 2) {
        if (near) turnsNear++
        else turns++
      }
      heading[k] = h
    })
    for (let a = 0; a < enemies.length; a++) {
      for (let b = a + 1; b < enemies.length; b++) {
        const p = enemies[a]!.position
        const q = enemies[b]!.position
        if (Math.abs(p.y - q.y) > 1.5) continue
        const d = Math.hypot(p.x - q.x, p.z - q.z)
        minGap = Math.min(minGap, d)
        if (d < 0.5) overlaps++
      }
    }
  }
  const stepMs = (performance.now() - start) / steps
  const last = enemies.map((e) => e.position.clone())
  for (let i = 0; i < 60; i++) game.step(1)
  const far = (e: (typeof enemies)[number]) => !(Math.hypot(e.position.x - player.position.x, e.position.z - player.position.z) < reach && Math.abs(e.position.y - player.position.y) < 1.5)
  const missed = enemies.map((e, i) => (far(e) ? `${e.id} ${JSON.stringify(((): unknown => { const m = [...(nav?.members.values() ?? [])].find((x) => x.user.entity === e); return m ? { agent: !!m.agent, off: m.offMesh, state: m.agent?.state(), tgt: m.agent?.target() } : null })())} ${e.position.x.toFixed(1)},${e.position.z.toFixed(1)} ${Math.hypot(e.position.x - player.position.x, e.position.z - player.position.z).toFixed(1)} m moving ${e.position.distanceTo(last[i]!).toFixed(2)} m/s` : '')).filter(Boolean).join(', ')
  const reached = enemies.filter((e) => Math.hypot(e.position.x - player.position.x, e.position.z - player.position.z) < reach && Math.abs(e.position.y - player.position.y) < 1.5).length
  return { stepMs, crowdMs: ((nav?.stats.crowdMs ?? 0) - crowd0) / steps, minGap, overlaps, reached, enemies: enemies.length, missed, turns, turnsNear }
}

function report(name: string, game: TestGame, r: Run, extra = ''): void {
  const nav = navWorldOf(game.game, false)
  const b = nav?.baked
  console.log(`[nav] ${name}: status ${game.game.nav.status}; bake ${b ? `${b.ms.toFixed(0)} ms to use, ${b.allMs.toFixed(0)} ms all, ${b.tiles} tiles, cell ${b.cell.toFixed(2)} m, walker r ${b.radius.toFixed(2)} h ${b.height.toFixed(2)}` : '-'}; step ${r.stepMs.toFixed(2)} ms (crowd ${r.crowdMs.toFixed(3)} ms); ${r.reached}/${r.enemies} reached; closest pair ${r.minGap.toFixed(2)} m, overlaps ${r.overlaps}, sharp turns ${r.turns} (near the player ${r.turnsNear})${extra}${r.missed && r.reached ? `; not there: ${r.missed}` : ''}`)
}

function arena(enemies: number) {
  const e: unknown[] = [solid('ground', [0, -0.5, 0], [50, 1, 50]), hero([0, 0, 0])]
  for (const [x, z, w, d] of [[0, -25, 51, 1], [0, 25, 51, 1], [-25, 0, 1, 51], [25, 0, 1, 51]] as const) e.push(solid(`wall${x}${z}`, [x, 1.5, z], [w, 3, d]))
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) if (i !== 2 || j !== 2) e.push(solid(`pillar${i}${j}`, [-16 + i * 8, 1.5, -16 + j * 8], [1.6, 3, 1.6]))
  for (let i = 0; i < enemies; i++) {
    const a = (i / enemies) * Math.PI * 2
    e.push(walker(`e${i}`, [Math.cos(a) * 20, 0, Math.sin(a) * 20]))
  }
  return scene(e)
}

function village(size: number, houses: number, trees: number, enemies: number, seed = 7) {
  const r = rng(seed)
  const e: unknown[] = [solid('ground', [0, -0.5, 0], [size, 1, size]), hero([0, 0, 0])]
  const half = size / 2 - 6
  const spawns = Array.from({ length: enemies }, (_, i) => [Math.cos((i / enemies) * Math.PI * 2) * 25, Math.sin((i / enemies) * Math.PI * 2) * 25] as const)
  // Nothing built on the player or a walker.
  const free = (x: number, z: number, d: number) => Math.hypot(x, z) >= d && spawns.every(([sx, sz]) => Math.hypot(x - sx, z - sz) >= d)
  for (let i = 0; i < houses; i++) {
    const x = (r() * 2 - 1) * half
    const z = (r() * 2 - 1) * half
    if (!free(x, z, 8)) continue
    const rot = Math.floor(r() * 4) * 90 + (r() < 0.3 ? 15 : 0)
    e.push(solid(`house${i}`, [x, 2, z], [6 + r() * 4, 4, 5 + r() * 3], rot))
    if (r() < 0.5) e.push(solid(`fence${i}`, [x + 5, 0.5, z], [0.2, 1, 8], rot))
    if (r() < 0.3) e.push(solid(`well${i}`, [x - 5, 0.5, z + 3], [1.4, 1, 1.4], 0, 'cylinder'))
    if (r() < 0.4) e.push(solid(`crates${i}`, [x + 3.5, 0.4, z - 3], [0.8, 0.8, 0.8], rot))
  }
  for (let i = 0; i < trees; i++) {
    const x = (r() * 2 - 1) * half
    const z = (r() * 2 - 1) * half
    if (!free(x, z, 2)) continue
    e.push(solid(`tree${i}`, [x, 1.5, z], [0.6, 3, 0.6], 0, 'cylinder'))
  }
  spawns.forEach(([x, z], i) => e.push(walker(`e${i}`, [x, 0, z], { does: 'wander', range: 10 })))
  return scene(e)
}

const bench = !!process.env.NAV_BENCH
describe.skipIf(!bench)('3D navigation measurements', () => {
  it('Capsule rings demo with 12 enemies', async () => {
    const doc = JSON.parse(JSON.stringify(capsuleRings)) as { entities: unknown[] }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      doc.entities.push(walker(`e${i}`, [Math.cos(a) * 8, 0.5, Math.sin(a) * 8]))
    }
    const modules = [
      { path: 'behaviors/Collectible.ts', exports: { default: Collectible } },
      { path: 'behaviors/FollowCamera.ts', exports: { default: FollowCamera } },
      { path: 'behaviors/PlayerController.ts', exports: { default: PlayerController } },
      { path: 'behaviors/ScoreKeeper.ts', exports: { default: ScoreKeeper } },
    ]
    t = await createTestGame(doc, modules)
    await settle(t)
    const r = run(t, 600, 3)
    report('Capsule rings + 12 enemies', t, r)
    expect(t.game.nav.status).toBe('ready')
    expect(t.errors).toEqual([])
  })

  it('a generated arena with 30 enemies (navmesh vs grid)', async () => {
    t = await createTestGame(arena(30))
    await settle(t)
    const r = run(t, 900, 5)
    report('arena 50 m, 24 pillars, 30 enemies', t, r)
    expect(r.overlaps).toBe(0)
    t.dispose()
    blockRecastForTests(true)
    t = await createTestGame(arena(30))
    await settle(t)
    const g = run(t, 900, 5)
    report('same arena, grid search (no navmesh)', t, g)
  })

  it('a generated village (140 m, 40 houses, 120 trees, 20 walkers)', async () => {
    t = await createTestGame(village(140, 40, 120, 20))
    await settle(t)
    const wander = run(t, 600, 0, false)
    report('village 140 m wandering', t, wander)
    const chase = run(t, 1200, 6)
    report('village 140 m chasing', t, chase)
    expect(chase.overlaps).toBe(0)
  })

  it('a big generated village (300 m, 200 houses, 600 trees)', async () => {
    t = await createTestGame(village(300, 200, 600, 10))
    await settle(t)
    const r = run(t, 300, 0, false)
    report('village 300 m (rest of the bake running)', t, r)
    const after = run(t, 300, 0, false)
    report('village 300 m (bake done)', t, after)
    t.dispose()
    blockRecastForTests(true)
    t = await createTestGame(village(300, 200, 600, 10))
    await settle(t)
    report('village 300 m, grid search (no navmesh)', t, run(t, 300, 0, false))
  })

  it('open terrain with hills, water and trees', async () => {
    const PATH = 'terrains/t.terrain.json'
    const doc: TerrainDoc = TerrainDocSchema.parse({ size: 256, resolution: 256, water: { enabled: true, level: -1.5 }, scatter: [{ id: 'pine', name: 'Pine', source: 'pine', collider: true, spacing: 0 }] })
    const data = TerrainData.forDoc(doc)
    for (let z = 0; z <= data.resolution; z++) for (let x = 0; x <= data.resolution; x++) data.heights[z * data.n + x] = Math.sin(x / 14) * 2.5 + Math.cos(z / 19) * 2 + (x > 200 ? (x - 200) * 0.4 : 0)
    const r = rng(3)
    for (let i = 0; i < 600; i++) data.addObject({ type: 'pine', x: (r() * 2 - 1) * 120, z: (r() * 2 - 1) * 120, rot: 0, scale: 1 })
    const files = new Map<string, Uint8Array>([[PATH, new TextEncoder().encode(serializeTerrainDoc(doc))]])
    for (const w of allTiles(PATH, doc, data)) if (w.bytes) files.set(w.path, w.bytes)
    const e: unknown[] = [{ id: 'land', name: 'Land', components: { terrain: { file: PATH } } }, hero([0, 4, 0])]
    for (let i = 0; i < 15; i++) e.push(walker(`e${i}`, [Math.cos(i) * 22, 6, Math.sin(i) * 22]))
    t = await createTestGame(scene(e), [], { files })
    await settle(t)
    const run1 = run(t, 1200, 6)
    report('terrain 256 m, 600 pines, water', t, run1)
  })

  it('a tight interior: rooms, corridors and doors', async () => {
    // A 4 x 4 grid of 8 m rooms; each wall has a 1.6 m doorway (some of them closed doors).
    const e: unknown[] = [solid('ground', [0, -0.5, 0], [34, 1, 34]), hero([12, 0, 12])]
    const n = 4
    const room = 8
    const o = -(n * room) / 2
    let k = 0
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j < n; j++) {
        // Walls along x at z = o + i*room, and along z at x = o + i*room, each with a gap in the middle unless on the outside.
        for (const along of ['x', 'z'] as const) {
          const fixed = o + i * room
          const from = o + j * room
          const outside = i === 0 || i === n
          const pieces: [number, number][] = outside ? [[from, from + room]] : [[from, from + room / 2 - 0.8], [from + room / 2 + 0.8, from + room]]
          for (const [a, b] of pieces) {
            const c = (a + b) / 2
            const len = b - a + 0.2
            e.push(along === 'x' ? solid(`w${k++}`, [c, 1.5, fixed], [len, 3, 0.2]) : solid(`w${k++}`, [fixed, 1.5, c], [0.2, 3, len]))
          }
        }
      }
    }
    // Tables and a closed door.
    for (let i = 0; i < 8; i++) e.push(solid(`table${i}`, [o + 4 + (i % 4) * room, 0.4, o + 2.5 + Math.floor(i / 4) * room * 2], [1.6, 0.8, 0.9]))
    e.push({ id: 'door', name: 'Door', transform: { position: [o + room, 1.5, o + room / 2], scale: [0.2, 3, 1.6] }, components: { mesh: { shape: 'box' }, collider: {} } })
    for (let i = 0; i < 10; i++) e.push(walker(`e${i}`, [o + 4 + (i % 3) * 1.2, 0, o + 4 + Math.floor(i / 3) * 1.2]))
    t = await createTestGame(scene(e))
    await settle(t)
    const r = run(t, 1500, 4)
    report('interior 4x4 rooms, doorways, 10 enemies', t, r)
  })

  it('levels and ramps: enemies walk up a ramp to a player on a platform', async () => {
    // A 3 m high platform, reached by a 12 m ramp (about 14 degrees), with a staircase on the other side.
    const e: unknown[] = [solid('ground', [0, -0.5, 0], [50, 1, 50]), solid('platform', [10, 1.5, 0], [8, 3, 8]), hero([10, 3.1, 0])]
    const angle = Math.atan2(3, 12)
    const len = Math.hypot(3, 12)
    e.push({ id: 'ramp', name: 'Ramp', transform: { position: [0, 1.5 - 0.25 * Math.cos(angle), 0], scale: [len, 0.5, 3], rotation: [0, 0, (angle * 180) / Math.PI] }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } })
    for (let s = 0; s < 10; s++) e.push(solid(`step${s}`, [14.4 + (10 - s) * 0.35, 0.15 + s * 0.3, 0], [0.35 + (10 - s) * 0.7, 0.3, 2], 0))
    for (let i = 0; i < 8; i++) e.push(walker(`e${i}`, [-12 + (i % 4) * 1.5, 0, -6 + Math.floor(i / 4) * 12]))
    t = await createTestGame(scene(e))
    await settle(t)
    const player = t.world.getEntity('player')!
    const path = t.game.nav.path(new Vector3(-12, 0, -6), player.position)
    const r = run(t, 1500, 4.5)
    report('platform 3 m up a ramp, 8 enemies', t, r, `; path ${path ? path.length : 0} corners, top ${path ? Math.max(...path.map((p) => p.y)).toFixed(2) : '-'} m`)
  })
})
