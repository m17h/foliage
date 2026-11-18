import { describe, expect, it } from 'vitest'
import { defaultLayers, type TilemapDoc } from './format'
import { TilemapData } from './data'
import { terrainValue } from './ops'
import { analyzeReach, checkPlacesReach, DEFAULT_MOVER, findTapPits, isStandCell, PIT_MAX_WIDTH, sideGridOf } from './reach'

/** A side-view map from text rows: # earth, = one-way platform, H ladder, ^ spikes, / \ slopes, . air. */
function level(rows: string[], places: TilemapDoc['places'] = []): { doc: TilemapDoc; data: TilemapData } {
  const h = rows.length
  const w = rows[0]!.length
  const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [w, h], look: 'classic', view: 'side', layers: defaultLayers('side'), terrains: [], tiles: [], places, seed: 1 }
  const data = TilemapData.forDoc(doc)
  const ground = doc.layers.findIndex((l) => l.id === 'ground')
  const details = doc.layers.findIndex((l) => l.id === 'details')
  const ids: Record<string, [number, string]> = { '#': [ground, 'earth'], '=': [ground, 'platform'], H: [details, 'ladder'], '^': [details, 'spikes'], '/': [ground, 'earth-slope'], '\\': [ground, 'earth-slope-left'] }
  rows.forEach((row, y) => [...row].forEach((c, x) => {
    const t = ids[c]
    if (t) data.set(t[0], x, y, terrainValue(doc, t[1]))
  }))
  return { doc, data }
}

const reachOf = (rows: string[], start: [number, number], mover = DEFAULT_MOVER) => {
  const { doc, data } = level(rows)
  return analyzeReach(sideGridOf(doc, data), start, mover)
}

describe('side-view reach: what the default hero (3 m jump, 6.5 m/s) can get to', () => {
  it('climbs a ledge three cells up, not four', () => {
    const three = reachOf([
      '..........',
      '..........',
      '..........',
      '..........',
      '......####',
      '......####',
      '......####',
      '##########',
    ], [1, 6])
    expect(three.canStand(8, 3)).toBe(true)
    const four = reachOf([
      '..........',
      '..........',
      '..........',
      '......####',
      '......####',
      '......####',
      '......####',
      '##########',
    ], [1, 6])
    expect(four.canStand(8, 2)).toBe(false)
    // ...unless the hero has a double jump.
    const twice = reachOf([
      '..........',
      '..........',
      '..........',
      '......####',
      '......####',
      '......####',
      '......####',
      '##########',
    ], [1, 6], { ...DEFAULT_MOVER, airJumps: 1 })
    expect(twice.canStand(8, 2)).toBe(true)
  })

  it('jumps a four-cell gap, not a seven-cell one', () => {
    const gap = (n: number) => reachOf([
      '....................',
      '....................',
      '....................',
      '....................',
      '....................',
      `${'#'.repeat(5)}${'.'.repeat(n)}${'#'.repeat(20 - 5 - n)}`,
      `${'#'.repeat(5)}${'.'.repeat(n)}${'#'.repeat(20 - 5 - n)}`,
    ], [1, 4])
    expect(gap(4).canStand(12, 4)).toBe(true)
    expect(gap(7).canStand(15, 4)).toBe(false)
  })

  it('walks up slopes and jumps up through one-way platforms', () => {
    const r = reachOf([
      '................',
      '................',
      '................',
      '......====......',
      '###........./###',
      '###......../####',
      '################',
      '################',
    ], [1, 3])
    // Down off the ledge, along the floor, up the ramp onto the top.
    expect(r.canStand(5, 5)).toBe(true)
    expect(r.canStand(14, 3)).toBe(true)
    // Up through the platform (three cells over the floor).
    expect(r.canStand(7, 2)).toBe(true)
  })

  it('climbs a ladder up a wall too high to jump', () => {
    const tower = (ladder: boolean) => reachOf([
      '........',
      `###${ladder ? 'H' : '.'}....`,
      `###${ladder ? 'H' : '.'}....`,
      `###${ladder ? 'H' : '.'}....`,
      `###${ladder ? 'H' : '.'}....`,
      '########',
    ], [5, 4])
    expect(tower(true).canStand(1, 0)).toBe(true)
    expect(tower(false).canStand(1, 0)).toBe(false)
  })

  it('does not count a way through spikes, and coins only where the body passes', () => {
    const { doc, data } = level([
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '#####^^^^^^###',
      '##############',
    ])
    const r = analyzeReach(sideGridOf(doc, data), [1, 5])
    expect(r.canStand(12, 5)).toBe(false)
    expect(r.canTouch(2, 4)).toBe(true)
    expect(r.canTouch(2, 0)).toBe(false)
  })

  it('needs room for the body: no standing in a one-cell crawlspace', () => {
    const { doc, data } = level([
      '######',
      '......',
      '######',
    ])
    expect(isStandCell(sideGridOf(doc, data), 2, 1)).toBe(false)
  })

  it('reports marked places that are unreachable, in the ground or in the air', () => {
    const { doc, data } = level([
      '..............',
      '..........###.',
      '..........###.',
      '..........###.',
      '..........###.',
      '..............',
      '##############',
    ], [
      { id: 'player-start', kind: 'player-start', x: 1, y: 5 },
      { id: 'coin-near', kind: 'item', x: 4, y: 4 },
      { id: 'coin-high', kind: 'item', x: 11, y: 0 },
      { id: 'chest-air', kind: 'chest', x: 6, y: 2 },
      { id: 'enemy-in', kind: 'enemy', x: 0, y: 6 },
      { id: 'exit-ok', kind: 'exit', x: 8, y: 5 },
    ])
    const { problems } = checkPlacesReach(doc, data)
    const by = Object.fromEntries(problems.map((p) => [p.id, p.problem]))
    expect(by).toEqual({ 'coin-high': 'unreachable', 'chest-air': 'not-on-ground', 'enemy-in': 'inside-ground' })
  })

  it('says nothing about top-down maps', () => {
    const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [8, 8], look: 'classic', view: 'top', layers: defaultLayers('top'), terrains: [], tiles: [], places: [{ id: 'chest-1', kind: 'chest', x: 1, y: 1 }], seed: 1 }
    expect(checkPlacesReach(doc, TilemapData.forDoc(doc))).toEqual({ problems: [], reach: null, pits: [] })
  })
})

describe('side-view reach with quick taps (a player who never holds jump)', () => {
  const pits = (rows: string[], start: [number, number], exit: [number, number] | null, all = false) => {
    const { doc, data } = level(rows)
    return findTapPits(sideGridOf(doc, data), start, exit, DEFAULT_MOVER, { all })
  }

  it('a tap hops one cell up (about 1.2 m, as PlatformerCharacter does with a 50 ms press), not two; a held jump does three', () => {
    const rows = (n: number) => ['..........', '..........', '..........', '..........', ...Array.from({ length: 4 }, (_, i) => (i >= 4 - n ? '......####' : '..........')), '##########']
    const { doc: d1, data: a1 } = level(rows(1))
    const { doc: d2, data: a2 } = level(rows(2))
    expect(analyzeReach(sideGridOf(d1, a1), [1, 7], DEFAULT_MOVER, { taps: true }).canStand(8, 6)).toBe(true)
    expect(analyzeReach(sideGridOf(d2, a2), [1, 7], DEFAULT_MOVER, { taps: true }).canStand(8, 5)).toBe(false)
    expect(analyzeReach(sideGridOf(d2, a2), [1, 7]).canStand(8, 5)).toBe(true)
    // A longer press clears two (the simulation is a little cautious: the game does it from about 0.1 s).
    expect(analyzeReach(sideGridOf(d2, a2), [1, 7], { ...DEFAULT_MOVER, tapTime: 0.15 }, { taps: true }).canStand(8, 5)).toBe(true)
  })

  it('finds a pond pit with sheer sides two deep on the way (game E), not one with a step in it', () => {
    const sheer = [
      '....................',
      '....................',
      '....................',
      '....................',
      '#######....#########',
      '#######....#########',
      '####################',
    ]
    expect(pits(sheer, [1, 3], [18, 3])).toEqual([{ x0: 7, x1: 10, y0: 5, y1: 5, cells: 4 }])
    const stepped = [
      '....................',
      '....................',
      '....................',
      '....................',
      '#######....#########',
      '#######.##.#########',
      '####################',
    ]
    // Stepped the generator's way: one row in at each side, two in the middle.
    const generator = [
      '....................',
      '....................',
      '....................',
      '....................',
      '#######...##########',
      '########.###########',
      '####################',
    ]
    expect(pits(stepped, [1, 3], [18, 3])).toEqual([])
    expect(pits(generator, [1, 3], [18, 3])).toEqual([])
  })

  it('a ledge that needs a held jump is not a pit (the player can still go back); a wide valley only with `all`', () => {
    const ledge = [
      '....................',
      '....................',
      '..............######',
      '..............######',
      '####################',
    ]
    expect(pits(ledge, [1, 3], [18, 1], true)).toEqual([])
    // A drop of three, then a ledge of two, far apart: stuck for taps, but a valley with its way on ahead.
    const valley = [
      '..............................',
      '..............................',
      '#####.......................##',
      '#####.......................##',
      '#####.........................',
      '##############################',
    ]
    expect(pits(valley, [1, 1], [28, 1])).toEqual([])
    const all = pits(valley, [1, 1], [28, 1], true)
    expect(all).toHaveLength(1)
    expect(all[0]!.x1 - all[0]!.x0 + 1).toBeGreaterThan(PIT_MAX_WIDTH)
  })
})
