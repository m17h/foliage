import { describe, expect, it } from 'vitest'
import { areaPoints, avoided, defaultSpacing, sheetFootprint, solidCollider } from './place2d'

describe('2D placing rules', () => {
  it('scatters inside a rectangle, apart from each other and away from avoided places', () => {
    const path: [number, number, number, number] = [-1, -10, 1, 10]
    const pts = areaPoints({ rect: [-10, -10, 10, 10] }, 30, 2, { avoid: [path, { at: [5, 5], radius: 2 }], clearance: 0.5, seed: 7 })
    expect(pts.length).toBeGreaterThan(15)
    for (const [x, y] of pts) {
      expect(x).toBeGreaterThanOrEqual(-10)
      expect(x).toBeLessThanOrEqual(10)
      expect(Math.abs(x)).toBeGreaterThan(1.5)
      expect((x - 5) ** 2 + (y - 5) ** 2).toBeGreaterThanOrEqual(2.5 ** 2)
    }
    for (const [i, a] of pts.entries()) for (const b of pts.slice(i + 1)) expect((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2).toBeGreaterThanOrEqual(4)
    expect(areaPoints({ rect: [-10, -10, 10, 10] }, 30, 2, { avoid: [path], seed: 7 })).toEqual(areaPoints({ rect: [-10, -10, 10, 10] }, 30, 2, { avoid: [path], seed: 7 }))
  })

  it('scatters in a disc and keeps away from things already there', () => {
    const pts = areaPoints({ center: [0, 0], radius: 5 }, 10, 1, { existing: [[0, 0]], seed: 3 })
    for (const [x, y] of pts) {
      expect(x * x + y * y).toBeLessThanOrEqual(25.0001)
      expect(x * x + y * y).toBeGreaterThanOrEqual(1)
    }
    expect(avoided(0, 0, [[1, 1, -1, -1]])).toBe(true)
    expect(avoided(3, 0, [{ at: [0, 0], radius: 2 }], 0.5)).toBe(false)
  })

  it('measures a sheet and gives a solid prop the right collider for the view', () => {
    const fp = sheetFootprint({ pixelsPerUnit: 16, pivot: [0.5, 0.15], frames: { type: 'grid', frameWidth: 32, frameHeight: 48 } }, { width: 64, height: 48 })
    expect(fp).toEqual({ width: 2, height: 3, pivot: [0.5, 0.15] })
    const top = solidCollider(fp, 'topdown')
    expect(top.size[0]).toBeCloseTo(1.4)
    expect(top.size[1]).toBeLessThan(1)
    expect(top.offset[0]).toBeCloseTo(0)
    expect(top.offset[1]).toBeCloseTo(top.size[1] / 2) // a strip at the feet
    const side = solidCollider(fp, 'side')
    expect(side.size.slice(0, 2)).toEqual([2, 3])
    expect(side.offset[1]).toBeCloseTo(-0.45 + 1.5)
    expect(defaultSpacing(fp)).toBeCloseTo(2.2)
  })
})
