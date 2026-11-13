import { describe, expect, it } from 'vitest'
import { gridDelta, SnapIndex, tidy, type Box2 } from './snap2d'

const box = (minX: number, minY: number, maxX: number, maxY: number): Box2 => ({ minX, minY, maxX, maxY })
const options = { grid: 0, objects: true, threshold: 0.1 }

describe('grid snapping', () => {
  it('puts the closest edge on a grid line', () => {
    expect(gridDelta([0.3, 1.3], 1)).toBeCloseTo(-0.3)
    expect(gridDelta([0.45, 1.95], 1)).toBeCloseTo(0.05)
  })

  it('snaps sized objects by their edges, whatever the pivot', () => {
    const index = new SnapIndex([])
    // A 1x1 tile with a centered pivot: edges land on grid lines, not the pivot.
    const result = index.snap(box(-0.5, -0.5, 0.5, 0.5), { x: 0, y: 0 }, 2.3, 0.9, { grid: 1, objects: false, threshold: 0 })
    expect(result.dx).toBeCloseTo(2.5)
    expect(result.dy).toBeCloseTo(0.5)
    expect(result.snappedX).toBe('grid')
  })

  it('snaps point-like objects by their position', () => {
    const index = new SnapIndex([])
    const result = index.snap(box(1, 1, 1, 1), { x: 1, y: 1 }, 0.3, -0.6, { grid: 0.5, objects: false, threshold: 0 })
    expect(1 + result.dx).toBeCloseTo(1.5)
    expect(1 + result.dy).toBeCloseTo(0.5)
  })

  it('pixel grids keep sprites pixel exact', () => {
    const index = new SnapIndex([])
    const px = 1 / 16
    const result = index.snap(box(0, 0, 1, 1), { x: 0.5, y: 0 }, 0.37, 0.011, { grid: px, objects: false, threshold: 0 })
    expect((result.dx / px) % 1).toBeCloseTo(0, 9)
    expect(Math.abs(result.dy)).toBeLessThan(1e-12)
  })

  it('tidy removes floating point noise near multiples', () => {
    expect(tidy(2.0000000001, 0.5)).toBe(2)
    expect(tidy(0.33, 0.1)).toBe(0.33)
  })
})

describe('object snapping and guides', () => {
  const tree = box(-4, 0, -2, 3)
  const ground = box(-8, -1, 8, 0)

  it('snaps an edge to another edge within the threshold', () => {
    const index = new SnapIndex([tree])
    // Moving box 1 wide; left edge lands 0.06 right of the tree's right edge.
    const result = index.snap(box(0, 5, 1, 6), { x: 0.5, y: 5 }, -1.94, 0, options)
    expect(result.dx).toBeCloseTo(-2)
    expect(result.snappedX).toBe('object')
  })

  it('snaps centers to centers, not to edges', () => {
    const index = new SnapIndex([tree])
    // Center at -2.95 is near the tree center (-3), its edges are far from -4 / -2.
    const center = index.snap(box(-0.6, 5, 0.6, 6), { x: 0, y: 5 }, -2.95, 0, options)
    expect(center.dx).toBeCloseTo(-3)
    // Center near the tree's right edge does not snap to that edge.
    const none = index.snap(box(-0.3, 5, 0.3, 6), { x: 0, y: 5 }, -1.95, 0, options)
    expect(none.snappedX).toBe(null)
    expect(none.dx).toBeCloseTo(-1.95)
  })

  it('ignores objects beyond the threshold and falls back to the grid', () => {
    const index = new SnapIndex([tree])
    const result = index.snap(box(0, 5, 1, 6), { x: 0.5, y: 5 }, 1.3, 0.2, { grid: 1, objects: true, threshold: 0.1 })
    expect(result.snappedX).toBe('grid')
    expect(result.dx).toBeCloseTo(1)
  })

  it('draws a guide to the nearest aligned object only', () => {
    const far = box(-4, 20, -2, 21)
    const index = new SnapIndex([tree, far, ground])
    const result = index.snap(box(0, 1, 2, 2), { x: 1, y: 1 }, -4.03, 0.02, options)
    expect(result.dx).toBeCloseTo(-4)
    const vertical = result.guides.filter((g) => g.axis === 'x')
    // Left edge -4, center -3 and right edge -2 align with the tree, the nearest object (not the far box).
    expect(vertical.map((g) => g.value).sort((a, b) => a - b)).toEqual([-4, -3, -2])
    for (const g of vertical) {
      expect(g.from).toBeGreaterThanOrEqual(0)
      expect(g.to).toBeLessThanOrEqual(3)
    }
  })

  it('stays fast with thousands of targets', () => {
    const targets: Box2[] = []
    for (let i = 0; i < 5000; i++) targets.push(box(i % 100, Math.floor(i / 100), (i % 100) + 1, Math.floor(i / 100) + 1))
    const index = new SnapIndex(targets)
    const start = performance.now()
    for (let i = 0; i < 1000; i++) index.snap(box(0.2, 0.2, 1.2, 1.2), { x: 0.7, y: 0.2 }, i * 0.013, i * 0.007, options)
    expect(performance.now() - start).toBeLessThan(200)
  })
})
