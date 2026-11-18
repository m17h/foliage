/**
 * "Can the player leave the playable area?" (blind quality review round 2, Q9): the walk finds
 * corner gaps a little wider than the player wherever they lie on its grid (a wall nudged by
 * hand left 0.5 to 1 m openings in the reviewed arenas), never ones narrower than the player,
 * never an overlapping corner; and the lint names a wall that holds the player in but that a
 * crate next to it lets the player climb, from the character's real jump.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { validateScene } from '@shared/scene'
import { createTestGame, type TestGame } from './testing'
import { placementReport } from './placement'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

type Ent = { id: string; name: string; parent?: string; transform?: { position?: number[]; rotation?: number[]; scale?: number[] }; components: Record<string, unknown> }
const doc = (entities: Ent[]) => ({ format: 'foliage.scene', version: 1, name: 'Test', mode: '3d', entities })
/** A solid box from its min and max corners. */
const block = (id: string, name: string, min: number[], max: number[]): Ent => ({
  id, name,
  transform: { position: [(min[0]! + max[0]!) / 2, (min[1]! + max[1]!) / 2, (min[2]! + max[2]!) / 2], scale: [max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!] },
  components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} },
})
/** A third-person hero whose capsule is `radius` m around its middle. */
const hero = (at: number[], radius: number, params: Record<string, unknown> = {}): Ent => ({
  id: 'player', name: 'Player', transform: { position: at },
  components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [radius * 2, 1.8, radius * 2] }, behaviors: { ThirdPersonCharacter: params }, tags: ['player'] },
})

/**
 * The reviewed arenas' corner: a floor ±12 m, walls 3 m tall and 1 m thick outside it; Wall North
 * moved east so it starts `gap` m past Wall West's inner face (negative: it runs into Wall West).
 */
function arena(gap: number, radius: number, start: number[] = [0, 0.95, 6], walls = 3): Ent[] {
  return [
    block('floor', 'Arena Floor', [-12, -0.5, -12], [12, 0, 12]),
    block('wall-n', 'Wall North', [-12 + gap, 0, -13], [13, walls, -12]),
    block('wall-s', 'Wall South', [-13, 0, 12], [13, walls, 13]),
    block('wall-e', 'Wall East', [12, 0, -13], [13, walls, 13]),
    block('wall-w', 'Wall West', [-13, 0, -12], [-12, walls, 13]),
    hero(start, radius),
  ]
}

async function lint(entities: Ent[]): Promise<string[]> {
  const parsed = validateScene(doc(entities))
  if (!parsed.ok) throw new Error(parsed.error)
  t?.dispose()
  t = await createTestGame(parsed.doc)
  t.step(1)
  return placementReport({ doc: parsed.doc, world: t.world, physics: t.physics })
}
const escapes = (lines: string[]) => lines.filter((l) => l.includes('can leave the playable area'))

describe('the way out: corner gaps', () => {
  it('finds 0.5, 1 and 1.5 m corner gaps for a hero that fits, from starts all over the grid', async () => {
    for (const gap of [0.5, 1, 1.5]) {
      for (const start of [[0, 0.95, 6], [0.13, 0.95, 6.37], [-3.31, 0.95, 2.08], [5.77, 0.95, -4.6]]) {
        const lines = escapes(await lint(arena(gap, 0.2, start)))
        expect(lines, `gap ${gap} from ${start}`).toHaveLength(1)
        expect(lines[0]).toMatch(/through the gap between "Wall (North|West)" and "Wall (North|West)"/)
        // It leaves at that corner.
        const edge = /reaches \[(-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\]/.exec(lines[0]!)!
        expect(Number(edge[1])).toBeLessThan(-10)
        expect(Number(edge[3])).toBeLessThan(-11.5)
      }
    }
  })

  it('an overlapping or touching corner is closed', async () => {
    for (const gap of [-1, -0.5, 0]) expect(await lint(arena(gap, 0.2)), `gap ${gap}`).toEqual([])
  })

  it('a gap narrower than the hero is closed; the same gap is open to a narrower one', async () => {
    // The kit hero is 0.6 m wide (radius 0.3).
    expect(await lint(arena(0.5, 0.3))).toEqual([])
    expect(escapes(await lint(arena(1, 0.3)))).toHaveLength(1)
    expect(await lint(arena(0.35, 0.2))).toEqual([])
    expect(escapes(await lint(arena(0.5, 0.2)))).toHaveLength(1)
  })

  it('a gap in the middle of a wall, not only at a corner', async () => {
    const entities = arena(-1, 0.2).filter((e) => e.id !== 'wall-e')
    entities.push(block('wall-e1', 'Wall East', [12, 0, -13], [13, 3, 2]), block('wall-e2', 'Wall East 2', [12, 0, 2.55], [13, 3, 13]))
    // The floor runs on past the gap a little, then ends.
    entities.push(block('ledge', 'Ledge', [12, -0.5, 1], [14, 0, 4]))
    const lines = escapes(await lint(entities))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/between "Wall East( 2)?" and "Wall East( 2)?"/)
  })
})

describe('climbable walls', () => {
  /** The closed arena with crates (1 m, or `size`) placed by their min corner. */
  const crate = (id: string, name: string, x: number, z: number, size = 1): Ent => block(id, name, [x, 0, z], [x + size, size, z + size])

  it('a crate against a 2.5 m wall: names the wall, the crate and by how much; a 3.5 m wall is out of reach', async () => {
    const low = await lint([...arena(-1, 0.3, [0, 0.95, 6], 2.5), crate('c1', 'Crate 3', 10.5, 0)])
    expect(low).toHaveLength(1)
    expect(low[0]).toMatch(/^"Wall East" \(wall-e\) at \[12\.5, 1\.25, 0\] holds the player in but can be climbed from "Crate 3" \(c1\): from its top \(1 m up, 0\.5 m from the wall\) the jump reaches 2\.55 m, 0\.05 m over the wall's top \(2\.5 m\)/)
    expect(low[0]).toMatch(/Make the wall taller than 2\.7 m or keep "Crate 3" more than [\d.]+ m from it$/)
    expect(await lint([...arena(-1, 0.3, [0, 0.95, 6], 3.5), crate('c1', 'Crate 3', 10.5, 0)])).toEqual([])
  })

  it('crates far from the walls (the reviewed arenas) and walls taller than any crate reach say nothing', async () => {
    const crates = [crate('a', 'Crate', -5, -5), crate('b', 'Crate 2', -4, -5), crate('c', 'Crate 13', -8, 0), crate('d', 'Crate 14', 7, 0)]
    expect(await lint([...arena(-1, 0.3), ...crates])).toEqual([])
  })

  it('stacked crates are steps: the top one reaches a wall the bottom one alone does not', async () => {
    const one = [crate('c1', 'Crate', 9.6, 0)]
    expect(await lint([...arena(-1, 0.3, [0, 0.95, 6], 3.2), ...one])).toEqual([])
    const stack = [...one, block('c2', 'Crate on top', [10.6, 1, 0], [11.6, 2, 1]), crate('c3', 'Crate under it', 10.6, 0)]
    const lines = await lint([...arena(-1, 0.3, [0, 0.95, 6], 3.2), ...stack])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/"Wall East" \(wall-e\).*can be climbed from "Crate on top" \(c2\)/)
  })

  it('a wall between two rooms the player walks is not a wall that holds it in', async () => {
    // A 2.5 m wall in the middle of the arena, far from the outer walls; a crate against it.
    const entities = [...arena(-1, 0.3), block('mid', 'Middle Wall', [-4, 0, -0.5], [4, 2.5, 0.5]), crate('c1', 'Crate', 0, 0.5)]
    expect(await lint(entities)).toEqual([])
  })

  it('uses the character\'s own jump: a higher jump reaches over from farther', async () => {
    const entities = (jumpHeight: number) => {
      const list = arena(-1, 0.3, [0, 0.95, 6], 3)
      list[list.length - 1] = hero([0, 0.95, 6], 0.3, { jumpHeight })
      return [...list, crate('c1', 'Crate', 9, 0)]
    }
    expect(await lint(entities(1.2))).toEqual([])
    expect((await lint(entities(2.2))).join('\n')).toMatch(/"Wall East" \(wall-e\).*can be climbed from "Crate" \(c1\)/)
  })
})

describe('any boundary, any level', () => {
  /** A wall from its middle, size and turn about the vertical (degrees); `drawn` false: a collider with nothing drawn. */
  const wall = (id: string, at: number[], size: number[], yaw: number, drawn = true): Ent => ({
    id, name: id, transform: { position: at, rotation: [0, yaw, 0], scale: drawn ? size : [1, 1, 1] },
    components: drawn ? { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } : { body: { kind: 'static' }, collider: { shape: 'box', size } },
  })
  /** Eight walls turned around a round floor (a ring, not a box); `gapAt` leaves one out. */
  const ring = (height: number, options: { drawn?: boolean; skip?: number } = {}): Ent[] => {
    const list: Ent[] = [{ id: 'floor', name: 'Floor', transform: { position: [0, -0.5, 0], scale: [24, 1, 24] }, components: { mesh: { shape: 'cylinder' }, body: { kind: 'static' }, collider: {} } }]
    for (let k = 0; k < 8; k++) {
      if (k === options.skip) continue
      const a = (k / 8) * Math.PI * 2
      // Each side of the octagon (radius 11.5 to its middle), long enough to overlap its neighbours.
      list.push(wall(`Rampart ${k}`, [Math.sin(a) * 11.5, height / 2, Math.cos(a) * 11.5], [10.5, height, 1], (a * 180) / Math.PI, options.drawn ?? true))
    }
    return list
  }

  it('a ring of turned walls is closed; with one gone, the way out is named; walls drawn with nothing but collision count too', async () => {
    expect(await lint([...ring(3), hero([0, 0.95, 0], 0.3)])).toEqual([])
    expect(await lint([...ring(3, { drawn: false }), hero([0, 0.95, 0], 0.3)])).toEqual([])
    const open = escapes(await lint([...ring(3, { skip: 2 }), hero([0, 0.95, 0], 0.3)]))
    expect(open).toHaveLength(1)
  })

  it('a crate by a turned wall of the ring, or by one with nothing drawn: climbable', async () => {
    for (const drawn of [true, false]) {
      // Rampart 0 faces +Z at z 11..12; the crate just inside it.
      const lines = await lint([...ring(2.5, { drawn }), block('c1', 'Crate', [-0.5, 0, 9.6], [0.5, 1, 10.6]), hero([0, 0.95, 0], 0.3)])
      expect(lines, `drawn ${drawn}`).toHaveLength(1)
      expect(lines[0]).toMatch(/"Rampart 0" \(Rampart 0\).*can be climbed from "Crate" \(c1\)/)
    }
  })

  it('climbing over a wall onto ground (a next area, a yard) is the way on, not a fall: said nothing', async () => {
    // Only Wall East (3 m) can be climbed, from a 1.5 m crate; past it a yard walled 5 m high.
    const tall = arena(-1, 0.3, [0, 0.95, 6], 5).map((e) => (e.id === 'wall-e' ? block('wall-e', 'Wall East', [12, 0, -12], [13, 3, 12]) : e))
    const yard = [block('yard', 'Yard', [13, -0.5, -12], [30, 0, 12]), block('yn', 'Yard wall', [12, 0, -13], [31, 5, -12]), block('ys', 'Yard wall 2', [12, 0, 12], [31, 5, 13]), block('ye', 'Yard wall 3', [30, 0, -13], [31, 5, 13])]
    const crate15 = block('c1', 'Crate', [10.5, 0, 0], [11.5, 1.5, 1])
    expect(await lint([...tall, crate15, ...yard])).toEqual([])
    // Without the yard, past the wall is the void: told.
    const lines = await lint([...tall, crate15])
    expect(lines.join(' ')).toMatch(/"Wall East" \(wall-e\).*can be climbed from "Crate" \(c1\)/)
  })

  it('a first-person player: its own jump (1 m) counts', async () => {
    const list = arena(-1, 0.3, [0, 0.95, 6], 2.4)
    list[list.length - 1] = { ...hero([0, 0.95, 6], 0.3), components: { ...hero([0, 0.95, 6], 0.3).components, behaviors: { FirstPersonCharacter: {} } } }
    // 1 m crate + 1 m jump + 0.35 m step = 2.35 m: not onto a 2.4 m wall.
    expect(await lint([...list, block('c1', 'Crate', [10.5, 0, 0], [11.5, 1, 1])])).toEqual([])
    list[list.length - 1] = { ...hero([0, 0.95, 6], 0.3), components: { ...hero([0, 0.95, 6], 0.3).components, behaviors: { FirstPersonCharacter: { jumpHeight: 1.3 } } } }
    expect((await lint([...list, block('c1', 'Crate', [10.5, 0, 0], [11.5, 1, 1])])).join('\n')).toMatch(/can be climbed from "Crate"/)
  })
})
