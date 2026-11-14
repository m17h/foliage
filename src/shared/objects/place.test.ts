import { describe, expect, it } from 'vitest'
import { parseObject, serializeObject } from './format'
import { KIT_ITEMS, kitDoc, kitProjectPath } from './kit'
import { LinkContext } from './link'
import { alignOffsets, distributeOffsets, random, randomSize, randomTurn, repeatOffsets, scatterPoints, snapBoxToBoxes } from './place'

describe('placing math', () => {
  it('repeats in a line, a grid and a circle', () => {
    expect(repeatOffsets({ kind: 'line', count: 3, spacing: 2 }).map((o) => o.offset.map((v) => Math.round(v * 1000) / 1000 + 0))).toEqual([[2, 0, 0], [4, 0, 0], [6, 0, 0]])
    const grid = repeatOffsets({ kind: 'grid', count: 8, spacing: 1 })
    expect(grid).toHaveLength(8)
    expect(new Set(grid.map((g) => g.offset.join())).size).toBe(8)
    const ring = repeatOffsets({ kind: 'circle', count: 5, spacing: 2 })
    expect(ring).toHaveLength(5)
    // Neighbors on the ring are `spacing` apart (the first from the original at the origin).
    expect(Math.hypot(ring[0]!.offset[0], ring[0]!.offset[2])).toBeCloseTo(2, 5)
  })

  it('scatters points apart from each other and from what is there', () => {
    const rng = random(3)
    const existing: [number, number][] = [[0, 0]]
    const points = scatterPoints([0, 0], 10, 2, 40, existing, rng)
    expect(points.length).toBeGreaterThan(10)
    const all = [...existing, ...points]
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(Math.hypot(all[i]![0] - all[j]![0], all[i]![1] - all[j]![1])).toBeGreaterThanOrEqual(2)
    for (const [x, z] of points) expect(Math.hypot(x, z)).toBeLessThanOrEqual(10)
  })

  it('aligns, distributes and snaps sides together', () => {
    const boxes = [
      { min: [0, 0, 0], max: [1, 1, 1] },
      { min: [3, 2, 0], max: [5, 3, 1] },
      { min: [9, 1, 0], max: [10, 2, 1] },
    ] as const
    expect(alignOffsets(boxes as never, 1, 'min')).toEqual([0, -2, -1])
    const d = distributeOffsets(boxes as never, 0)
    // Gaps become equal: total free space (10 - 4 = 6) split in two.
    expect(d[1]).toBeCloseTo(1, 5)
    const wall = { min: [0, 0, 0], max: [2, 2.5, 0.2] } as never
    const moving = { min: [2.08, 0, 0.02], max: [4.08, 2.5, 0.22] } as never
    const snap = snapBoxToBoxes(moving, [wall], 0.2, [0, 2])
    expect(snap.offset[0]).toBeCloseTo(-0.08, 6)
    expect(snap.offset[2]).toBeCloseTo(-0.02, 6)
    expect(snapBoxToBoxes(moving, [wall], 0.01, [0]).target[0]).toBe(-1)
  })

  it('random turns and sizes stay in range', () => {
    const rng = random(9)
    for (let i = 0; i < 100; i++) {
      expect(Math.abs(randomTurn(90, rng))).toBeLessThanOrEqual(45)
      const s = randomSize(0.8, 1.2, rng)
      expect(s).toBeGreaterThanOrEqual(0.8)
      expect(s).toBeLessThanOrEqual(1.2)
    }
  })
})

describe('the starter kit', () => {
  it('has valid objects that expand from their project copy', () => {
    expect(KIT_ITEMS.length).toBe(11)
    for (const item of KIT_ITEMS) {
      const doc = kitDoc(item.path)!
      const parsed = parseObject(serializeObject(doc))
      expect(parsed.ok, item.name).toBe(true)
      const ctx = new LinkContext({ resolve: (link) => (link.file === kitProjectPath(item.path) ? { path: link.file, doc } : null) })
      const { entities, problems } = ctx.expand([{ id: 'k', name: item.name, parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { copyOf: { file: kitProjectPath(item.path) } } } as never])
      expect(problems).toEqual([])
      expect(entities.length).toBe(doc.entities.length)
    }
  })
})

