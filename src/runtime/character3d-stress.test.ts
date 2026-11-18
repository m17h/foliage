/**
 * 3D character motor stress test (BUILD-PLAN 4d Q11): a third-person hero
 * runs into walls, corners, wedges, posts, props, a mesh-collider hedge,
 * props set against walls, overhangs and steps, from many angles, at run
 * and sprint speed, played headlessly with real physics. It must never
 * stall (stand still with room in front of it) and must slide along what
 * it hits instead of stopping dead when the slide direction is free.
 *
 * FOLIAGE_STRESS=full runs more angles and approach offsets.
 */
import { Vector3 } from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import type { Entity } from './api'
import { createTestGame, type TestGame } from './testing'
import { defineBehavior } from './behaviors'
import { generateTerrain, type TerrainStart } from '@shared/terrain/generate'
import { TerrainData } from '@shared/terrain/data'
import { serializeTerrainDoc, TerrainDocSchema, type TerrainDoc } from '@shared/terrain/format'
import { allTiles } from '@shared/terrain/tiles'
import { TerrainEdit } from '@shared/terrain/history'
import { applyTerrainOps, TerrainOpSchema } from '@shared/terrain/ops'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const FULL = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.FOLIAGE_STRESS === 'full'
const VERBOSE = !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.MOTOR_STRESS_VERBOSE
const STEP = 1 / 60

type Spec = Record<string, unknown>
const box = (id: string, at: [number, number, number], size: [number, number, number], yaw = 0, mesh = false): Spec => ({
  id,
  name: id,
  transform: { position: at, rotation: [0, yaw, 0], scale: mesh ? size : [1, 1, 1] },
  components: mesh
    ? { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: { shape: 'mesh' } }
    : { body: { kind: 'static' }, collider: { shape: 'box', size } },
})
const post = (id: string, at: [number, number, number], radius: number, height: number): Spec => ({
  id,
  name: id,
  transform: { position: at },
  components: { body: { kind: 'static' }, collider: { shape: 'cylinder', size: [radius * 2, height, radius * 2], offset: [0, height / 2, 0] } },
})

/** One obstacle (or a small group) around a center; the hero runs at the center from all around. */
interface Station {
  name: string
  parts: (c: [number, number]) => Spec[]
  /** Approach only from these directions (degrees, 0 = from -Z toward +Z); default all around. */
  from?: number[]
}

const STATIONS: Station[] = [
  { name: 'wall', parts: ([x, z]) => [box('wall', [x, 1.5, z], [8, 3, 0.4])], from: [-80, -60, -40, -20, 0, 15, 30, 45, 60, 75] },
  { name: 'corner 90', parts: ([x, z]) => [box('a', [x, 1.5, z + 2], [6, 3, 0.4]), box('b', [x + 2, 1.5, z], [0.4, 3, 6])], from: [0, 15, 30, 45, 60, 75, 90] },
  // A wedge: two walls meeting at 40°; running into its mouth ends in its tip.
  { name: 'wedge 40', parts: ([x, z]) => [box('a', [x + 1.4, 1.5, z + 2.2], [6, 3, 0.3], 20), box('b', [x - 1.4, 1.5, z + 2.2], [6, 3, 0.3], -20)], from: [-30, -15, 0, 15, 30] },
  { name: 'post', parts: ([x, z]) => [post('post', [x, 0, z], 0.25, 3)] },
  { name: 'crate', parts: ([x, z]) => [box('crate', [x, 0.4, z], [0.8, 0.8, 0.8], 20)] },
  { name: 'barrel', parts: ([x, z]) => [post('barrel', [x, 0, z], 0.31, 0.9)] },
  { name: 'bench', parts: ([x, z]) => [box('bench', [x, 0.24, z], [1.6, 0.48, 0.36], 30)] },
  { name: 'hedge (mesh)', parts: ([x, z]) => [box('hedge', [x, 0.6, z], [4, 1.2, 0.8], 10, true)] },
  { name: 'crate on wall', parts: ([x, z]) => [box('wall', [x + 0.9, 1.5, z], [0.4, 3, 6]), box('crate', [x, 0.4, z], [0.8, 0.8, 0.8])], from: [-60, -30, 0, 30, 60, 120, 150, 180] },
  { name: 'post by wall', parts: ([x, z]) => [box('wall', [x + 0.9, 1.5, z], [0.4, 3, 8]), post('post', [x, 0, z], 0.25, 3)], from: [-60, -30, 0, 30, 60, 120, 150, 180] },
  { name: 'crate row', parts: ([x, z]) => [-1.6, -0.8, 0, 0.8, 1.6].map((dx, i) => box(`crate${i}`, [x + dx, 0.4, z + (i % 2) * 0.1], [0.78, 0.8, 0.8], i * 7)) },
  { name: 'low beam', parts: ([x, z]) => [box('beam', [x, 1.6, z], [4, 0.3, 0.3]), post('l', [x - 2, 0, z], 0.15, 1.75), post('r', [x + 2, 0, z], 0.15, 1.75)], from: [-40, -20, 0, 20, 40] },
  { name: 'eaves', parts: ([x, z]) => [box('roof', [x, 2.2, z + 1.2], [4, 0.2, 3]), box('wall', [x, 1, z + 2.4], [4, 2, 0.3])], from: [-40, -20, 0, 20, 40] },
  { name: 'step 0.3', parts: ([x, z]) => [box('step', [x, 0.15, z + 1.5], [4, 0.3, 3])], from: [-40, -20, 0, 20, 40] },
  // Stairs: 0.2 m risers, 0.3 m treads.
  { name: 'stairs', parts: ([x, z]) => Array.from({ length: 6 }, (_, k) => box(`stair${k}`, [x, 0.1 + k * 0.1, z + 0.5 + k * 0.15], [3, 0.2 + k * 0.2, 3 - k * 0.3])), from: [-30, -15, 0, 15, 30] },
  { name: 'turned box', parts: ([x, z]) => [box('box', [x, 1, z], [2, 2, 2], 45)] },
]

const AROUND = FULL ? Array.from({ length: 24 }, (_, i) => i * 15) : Array.from({ length: 12 }, (_, i) => i * 30)
const SIDE = FULL ? [-0.6, -0.3, 0, 0.3, 0.6] : [-0.35, 0, 0.35]

interface Tally {
  runs: number
  /** Frames standing still with a direction held while there was room ahead. */
  stalls: number
  /** Frames stopped against something while the slide along it was free. */
  deadStops: number
  /** Frames standing still with a direction held (any reason). */
  still: number
  notes: string[]
}

function heroSpec(at: [number, number, number], collider: Spec, extra: Record<string, unknown> = {}): Spec {
  return {
    id: 'hero',
    name: 'Hero',
    transform: { position: at },
    components: { body: { kind: 'kinematic' }, collider, tags: ['player'], behaviors: { ThirdPersonCharacter: { footsteps: false, footstepDust: false, fallRespawn: 0, ...extra } } },
  }
}

const SPACING = 40

async function build(collider: Spec, extra: Record<string, unknown> = {}): Promise<{ game: TestGame; hero: Entity; centers: [number, number][] }> {
  const centers = STATIONS.map((_, i): [number, number] => [(i % 4) * SPACING, Math.floor(i / 4) * SPACING])
  const entities: Spec[] = [
    { id: 'cam', name: 'Camera', transform: { position: [0, 5, 10] }, components: { camera: { projection: 'perspective', fov: 60 } } },
    { id: 'ground', name: 'Ground', transform: { position: [60, -0.5, 60] }, components: { body: { kind: 'static' }, collider: { shape: 'box', size: [400, 1, 400] } } },
    heroSpec([0, 0.05, -6], collider, extra),
  ]
  STATIONS.forEach((s, i) => {
    for (const p of s.parts(centers[i]!)) entities.push({ ...p, id: `${i}-${String(p.id)}`, name: `${s.name}/${String(p.name)}` })
  })
  t = await createTestGame({ format: 'foliage.scene', name: 'Motor', mode: '3d', gravity: [0, -9.81, 0], entities })
  expect(t.errors).toEqual([])
  t.step(2)
  return { game: t, hero: t.world.getEntity('hero')!.api, centers }
}

const _a = new Vector3()
const _d = new Vector3()

/**
 * Room to move `dist` along `dir` (unit, horizontal): a fan of horizontal rays from the hero's axis at knee
 * height (just above what it steps up), waist and head, across its width. Blocked: the nearest face's normal.
 */
function roomAlong(game: TestGame, hero: Entity, dir: Vector3, dist: number, radius: number, height: number): { free: boolean; normal: Vector3 | null } {
  const at = hero.getWorldPosition(_a)
  const side = new Vector3(dir.z, 0, -dir.x)
  let best: { d: number; n: Vector3 } | null = null
  for (const h of [0.42, height / 2, height - 0.1])
    for (const s of [-0.85, 0, 0.85]) {
      const lateral = s * radius
      const reach = Math.sqrt(Math.max(0, radius * radius - lateral * lateral)) + dist
      const origin = new Vector3(at.x, at.y + h, at.z).addScaledVector(side, lateral)
      const hit = game.physics.raycast(origin, dir, reach, { exclude: hero })
      if (!hit) continue
      const n = hit.normal.clone().setY(0)
      if (n.lengthSq() < 1e-6) continue
      if (!best || hit.distance - reach < best.d) best = { d: hit.distance - reach, n: n.normalize() }
    }
  return best ? { free: false, normal: best.n } : { free: true, normal: null }
}

function run(game: TestGame, hero: Entity, from: Vector3, dir: Vector3, seconds: number, sprint: boolean, label: string, tally: Tally, radius: number, height: number): void {
  const cam = game.world.cameraEntities[0]!.api
  hero.body!.teleport(from)
  const api = hero.get('ThirdPersonCharacter') as unknown as { velocity: Vector3 }
  api.velocity.set(0, 0, 0)
  hero.rotation.set(0, Math.atan2(-dir.x, -dir.z), 0)
  game.step(3)
  cam.position.copy(from).addScaledVector(dir, -5).setY(from.y + 3)
  cam.rotation.set(0, Math.atan2(-dir.x, -dir.z), 0)
  game.step(1)
  const keys = sprint ? ['KeyW', 'ShiftLeft'] : ['KeyW']
  game.input.applySynthetic(keys.map((code) => ({ kind: 'key', code, down: true })))
  const speed = sprint ? 8 : 5
  let last = hero.getWorldPosition(new Vector3())
  let stalled = 0
  let dead = 0
  tally.runs++
  for (let i = 0; i < seconds * 60; i++) {
    game.step(1)
    const now = hero.getWorldPosition(new Vector3())
    const moved = Math.hypot(now.x - last.x, now.z - last.z) / STEP
    last = now
    if (i < 20) continue // getting up to speed
    if (moved > speed * 0.15) continue
    tally.still++
    const ahead = roomAlong(game, hero, dir, 0.12, radius, height)
    if (ahead.free) {
      stalled++
      tally.stalls++
      continue
    }
    // Blocked ahead: the slide along the face is what it should do, when the face is hit at an angle and the slide is free.
    const n = ahead.normal!
    const along = _d.copy(dir).addScaledVector(n, -dir.dot(n))
    const ideal = along.length() * speed
    if (ideal < speed * 0.25) continue // nearly head-on: stopping is right
    along.normalize()
    if (!roomAlong(game, hero, along, 0.12, radius, height).free) continue // the slide is blocked too: a real corner
    dead++
    tally.deadStops++
  }
  game.input.applySynthetic([{ kind: 'release-all' }])
  // A blip under 0.1 s (meeting a post dead center, then sliding off) is not felt.
  if (stalled > 6 || dead > 6) {
    const p = hero.getWorldPosition(new Vector3())
    tally.notes.push(`${label}: stalled ${stalled}, dead stop ${dead} frames, at (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)})`)
  }
}

async function sweep(collider: Spec, radius: number, height: number, extra: Record<string, unknown> = {}): Promise<Tally> {
  const { game, hero, centers } = await build(collider, extra)
  const tally: Tally = { runs: 0, stalls: 0, deadStops: 0, still: 0, notes: [] }
  STATIONS.forEach((s, i) => {
    const [cx, cz] = centers[i]!
    for (const deg of s.from ?? AROUND) {
      const a = (deg * Math.PI) / 180
      // Running from -Z toward +Z for 0°, turning clockwise seen from above.
      const dir = new Vector3(Math.sin(a), 0, Math.cos(a))
      const side = new Vector3(dir.z, 0, -dir.x)
      for (const off of SIDE)
        for (const sprint of [false, true]) {
          const from = new Vector3(cx, 0.05, cz).addScaledVector(dir, -5).addScaledVector(side, off)
          run(game, hero, from, dir, 2.2, sprint, `${s.name} from ${deg}° offset ${off} ${sprint ? 'sprint' : 'run'}`, tally, radius, height)
        }
    }
  })
  return tally
}

/** A small course on its own: ground, the hero and the given parts. */
async function course(parts: Spec[], at: [number, number, number], collider: Spec = HERO_CAPSULE, extra: Record<string, unknown> = {}, modules: { path: string; exports: Record<string, unknown> }[] = []) {
  const entities: Spec[] = [
    { id: 'cam', name: 'Camera', transform: { position: [0, 5, 10] }, components: { camera: { projection: 'perspective', fov: 60 } } },
    { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0] }, components: { body: { kind: 'static' }, collider: { shape: 'box', size: [100, 1, 100] } } },
    heroSpec(at, collider, extra),
    ...parts,
  ]
  t = await createTestGame({ format: 'foliage.scene', name: 'Course', mode: '3d', gravity: [0, -9.81, 0], entities }, modules)
  expect(t.errors).toEqual([])
  t.step(2)
  return { game: t, hero: t.world.getEntity('hero')!.api }
}

const HERO_CAPSULE: Spec = { shape: 'capsule', size: [0.6, 1.8, 0.6], offset: [0, 0.9, 0] }

/** Points the camera so "forward" runs along `dir` (horizontal). */
function face(game: TestGame, dir: Vector3): void {
  game.world.cameraEntities[0]!.api.rotation.set(0, Math.atan2(-dir.x, -dir.z), 0)
}

/** Holds `keys` for `frames` steps, tapping jump every `jumpEvery` steps (0: never); calls `each` after every step. */
function hold(game: TestGame, keys: string[], frames: number, jumpEvery = 0, each?: () => void): void {
  game.input.applySynthetic(keys.map((code) => ({ kind: 'key', code, down: true })))
  for (let i = 0; i < frames; i++) {
    if (jumpEvery && i % jumpEvery === 0) game.input.applySynthetic([{ kind: 'key', code: 'Space', down: true }])
    if (jumpEvery && i % jumpEvery === 6) game.input.applySynthetic([{ kind: 'key', code: 'Space', down: false }])
    game.step(1)
    each?.()
  }
  game.input.applySynthetic([{ kind: 'release-all' }])
}

describe('3D character motor stress', () => {
  it('a capsule hero slides along walls, corners and props and never stalls', async () => {
    const r = await sweep(HERO_CAPSULE, 0.3, 1.8)
    if (VERBOSE) console.log(`capsule: ${r.runs} runs, still ${r.still}, stalls ${r.stalls}, dead stops ${r.deadStops}\n  ${r.notes.join('\n  ')}`)
    expect(r.notes, r.notes.join('\n')).toEqual([])
  }, 300_000)

  it('climbs what is under its step height and nothing higher', async () => {
    const results: string[] = []
    const failures: string[] = []
    for (const h of [0.2, 0.3, 0.34, 0.4, 0.48, 0.6])
      for (const deg of [0, 10, 30, 50]) {
        const { game, hero } = await course([box('ledge', [0, h / 2, 10], [30, h, 20])], [0, 0.05, -3])
        const a = (deg * Math.PI) / 180
        face(game, new Vector3(Math.sin(a), 0, Math.cos(a)))
        let top = 0
        hold(game, ['KeyW'], 120, 0, () => (top = Math.max(top, hero.position.y)))
        const climbed = top > h - 0.05
        results.push(`${h} m at ${deg}°: ${climbed ? 'climbed' : 'stopped'} (z ${hero.position.z.toFixed(2)})`)
        if (h <= 0.34 && !climbed) failures.push(`${h} m step at ${deg}°: not climbed`)
        // Rapier steps a few cm over the limit on a slant (0.4 m at 30-50° with 0.35): what is clearly higher stays put.
        if (h >= 0.45 && climbed) failures.push(`${h} m ledge at ${deg}°: climbed without a jump`)
        // Climbing a step costs no more than a moment (a quarter second against a flat run of ~9.7 m).
        if (h <= 0.34 && hero.position.z < -3 + 8.4 * Math.cos(a)) failures.push(`${h} m step at ${deg}°: held up (z ${hero.position.z.toFixed(2)})`)
        game.dispose()
        t = null
      }
    if (VERBOSE) console.log(results.join('\n'))
    expect(failures).toEqual([])
  }, 120_000)

  it('never squeezes through a gap narrower than itself, at any angle, turning or not', async () => {
    const leaks: string[] = []
    for (const gap of [0.2, 0.3, 0.45, 0.55])
      for (const deg of [-60, -30, -10, 0, 10, 30, 60]) {
        // Two walls in a line along X at z = 2, with a gap at x = 0.
        const w = 40
        const { game, hero } = await course([box('l', [-(gap / 2 + w / 2), 1.5, 2], [w, 3, 0.3]), box('r', [gap / 2 + w / 2, 1.5, 2], [w, 3, 0.3])], [Math.sin((deg * Math.PI) / 180) * -3, 0.05, -1])
        const a = (deg * Math.PI) / 180
        face(game, new Vector3(Math.sin(a), 0, Math.cos(a)))
        hold(game, ['KeyW', 'ShiftLeft'], 90)
        // Then wiggle: turn the run direction around while pushing in.
        for (let k = 0; k < 24; k++) {
          const b = a + Math.sin(k * 0.9) * 1.2
          face(game, new Vector3(Math.sin(b), 0, Math.cos(b)))
          hold(game, ['KeyW'], 6)
        }
        if (hero.position.z > 2) leaks.push(`gap ${gap} m from ${deg}°: through to z ${hero.position.z.toFixed(2)}`)
        game.dispose()
        t = null
      }
    if (VERBOSE) console.log(`leaks: ${leaks.length}\n  ${leaks.join('\n  ')}`)
    expect(leaks).toEqual([])
  }, 120_000)

  it('cannot climb a bare wall by jumping into it again and again, turning or not', async () => {
    const heights: string[] = []
    let worst = 0
    // A centered capsule, and one set off its axis by hand (it swings as the hero turns).
    for (const [name, collider] of [['centered', HERO_CAPSULE], ['off-axis', { shape: 'capsule', size: [0.6, 1.8, 0.6], offset: [0, 0.9, 0.3] }]] as const)
      for (const deg of [0, 20, 45, 70])
        for (const wiggle of [false, true]) {
          const { game, hero } = await course([box('wall', [0, 1.5, 2], [20, 3, 0.4])], [0, 0.05, 0], collider as Spec)
          const a = (deg * Math.PI) / 180
          face(game, new Vector3(Math.sin(a), 0, Math.cos(a)))
          let top = 0
          let k = 0
          const each = () => {
            top = Math.max(top, hero.position.y)
            // Turning while it jumps: the run direction swings up to ±150° about the way in (it turns its back to the wall).
            if (wiggle && ++k % 20 === 0) {
              const b = a + Math.sin(k * 0.37) * 2.6
              face(game, new Vector3(Math.sin(b), 0, Math.cos(b)))
            }
          }
          for (const every of [15, 20, 30]) hold(game, ['KeyW'], 240, every, each)
          heights.push(name + ' ' + deg + '°' + (wiggle ? ' turning' : '') + ': ' + top.toFixed(2))
          worst = Math.max(worst, top)
          game.dispose()
          t = null
        }
    if (VERBOSE) console.log('wall jumps, highest feet: ' + heights.join(', '))
    // One jump goes 1.2 m up (Jump height); against a wall it must not go higher.
    expect(worst, heights.join(', ')).toBeLessThan(1.35)
  }, 120_000)

  it('cannot use other characters pressed against a wall as a ladder over it', async () => {
    // A chaser: a character that keeps walking into the hero (enemies in an arena do).
    const Chaser = defineBehavior({
      name: 'Chaser',
      params: {},
      setup({ entity, game }) {
        const character = game.physics.addCharacter(entity, { stepHeight: 0.35, maxSlope: Math.PI / 3.6 })
        const v = new Vector3()
        let fall = 0
        return {
          fixedUpdate(dt: number) {
            const hero = game.findByName('Hero')
            if (!hero) return
            v.copy(hero.position).sub(entity.position).setY(0)
            if (v.lengthSq() > 1e-4) v.normalize().multiplyScalar(3)
            fall = character.grounded ? 0 : fall - 22 * dt
            v.y = fall
            character.move(v, dt)
          },
        }
      },
    })
    const modules = [{ path: 'behaviors/Chaser.ts', exports: { default: Chaser } }]
    const chaser = (id: string, at: [number, number, number], height: number): Spec => ({
      id,
      name: id,
      transform: { position: at },
      components: { body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.7, height, 0.7], offset: [0, height / 2, 0] }, behaviors: { Chaser: {} } },
    })
    const heights: string[] = []
    let worst = 0
    for (const height of [1.0, 1.4, 1.8])
      for (const deg of [-60, -20, 20, 60]) {
        const parts = [box('wall', [0, 1.5, 2], [20, 3, 0.4]), chaser('c1', [-1.2, 0.05, 1.2], height), chaser('c2', [1.2, 0.05, 1.2], height)]
        const { game, hero } = await course(parts, [0, 0.05, 1], HERO_CAPSULE, {}, modules)
        const a = (deg * Math.PI) / 180
        let top = 0
        let k = 0
        const each = () => {
          top = Math.max(top, hero.position.y)
          // Running along and into the wall, turning, jumping all the time.
          if (++k % 20 === 0) {
            const b = a + Math.sin(k * 0.37) * 1.2
            face(game, new Vector3(Math.sin(b), 0, Math.cos(b)))
          }
        }
        face(game, new Vector3(Math.sin(a), 0, Math.cos(a)))
        for (const every of [12, 15, 20, 30]) hold(game, ['KeyW'], 240, every, each)
        heights.push(height + ' m chasers ' + deg + '°: ' + top.toFixed(2))
        worst = Math.max(worst, top)
        game.dispose()
        t = null
      }
    if (VERBOSE) console.log('jumps among chasers, highest feet: ' + heights.join(', '))
    // A jump from the ground peaks at 1.2 m; landing on a chaser's head and jumping again went far higher.
    expect(worst, heights.join(', ')).toBeLessThan(1.6)
  }, 180_000)

  it('never ends up under the ground of steep generated terrain, turning, sprinting and jumping', async () => {
    /** A terrain as project files. */
    const files = (doc: TerrainDoc, data: TerrainData) => {
      const out = new Map<string, Uint8Array>()
      out.set('terrains/t.terrain.json', new TextEncoder().encode(serializeTerrainDoc(doc)))
      for (const w of allTiles('terrains/t.terrain.json', doc, data)) if (w.bytes) out.set(w.path, w.bytes)
      return out
    }
    const lands: { name: string; doc: TerrainDoc; data: TerrainData }[] = []
    for (const start of ['hills', 'mountains', 'valley'] as TerrainStart[]) {
      const { doc, data } = generateTerrain({ start, seed: 3, size: 128, resolution: 128, relief: start === 'mountains' ? 40 : 20, scatter: false, paint: false })
      lands.push({ name: start, doc, data })
    }
    // Hand-made cliffs round a flat village: rising 2 m and 4 m per meter (63° and 76°, steeper than terrain cells).
    {
      const doc = TerrainDocSchema.parse({ size: 128, resolution: 128 })
      const data = TerrainData.forDoc(doc)
      for (let iz = 0; iz < data.n; iz++) for (let ix = 0; ix < data.n; ix++) data.heights[iz * data.n + ix] = Math.min(6, Math.max(0, (Math.abs(data.sampleZ(iz)) - 8) * 2))
      lands.push({ name: 'cliffs', doc, data })
    }
    {
      const doc = TerrainDocSchema.parse({ size: 128, resolution: 128 })
      const data = TerrainData.forDoc(doc)
      for (let iz = 0; iz < data.n; iz++) for (let ix = 0; ix < data.n; ix++) data.heights[iz * data.n + ix] = Math.min(10, Math.max(0, (Math.abs(data.sampleZ(iz)) - 8) * 4))
      lands.push({ name: 'sheer cliffs', doc, data })
    }
    const problems: string[] = []
    let runs = 0
    for (const land of lands)
      for (const [label, collider] of [['centered', HERO_CAPSULE], ['off-axis', { shape: 'capsule', size: [0.6, 1.8, 0.6], offset: [0, 0.9, 0.3] }]] as const) {
        const entities: Spec[] = [
          { id: 'cam', name: 'Camera', transform: { position: [0, 5, 10] }, components: { camera: { projection: 'perspective', fov: 60 } } },
          { id: 'land', name: 'Land', transform: { position: [0, 0, 0] }, components: { terrain: { file: 'terrains/t.terrain.json' } } },
          heroSpec([0, 30, 0], collider as Spec),
        ]
        t = await createTestGame({ format: 'foliage.scene', name: 'Land', mode: '3d', gravity: [0, -9.81, 0], entities }, [], { files: files(land.doc, land.data) })
        const game = t
        const hero = game.world.getEntity('hero')!.api
        const terrain = game.world.getEntity('land')!.api.terrain!
        const r = random(land.name.length * 31 + label.length)
        for (let run = 0; run < (land.name.includes('cliffs') ? 24 : 12); run++) {
          runs++
          // On the cliff lands, at the cliff's foot; elsewhere anywhere.
          const cliff = land.name.includes('cliffs')
          const at = cliff ? new Vector3((r() - 0.5) * 60, 0, (r() < 0.5 ? -1 : 1) * (6.5 + r() * 2)) : new Vector3((r() - 0.5) * 80, 0, (r() - 0.5) * 80)
          // On the highest ground within reach of its collider (an off-axis one stands beside the origin).
          at.y = 0.1 + Math.max(...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => (k === 8 ? terrain.heightAt(at.x, at.z) : terrain.heightAt(at.x + 0.6 * Math.cos(k * 0.785), at.z + 0.6 * Math.sin(k * 0.785)))))
          hero.body!.teleport(at)
          ;(hero.get('ThirdPersonCharacter') as unknown as { velocity: Vector3 }).velocity.set(0, 0, 0)
          game.step(5)
          // Into the cliff, or anywhere.
          let a = cliff ? (at.z > 0 ? 0 : Math.PI) + (r() - 0.5) * 1.5 : r() * Math.PI * 2
          face(game, new Vector3(Math.sin(a), 0, Math.cos(a)))
          let under = 0
          game.input.applySynthetic([{ kind: 'key', code: 'KeyW', down: true }])
          for (let i = 0; i < 360; i++) {
            // Turn hard every 0.3 s (up to all the way round), sprint in bursts, jump now and then.
            if (i % 18 === 0) {
              a += (r() - 0.5) * Math.PI * 2
              face(game, new Vector3(Math.sin(a), 0, Math.cos(a)))
              game.input.applySynthetic([{ kind: 'key', code: 'ShiftLeft', down: r() < 0.5 }])
            }
            if (i % 25 === 0 && r() < 0.5) game.input.applySynthetic([{ kind: 'key', code: 'Space', down: true }])
            if (i % 25 === 6) game.input.applySynthetic([{ kind: 'key', code: 'Space', down: false }])
            game.step(1)
            // The bottom of its collider (an off-axis one stands away from the origin): under the ground there is falling through it.
            const c = (hero.body as unknown as { collider: { raw: { translation(): { x: number; y: number; z: number } } } }).collider.raw.translation()
            const bottom = c.y - 0.9
            if (Math.abs(c.x) < 63 && Math.abs(c.z) < 63 && bottom < terrain.heightAt(c.x, c.z) - 0.3) under++
          }
          game.input.applySynthetic([{ kind: 'release-all' }])
          if (under) problems.push(land.name + ' ' + label + ' run ' + run + ': under the ground ' + under + ' frames')
        }
        game.dispose()
        t = null
      }
    if (VERBOSE) console.log('terrain runs: ' + runs + ', under the ground: ' + problems.length + '\n  ' + problems.join('\n  '))
    expect(problems).toEqual([])
  }, 300_000)

  it('falling through a terrain puts the character back on top, with no life lost', async () => {
    const doc = TerrainDocSchema.parse({ size: 128, resolution: 128 })
    const data = TerrainData.forDoc(doc)
    for (let iz = 0; iz < data.n; iz++) for (let ix = 0; ix < data.n; ix++) data.heights[iz * data.n + ix] = 2 + Math.sin(data.sampleX(ix) * 0.1) * 1.5
    const out = new Map<string, Uint8Array>()
    out.set('terrains/t.terrain.json', new TextEncoder().encode(serializeTerrainDoc(doc)))
    for (const w of allTiles('terrains/t.terrain.json', doc, data)) if (w.bytes) out.set(w.path, w.bytes)
    for (const behavior of ['ThirdPersonCharacter', 'FirstPersonCharacter']) {
      const entities: Spec[] = [
        { id: 'cam', name: 'Camera', transform: { position: [0, 5, 10] }, components: { camera: { projection: 'perspective', fov: 60 } } },
        { id: 'land', name: 'Land', transform: { position: [0, 0, 0] }, components: { terrain: { file: 'terrains/t.terrain.json' } } },
        { id: 'hero', name: 'Hero', transform: { position: [5, 6, 5] }, components: { body: { kind: 'kinematic' }, collider: HERO_CAPSULE, tags: ['player'], behaviors: { [behavior]: { footsteps: false } } } },
      ]
      t = await createTestGame({ format: 'foliage.scene', name: 'Through', mode: '3d', gravity: [0, -9.81, 0], entities }, [], { files: out })
      const hero = t.world.getEntity('hero')!.api
      const terrain = t.world.getEntity('land')!.api.terrain!
      let respawns = 0
      t.events.on('player-respawned', () => respawns++)
      t.step(60)
      // A glitch drops it under the ground (as a turning collider once did at a cliff's foot).
      const surface = terrain.heightAt(5, 5)
      hero.body!.teleport(new Vector3(5, surface - 3, 5))
      t.step(90)
      const y = hero.getWorldPosition(new Vector3()).y
      expect(respawns, behavior + ': no respawn (a life)').toBe(0)
      expect(Math.abs(y - surface), behavior + ': back on the ground where it was').toBeLessThan(0.3)
      expect(Math.hypot(hero.position.x - 5, hero.position.z - 5), behavior + ': where it was').toBeLessThan(0.5)
      t.dispose()
      t = null
    }
  })

  it('walks up slopes up to its steepest, and can not hop up steeper ones (third and first person)', async () => {
    const found: string[] = []
    const problems: string[] = []
    for (const behavior of ['ThirdPersonCharacter', 'FirstPersonCharacter'])
      for (const deg of [30, 45, 62, 70, 80]) {
        const k = Math.tan((deg * Math.PI) / 180)
        const doc = TerrainDocSchema.parse({ size: 128, resolution: 128 })
        const data = TerrainData.forDoc(doc)
        for (let iz = 0; iz < data.n; iz++) for (let ix = 0; ix < data.n; ix++) data.heights[iz * data.n + ix] = Math.min(20, Math.max(0, (data.sampleZ(iz) - 5) * k))
        const out = new Map<string, Uint8Array>()
        out.set('terrains/t.terrain.json', new TextEncoder().encode(serializeTerrainDoc(doc)))
        for (const w of allTiles('terrains/t.terrain.json', doc, data)) if (w.bytes) out.set(w.path, w.bytes)
        const entities: Spec[] = [
          { id: 'cam', name: 'Camera', transform: { position: [0, 5, 10] }, components: { camera: { projection: 'perspective', fov: 60 } } },
          { id: 'land', name: 'Land', transform: { position: [0, 0, 0] }, components: { terrain: { file: 'terrains/t.terrain.json' } } },
          // Facing +Z, up the slope (a first-person character walks where it faces).
          { id: 'hero', name: 'Hero', transform: { position: [0, 0.2, 2], rotation: [0, 180, 0] }, components: { body: { kind: 'kinematic' }, collider: HERO_CAPSULE, behaviors: { [behavior]: { footsteps: false } } } },
        ]
        t = await createTestGame({ format: 'foliage.scene', name: 'Slope', mode: '3d', gravity: [0, -9.81, 0], entities }, [], { files: out })
        const game = t
        const hero = game.world.getEntity('hero')!.api
        game.step(5)
        face(game, new Vector3(0, 0, 1))
        let walked = 0
        let hopped = 0
        hold(game, ['KeyW'], 300, 0, () => (walked = Math.max(walked, hero.position.y)))
        hold(game, ['KeyW'], 600, 15, () => (hopped = Math.max(hopped, hero.position.y)))
        found.push(behavior + ' ' + deg + '°: walks to ' + walked.toFixed(1) + ' m, hops to ' + hopped.toFixed(1) + ' m')
        // Both keep their steepest slope at 50°: under it they walk up; well over it (more than 5° leeway) no hopping up.
        if (deg <= 45 && walked < 5) problems.push(behavior + ' ' + deg + '°: could not walk up (' + walked.toFixed(2) + ' m)')
        if (deg >= 62 && hopped > 2) problems.push(behavior + ' ' + deg + '°: hopped up to ' + hopped.toFixed(2) + ' m')
        game.dispose()
        t = null
      }
    if (VERBOSE) console.log(found.join('\n'))
    expect(problems).toEqual([])
  }, 120_000)

  it('climbs a tower of platforms by jumping, from near their edges, in third and first person', async () => {
    // A spiral of 2.4 m platforms, each 0.8 m higher and 3 m on round the tower (about 0.6 m gaps).
    const steps = 12
    const place = (k: number): [number, number, number] => {
      const a = k * 0.55
      return [Math.cos(a) * 5.5, 0.8 * k, Math.sin(a) * 5.5]
    }
    const parts: Spec[] = Array.from({ length: steps }, (_, k) => box('p' + k, [place(k)[0], place(k)[1] + 0.85, place(k)[2]], [2.4, 0.3, 2.4]))
    const results: string[] = []
    for (const behavior of ['ThirdPersonCharacter', 'FirstPersonCharacter']) {
      const start = place(0)
      const entities: Spec[] = [
        { id: 'cam', name: 'Camera', transform: { position: [0, 5, 10] }, components: { camera: { projection: 'perspective', fov: 60 } } },
        { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0] }, components: { body: { kind: 'static' }, collider: { shape: 'box', size: [100, 1, 100] } } },
        { id: 'hero', name: 'Hero', transform: { position: [start[0], 1.1, start[2]] }, components: { body: { kind: 'kinematic' }, collider: HERO_CAPSULE, behaviors: { [behavior]: { footsteps: false } } } },
        ...parts,
      ]
      t = await createTestGame({ format: 'foliage.scene', name: 'Tower', mode: '3d', gravity: [0, -9.81, 0], entities })
      const game = t
      game.step(2)
      const hero = game.world.getEntity('hero')!.api
      let on = 0
      let top = 0
      game.input.applySynthetic([{ kind: 'key', code: 'KeyW', down: true }])
      for (let i = 0; i < 60 * 40 && on < steps - 1; i++) {
        const next = place(on + 1)
        const p = hero.getWorldPosition(new Vector3())
        const to = new Vector3(next[0] - p.x, 0, next[2] - p.z)
        const dist = to.length()
        to.normalize()
        // Steer at the next platform (first person turns its body; third person the camera).
        if (behavior === 'FirstPersonCharacter') hero.rotation.set(0, Math.atan2(-to.x, -to.z), 0)
        else face(game, to)
        // Jump about half a meter before the edge of the platform it stands on.
        game.input.applySynthetic([{ kind: 'key', code: 'Space', down: dist < 2.0 && dist > 1.2 }])
        game.step(1)
        top = Math.max(top, p.y)
        // Standing on the next platform: aim for the one after.
        if (p.y > next[1] + 0.9 && Math.hypot(p.x - next[0], p.z - next[2]) < 1.2) on++
        // Fell off: back onto the one it was on.
        if (p.y < place(on)[1] + 0.5) {
          const back = place(on)
          hero.body!.teleport(new Vector3(back[0], back[1] + 1.1, back[2]))
        }
      }
      game.input.applySynthetic([{ kind: 'release-all' }])
      results.push(behavior + ': reached platform ' + on + ' of ' + (steps - 1) + ' (feet up to ' + top.toFixed(1) + ' m)')
      game.dispose()
      t = null
      expect(on, behavior + ' climbed the tower').toBe(steps - 1)
    }
    if (VERBOSE) console.log(results.join('\n'))
  }, 120_000)

  it('runs through a tight interior (narrow halls, doorways, turns) without getting stuck', async () => {
    // A winding hall: walls 0.2 m thick, 1.2 m then 1.7 m wide, a 0.9 m doorway, a pillar (0.85 m to pass by), a 2.3 m ceiling.
    const walls: Spec[] = []
    const wall = (id: string, x0: number, z0: number, x1: number, z1: number) => {
      const w = Math.max(0.2, Math.abs(x1 - x0))
      const d = Math.max(0.2, Math.abs(z1 - z0))
      walls.push(box(id, [(x0 + x1) / 2, 1.15, (z0 + z1) / 2], [w, 2.3, d]))
    }
    wall('h1l', -0.7, -1, -0.7, 10.1)
    wall('h1r', 0.7, -1, 0.7, 8.2)
    wall('h1end', -0.7, 10.1, 7, 10.1)
    wall('h2l', 0.7, 8.2, 7, 8.2)
    wall('door-a', 3, 8.2, 3, 8.9)
    wall('door-b', 3, 9.8, 3, 10.1)
    walls.push(post('pillar', [4.6, 0, 9.3], 0.15, 2.3))
    walls.push(box('ceiling', [3, 2.4, 4.5], [14, 0.2, 14]))
    const route: [number, number][] = [[0, 2], [0, 9.3], [2.4, 9.35], [3.6, 9.35], [6, 9.0]]
    const results: string[] = []
    for (const behavior of ['ThirdPersonCharacter', 'FirstPersonCharacter'])
      for (const sprint of [false, true]) {
        const entities: Spec[] = [
          { id: 'cam', name: 'Camera', transform: { position: [0, 5, 10] }, components: { camera: { projection: 'perspective', fov: 60 } } },
          { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0] }, components: { body: { kind: 'static' }, collider: { shape: 'box', size: [100, 1, 100] } } },
          { id: 'hero', name: 'Hero', transform: { position: [0, 0.05, 0] }, components: { body: { kind: 'kinematic' }, collider: HERO_CAPSULE, behaviors: { [behavior]: { footsteps: false } } } },
          ...walls,
        ]
        t = await createTestGame({ format: 'foliage.scene', name: 'Interior', mode: '3d', gravity: [0, -9.81, 0], entities })
        const game = t
        game.step(2)
        const hero = game.world.getEntity('hero')!.api
        let leg = 0
        let still = 0
        let worst = 0
        let last = hero.getWorldPosition(new Vector3())
        game.input.applySynthetic([{ kind: 'key', code: 'KeyW', down: true }, { kind: 'key', code: 'ShiftLeft', down: sprint }])
        let frames = 0
        for (; frames < 60 * 20 && leg < route.length; frames++) {
          const p = hero.getWorldPosition(new Vector3())
          const [tx, tz] = route[leg]!
          if (Math.hypot(p.x - tx, p.z - tz) < 0.45) {
            leg++
            continue
          }
          const to = new Vector3(tx - p.x, 0, tz - p.z).normalize()
          if (behavior === 'FirstPersonCharacter') hero.rotation.set(0, Math.atan2(-to.x, -to.z), 0)
          else face(game, to)
          game.step(1)
          const now = hero.getWorldPosition(new Vector3())
          still = Math.hypot(now.x - last.x, now.z - last.z) < 0.01 ? still + 1 : 0
          worst = Math.max(worst, still)
          last = now
        }
        game.input.applySynthetic([{ kind: 'release-all' }])
        results.push(behavior + (sprint ? ' sprint' : ' run') + ': ' + (leg === route.length ? 'through in ' + (frames / 60).toFixed(1) + ' s' : 'stuck at leg ' + leg) + ', longest still ' + worst + ' frames')
        game.dispose()
        t = null
        expect(leg, behavior + ' through the interior').toBe(route.length)
        expect(worst, behavior + ' never stands still').toBeLessThan(10)
      }
    if (VERBOSE) console.log(results.join('\n'))
  }, 120_000)

  it("a terrain's rim (terrain_edit rim) holds the player in where the land ends, seen and solid", async () => {
    const problems: string[] = []
    const found: string[] = []
    for (const [label, op] of [['default', {}], ['rolling hills', { steep: 0, height: 10 }], ['cliff wall', { steep: 1, height: 20 }]] as const) {
      const doc = TerrainDocSchema.parse({ size: 128, resolution: 128 })
      const data = TerrainData.forDoc(doc)
      const result = applyTerrainOps({ data, doc, edit: new TerrainEdit(data, 'agent'), origin: [0, 0, 0], seed: 4 }, [TerrainOpSchema.parse({ op: 'rim', ...op })])
      expect(result.lines[0]).toMatch(/raised the land along the edges/)
      // The middle stays as it was; the edge rises.
      expect(data.heightAt(0, 0)).toBe(0)
      expect(data.heightAt(63, 0)).toBeGreaterThan(5)
      expect(data.heightAt(63, 63)).toBeGreaterThan(5)
      const out = new Map<string, Uint8Array>()
      out.set('terrains/t.terrain.json', new TextEncoder().encode(serializeTerrainDoc(doc)))
      for (const w of allTiles('terrains/t.terrain.json', doc, data)) if (w.bytes) out.set(w.path, w.bytes)
      const entities: Spec[] = [
        { id: 'cam', name: 'Camera', transform: { position: [0, 5, 10] }, components: { camera: { projection: 'perspective', fov: 60 } } },
        { id: 'land', name: 'Land', transform: { position: [0, 0, 0] }, components: { terrain: { file: 'terrains/t.terrain.json' } } },
        heroSpec([0, 0.1, 0], HERO_CAPSULE),
      ]
      t = await createTestGame({ format: 'foliage.scene', name: 'Rim', mode: '3d', gravity: [0, -9.81, 0], entities }, [], { files: out })
      const game = t
      const hero = game.world.getEntity('hero')!.api
      game.step(5)
      let farthest = 0
      // Toward every side and corner, sprinting and jumping all the way.
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4 + 0.2
        hero.body!.teleport(new Vector3(0, 0.1, 0))
        ;(hero.get('ThirdPersonCharacter') as unknown as { velocity: Vector3 }).velocity.set(0, 0, 0)
        game.step(3)
        face(game, new Vector3(Math.sin(a), 0, Math.cos(a)))
        hold(game, ['KeyW', 'ShiftLeft'], 60 * 14, 15, () => (farthest = Math.max(farthest, Math.abs(hero.position.x), Math.abs(hero.position.z))))
      }
      found.push(label + ': edge ' + data.heightAt(63, 0).toFixed(1) + ' m high, the player got ' + farthest.toFixed(1) + ' m out of 64')
      // The land ends at 64 m: past 63.5 m it would be on the way out.
      if (farthest > 63.5) problems.push(label + ': the player got to ' + farthest.toFixed(1) + ' m, over the rim')
      game.dispose()
      t = null
    }
    if (VERBOSE) console.log(found.join('\n'))
    expect(problems).toEqual([])
  }, 120_000)

  it('slides along walls standing across hilly ground (no jam where the slope meets the wall)', async () => {
    const problems: string[] = []
    let runs = 0
    let worst = Infinity
    for (const seed of [2, 5, 9]) {
      const { doc, data } = generateTerrain({ start: 'hills', seed, size: 128, resolution: 256, relief: 14, scatter: false, paint: false })
      const out = new Map<string, Uint8Array>()
      out.set('terrains/t.terrain.json', new TextEncoder().encode(serializeTerrainDoc(doc)))
      for (const w of allTiles('terrains/t.terrain.json', doc, data)) if (w.bytes) out.set(w.path, w.bytes)
      // Walls across the hills (a world's invisible edge, a fence, a house), each way.
      const walls: Spec[] = [box('wall-x', [20, 30, 0], [0.4, 120, 120]), box('wall-z', [0, 30, 20], [120, 120, 0.4], 0)]
      const entities: Spec[] = [
        { id: 'cam', name: 'Camera', transform: { position: [0, 5, 10] }, components: { camera: { projection: 'perspective', fov: 60 } } },
        { id: 'land', name: 'Land', transform: { position: [0, 0, 0] }, components: { terrain: { file: 'terrains/t.terrain.json' } } },
        ...walls,
        heroSpec([0, 60, 0], HERO_CAPSULE),
      ]
      t = await createTestGame({ format: 'foliage.scene', name: 'Walls on hills', mode: '3d', gravity: [0, -9.81, 0], entities }, [], { files: out })
      const game = t
      const hero = game.world.getEntity('hero')!.api
      const terrain = game.world.getEntity('land')!.api.terrain!
      for (const [label, wallAt, alongX] of [['wall-x', 20, false], ['wall-z', 20, true]] as const)
        for (let k = 0; k < 8; k++) {
          // Pressed against the wall somewhere along it, then running along it (and a little into it), each way.
          const u = -15 + k * 4.2
          for (const way of [1, -1])
            for (const into of [0, 0.35]) {
              runs++
              const at = alongX ? new Vector3(u, 0, wallAt - 0.6) : new Vector3(wallAt - 0.6, 0, u)
              at.y = terrain.heightAt(at.x, at.z) + 0.15
              hero.body!.teleport(at)
              ;(hero.get('ThirdPersonCharacter') as unknown as { velocity: Vector3 }).velocity.set(0, 0, 0)
              game.step(10)
              const dir = alongX ? new Vector3(way, 0, into) : new Vector3(into, 0, way)
              face(game, dir.normalize())
              const start = hero.position.clone()
              hold(game, ['KeyW', 'ShiftLeft'], 60)
              const went = alongX ? Math.abs(hero.position.x - start.x) : Math.abs(hero.position.z - start.z)
              const slope = terrain.slopeAt(hero.position.x, hero.position.z)
              worst = Math.min(worst, went)
              // A second of sprinting along it: a good way, unless the hill there is too steep to walk.
              if (went < 2 && slope < 40) problems.push('seed ' + seed + ' ' + label + ' at ' + u.toFixed(1) + ' way ' + way + (into ? ' (into it)' : '') + ': only ' + went.toFixed(2) + ' m (ground ' + slope.toFixed(0) + '°)')
            }
        }
      game.dispose()
      t = null
    }
    if (VERBOSE) console.log('walls on hills: ' + runs + ' runs, shortest ' + worst.toFixed(2) + ' m, jams ' + problems.length + '\n  ' + problems.join('\n  '))
    expect(problems).toEqual([])
  }, 120_000)
})

function random(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}
