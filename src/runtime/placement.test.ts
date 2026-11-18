/**
 * The placement lint against real colliders (Rapier), on the setups it must
 * hold for: a 2D side view with things that should stand and things meant to
 * float, a top-down 2D scene, a 3D scene, a tilemap level (its own trees,
 * things off the map, a coin out of the hero's reach) and an empty scene.
 * Every case seeds deliberate mistakes and checks that exactly those, and
 * nothing else, are reported.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { defaultLayer } from '@shared/layers2d/format'
import { chunkPath, defaultLayers as tileLayers, type TilemapDoc } from '@shared/tilemap/format'
import { TilemapData, chunkKey } from '@shared/tilemap/data'
import { encodeChunk } from '@shared/tilemap/chunks'
import { terrainValue } from '@shared/tilemap/ops'
import { createTestGame, type TestGame } from './testing'
import { validateScene } from '@shared/scene'
import { placementReport } from './placement'
import { tilePits, tileReachability } from './placement-reach'

let current: TestGame | null = null
afterEach(() => {
  current?.dispose()
  current = null
})

type E = { id: string; name?: string; parent?: string; layer?: string; position?: [number, number, number]; components?: Record<string, unknown> }
const ent = (e: E) => ({ id: e.id, name: e.name ?? e.id, parent: e.parent ?? null, ...(e.layer ? { layer: e.layer } : {}), transform: { position: e.position ?? [0, 0, 0] }, components: e.components ?? {} })
const box = (size: [number, number, number] = [1, 1, 1]) => ({ mesh: { shape: 'box' }, collider: { shape: 'box', size } })
/** A static floor 40 m wide whose top is at y = 0. */
const floor = ent({ id: 'floor', position: [0, -0.5, 0], components: { ...box([40, 1, 1]), body: { kind: 'static' } } })

/** Runs the lint on a scene as the game does: loaded, one step run (queries see colliders after a step), at the scene file's positions. */
async function lint(fields: Record<string, unknown>, options: Parameters<typeof createTestGame>[2] = {}): Promise<string[]> {
  const parsed = validateScene({ format: 'foliage.scene', version: 1, name: 't', ...fields })
  if (!parsed.ok) throw new Error(parsed.error)
  current = await createTestGame(parsed.doc, [], options)
  current.world.flushTilemapPhysics()
  current.step(1)
  return placementReport({ doc: parsed.doc, world: current.world, physics: current.physics, reachability: tileReachability, pits: tilePits })
}
const scene = (fields: Record<string, unknown>) => fields

describe('placement lint: 2D side view', () => {
  it('reports exactly the seeded floaters, drops and stuck things; leaves alone what may float', async () => {
    const lines = await lint(scene({
      mode: '2d',
      layers: [defaultLayer({ id: 'background', name: 'Background', parallax: [0.5, 0.5] }), defaultLayer({ id: 'world', name: 'World' })],
      entities: [
        floor,
        // Tagged to stand: one on the floor, one hovering 0.4 m.
        ent({ id: 'post', position: [-6, 0.5, 0], components: { mesh: { shape: 'box' }, tags: ['grounded'] } }),
        ent({ id: 'sign', name: 'Sign', position: [-4, 0.9, 0], components: { mesh: { shape: 'box' }, tags: ['grounded'] } }),
        // Gravity pulls these: a crate resting, a barrel 2 m up.
        ent({ id: 'crate', position: [-2, 0.5, 0], components: { ...box(), body: { kind: 'dynamic' } } }),
        ent({ id: 'barrel', name: 'Barrel', position: [0, 2.5, 0], components: { ...box(), body: { kind: 'dynamic' } } }),
        // A walker standing exactly on the floor.
        ent({ id: 'slime', position: [2, 0.5, 0], components: { ...box(), body: { kind: 'kinematic' }, behaviors: { Patroller: {} } } }),
        // Meant to float: gravity off, tagged "floats", on the parallax layer, a part of a moving thing.
        ent({ id: 'balloon', position: [4, 4, 0], components: { ...box(), body: { kind: 'dynamic', gravityScale: 0 } } }),
        ent({ id: 'bat', position: [5, 3, 0], components: { mesh: { shape: 'box' }, tags: ['grounded', 'floats'] } }),
        ent({ id: 'far-hill', layer: 'background', position: [6, 5, 0], components: { mesh: { shape: 'box' }, tags: ['grounded'] } }),
        ent({ id: 'hat', parent: 'crate', position: [0, 2, 0], components: { mesh: { shape: 'box' }, tags: ['grounded'] } }),
        // Pickups: one in the air (fine), one buried in the floor.
        ent({ id: 'coin', position: [7, 2, 0], components: { mesh: { shape: 'sphere' }, collider: { shape: 'sphere', size: [0.5, 0.5, 0.5], trigger: true }, behaviors: { Pickup: {} } } }),
        ent({ id: 'buried', name: 'Buried coin', position: [8, -0.5, 0], components: { mesh: { shape: 'sphere' }, collider: { shape: 'sphere', size: [0.5, 0.5, 0.5], trigger: true }, behaviors: { Pickup: {} } } }),
        // A moving thing sunk 0.6 m into the floor.
        ent({ id: 'cart', name: 'Cart', position: [10, -0.1, 0], components: { ...box(), body: { kind: 'kinematic' } } }),
      ],
    }))
    expect(lines).toEqual([
      '"Sign" (sign) at [-4, 0.9] floats 0.4 m above the ground',
      '"Barrel" (barrel) at [0, 2.5] starts 2 m above the ground (drops when play starts)',
      '"Buried coin" (buried) at [8, -0.5] is inside "floor" (floor): it can\'t be reached',
      '"Cart" (cart) at [10, -0.1] is 0.6 m inside "floor" (floor)',
    ])
  })

  it('stands on a platform, a slope or another thing; a small drop is fine', async () => {
    const lines = await lint(scene({
      mode: '2d',
      entities: [
        floor,
        ent({ id: 'ledge', position: [5, 2.5, 0], components: { ...box([4, 1, 1]), body: { kind: 'static' } } }),
        ent({ id: 'chest', position: [5, 3.5, 0], components: { mesh: { shape: 'box' }, tags: ['grounded'] } }),
        // A pot on a lamp's base (a collider that is not the floor).
        ent({ id: 'lamp', position: [-5, 0.5, 0], components: { ...box(), body: { kind: 'static' } } }),
        ent({ id: 'pot', position: [-5, 1.5, 0], components: { mesh: { shape: 'box' }, tags: ['grounded'] } }),
        // A hero 0.3 m up: drops, but too little to mention.
        ent({ id: 'hero', position: [0, 0.8, 0], components: { ...box([0.6, 1, 1]), body: { kind: 'kinematic' }, behaviors: { PlatformerCharacter: {} } } }),
      ],
    }))
    expect(lines).toEqual([])
  })
})

describe('placement lint: other setups', () => {
  it('top-down 2D (no gravity): nothing has to stand; a mover inside a wall is still reported', async () => {
    const lines = await lint(scene({
      mode: '2d',
      gravity: [0, 0, 0],
      entities: [
        ent({ id: 'wall', position: [0, 0, 0], components: { ...box([1, 6, 1]), body: { kind: 'static' } } }),
        ent({ id: 'tree', position: [4, 4, 0], components: { mesh: { shape: 'box' }, tags: ['grounded'] } }),
        ent({ id: 'hero', name: 'Hero', position: [0, 1, 0], components: { ...box([0.6, 0.6, 1]), body: { kind: 'kinematic' }, behaviors: { TopDownCharacter: {} } } }),
      ],
    }))
    expect(lines).toEqual(['"Hero" (hero) at [0, 1] is 0.8 m inside "wall" (wall)'])
  })

  it('3D: a ball dropping from high up and a tagged rock hovering; a resting crate and a lamp post are fine', async () => {
    const lines = await lint(scene({
      mode: '3d',
      entities: [
        ent({ id: 'ground', position: [0, -0.5, 0], components: { ...box([40, 1, 40]), body: { kind: 'static' } } }),
        ent({ id: 'ball', name: 'Ball', position: [0, 6, 0], components: { mesh: { shape: 'sphere' }, collider: { shape: 'sphere', size: [1, 1, 1] }, body: { kind: 'dynamic' } } }),
        ent({ id: 'rock', name: 'Rock', position: [3, 1.5, 3], components: { mesh: { shape: 'box' }, tags: ['grounded'] } }),
        ent({ id: 'crate', position: [-3, 0.5, 0], components: { ...box(), body: { kind: 'dynamic' } } }),
        ent({ id: 'lamp', position: [5, 3, 0], components: { mesh: { shape: 'box' } } }),
      ],
    }))
    expect(lines).toEqual([
      '"Ball" (ball) at [0, 6, 0] starts 5.5 m above the ground (drops when play starts)',
      '"Rock" (rock) at [3, 1.5, 3] floats 1 m above the ground',
    ])
  })

  it('an empty scene says nothing', async () => {
    expect(await lint(scene({ mode: '2d', entities: [] }))).toEqual([])
    expect(await lint(scene({ mode: '3d', entities: [] }))).toEqual([])
  })
})

describe('placement lint: a tilemap level', () => {
  /** A side map 30 x 12: ground from row 8, a tree floating at (12, 3), a tree on flat ground at (4, 7). */
  function levelFiles(): Map<string, Uint8Array> {
    const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [30, 12], look: 'classic', view: 'side', layers: tileLayers('side'), terrains: [], tiles: [], places: [], seed: 1 }
    const data = TilemapData.forDoc(doc)
    const ground = doc.layers.findIndex((l) => l.id === 'ground')
    const details = doc.layers.findIndex((l) => l.id === 'details')
    const earth = terrainValue(doc, 'earth')
    for (let x = 0; x < 30; x++) for (let y = 8; y < 12; y++) data.set(ground, x, y, earth)
    const tree = terrainValue(doc, 'side-tree')
    data.set(details, 4, 7, tree)
    data.set(details, 12, 3, tree)
    const files = new Map<string, Uint8Array>()
    const enc = new TextEncoder()
    files.set('tilemaps/level.tilemap.json', enc.encode(JSON.stringify(doc)))
    const text = encodeChunk(doc, data, chunkKey(0, 0))
    if (text) files.set(chunkPath('tilemaps/level.tilemap.json', 0, 0), enc.encode(text))
    return files
  }

  it('reports the map\'s floating tree, a chest off the map and a coin out of the hero\'s reach, nothing else', async () => {
    const files = levelFiles()
    // The map's top-left corner at (0, 0): cell (x, y) spans x..x+1, -y-1..-y; the ground's top is y = -8.
    const lines = await lint(scene({
      mode: '2d',
      entities: [
        ent({ id: 'level', name: 'Level', components: { tilemap: { file: 'tilemaps/level.tilemap.json' } } }),
        ent({ id: 'hero', position: [2.5, -7.5, 0], components: { ...box([0.5, 1, 1]), body: { kind: 'kinematic' }, behaviors: { PlatformerCharacter: {} } } }),
        ent({ id: 'chest', name: 'Chest', position: [40, -7.5, 0], components: { mesh: { shape: 'box' }, tags: ['grounded'] } }),
        ent({ id: 'coin', name: 'Coin', position: [8.5, -6.5, 0], components: { mesh: { shape: 'sphere' }, collider: { shape: 'sphere', size: [0.5, 0.5, 0.5], trigger: true }, behaviors: { Pickup: {} } } }),
        ent({ id: 'star', name: 'Star', position: [20.5, -0.5, 0], components: { mesh: { shape: 'sphere' }, collider: { shape: 'sphere', size: [0.5, 0.5, 0.5], trigger: true }, behaviors: { Pickup: {} } } }),
      ],
    }), { files, tilemaps: true })
    expect(lines).toEqual([
      '"Chest" (chest) at [40, -7.5] is outside the map "Level" (x 0..30, y -12..0)',
      '"Star" (star) at [20.5, -0.5] can\'t be reached from the start',
      'map "Level": 1 side-tree not on ground at cells (12,3)',
    ])
  })

  /** The same ground with a pond pit dug at cells 10..13, two deep with sheer sides (stepped: one deep at its ends). */
  function pondFiles(stepped: boolean): Map<string, Uint8Array> {
    const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [30, 12], look: 'classic', view: 'side', layers: tileLayers('side'), terrains: [], tiles: [], places: [], seed: 1 }
    const data = TilemapData.forDoc(doc)
    const ground = doc.layers.findIndex((l) => l.id === 'ground')
    const details = doc.layers.findIndex((l) => l.id === 'details')
    const earth = terrainValue(doc, 'earth')
    const water = terrainValue(doc, 'side-water')
    for (let x = 0; x < 30; x++) for (let y = 8; y < 12; y++) data.set(ground, x, y, earth)
    for (let x = 10; x < 14; x++) {
      const depth = stepped && (x === 10 || x === 13) ? 1 : 2
      for (let y = 8; y < 8 + depth; y++) {
        data.set(ground, x, y, 0)
        data.set(details, x, y, water)
      }
    }
    const files = new Map<string, Uint8Array>()
    const enc = new TextEncoder()
    files.set('tilemaps/level.tilemap.json', enc.encode(JSON.stringify(doc)))
    const text = encodeChunk(doc, data, chunkKey(0, 0))
    if (text) files.set(chunkPath('tilemaps/level.tilemap.json', 0, 0), enc.encode(text))
    return files
  }

  it('names a pond pit a short hop cannot climb out of (the hero walks into it from the start), not a stepped one', async () => {
    const entities = [
      ent({ id: 'level', name: 'Level', components: { tilemap: { file: 'tilemaps/level.tilemap.json' } } }),
      ent({ id: 'hero', position: [2.5, -7.5, 0], components: { ...box([0.5, 1, 1]), body: { kind: 'kinematic' }, behaviors: { PlatformerCharacter: {} } } }),
    ]
    const sheer = await lint(scene({ mode: '2d', entities }), { files: pondFiles(false), tilemaps: true })
    expect(sheer).toEqual([`"Level" (level) at [12, -10] has a pit a short hop can't climb out of at cells 10-13, row 9: a player who taps jump is stuck in it. Give it a step one cell high or make it one cell deep`])
    current?.dispose()
    current = null
    expect(await lint(scene({ mode: '2d', entities }), { files: pondFiles(true), tilemaps: true })).toEqual([])
  })

  // The kit chest's collision: 0.81 x 0.76 m, 0.03 m above its feet.
  const chest = (id: string, name: string, x: number, y: number) =>
    ent({ id, name, position: [x, y, 0], components: { mesh: { shape: 'box' }, collider: { shape: 'box', size: [0.81, 0.76, 1], offset: [0, 0.41, 0] }, behaviors: { Chest: {} }, tags: ['grounded'] } })
  /** The one-click character's ground strip (24 m, its top at its position), left where it was when a map was made. */
  const strip = (x: number, y: number) =>
    ent({ id: 'strip', name: 'Ground', position: [x, y, 0], components: { mesh: { shape: 'box' }, collider: { shape: 'box', size: [24, 1.8, 1], offset: [0, -0.9, 0] } } })

  it('a chest resting on the tiles says nothing; one sunk into them names the map\'s tiles', async () => {
    const lines = await lint(scene({
      mode: '2d',
      entities: [
        ent({ id: 'level', name: 'Level', components: { tilemap: { file: 'tilemaps/level.tilemap.json' } } }),
        chest('c1', 'Chest', 6.5, -8),
        chest('c2', 'Chest 2', 20.5, -8.6),
      ],
    }), { files: levelFiles(), tilemaps: true })
    expect(lines.filter((l) => !l.startsWith('map '))).toEqual(['"Chest 2" (c2) at [20.5, -8.6] is 0.57 m inside the solid tiles of map "Level"'])
  })

  it('a chest on the tiles inside a leftover ground strip names the strip, not the ground it stands on', async () => {
    // The floating-islands seed 8 case: the strip's top 1 m above the tiles, the chest standing on the tiles inside it.
    const lines = await lint(scene({
      mode: '2d',
      entities: [
        ent({ id: 'level', name: 'Level', components: { tilemap: { file: 'tilemaps/level.tilemap.json' } } }),
        strip(10, -7),
        chest('c1', 'Chest', 6.5, -8),
      ],
    }), { files: levelFiles(), tilemaps: true })
    expect(lines.filter((l) => !l.startsWith('map '))).toEqual(['"Chest" (c1) at [6.5, -8] is 0.97 m inside "Ground" (strip)'])
  })
})
