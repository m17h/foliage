import { describe, expect, it } from 'vitest'
import { generateMap, type StartId } from './generate'
import { sideTreeFits } from './generate-side'
import { analyzeReach, checkPlacesReach, findTapPits, isFlatGround, sideGridOf, type SideGrid } from './reach'
import { dressMarks } from '../kit2d/sets'
import { tilePlacementIssues } from '../placement'
import { MapResolver } from './autotile'
import { builtinAtlas } from './art/atlas'

const SIDE: StartId[] = ['hills', 'cave-run', 'castle', 'floating-islands']
const SEEDS = [1, 2, 7, 42, 1234]
/** Default, small and large maps. */
const SIZES: ([number, number] | undefined)[] = [undefined, [48, 20], [480, 80]]

function each(fn: (start: StartId, seed: number, size: [number, number] | undefined) => void): void {
  for (const start of SIDE) for (const seed of SEEDS) for (const size of SIZES) fn(start, seed, size)
}

const solid = (g: SideGrid, x: number, y: number) => g.solid[y * g.width + x] === 1

describe('side-view starting maps: levels a platformer hero can play', () => {
  it('every marked place rests on the ground (or hangs in the open, for pickups) and is reachable from the start with one jump', () => {
    each((start, seed, size) => {
      const { doc, data } = generateMap({ start, seed, size })
      const { problems, reach } = checkPlacesReach(doc, data)
      expect(problems, `${start} ${seed} ${size}`).toEqual([])
      expect(reach?.start, `${start} ${seed} ${size}`).not.toBeNull()
      for (const kind of ['player-start', 'exit'] as const) expect(doc.places.filter((p) => p.kind === kind).length, `${start} ${kind}`).toBe(1)
    })
  }, 120_000)

  it('things that stand are on flat ground: not on slopes, ladders, water or trees; exits on solid ground with room either side', () => {
    each((start, seed, size) => {
      const { doc, data } = generateMap({ start, seed, size })
      const g = sideGridOf(doc, data)
      const details = doc.layers.findIndex((l) => l.id === 'details')
      const trees = new Set<number>()
      for (let y = 0; y < doc.size[1]; y++) for (let x = 0; x < doc.size[0]; x++) {
        const v = data.get(details, x, y)
        if (v && doc.terrains[v - 1]?.id === 'side-tree') for (let dx = -1; dx <= 1; dx++) for (let dy = 0; dy < 2; dy++) trees.add((y - dy) * doc.size[0] + x + dx)
      }
      for (const p of doc.places) {
        if (p.kind === 'item') {
          expect(solid(g, p.x, p.y) || g.slope[p.y * g.width + p.x] !== 0 || g.ladder[p.y * g.width + p.x] !== 0, `${start} ${seed} ${p.id}`).toBe(false)
          continue
        }
        expect(isFlatGround(g, p.x, p.y, p.kind === 'enemy' || p.kind === 'chest'), `${start} ${seed} ${size} ${p.id} ${p.x},${p.y}`).toBe(true)
        expect(trees.has(p.y * doc.size[0] + p.x), `${start} ${seed} ${p.id} in a tree`).toBe(false)
        if (p.kind === 'exit') expect(isFlatGround(g, p.x - 1, p.y) && isFlatGround(g, p.x + 1, p.y), `${start} ${seed} exit room`).toBe(true)
      }
    })
  }, 120_000)

  it('trees and bushes stand on flat solid ground inside the map, with nothing solid, sloped or climbable in them; small plants on flat ground', () => {
    each((start, seed, size) => {
      const { doc, data } = generateMap({ start, seed, size })
      const g = sideGridOf(doc, data)
      const details = doc.layers.findIndex((l) => l.id === 'details')
      const id = (x: number, y: number) => {
        const v = data.get(details, x, y)
        return v ? (doc.terrains[v - 1]?.id ?? '') : ''
      }
      for (let y = 0; y < doc.size[1]; y++) for (let x = 0; x < doc.size[0]; x++) {
        const d = id(x, y)
        if (d === 'side-tree') expect(sideTreeFits(g, id, x, y), `${start} ${seed} tree ${x},${y}`).toBe(true)
        if (d === 'side-bush') expect(sideTreeFits(g, id, x, y, 2, 1), `${start} ${seed} bush ${x},${y}`).toBe(true)
        if (d === 'grass-tufts' || d === 'side-flowers' || d === 'side-rocks' || d === 'side-mushrooms') {
          expect(solid(g, x, y + 1) && g.slope[(y + 1) * g.width + x] === 0 && !solid(g, x, y), `${start} ${seed} ${d} ${x},${y}`).toBe(true)
        }
      }
    })
  }, 120_000)

  it('has walls at both ends unless asked not to', () => {
    for (const start of SIDE) {
      const walled = generateMap({ start, seed: 3 })
      const g = sideGridOf(walled.doc, walled.data)
      for (let y = 0; y < g.height; y++) for (const x of [0, g.width - 1]) expect(solid(g, x, y), `${start} ${x},${y}`).toBe(true)
      const open = generateMap({ start, seed: 3, edges: false })
      const o = sideGridOf(open.doc, open.data)
      let wall = true
      for (let y = 0; y < o.height; y++) wall &&= solid(o, o.width - 1, y)
      expect(wall, start).toBe(false)
      expect(open.doc.start).toContain('open-ends')
    }
  }, 60_000)

  it('hills: runs and ramps with occasional jumps, never a wall every few meters; rough asks for more jumps; still rolling', () => {
    const stats = (rough: number, size?: [number, number]) => {
      let walls = 0
      let cols = 0
      let spread = 0
      for (const seed of SEEDS) {
        const { doc, data } = generateMap({ start: 'hills', seed, rough, size })
        const g = sideGridOf(doc, data)
        // The walking line: the top stand cell of each column (no platforms).
        const top: number[] = []
        for (let x = 1; x < g.width - 1; x++) {
          let y = 0
          while (y < g.height && !solid(g, x, y) && g.slope[y * g.width + x] === 0) y++
          top.push(y)
        }
        for (let i = 1; i < top.length; i++) {
          // A rise the hero has to jump: up with no slope to walk.
          const up = top[i - 1]! - top[i]!
          // top[k] is column k + 1: a rise from column i to i + 1 is walked when either top cell is a ramp.
          // A pool's stepped sides are under water (its shape, not the walking line's).
          const wet = g.water[(top[i]! - 1) * g.width + i + 1] === 1 || g.water[(top[i - 1]! - 1) * g.width + i] === 1
          if (up > 0 && !wet && g.slope[top[i]! * g.width + i + 1] === 0 && g.slope[top[i - 1]! * g.width + i] === 0) walls++
        }
        cols += top.length
        spread += Math.max(...top) - Math.min(...top)
        // Every start can reach its exit.
        const start = doc.places.find((p) => p.kind === 'player-start')!
        const exit = doc.places.find((p) => p.kind === 'exit')!
        expect(analyzeReach(g, [start.x, start.y]).canStand(exit.x, exit.y), `hills ${seed} rough ${rough}`).toBe(true)
      }
      return { per100: (walls / cols) * 100, spread: spread / SEEDS.length }
    }
    const gentle = stats(0)
    const normal = stats(0.5)
    const rough = stats(1)
    // Rises needing a jump per 100 m of walking line. Before: 3.7 at this size and 6.3 at the pilot's 72 x 32
    // (with platforms and pits the pilot's autopilot jumped 7 times in 72 m); now about one in 30 m, a ramp walked otherwise.
    expect(normal.per100).toBeLessThan(3.5)
    expect(stats(0.5, [72, 32]).per100).toBeLessThan(3.5)
    expect(gentle.per100).toBeLessThan(1)
    expect(rough.per100).toBeGreaterThan(normal.per100)
    expect(normal.spread).toBeGreaterThanOrEqual(8)
  }, 120_000)

  it('no pit a short hop cannot leave: every start, seed, size and roughness (pools are stepped, other pits get a step)', () => {
    let maps = 0
    for (const start of SIDE) for (const seed of [...SEEDS, 3, 99, 17545]) for (const size of [...SIZES, [64, 24], [72, 32]] as ([number, number] | undefined)[]) for (const rough of start === 'hills' ? [0, 0.5, 1] : [0.5]) {
      const { doc, data } = generateMap({ start, seed, size, rough })
      const s = doc.places.find((p) => p.kind === 'player-start')!
      const e = doc.places.find((p) => p.kind === 'exit')!
      expect(findTapPits(sideGridOf(doc, data), [s.x, s.y], [e.x, e.y]), `${start} ${seed} ${size} rough ${rough}`).toEqual([])
      maps++
    }
    // The pilot's pond (the round 2 review's game E: hills 72 x 32, seed 7) was one; before, 33 in 100 hills maps had one.
    expect(maps).toBeGreaterThan(150)
  }, 300_000)

  it('hills: few sheer steps either way on the walking line (walking back too); gentle has none, rough has more', () => {
    const sheer = (rough: number) => {
      let steps = 0
      let cols = 0
      for (const seed of [...SEEDS, 3, 99, 17545]) for (const size of [[64, 24], [72, 32]] as [number, number][]) {
        const { doc, data } = generateMap({ start: 'hills', seed, size, rough })
        const g = sideGridOf(doc, data)
        const top: number[] = []
        for (let x = 1; x < g.width - 1; x++) {
          let y = 0
          while (y < g.height && !solid(g, x, y) && g.slope[y * g.width + x] === 0) y++
          top.push(y)
        }
        for (let i = 1; i < top.length; i++) {
          if (top[i] === top[i - 1]) continue
          const ramp = g.slope[top[i]! * g.width + i + 1] !== 0 || g.slope[top[i - 1]! * g.width + i] !== 0
          const wet = g.water[(top[i]! - 1) * g.width + i + 1] === 1 || g.water[(top[i - 1]! - 1) * g.width + i] === 1
          if (!ramp && !wet) steps++
        }
        cols += top.length
      }
      return (steps / cols) * 100
    }
    // Per 100 m, up or down, benchmark-sized maps. Before: 0.19 / 1.42 / 1.99 / 3.60 (rough 0 / 0.3 / 0.5 / 1).
    const [r0, r3, r5, r10] = [sheer(0), sheer(0.3), sheer(0.5), sheer(1)]
    expect(r0).toBeLessThan(0.1)
    expect(r3).toBeLessThan(1)
    expect(r5).toBeLessThan(1.5)
    expect(r10).toBeGreaterThan(r5)
  }, 120_000)

  it("pools have one level water line, at the lower rim, filled down to each column's floor", () => {
    for (const seed of SEEDS) for (const size of SIZES) {
      const { doc, data } = generateMap({ start: 'hills', seed, size })
      const g = sideGridOf(doc, data)
      const W = g.width
      const wet = (x: number, y: number) => g.water[y * W + x] === 1
      for (let x = 1; x < W - 1; x++) {
        if (!wet(x, 0) && ![...Array(g.height).keys()].some((y) => wet(x, y))) continue
        // The column's water: one unbroken run down to solid ground.
        let top = 0
        while (!wet(x, top)) top++
        let y = top
        while (wet(x, y)) y++
        expect(solid(g, x, y), `hills ${seed} ${size} pool floor at ${x}`).toBe(true)
        // Its neighbours in the same pool share the water line.
        if (wet(x + 1, top) || wet(x + 1, top + 1) || (top > 0 && wet(x + 1, top - 1))) expect(wet(x + 1, top) && !(top > 0 && wet(x + 1, top - 1)), `hills ${seed} ${size} level at ${x}`).toBe(true)
        // Never above the rim on either side.
        let left = x
        while (wet(left - 1, top)) left--
        let right = x
        while (wet(right + 1, top)) right++
        expect(solid(g, left - 1, top) && solid(g, right + 1, top), `hills ${seed} ${size} rim at ${x}`).toBe(true)
      }
    }
  }, 60_000)

  it("keeps solid things off the player's spawn", () => {
    each((start, seed, size) => {
      const { doc } = generateMap({ start, seed, size })
      const s = doc.places.find((p) => p.kind === 'player-start')!
      for (const p of doc.places) if (p !== s && p.kind !== 'item' && !p.w) expect(Math.abs(p.x - s.x) > 1 || Math.abs(p.y - s.y) > 2, `${start} ${seed} ${p.id}`).toBe(true)
    })
  }, 120_000)

  it('passes the engine placement check (trees, bushes and ground decor) on every start', () => {
    const atlas = builtinAtlas('classic', 'side')
    for (const start of SIDE) for (const seed of [1, 7]) {
      const { doc, data } = generateMap({ start, seed, look: 'classic' })
      expect(tilePlacementIssues(doc, data, new MapResolver(doc, { atlases: [atlas] })), `${start} ${seed}`).toEqual([])
    }
  }, 120_000)

  it('the same seed and knobs make the same level', () => {
    for (const start of SIDE) {
      const a = generateMap({ start, seed: 9, rough: 0.3 })
      const b = generateMap({ start, seed: 9, rough: 0.3 })
      expect(JSON.stringify(a.doc)).toBe(JSON.stringify(b.doc))
    }
  })

  it('the side-view exit is dressed with the exit door; top-down exits are not dressed', () => {
    const marks = [{ kind: 'exit' as const, at: [3, 0] as [number, number] }]
    expect(dressMarks(marks, { look: 'rich', view: 'side', seed: 1 }).map((p) => p.source)).toEqual(['2D kit/exit-door'])
    expect(dressMarks(marks, { look: 'rich', view: 'top', seed: 1 })).toEqual([])
  })
})
