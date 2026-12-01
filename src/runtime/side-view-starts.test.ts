/**
 * The tile-map kit's side-view starts (cave run, castle) run: generated map,
 * kit dressing (torches, chains, crates...), a platformer hero at the start,
 * and jointed pieces (a hanging chain, a rope bridge), stepped for a few
 * seconds. Regression: a 2D side-view start once failed in the physics step
 * ("Cannot read properties of undefined (reading 'size')" at the planar
 * joint bookkeeping); jointed bodies in planar mode must stay on z = 0.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { generateMap } from '@shared/tilemap/generate'
import { chunkPath, type TilemapDoc } from '@shared/tilemap/format'
import { chunkKey, type TilemapData } from '@shared/tilemap/data'
import { encodeChunk } from '@shared/tilemap/chunks'
import { dressMarks } from '@shared/kit2d/sets'
import { kit2dDocAt, kitObjectPath, parseKitObjectPath } from '@shared/kit2d/catalog'
import type { Mark } from '@shared/kit2d/marks'
import { makeChain } from '@shared/joint/chain'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'
import { createTestGame, type TestGame } from './testing'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

function mapFiles(doc: TilemapDoc, data: TilemapData, path: string) {
  const out = new Map<string, Uint8Array>()
  const enc = new TextEncoder()
  out.set(path, enc.encode(JSON.stringify(doc)))
  for (let cy = 0; cy < data.chunksY; cy++)
    for (let cx = 0; cx < data.chunksX; cx++) {
      const text = encodeChunk(doc, data, chunkKey(cx, cy))
      if (text) out.set(chunkPath(path, cx, cy), enc.encode(text))
    }
  return out
}

/** The kit's dressing of the map's marked places, as scene entities (as the editor's start does). */
function dressing(doc: TilemapDoc): Record<string, unknown>[] {
  const marks: Mark[] = doc.places.map((p) => {
    const mark = { kind: p.kind, id: p.id, ...(p.facing ? { facing: p.facing } : {}), ...(p.side ? { side: p.side } : {}) } as Mark
    if (p.points?.length) mark.points = p.points.map(([x, y]) => [x + 0.5, -y - 0.5])
    if (p.w || p.h) mark.rect = { x: p.x, y: -p.y - (p.h ?? 1), w: p.w ?? 1, h: p.h ?? 1 }
    else mark.at = [p.x + 0.5, -p.y - 1]
    const item = p.tags?.[0]
    if (item && ['prop', 'tree', 'building', 'chest', 'enemy', 'item'].includes(p.kind)) mark.item = item
    return mark
  })
  const out: Record<string, unknown>[] = []
  let n = 0
  for (const placed of dressMarks(marks, { look: doc.look, view: doc.view, seed: doc.seed })) {
    const ref = parseKitObjectPath(placed.source, { look: doc.look, view: doc.view })
    const object = kit2dDocAt(ref ? kitObjectPath(ref) : placed.source)
    if (!object) continue
    const pre = `k${n++}-`
    for (const e of object.entities) {
      const root = !e.parent
      out.push({ ...e, id: pre + e.id, parent: e.parent ? pre + e.parent : null, transform: root ? { ...e.transform, position: [placed.x, placed.y, 0] } : e.transform })
    }
  }
  return out
}

describe.each(['cave-run', 'castle'] as const)('the %s start', (start) => {
  it('runs for seconds with its dressing, a hero and jointed pieces, which stay on the plane', async () => {
    const { doc, data } = generateMap({ start, look: 'rich', seed: 7 })
    const path = 'tilemaps/level.tilemap.json'
    const begin = doc.places.find((p) => p.kind === 'player-start')!
    const sx = begin.x + 0.5
    const sy = -begin.y - 1
    let id = 0
    const newId = () => `j${id++}`
    const chain = makeChain({ style: 'chain', mode: '2d', at: [sx + 3, sy + 4, 0], count: 6, length: 3, newId })
    const bridge = makeChain({ style: 'bridge', mode: '2d', at: [sx - 8, sy + 2, 0], count: 8, length: 6, newId })
    const scene = {
      format: 'foliage.scene',
      name: start,
      mode: '2d',
      gravity: [0, -9.81, 0],
      entities: [
        { id: 'level', name: 'Level', transform: { position: [0, 0, 0] }, components: { tilemap: { file: path } } },
        { id: 'hero', name: 'Hero', transform: { position: [sx, sy + 1, 0] }, components: { body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, tags: ['player'], behaviors: { PlatformerCharacter: { footsteps: false } } } },
        ...dressing(doc),
        ...chain,
        ...bridge,
      ],
    }
    t = await createTestGame(scene, [], { files: mapFiles(doc, data, path), tilemaps: true })
    expect(t.errors).toEqual([])
    t.input.applySynthetic([{ kind: 'key', code: 'KeyD', down: true }])
    t.step(240)
    expect(t.errors).toEqual([])
    const hero = t.world.getEntity('hero')!
    expect(Number.isFinite(hero.position.x) && Number.isFinite(hero.position.y)).toBe(true)
    const pieces = [...chain, ...bridge].map((e) => t!.world.getEntity(e.id)!).filter((e) => e.body)
    expect(pieces.length).toBeGreaterThan(4)
    for (const piece of pieces) expect(Math.abs(piece.object3D.getWorldPosition(piece.object3D.position.clone()).z)).toBeLessThan(1e-3)
  })
})
