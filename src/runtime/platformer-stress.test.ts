/**
 * Platformer stress test (BUILD-PLAN 4c Q3): the hero runs and jumps across
 * many generated side-view levels (every side start and look, several
 * seeds, three hero sizes, both body shapes) with scripted input, and must
 * never stand still for more than 0.3 s while a direction is held unless a
 * real wall is in front of it (a face taller than what it steps or is
 * helped up). Played headlessly with real physics and the level's real tile
 * colliders. Also a hand-built course: stairs, slopes, one-way platforms,
 * a ladder, decorations and pickups.
 *
 * FOLIAGE_STRESS=full runs a much larger sweep (more seeds and scripts).
 */
import { Vector3 } from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import { generateMap, type StartId } from '@shared/tilemap/generate'
import { chunkPath, LOOKS, type TilemapLook } from '@shared/tilemap/format'
import { chunkKey } from '@shared/tilemap/data'
import { encodeChunk } from '@shared/tilemap/chunks'
import type { Entity } from './api'
import { colliderExtent } from './character2d/probe'
import { createTestGame, type TestGame } from './testing'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const FULL = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.FOLIAGE_STRESS === 'full'
const STEP = 1 / 60
/** Standing still longer than this with a direction held, and no wall in front, is a freeze. */
const FREEZE_STEPS = 18

const HEROES = {
  /** The 2D kit hero (the pilot games): a 0.5 x 1.5 m capsule on its feet. */
  kit: { shape: 'capsule', size: [0.5, 1.5, 0.5], offset: [0, 0.75, 0] },
  /** A small box hero. */
  small: { shape: 'box', size: [0.4, 0.7, 0.4], offset: [0, 0.35, 0] },
  /** A big capsule hero. */
  big: { shape: 'capsule', size: [0.9, 1.9, 0.9], offset: [0, 0.95, 0] },
} as const
type HeroId = keyof typeof HEROES

/** Input for step `i` (60 Hz): which way is held and whether jump is down. */
type Script = (i: number) => { x: number; jump: boolean }

/** Right for `turn` steps, then left; jump pressed per `jumpAt`. */
function script(turn: number, jumpAt: (i: number) => boolean): Script {
  return (i) => ({ x: i < turn ? 1 : -1, jump: jumpAt(i) })
}
function random(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}
function scripts(turn: number): Record<string, Script> {
  const r = random(turn * 7 + 3)
  const taps = Array.from({ length: turn * 2 }, () => r() < 0.06)
  const out: Record<string, Script> = {
    run: script(turn, () => false),
    // The reviewer's traverse: a 120 ms tap every 750 ms (at 60 Hz: 7 of every 45 steps).
    hop: script(turn, (i) => (i + 12) % 45 < 7),
    // Full jumps: jump held 0.4 s every 0.9 s.
    full: script(turn, (i) => i % 54 < 24),
    // Taps at random moments, some held longer.
    random: script(turn, (i) => taps.slice(Math.max(0, i - 4), i + 1).some(Boolean)),
  }
  if (FULL) {
    for (const phase of [5, 17, 29]) out[`hop+${phase}`] = script(turn, (i) => (i + phase) % 45 < 7)
    out.short = script(turn, (i) => i % 30 < 3)
  }
  return out
}

/** A generated map as project files: the description and its chunks. */
function levelFiles(start: StartId, look: TilemapLook, seed: number, size?: [number, number], rough?: number) {
  const { doc, data } = generateMap({ start, look, seed, size, rough })
  const files = new Map<string, Uint8Array>()
  const enc = new TextEncoder()
  const path = 'tilemaps/level.tilemap.json'
  files.set(path, enc.encode(JSON.stringify(doc)))
  for (let cy = 0; cy < data.chunksY; cy++)
    for (let cx = 0; cx < data.chunksX; cx++) {
      const text = encodeChunk(doc, data, chunkKey(cx, cy))
      if (text) files.set(chunkPath(path, cx, cy), enc.encode(text))
    }
  const startPlace = doc.places.find((p) => p.kind === 'player-start')!
  return { files, path, doc, start: startPlace }
}

interface Freeze {
  at: string
  steps: number
}

/** A near-vertical face within reach in front of it at knee, chest or head height: it may stop there. */
function wallAhead(game: TestGame, hero: Entity, dir: number): boolean {
  const e = colliderExtent(hero)
  const at = hero.getWorldPosition(new Vector3())
  const feet = at.y + e.bottom
  const heights = [0.35, e.height * 0.5, e.height - 0.05].filter((h) => h >= 0.3)
  for (const h of heights) {
    const hit = game.physics.raycast(new Vector3(at.x, feet + h, 0), new Vector3(dir, 0, 0), e.halfWidth + 0.12, { exclude: hero })
    if (hit && Math.abs(hit.normal.x) > 0.9) return true
  }
  return false
}

/** Plays a script on the hero and returns the freezes (still with a direction held and no wall ahead). */
function playScript(game: TestGame, hero: Entity, play: Script, steps: number): { freezes: Freeze[]; travelled: number } {
  const key = (code: string, down: boolean) => game.input.applySynthetic([{ kind: 'key', code, down }])
  const freezes: Freeze[] = []
  let still = 0
  /** Where it was when it last made headway (2 cm): creeping a hair per step is still standing still. */
  let anchor = hero.position.x
  let lastX = hero.position.x
  let travelled = 0
  let prev = { x: 0, jump: false }
  for (let i = 0; i < steps; i++) {
    const now = play(i)
    if (now.x !== prev.x) {
      key('KeyD', now.x > 0)
      key('KeyA', now.x < 0)
      still = 0
      anchor = hero.position.x
    }
    if (now.jump !== prev.jump) key('Space', now.jump)
    prev = now
    game.step(1)
    const x = hero.position.x
    travelled += Math.abs(x - lastX)
    if (Math.abs(x - anchor) > 0.02) {
      anchor = x
      still = 0
    } else if (now.x !== 0 && !wallAhead(game, hero, now.x)) {
      still++
      if (still === FREEZE_STEPS + 1) freezes.push({ at: `step ${i} x=${x.toFixed(2)} y=${hero.position.y.toFixed(2)} dir=${now.x}`, steps: still })
      else if (still > FREEZE_STEPS + 1) freezes[freezes.length - 1]!.steps = still
    } else still = 0
    lastX = x
  }
  key('KeyD', false)
  key('KeyA', false)
  key('Space', false)
  return { freezes, travelled }
}

async function heroOnLevel(files: Map<string, Uint8Array>, path: string, at: [number, number], heroId: HeroId, bodyShape: string) {
  const scene = {
    format: 'foliage.scene',
    name: 'Stress',
    mode: '2d',
    gravity: [0, -9.81, 0],
    entities: [
      { id: 'level', name: 'Level', transform: { position: [0, 0, 0] }, components: { tilemap: { file: path } } },
      {
        id: 'hero',
        name: 'Hero',
        transform: { position: [at[0], at[1] + 0.05, 0] },
        components: { body: { kind: 'kinematic' }, collider: HEROES[heroId], tags: ['player'], behaviors: { PlatformerCharacter: { footsteps: false, bodyShape } } },
      },
    ],
  }
  t = await createTestGame(scene, [], { files, tilemaps: true })
  expect(t.errors).toEqual([])
  const hero = t.world.getEntity('hero')!
  t.step(20)
  return { game: t, hero }
}

interface Tally {
  runs: number
  freezes: string[]
}

async function sweep(starts: StartId[], looks: readonly TilemapLook[], seeds: number[], heroes: HeroId[], shapes: string[], size?: [number, number], rough?: number): Promise<Tally> {
  const tally: Tally = { runs: 0, freezes: [] }
  const turn = 60 * 14
  for (const start of starts)
    for (const look of looks)
      for (const seed of seeds) {
        const level = levelFiles(start, look, seed, size, rough)
        // The start cell is open; the hero's feet go on the bottom of it (cell (x, y) spans y -y-1..-y).
        const at: [number, number] = [level.start.x + 0.5, -(level.start.y + 1)]
        for (const heroId of heroes)
          for (const shape of shapes)
            for (const [name, play] of Object.entries(scripts(turn))) {
              const { game, hero } = await heroOnLevel(level.files, level.path, at, heroId, shape)
              const r = playScript(game, hero, play, turn * 2)
              tally.runs++
              expect(r.travelled, `${start} ${look} ${seed} ${heroId} ${shape} ${name}: it moved`).toBeGreaterThan(3)
              for (const f of r.freezes) tally.freezes.push(`${start}/${look}/seed ${seed}/${heroId}/${shape}/${name}: still ${(f.steps * STEP).toFixed(2)} s at ${f.at}`)
              game.dispose()
              t = null
            }
      }
  return tally
}

const SIDE: StartId[] = ['hills', 'cave-run', 'castle', 'floating-islands']

describe('platformer stress: no freezes while a direction is held (Q3)', () => {
  it('runs and jumps across every side start and look (kit hero, both body shapes)', async () => {
    const tally = await sweep(SIDE, LOOKS, FULL ? [1, 2, 7, 42, 1234] : [1, 7], ['kit'], ['box', 'collider'])
    console.log(`stress kit: ${tally.runs} runs, ${tally.freezes.length} freezes${tally.freezes.length ? '\n  ' + tally.freezes.slice(0, 20).join('\n  ') : ''}`)
    expect(tally.freezes).toEqual([])
  }, 600_000)

  it('small and big heroes on the same levels', async () => {
    const tally = await sweep(SIDE, FULL ? LOOKS : ['classic'], FULL ? [1, 7, 42] : [7], ['small', 'big'], FULL ? ['box', 'collider'] : ['box'])
    console.log(`stress sizes: ${tally.runs} runs, ${tally.freezes.length} freezes${tally.freezes.length ? '\n  ' + tally.freezes.slice(0, 20).join('\n  ') : ''}`)
    expect(tally.freezes).toEqual([])
  }, 600_000)

  it('the pilot-sized hills level (60 x 24, rough 0.4) with every seed of the benchmark', async () => {
    const tally = await sweep(['hills'], ['classic'], FULL ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [3, 5, 7], ['kit', 'small', 'big'], ['box'], [60, 24], 0.4)
    console.log(`stress pilot: ${tally.runs} runs, ${tally.freezes.length} freezes${tally.freezes.length ? '\n  ' + tally.freezes.slice(0, 20).join('\n  ') : ''}`)
    expect(tally.freezes).toEqual([])
  }, 600_000)
})

// --- a hand-built course: stairs, slopes (foot and crest), one-way platforms, a ladder, decorations, pickups -----

const solidBox = (id: string, x0: number, y0: number, x1: number, y1: number, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  transform: { position: [(x0 + x1) / 2, (y0 + y1) / 2, 0], scale: [x1 - x0, y1 - y0, 1] },
  components: { collider: { shape: 'box' }, ...extra },
})
/** A ramp from the floor at x0 up to a plateau whose top-left corner is (x1, h): a rotated box, its low end in the floor. */
function ramp(id: string, x0: number, x1: number, h: number) {
  const angle = Math.atan2(h, x1 - x0)
  const length = Math.hypot(x1 - x0, h) + 0.4
  const dir = { x: Math.cos(angle), y: Math.sin(angle) }
  const n = { x: -Math.sin(angle), y: Math.cos(angle) }
  // The top edge ends exactly at the plateau's corner (a crest); the extra length goes into the floor (a foot).
  const cx = x1 - dir.x * (length / 2) - n.x * 0.5
  const cy = h - dir.y * (length / 2) - n.y * 0.5
  return { id, name: id, transform: { position: [cx, cy, 0], rotation: [0, 0, (angle * 180) / Math.PI], scale: [length, 1, 1] }, components: { collider: { shape: 'box' } } }
}
/** Steps of `rise` up, `count` of them, then a drop back to the floor. */
function stairs(id: string, x: number, rise: number, count: number, depth = 0.6) {
  return Array.from({ length: count }, (_, i) => solidBox(`${id}${i}`, x + i * depth, 0, x + count * depth + 1, (i + 1) * rise))
}
const oneWayPlatform = (id: string, x0: number, x1: number, top: number) => solidBox(id, x0, top - 0.3, x1, top, { behaviors: { OneWayPlatform: {} } })
const course = (): unknown[] => [
  solidBox('floor', -10, -2, 140, 0),
  solidBox('wall-left', -11, 0, -10, 12),
  solidBox('wall-right', 140, 0, 141, 12),
  // Stairs of 0.1, 0.15 and 0.2 m steps (it walks up all of them), each set ending in a drop.
  ...stairs('stairs-a', 4, 0.1, 5),
  ...stairs('stairs-b', 14, 0.15, 5),
  ...stairs('stairs-c', 24, 0.2, 5),
  // Ramps of 20, 35 and 45 degrees up to plateaus: a foot where they leave the floor, a crest at the top.
  ramp('ramp-20', 33, 38.5, 2),
  solidBox('plateau-20', 38.5, 0, 43, 2),
  ramp('ramp-35', 47, 50, 2.1),
  solidBox('plateau-35', 50, 0, 54, 2.1),
  ramp('ramp-45', 58, 60, 2),
  solidBox('plateau-45', 60, 0, 63, 2),
  // One-way platforms at jumping heights, one level with a solid block's top, and two side by side.
  oneWayPlatform('ow-1', 67, 70, 1.2),
  oneWayPlatform('ow-2', 71, 74, 2.2),
  solidBox('block', 74, 0, 76, 1.2),
  oneWayPlatform('ow-3', 76, 79, 1.2),
  oneWayPlatform('ow-4', 82, 84, 2.4),
  oneWayPlatform('ow-5', 84, 86, 2.4),
  // A ladder it runs past (it grabs one only with up), decorations without collision, pickups it runs through.
  { id: 'ladder', name: 'Ladder', transform: { position: [92, 2.5, 0], scale: [0.8, 5, 1] }, components: { collider: { shape: 'box', trigger: true }, behaviors: { Ladder: {} } } },
  solidBox('ladder-top', 92.5, 4.7, 96, 5),
  ...Array.from({ length: 6 }, (_, i) => ({ id: `bush${i}`, name: `Bush ${i}`, transform: { position: [98 + i * 1.3, 0.4, 0] }, components: { sprite: { image: 'builtin:sprout', order: 1 } } })),
  ...Array.from({ length: 8 }, (_, i) => ({ id: `coin${i}`, name: `Coin ${i}`, transform: { position: [100 + i, 0.8 + (i % 3) * 0.6, 0] }, components: { collider: { shape: 'sphere', size: [0.5, 0.5, 0.5], trigger: true }, behaviors: { Pickup: {} } } })),
  // A low crate to jump over and a gap between two blocks.
  solidBox('crate', 112, 0, 112.8, 0.8),
  solidBox('ledge-a', 118, 0, 122, 1),
  solidBox('ledge-b', 124, 0, 128, 1),
]

describe('platformer stress: a hand-built course (stairs, slopes, one-way platforms, a ladder, decorations)', () => {
  it('every hero size and body shape runs and jumps it both ways without freezing', async () => {
    const tally: Tally = { runs: 0, freezes: [] }
    const turn = 60 * 24
    for (const heroId of Object.keys(HEROES) as HeroId[])
      for (const shape of ['box', 'collider'])
        for (const [name, play] of Object.entries(scripts(turn))) {
          const scene = {
            format: 'foliage.scene',
            name: 'Course',
            mode: '2d',
            gravity: [0, -9.81, 0],
            entities: [
              ...course(),
              { id: 'hero', name: 'Hero', transform: { position: [0, 0.05, 0] }, components: { body: { kind: 'kinematic' }, collider: HEROES[heroId], tags: ['player'], behaviors: { PlatformerCharacter: { footsteps: false, bodyShape: shape } } } },
            ],
          }
          t = await createTestGame(scene)
          expect(t.errors).toEqual([])
          const hero = t.world.getEntity('hero')!
          t.step(20)
          const r = playScript(t, hero, play, turn * 2)
          tally.runs++
          expect(r.travelled, `${heroId} ${shape} ${name}: it moved`).toBeGreaterThan(20)
          for (const f of r.freezes) tally.freezes.push(`course/${heroId}/${shape}/${name}: still ${(f.steps * STEP).toFixed(2)} s at ${f.at}`)
          t.dispose()
          t = null
        }
    console.log(`stress course: ${tally.runs} runs, ${tally.freezes.length} freezes${tally.freezes.length ? '\n  ' + tally.freezes.slice(0, 20).join('\n  ') : ''}`)
    expect(tally.freezes).toEqual([])
  }, 600_000)

  it("coming down exactly on a one-way platform's corner neither holds it in the air nor stops it (Q3 repro)", async () => {
    // Floating-islands seed 1: a running jump came down with the hero's edge 2.5 mm short of a one-way
    // platform's corner; physics stood its rounded edge on the corner while its feet found nothing, and
    // it hung there with right held until it crept down.
    for (const toward of [1, -1, 0] as const) {
      for (const gap of [0.0025, 0.001, -0.002]) {
        const edge = 12
        t = await createTestGame({
          format: 'foliage.scene',
          name: 'Corner',
          mode: '2d',
          gravity: [0, -9.81, 0],
          entities: [
            solidBox('floor', -10, -6, 40, -5),
            oneWayPlatform('ow', edge, edge + 3, 0),
            { id: 'hero', name: 'Hero', transform: { position: [edge - 0.25 - gap, 1.2, 0] }, components: { body: { kind: 'kinematic' }, collider: HEROES.kit, tags: ['player'], behaviors: { PlatformerCharacter: { footsteps: false } } } },
          ],
        })
        const hero = t.world.getEntity('hero')!
        const key = (code: string, down: boolean) => t!.input.applySynthetic([{ kind: 'key', code, down }])
        let hung = 0
        for (let i = 0; i < 60; i++) {
          // Falling straight onto the corner, the direction pressed just before it gets there.
          if (i === 13 && toward > 0) key('KeyD', true)
          if (i === 13 && toward < 0) key('KeyA', true)
          t.step(1)
          // Held up at the platform's height while not over it.
          if (i > 20 && Math.abs(hero.position.y) < 0.05 && hero.position.x + 0.25 < edge + 0.01) hung++
        }
        const label = `toward ${toward}, gap ${gap}: x ${hero.position.x.toFixed(3)} y ${hero.position.y.toFixed(3)}`
        if (toward > 0) expect(hero.position.x, label).toBeGreaterThan(edge + 0.5)
        if (toward < 0) expect(hero.position.x, label).toBeLessThan(edge - 1)
        expect(hung, label).toBe(0)
        t.dispose()
        t = null
      }
    }
  }, 60_000)
})
