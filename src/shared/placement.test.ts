/**
 * The placement lint's rules and wording: which kit things stand, a map's
 * trees and ground decor on (or off) flat ground, and the short lines Claude
 * reads. The measuring against real colliders is runtime/placement.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { defaultLayers, type TilemapDoc } from './tilemap/format'
import { TilemapData } from './tilemap/data'
import { builtinAtlas } from './tilemap/art/atlas'
import { MapResolver } from './tilemap/autotile'
import { terrainValue } from './tilemap/ops'
import { KIT2D_ITEMS } from './kit2d/catalog'
import { issueLine, kitItemStands, placementLines, tileIssueLines, tilePlacementIssues, PLACEMENT_HINT } from './placement'

function sideMap(w = 24, h = 12, view: 'side' | 'top' = 'side') {
  const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [w, h], look: 'classic', view, layers: defaultLayers(view), terrains: [], tiles: [], places: [], seed: 1 }
  const data = TilemapData.forDoc(doc)
  const layer = (id: string) => doc.layers.findIndex((l) => l.id === id)
  const paint = (terrain: string, x: number, y: number, layerId?: string) => {
    const v = terrainValue(doc, terrain)
    data.set(layerId ? layer(layerId) : layer(view === 'side' ? (terrain.includes('tree') || terrain.includes('bush') || terrain.includes('flower') || terrain.includes('tuft') ? 'details' : 'ground') : 'walls'), x, y, v)
  }
  const resolver = () => new MapResolver(doc, { atlases: [builtinAtlas('classic', view)] })
  return { doc, data, paint, resolver }
}

describe('a map\'s own trees and decor', () => {
  it('a tree on flat ground with room is fine; floating, on a slope, in a cliff or cut by the map edge is not', () => {
    const m = sideMap()
    // Flat ground row 8 across the map, a step up at x 14..17 (row 6), a slope at x 20.
    for (let x = 0; x < 24; x++) for (let y = 8; y < 12; y++) m.paint('earth', x, y)
    for (let x = 14; x < 18; x++) for (let y = 6; y < 8; y++) m.paint('earth', x, y)
    m.paint('earth-slope', 20, 7)
    m.paint('side-tree', 4, 7) // good: trunk on flat ground
    m.paint('side-tree', 8, 3) // floats: nothing under (8, 4)
    m.paint('side-tree', 20, 6) // on the slope's cell
    m.paint('side-tree', 13, 7) // its picture reaches into the step at x 14
    m.paint('side-tree', 0, 7) // half outside on the left
    const issues = tilePlacementIssues(m.doc, m.data, m.resolver())
    expect(issues.map((i) => [i.x, i.y, i.problem])).toEqual([
      [8, 3, 'floats'],
      [20, 6, 'slope'],
      [0, 7, 'outside'],
      [13, 7, 'inside'],
    ])
  })

  it('ground decor needs ground under it (a one-way platform counts) and must not sit in the ground', () => {
    const m = sideMap()
    for (let x = 0; x < 24; x++) m.paint('earth', x, 9)
    m.paint('platform', 10, 5)
    m.paint('grass-tufts', 2, 8) // fine
    m.paint('side-flowers', 10, 4) // on the platform: fine
    m.paint('side-rocks', 6, 4) // floats
    m.paint('vines', 12, 2) // hangs: never checked
    m.paint('side-mushrooms', 3, 9, 'details') // painted inside the ground row
    const issues = tilePlacementIssues(m.doc, m.data, m.resolver())
    expect(issues.map((i) => [i.terrain, i.x, i.y, i.problem])).toEqual([
      ['side-rocks', 6, 4, 'floats'],
      ['side-mushrooms', 3, 9, 'inside'],
    ])
  })

  it('top-down maps: only trees cut by the map edge (no gravity, nothing to stand on)', () => {
    const m = sideMap(16, 16, 'top')
    m.paint('oak', 8, 8)
    m.paint('oak', 15, 8) // its 3-wide picture crosses the right edge
    m.paint('oak', 8, 1) // its 4-tall picture crosses the top
    const issues = tilePlacementIssues(m.doc, m.data, m.resolver())
    expect(issues.map((i) => [i.x, i.y, i.problem])).toEqual([[8, 1, 'outside'], [15, 8, 'outside']])
  })

  it('an empty map has nothing to say', () => {
    const m = sideMap()
    expect(tilePlacementIssues(m.doc, m.data, m.resolver())).toEqual([])
  })

  it('groups a map\'s lines per terrain and problem, the first cells and how many more', () => {
    const lines = tileIssueLines('"Level"', Array.from({ length: 9 }, (_, i) => ({ x: i, y: 3, terrain: 'grass-tufts', problem: 'floats' as const })).concat([{ x: 1, y: 2, terrain: 'side-tree', problem: 'floats' }]))
    expect(lines).toEqual([
      'map "Level": 9 grass-tufts not on ground at cells (0,3) (1,3) (2,3) (3,3) (4,3) (5,3) +3 more',
      'map "Level": 1 side-tree not on ground at cells (1,2)',
    ])
  })
})

describe('which kit things stand', () => {
  const stands = (id: string) => kitItemStands(KIT2D_ITEMS.find((d) => d.id === id)!)
  it('trees, rocks, chests, doors, houses and walking creatures stand', () => {
    for (const id of ['oak', 'pine', 'boulder', 'bush', 'chest', 'door', 'cottage', 'barrel', 'slime', 'knight', 'skeleton', 'exit-door', 'checkpoint', 'spring']) expect(stands(id), id).toBe(true)
  })
  it('coins, gems, keys, bats, vines, platforms, backdrops and wall things may float', () => {
    for (const id of ['coin', 'gem', 'key', 'heart', 'bat', 'spider', 'vines', 'ladder', 'platform-grass', 'moving-platform', 'bg-hills', 'torch', 'banner', 'candle']) expect(stands(id), id).toBe(false)
  })
})

describe('the lines', () => {
  it('say who, where and what, short', () => {
    const at: [number, number, number] = [12.5, -7.25, 0]
    expect(issueLine({ id: 'chest', name: 'Chest', at, problem: { kind: 'floats', gap: 0.25 } }, true)).toBe('"Chest" (chest) at [12.5, -7.25] floats 0.25 m above the ground')
    expect(issueLine({ id: 't', name: 'Tree', at, problem: { kind: 'floats', gap: null } }, true)).toBe('"Tree" (t) at [12.5, -7.25] stands on nothing (no ground below)')
    expect(issueLine({ id: 'p', name: 'Hero', at, problem: { kind: 'drops', gap: 1.2 } }, true)).toBe('"Hero" (p) at [12.5, -7.25] starts 1.2 m above the ground (drops when play starts)')
    expect(issueLine({ id: 'c', name: 'Coin', at, problem: { kind: 'inside', depth: null, what: 'solid ground' } }, true)).toBe('"Coin" (c) at [12.5, -7.25] is inside solid ground: it can\'t be reached')
    expect(issueLine({ id: 's', name: 'Slime', at, problem: { kind: 'inside', depth: 0.6, what: 'solid ground or a wall' } }, false)).toBe('"Slime" (s) at [12.5, -7.25, 0] is 0.6 m inside solid ground or a wall')
    expect(issueLine({ id: 'b', name: 'Barrel', at, problem: { kind: 'outside', map: '"Level" (x 0..72, y -32..0)' } }, true)).toBe('"Barrel" (b) at [12.5, -7.25] is outside the map "Level" (x 0..72, y -32..0)')
    expect(issueLine({ id: 'g', name: 'Gem', at, problem: { kind: 'unreachable' } }, true)).toBe('"Gem" (g) at [12.5, -7.25] can\'t be reached from the start')
  })

  it('are capped, nothing when all is well, and the hint names the opt-out tag', () => {
    expect(placementLines([], [], true)).toEqual([])
    const many = Array.from({ length: 14 }, (_, i) => ({ id: `e${i}`, name: 'E', at: [0, 0, 0] as [number, number, number], problem: { kind: 'floats' as const, gap: 1 } }))
    const lines = placementLines(many, ['map "M": 2 side-tree not on ground at cells (1,1) (2,2)'], true)
    expect(lines).toHaveLength(11)
    expect(lines[10]).toBe('…and 5 more')
    expect(PLACEMENT_HINT).toContain('tag "floats"')
  })
})
