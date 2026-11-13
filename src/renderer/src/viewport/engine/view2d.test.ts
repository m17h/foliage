import { describe, expect, it } from 'vitest'
import {
  clampCenter2D,
  dominantPixelsPerUnit,
  easeView2D,
  GRID2D_PX_FULL,
  GRID2D_PX_MIN,
  gridLevels2D,
  gridWorldSize,
  zoomAbout,
  zoomPercent,
  type View2D,
} from './view2d'

/** Screen offset (in pixels of scale s) of world point p in a view. */
const screenOf = (view: View2D, px: number, py: number): [number, number] => [(px - view.x) / view.s, (py - view.y) / view.s]

describe('zoom to cursor', () => {
  it('zoomAbout keeps the anchor at the same screen position', () => {
    const view = { x: 3, y: -2, s: 4 }
    const next = zoomAbout(view, 0.5, 10, 7, 0.01, 1000)
    expect(screenOf(next, 10, 7)[0]).toBeCloseTo(screenOf(view, 10, 7)[0], 12)
    expect(screenOf(next, 10, 7)[1]).toBeCloseTo(screenOf(view, 10, 7)[1], 12)
    expect(next.s).toBe(2)
  })

  it('respects zoom limits and still keeps the anchor fixed', () => {
    const view = { x: 0, y: 0, s: 1 }
    const next = zoomAbout(view, 1e-6, 5, 5, 0.25, 10)
    expect(next.s).toBe(0.25)
    expect(screenOf(next, 5, 5)[0]).toBeCloseTo(screenOf(view, 5, 5)[0], 9)
  })

  it('easing keeps the zoomed point fixed at every step', () => {
    const start = { x: 0, y: 0, s: 8 }
    const goal = zoomAbout(start, 0.25, -6, 2.5, 0.01, 1e5)
    const anchor0 = screenOf(start, -6, 2.5)
    let view = { ...start }
    for (let i = 0; i < 30; i++) {
      view = easeView2D(view, goal, 0.2)
      const p = screenOf(view, -6, 2.5)
      expect(p[0]).toBeCloseTo(anchor0[0], 9)
      expect(p[1]).toBeCloseTo(anchor0[1], 9)
    }
    expect(view.s).toBeCloseTo(goal.s, 2)
  })

  it('easing a pure pan moves linearly', () => {
    const next = easeView2D({ x: 0, y: 0, s: 2 }, { x: 10, y: -4, s: 2 }, 0.25)
    expect(next).toEqual({ x: 2.5, y: -1, s: 2 })
  })

  it('reaches the goal with k = 1', () => {
    const goal = { x: 4, y: 1, s: 0.5 }
    const next = easeView2D({ x: -3, y: 9, s: 3 }, goal, 1)
    expect(next.x).toBeCloseTo(goal.x, 12)
    expect(next.y).toBeCloseTo(goal.y, 12)
    expect(next.s).toBeCloseTo(goal.s, 12)
  })
})

describe('pan limits', () => {
  it('keeps the center within the content (with the origin) grown by three half views', () => {
    const content = { minX: 10, minY: 10, maxX: 20, maxY: 12 }
    expect(clampCenter2D(1000, -1000, content, 2, 1)).toEqual([26, -3])
    expect(clampCenter2D(15, 11, content, 2, 1)).toEqual([15, 11])
  })

  it('works without content', () => {
    expect(clampCenter2D(-50, 50, null, 4, 2)).toEqual([-12, 6])
  })
})

describe('adaptive 2D grid', () => {
  it('always shows lines between the minimum and about twice the full-strength spacing', () => {
    for (const worldPerPx of [1e-4, 0.003, 0.0625, 0.5, 7, 300]) {
      const levels = gridLevels2D(1, worldPerPx)
      expect(levels.length).toBeGreaterThan(0)
      for (const level of levels) {
        const px = level.spacing / worldPerPx
        expect(px).toBeGreaterThanOrEqual(GRID2D_PX_MIN * 0.999)
        expect(px).toBeLessThan(GRID2D_PX_FULL * 2 * 16 + 1)
      }
      // The densest visible level is never denser than PX_MIN.
      expect(levels[0]!.spacing / worldPerPx).toBeGreaterThanOrEqual(GRID2D_PX_MIN * 0.999)
    }
  })

  it('levels are the cell times powers of two, so cell lines are always among them', () => {
    const cell = 1
    const levels = gridLevels2D(cell, 1 / 40)
    for (const { spacing } of levels) expect(Math.log2(spacing / cell) % 1).toBeCloseTo(0, 12)
    expect(levels.some((l) => l.spacing === cell)).toBe(true)
  })

  it('stops subdividing at one image pixel', () => {
    const levels = gridLevels2D(1, 1 / 2000, 1 / 16)
    expect(levels.length).toBeGreaterThan(0)
    expect(Math.min(...levels.map((l) => l.spacing))).toBeGreaterThanOrEqual(1 / 16)
  })

  it('strength grows with spacing', () => {
    const levels = gridLevels2D(1, 1 / 30)
    for (let i = 1; i < levels.length; i++) expect(levels[i]!.strength).toBeGreaterThanOrEqual(levels[i - 1]!.strength)
  })
})

describe('grid size model', () => {
  it('converts pixels through the scene pixels per unit', () => {
    expect(gridWorldSize(16, 'px', 16)).toBe(1)
    expect(gridWorldSize(8, 'px', 32)).toBe(0.25)
    expect(gridWorldSize(0.5, 'm', 16)).toBe(0.5)
    expect(gridWorldSize(-3, 'px', 16)).toBe(1)
  })

  it('uses the pixels per unit most sprites use (ties: the finer art)', () => {
    expect(dominantPixelsPerUnit([16, 16, 100], 100)).toBe(16)
    expect(dominantPixelsPerUnit([16, 32], 100)).toBe(32)
    expect(dominantPixelsPerUnit([], 100)).toBe(100)
    expect(dominantPixelsPerUnit([0, -1, Number.NaN], 64)).toBe(64)
  })

  it('reports zoom as image pixels per screen pixel', () => {
    expect(zoomPercent(1 / 16, 16)).toBeCloseTo(100)
    expect(zoomPercent(1 / 64, 16)).toBeCloseTo(400)
  })
})
