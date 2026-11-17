import { describe, expect, it } from 'vitest'
import { defaultLayers, type TilemapDoc } from './format'
import { TilemapData } from './data'
import { terrainValue } from './ops'
import { analyzeReach, checkPlacesReach, DEFAULT_MOVER, isStandCell, sideGridOf } from './reach'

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
    expect(checkPlacesReach(doc, TilemapData.forDoc(doc))).toEqual({ problems: [], reach: null })
  })
})
