import { describe, expect, it } from 'vitest'
import { snapFlatDrag } from './flat-snap'

// A 2 × 1 platform from (0, 0) to (2, 1); its pivot at its middle. Grid 1 m, 16 art pixels per meter.
const box = { minX: 0, minY: 0, maxX: 2, maxY: 1 }
const pivot = { x: 1, y: 0.5 }
const options = { cell: 1, pixel: 1 / 16, threshold: 0.15 }

describe('2D drags on the paused game', () => {
  it('stay under the pointer between grid lines, on whole art pixels', () => {
    const r = snapFlatDrag(box, pivot, 0.43, 0.27, options)
    // 0.43 m right: the pivot (1.43) lands on the nearest pixel (1.4375); no grid line near.
    expect(r.dx).toBeCloseTo(0.4375, 6)
    expect(r.dy).toBeCloseTo(0.25, 6)
    expect(r.guides).toEqual([])
  })

  it('snap an edge onto a grid line when it comes close, with a guide there', () => {
    const r = snapFlatDrag(box, pivot, 0.9, 0.02, options)
    // The left edge at 0.9 is 0.1 from the line at 1: snapped; the bottom at 0.02 snaps to 0.
    expect(r.dx).toBeCloseTo(1, 6)
    expect(r.dy).toBeCloseTo(0, 6)
    expect(r.guides.map((g) => [g.axis, g.value])).toEqual([
      ['x', 1],
      ['y', 0],
    ])
    // The guide spans the moved box, a little past it.
    const x = r.guides[0]!
    expect(x.from).toBeLessThan(0)
    expect(x.to).toBeGreaterThan(1)
  })

  it('one axis only when constrained', () => {
    const r = snapFlatDrag(box, pivot, 0.43, 0.6, { ...options, constraint: 'x' })
    expect(r.dy).toBe(0)
    expect(r.dx).toBeCloseTo(0.4375, 6)
  })

  it('without pixel art and far from lines: exactly where the pointer took it', () => {
    const r = snapFlatDrag(box, pivot, 0.43, 0.37, { cell: 1, pixel: 0, threshold: 0.1 })
    expect(r).toEqual({ dx: 0.43, dy: 0.37, guides: [] })
  })
})
