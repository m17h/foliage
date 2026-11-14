import { afterEach, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { TerrainData } from '@shared/terrain/data'
import { serializeTerrainDoc, tileFileName, tilePackPath, TerrainDocSchema, type TerrainDoc } from '@shared/terrain/format'
import { allTiles, decodePack, encodePack, packMatches } from '@shared/terrain/tiles'
import { defineBehavior } from '../behaviors'
import { createTestGame, type TestGame } from '../testing'
import { GRID, HeightTree, lodRanges, selectChunks } from './lod'
import { heightfieldHeights } from './physics'

let current: TestGame | null = null
afterEach(() => {
  current?.dispose()
  current = null
})

/** A project holding one terrain whose heights come from `shape(x, z)` (local meters). */
function project(shape: (x: number, z: number) => number, extra: Partial<TerrainDoc> = {}) {
  const doc = TerrainDocSchema.parse({ size: 128, resolution: 128, scatter: [{ id: 'rock', name: 'Rock', source: 'rock', collider: true }], ...extra })
  const data = TerrainData.forDoc(doc)
  for (let iz = 0; iz < data.n; iz++) for (let ix = 0; ix < data.n; ix++) data.heights[iz * data.n + ix] = shape(data.sampleX(ix), data.sampleZ(iz))
  const files = new Map<string, Uint8Array>()
  files.set('terrains/t.terrain.json', new TextEncoder().encode(serializeTerrainDoc(doc)))
  return { doc, data, files }
}

function save(path: string, doc: TerrainDoc, data: TerrainData, files: Map<string, Uint8Array>) {
  for (const w of allTiles(path, doc, data)) if (w.bytes) files.set(w.path, w.bytes)
}

const terrainEntity = { id: 'land', name: 'Land', transform: { position: [10, 2, -5] }, components: { terrain: { file: 'terrains/t.terrain.json' } } }

describe('terrain physics', () => {
  it('lays Rapier heightfield samples out as rows along Z and columns along X', () => {
    const data = new TerrainData(4, 4)
    for (let i = 0; i < data.count; i++) data.heights[i] = i
    const h = heightfieldHeights(data, 1, 2, 3, 4)
    // rows = 2 (Z), cols = 2 (X): height(row i, col j) = heights[i + j * 3] = sample (x = 1 + j, z = 2 + i).
    expect(h[0]).toBe(2 * data.n + 1)
    expect(h[1]).toBe(3 * data.n + 1)
    expect(h[3]).toBe(2 * data.n + 2)
  })

  it('matches the terrain height under raycasts, wherever the terrain is placed', async () => {
    const { doc, data, files } = project((x, z) => 0.2 * x + 0.1 * z + 3 * Math.sin(z * 0.1))
    save('terrains/t.terrain.json', doc, data, files)
    current = await createTestGame({ entities: [terrainEntity] }, [], { files })
    const t = current
    t.step(1)
    const terrain = t.world.getEntity('land')!.terrain!
    expect(terrain.ready).toBe(true)
    for (const [x, z] of [[10, -5], [30, 20], [-40, -50], [55.5, 7.25]] as const) {
      const hit = t.physics.raycast(new Vector3(x, 500, z), new Vector3(0, -1, 0), 1000)
      expect(hit?.entity.id).toBe('land')
      expect(hit!.point.y).toBeCloseTo(terrain.heightAt(x, z), 1)
    }
    // World position = local + entity position.
    expect(terrain.heightAt(10, -5)).toBeCloseTo(data.heightAt(0, 0) + 2, 3)
    expect(terrain.raycast(new Vector3(10, 100, -5), new Vector3(0, -1, 0))!.point.y).toBeCloseTo(terrain.heightAt(10, -5), 2)
  })

  it('lets a body come to rest on a slope and a character walk uphill', async () => {
    // A ramp rising 1 m per 4 m towards -Z (about 14 degrees).
    const { doc, data, files } = project((_x, z) => Math.max(0, -z) * 0.25)
    save('terrains/t.terrain.json', doc, data, files)
    const Walker = defineBehavior({
      name: 'Walker',
      setup: ({ entity, game }) => {
        const character = game.physics.addCharacter(entity)
        let vy = 0
        return {
          fixedUpdate(dt: number) {
            vy = character.grounded ? -1 : vy - 9.81 * dt
            character.move(new Vector3(0, vy, -3), dt)
          },
        }
      },
    })
    current = await createTestGame({
      entities: [
        terrainEntity,
        { id: 'ball', transform: { position: [0, 8, -20] }, components: { mesh: { shape: 'sphere' }, body: { angularDamping: 2, linearDamping: 0.3 }, collider: { friction: 1 } } },
        { id: 'hero', transform: { position: [10, 3, 5] }, components: { body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.5, 1.8, 0.5] }, behaviors: { Walker: {} } } },
      ],
    }, [{ path: 'behaviors/Walker.ts', exports: { default: Walker } }], { files })
    const t = current
    t.step(60 * 6)
    const ball = t.world.getEntity('ball')!
    const terrain = t.world.getEntity('land')!.terrain!
    // The ball lies on the ground (radius 0.5), not inside it and not floating.
    const ground = terrain.heightAt(ball.position.x, ball.position.z)
    expect(ball.position.y - ground).toBeGreaterThan(0.3)
    expect(ball.position.y - ground).toBeLessThan(0.75)
    const hero = t.world.getEntity('hero')!
    // Walked about 18 m north (uphill), standing on the ramp.
    expect(hero.position.z).toBeLessThan(-10)
    const feet = hero.position.y - 0.9
    expect(Math.abs(feet - terrain.heightAt(hero.position.x, hero.position.z))).toBeLessThan(0.25)
    expect(hero.position.y).toBeGreaterThan(4)
  })

  it('reloads only a changed tile while playing, colliders included', async () => {
    const { doc, data, files } = project(() => 0)
    save('terrains/t.terrain.json', doc, data, files)
    current = await createTestGame({ entities: [{ ...terrainEntity, transform: { position: [0, 0, 0] } }] }, [], { files })
    const t = current
    t.step(1)
    const down = new Vector3(0, -1, 0)
    expect(t.physics.raycast(new Vector3(-50, 50, -50), down)!.point.y).toBeCloseTo(0, 3)
    // The editor saves a stroke: one tile file changes; the game is told about that file only.
    for (let iz = 0; iz < 40; iz++) for (let ix = 0; ix < 40; ix++) data.heights[iz * data.n + ix] = 6
    const tile = allTiles('terrains/t.terrain.json', doc, data).find((w) => w.path.endsWith('h-0-0.bin'))!
    files.set(tile.path, tile.bytes!)
    const assets = (t.world as unknown as { services: { terrains: import('./runtime').TerrainAssets } }).services.terrains
    await assets.invalidate(tile.path)
    t.world.flushTerrainPhysics()
    t.step(1)
    expect(t.world.getEntity('land')!.terrain!.heightAt(-50, -50)).toBeCloseTo(6, 2)
    expect(t.physics.raycast(new Vector3(-50, 50, -50), down)!.point.y).toBeCloseTo(6, 2)
    expect(t.physics.raycast(new Vector3(30, 50, 30), down)!.point.y).toBeCloseTo(0, 3)
  })

  it('wakes a resting body when the ground under it changes', async () => {
    const { doc, data, files } = project(() => 0)
    save('terrains/t.terrain.json', doc, data, files)
    current = await createTestGame({
      entities: [
        { ...terrainEntity, transform: { position: [0, 0, 0] } },
        { id: 'ball', transform: { position: [-50, 3, -50] }, components: { mesh: { shape: 'sphere' }, body: {}, collider: {} } },
      ],
    }, [], { files })
    const t = current
    t.step(60 * 5)
    const ball = t.world.getEntity('ball')!
    expect(ball.position.y).toBeLessThan(0.6)
    // A mound rises under the sleeping ball.
    for (let iz = 0; iz < 40; iz++) for (let ix = 0; ix < 40; ix++) data.heights[iz * data.n + ix] = 4
    const tile = allTiles('terrains/t.terrain.json', doc, data).find((w) => w.path.endsWith('h-0-0.bin'))!
    files.set(tile.path, tile.bytes!)
    const assets = (t.world as unknown as { services: { terrains: import('./runtime').TerrainAssets } }).services.terrains
    await assets.invalidate(tile.path)
    t.world.flushTerrainPhysics()
    t.step(60)
    expect(ball.position.y).toBeGreaterThan(4.3)
    expect(ball.position.y).toBeLessThan(4.7)
  })

  it('loads a terrain from its tile pack alone (one request instead of one per tile)', async () => {
    const { doc, data, files } = project((x, z) => 0.1 * x - 0.05 * z)
    data.addObject({ type: 'rock', x: 5, z: 5, rot: 0, scale: 1 })
    const tiles = allTiles('terrains/t.terrain.json', doc, data).filter((w) => w.bytes)
    const entries = tiles.map((w) => {
      const [, kind, tx, tz] = /([hpco])-(\d+)-(\d+)\.bin$/.exec(w.path)!
      return { kind: kind as 'h', tx: Number(tx), tz: Number(tz), bytes: w.bytes! }
    })
    const pack = encodePack(entries)
    expect(packMatches(decodePack(pack), new Map(entries.map((e) => [tileFileName(e.kind, e.tx, e.tz), e.bytes])))).toBe(true)
    expect(packMatches(decodePack(pack), new Map())).toBe(false)
    // Only the description and the pack: no tile files at all.
    files.set(tilePackPath('terrains/t.terrain.json'), pack)
    current = await createTestGame({ entities: [{ ...terrainEntity, transform: { position: [0, 0, 0] } }] }, [], { files })
    current.step(1)
    const terrain = current.world.getEntity('land')!.terrain!
    expect(terrain.heightAt(30, -20)).toBeCloseTo(data.heightAt(30, -20), 2)
    expect(terrain.objectsNear(5, 5, 1).map((o) => o.type)).toEqual(['rock'])
  })

  it('gives scattered objects with colliders a solid shape', async () => {
    const { doc, data, files } = project(() => 0)
    data.addObject({ type: 'rock', x: 0, z: 0, rot: 0, scale: 1.5 })
    save('terrains/t.terrain.json', doc, data, files)
    current = await createTestGame({ entities: [{ ...terrainEntity, transform: { position: [0, 0, 0] } }] }, [], { files })
    current.step(1)
    const hit = current.physics.raycast(new Vector3(0, 10, 0), new Vector3(0, -1, 0), 20)
    expect(hit?.entity.id).toBe('land')
    expect(hit!.point.y).toBeGreaterThan(0.3)
    const objects = current.world.getEntity('land')!.terrain!.objectsNear(0, 0, 2)
    expect(objects.map((o) => o.type)).toEqual(['rock'])
  })
})

describe('terrain level of detail', () => {
  it('covers the whole terrain with chunks, finest near the camera, never overlapping', () => {
    const n = 513
    const heights = new Float32Array(n * n)
    const tree = new HeightTree(n, 512)
    tree.update(heights)
    const ranges = lodRanges(1, tree.levels)
    const chunks = selectChunks(tree, 1, ranges, [0, 10, 0], null)
    const area = chunks.reduce((s, c) => s + c.size * c.size, 0)
    expect(area).toBeGreaterThanOrEqual(512 * 512)
    // Chunks near the camera are the finest ones.
    const near = chunks.filter((c) => Math.abs(c.x + c.size / 2) < 40 && Math.abs(c.z + c.size / 2) < 40)
    expect(near.every((c) => c.level === 0 && c.size === GRID)).toBe(true)
    // Coarse chunks far away.
    expect(Math.max(...chunks.map((c) => c.level))).toBeGreaterThan(1)
    // No two chunks overlap.
    for (let i = 0; i < chunks.length; i++) for (let j = i + 1; j < chunks.length; j++) {
      const a = chunks[i]!
      const b = chunks[j]!
      const overlap = Math.min(a.x + a.size, b.x + b.size) - Math.max(a.x, b.x) > 0 && Math.min(a.z + a.size, b.z + b.size) - Math.max(a.z, b.z) > 0
      expect(overlap).toBe(false)
    }
    // Neighbors differ by at most one level (so morphing closes every seam).
    for (const a of chunks) for (const b of chunks) {
      const touch = (Math.abs(a.x + a.size - b.x) < 1e-6 || Math.abs(b.x + b.size - a.x) < 1e-6) && Math.min(a.z + a.size, b.z + b.size) > Math.max(a.z, b.z)
      if (touch) expect(Math.abs(a.level - b.level)).toBeLessThanOrEqual(1)
    }
    expect(chunks.length).toBeLessThan(300)
  })

  it('keeps chunk bounds up to date after an edit', () => {
    const n = 257
    const heights = new Float32Array(n * n)
    const tree = new HeightTree(n, 256)
    tree.update(heights)
    heights[100 * n + 100] = 50
    tree.update(heights, 100, 100, 101, 101)
    expect(tree.bounds(0, 3, 3)[1]).toBe(50)
    expect(tree.bounds(tree.levels - 1, 0, 0)[1]).toBe(50)
  })
})
