/**
 * 2D ground in a running game: particles of an effect land on the level's
 * real tile colliders in a side-view level (asked of physics, cached), and
 * fall back to the line they started on in a top-down scene.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { generateMap } from '@shared/tilemap/generate'
import { chunkPath } from '@shared/tilemap/format'
import { chunkKey } from '@shared/tilemap/data'
import { encodeChunk } from '@shared/tilemap/chunks'
import { Group } from 'three'
import type { Environment } from '@shared/scene'
import { validateEffect } from '@shared/effects/format'
import { createTestGame, type TestGame } from '../testing'
import { PARTICLE, PARTICLE_STRIDE } from './sim'
import { EffectsHost } from './host'
import { EffectView } from './view'
import { mergeSpans } from './plane'
import { tileSpans } from './tile-ground'

/** Rocks thrown up and out: they fall, bounce a little and come to rest. */
const ROCKS = (() => {
  const r = validateEffect({
    format: 'foliage.effect',
    loop: false,
    duration: 0.5,
    emitters: [{ name: 'rocks', rate: 0, bursts: [{ count: 40 }], max: 40, lifetime: 6, speed: [1.5, 4], direction: [0, 1, 0], spread: 70, size: 0.1, forces: { gravity: 9.8 }, collide: { bounce: 0.25, friction: 0.4 } }],
  })
  if (!r.ok) throw new Error(r.error)
  return r.doc
})()

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

function level() {
  const { doc, data } = generateMap({ start: 'hills', seed: 4, size: [48, 24] })
  const files = new Map<string, Uint8Array>()
  const enc = new TextEncoder()
  const path = 'tilemaps/level.tilemap.json'
  files.set(path, enc.encode(JSON.stringify(doc)))
  for (let cy = 0; cy < data.chunksY; cy++)
    for (let cx = 0; cx < data.chunksX; cx++) {
      const text = encodeChunk(doc, data, chunkKey(cx, cy))
      if (text) files.set(chunkPath(path, cx, cy), enc.encode(text))
    }
  return { files, path, start: doc.places.find((p) => p.kind === 'player-start')! }
}

/** Rocks thrown at (x, y) in the game's world, stepped by an effects host as Play runs it (physics' solid spans, the scene's view). */
function throwRocks(game: TestGame, topDown: boolean, x: number, y: number, seconds: number): EffectView {
  const root = game.world.root
  const host = new EffectsHost(root)
  host.setEnvironment({} as Environment, '2d')
  host.solidSpans = game.physics.solidSpans
  host.topDown = topDown
  const holder = new Group()
  holder.position.set(x, y, 0)
  root.add(holder)
  const view = new EffectView(ROCKS, { seed: 3, pixelsPerUnit: 16 })
  holder.add(view.object)
  host.add(view)
  for (let s = 0; s < seconds; s += 1 / 60) {
    root.updateMatrixWorld(true)
    host.step(1 / 60)
  }
  return view
}

const particles = (view: EffectView) => {
  const out: { x: number; y: number; vy: number; floor: number }[] = []
  for (const e of view.sim.emitters) {
    for (let i = 0; i < e.count; i++) {
      const o = i * PARTICLE_STRIDE
      out.push({ x: e.data[o + PARTICLE.X]!, y: e.data[o + PARTICLE.Y]!, vy: e.data[o + PARTICLE.VY]!, floor: e.data[o + PARTICLE.FLOOR]! })
    }
  }
  return out
}

describe('2D ground in a running game', () => {
  it('side view: rocks land on the level tiles under them, never inside them', async () => {
    const { files, path, start } = level()
    // The player start stands on the ground (cell rows count down from the map's top at y 0).
    const x = start.x + 0.5
    const y = -start.y + 1.5
    t = await createTestGame({
      format: 'foliage.scene',
      mode: '2d',
      gravity: [0, -9.81, 0],
      entities: [
        { id: 'level', name: 'Level', transform: { position: [0, 0, 0] }, components: { tilemap: { file: path } } },
      ],
    }, [], { files, tilemaps: true })
    expect(t.errors).toEqual([])
    t.step(5)
    const list = particles(throwRocks(t, false, x, y, 3))
    expect(list.length).toBeGreaterThan(5)
    const spans = t.physics.solidSpans
    let resting = 0
    for (const p of list) {
      const out: number[] = []
      spans(p.x, p.y + 0.001, p.y - 0.001, out)
      // Not inside a tile (a span reaching across the particle).
      const inside = out.some((v, i) => i % 2 === 0 && v > p.y + 0.02 && out[i + 1]! < p.y - 0.02)
      expect(inside, `a rock inside a tile at ${p.x.toFixed(2)}, ${p.y.toFixed(2)}`).toBe(false)
      const below: number[] = []
      spans(p.x, p.y + 0.01, p.y - 0.2, below)
      if (below.length) resting++
    }
    // They have landed on a surface just under them.
    expect(resting).toBeGreaterThan(list.length * 0.8)
  })

  it('the editor (no physics) finds the same ground in the solid tiles, and an effect asks physics once per column, not every frame', async () => {
    const { files, path, start } = level()
    t = await createTestGame({
      format: 'foliage.scene',
      mode: '2d',
      gravity: [0, -9.81, 0],
      entities: [{ id: 'level', name: 'Level', transform: { position: [-20, 9, 0] }, components: { tilemap: { file: path } } }],
    }, [], { files, tilemaps: true })
    t.step(3)
    t.world.root.updateMatrixWorld(true)
    const tiles = tileSpans(t.world.root)
    let compared = 0
    for (let x = -19.5; x < 26; x += 1.37) {
      const a: number[] = []
      const b: number[] = []
      t.physics.solidSpans(x, 20, -40, a)
      tiles.spans(x, 20, -40, b)
      // The topmost surface agrees (slopes and one-way tops may be cut differently below it).
      const top = (list: number[]) => (list.length ? mergeSpans(list)[0]! : null)
      if (top(a) === null) continue
      expect(top(b), `x ${x}`).toBeCloseTo(top(a)!, 1)
      compared++
    }
    expect(compared).toBeGreaterThan(20)
    // Still rocks: physics is asked for a few columns once, then every frame reads the cache.
    let asked = 0
    const spans = t.physics.solidSpans
    ;(t.physics as { solidSpans: typeof spans }).solidSpans = (...args) => {
      asked++
      spans(...args)
    }
    throwRocks(t, false, start.x + 0.5 - 20, -start.y + 9 + 1.5, 0.9)
    expect(asked).toBeGreaterThan(0)
    expect(asked).toBeLessThan(160)
  })

  it('top-down (no gravity): rocks fall back to the line each started on', async () => {
    t = await createTestGame({ format: 'foliage.scene', mode: '2d', gravity: [0, 0, 0], entities: [] })
    expect(t.errors).toEqual([])
    const list = particles(throwRocks(t, true, 0, 2, 3))
    expect(list.length).toBeGreaterThan(5)
    // Every particle is at or above its own line, and the slow ones lie on it.
    for (const p of list) expect(p.y).toBeGreaterThanOrEqual(p.floor - 1e-4)
    expect(list.filter((p) => Math.abs(p.y - p.floor) < 0.01).length).toBeGreaterThan(list.length * 0.8)
  })
})
