import { describe, expect, it } from 'vitest'
import type { SpawnOrigin } from './play'
import { matchedRows, reachFindings, reachText, type ReachFacts, type ReachThing } from './reach'

const origin = (source: string): SpawnOrigin => ({ by: { entityId: 'player', entityName: 'Player', behavior: 'Strike', source } }) as unknown as SpawnOrigin
const thing = (over: Partial<ReachThing> = {}): ReachThing => ({ origin: origin('behaviors/Strike.ts'), count: 6, parts: 30, names: [], on: null, ...over })
const facts = (over: Partial<ReachFacts>): ReachFacts => ({ things: [], ui: [], places: [], ...over })
const find = (f: Partial<ReachFacts>, tables: Parameters<typeof reachFindings>[0]['tables'] = []) => reachFindings({ facts: facts(f), levels: [], tables, code: (f.things ?? []).map(() => 'robot.ts:3') })

describe('what the person cannot reach', () => {
  it('says nothing when there is nothing', () => {
    expect(find({})).toEqual([])
    expect(reachText([])).toBeNull()
    expect(reachFindings({ facts: null, levels: [], tables: [], code: [] })).toEqual([])
  })

  it('names the level, the place in the code and the one call that fixes it', () => {
    const [f] = reachFindings({ facts: null, levels: [{ entityId: 'relay', name: 'Relay', file: 'assets/models/Relay.glb', things: 26 }], tables: [], code: [] })
    expect(f).toMatchObject({ kind: 'level', title: 'You can’t move the separate things in “Relay”', where: 'assets/models/Relay.glb', entityId: 'relay' })
    expect(reachText([f!])).toContain('place_objects {"arrange": {"ids": ["relay"], "do": "split"}}')
    expect(reachText([f!])).toContain('They can’t move')
  })

  it('tells moving things apart from what the camera holds, one finding per maker', () => {
    const found = find({ things: [thing(), thing({ count: 2 }), thing({ count: 1, on: { id: 'cam', name: 'Camera', camera: true } })] })
    expect(found.map((f) => f.kind)).toEqual(['things', 'held'])
    expect(found[0]!.title).toBe('You can’t select or change 8 moving things')
    expect(found[0]!.where).toBe('robot.ts:3')
    expect(found[1]!.title).toBe('You can’t select or change what the camera holds')
  })

  it('takes a list of numbers for places only when things stood there', () => {
    const rows = [[0, 14], [-3, 8], [3, -6], [-17, 7], [17, 1]]
    const table = { file: 'behaviors/Strike.ts', line: 8, name: 'starts', rows }
    const at = (list: number[][]) => list.map(([x, z]) => ({ file: 'behaviors/Strike.ts', at: [x!, 0.03, z!] as [number, number, number] }))
    expect(find({ places: at(rows) }, [table]).map((f) => [f.kind, f.where])).toEqual([['places', 'behaviors/Strike.ts:8']])
    expect(find({ places: at([[1, 1], [2, 2], [0, 14]]) }, [table])).toEqual([])
    // A shape around the origin is no list of places, wherever things stand.
    const shape = [[0, 0], [1, 0], [1, 1], [0, 1]]
    expect(find({ places: at(shape) }, [{ ...table, rows: shape }])).toEqual([])
  })

  it('reads rows as x and z, x and y (2D), or all three', () => {
    expect(matchedRows([[1, 2], [3, 4]], [[1, 0, 2], [3, 0, 4]])).toBe(2)
    expect(matchedRows([[1, 2], [3, 4]], [[1, 2, 0], [3, 4, 0]])).toBe(2)
    expect(matchedRows([[1, 2, 3]], [[1, 2, 3]])).toBe(1)
    // One thing answers for one row.
    expect(matchedRows([[1, 2], [1, 2]], [[1, 0, 2]])).toBe(1)
  })
})
