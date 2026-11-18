/**
 * The ends of a side-view level hold (blind quality review, 2026-11-17: "you
 * can walk off the right edge of the world"). The generator paints a wall at
 * both ends, but an edit can erase it (the reviewed level had its right wall
 * column erased by a later tilemap_edit). The runtime adds an unseen wall
 * just outside each end of a side map with walls (`ends`, see `mapEnds`), so
 * running or jumping at an end stops there whatever is painted, and follows
 * the map's size. Maps with open ends, top-down maps and hand-painted ones
 * are unchanged.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { generateMap } from '@shared/tilemap/generate'
import { chunkPath, mapEnds, type TilemapDoc } from '@shared/tilemap/format'
import { chunkKey, type TilemapData } from '@shared/tilemap/data'
import { encodeChunk } from '@shared/tilemap/chunks'
import { createTestGame, type TestGame } from './testing'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

function files(doc: TilemapDoc, data: TilemapData) {
  const out = new Map<string, Uint8Array>()
  const enc = new TextEncoder()
  const path = 'tilemaps/level.tilemap.json'
  out.set(path, enc.encode(JSON.stringify(doc)))
  for (let cy = 0; cy < data.chunksY; cy++)
    for (let cx = 0; cx < data.chunksX; cx++) {
      const text = encodeChunk(doc, data, chunkKey(cx, cy))
      if (text) out.set(chunkPath(path, cx, cy), enc.encode(text))
    }
  return { files: out, path }
}

/**
 * Empties the edge column above the ground on every layer, as the reviewed level's later edit
 * did (the wall above the ground went; the ground under it stayed).
 */
function eraseWallAbove(doc: TilemapDoc, data: TilemapData, x: number) {
  const ground = doc.layers.findIndex((l) => l.id === 'ground')
  for (let y = 0; y < doc.size[1] && !data.get(ground, x - 1, y); y++) for (let l = 0; l < doc.layers.length; l++) data.set(l, x, y, 0)
}

/** A hero dropped near the right end runs (and jumps) right for a few seconds: where does it end up? */
async function runAtRightEnd(doc: TilemapDoc, data: TilemapData, jump: boolean) {
  const { files: f, path } = files(doc, data)
  const [w] = doc.size
  const scene = {
    format: 'foliage.scene',
    name: 'Ends',
    mode: '2d',
    gravity: [0, -9.81, 0],
    entities: [
      { id: 'level', name: 'Level', transform: { position: [0, 0, 0] }, components: { tilemap: { file: path } } },
      { id: 'hero', name: 'Hero', transform: { position: [w - 5.5, 3, 0] }, components: { body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, tags: ['player'], behaviors: { PlatformerCharacter: { footsteps: false } } } },
    ],
  }
  t = await createTestGame(scene, [], { files: f, tilemaps: true })
  expect(t.errors).toEqual([])
  let respawned = 0
  t.events.on('player-respawned', () => respawned++)
  const hero = t.world.getEntity('hero')!
  // Lands on the ground near the end.
  t.step(100)
  expect(hero.position.y).toBeLessThan(-14)
  t.input.applySynthetic([{ kind: 'key', code: 'KeyD', down: true }])
  let maxX = -Infinity
  for (let i = 0; i < 60 * 5; i++) {
    if (jump) t.input.applySynthetic([{ kind: 'key', code: 'Space', down: i % 40 < 20 }])
    t.step(1)
    maxX = Math.max(maxX, hero.position.x)
  }
  return { maxX, respawned, right: w }
}

describe('the ends of a side-view level', () => {
  it('hold after an edit erased the right wall: running and jumping at it stop at the map’s end', async () => {
    const { doc, data } = generateMap({ start: 'hills', size: [60, 24], look: 'rich', seed: 7, rough: 0.4 })
    expect(doc.ends).toBe('walls')
    eraseWallAbove(doc, data, doc.size[0] - 1)
    for (const jump of [false, true]) {
      const r = await runAtRightEnd(doc, data, jump)
      expect(r.respawned, `jump ${jump}`).toBe(0)
      expect(r.maxX, `jump ${jump}`).toBeLessThanOrEqual(r.right)
      t!.dispose()
      t = null
    }
    // The cause, as reviewed: the same erased map without the unseen end walls lets the hero walk off.
    const before = await runAtRightEnd({ ...doc, ends: 'open' }, data, false)
    expect(before.maxX > before.right || before.respawned > 0).toBe(true)
  })

  it('a map made with open ends lets the hero run off (and the fall brings it back)', async () => {
    const { doc, data } = generateMap({ start: 'hills', size: [60, 24], look: 'rich', seed: 7, rough: 0.4, edges: false })
    expect(doc.ends).toBe('open')
    const r = await runAtRightEnd(doc, data, false)
    expect(r.maxX > r.right || r.respawned > 0).toBe(true)
  })

  it('maps made before keep what they had: side starts with walls, blank and top-down maps open', () => {
    expect(mapEnds({ view: 'side', start: 'hills 60x24 seed 7 rough 0.4' })).toBe('walls')
    expect(mapEnds({ view: 'side', start: 'hills 60x24 seed 7 rough 0.4 open-ends' })).toBe('open')
    expect(mapEnds({ view: 'side', start: 'blank 64x32 seed 3' })).toBe('open')
    expect(mapEnds({ view: 'side' })).toBe('open')
    expect(mapEnds({ view: 'top', start: 'village 96x64 seed 2' })).toBe('open')
    expect(mapEnds({ view: 'side', start: 'blank', ends: 'walls' })).toBe('walls')
  })
})
