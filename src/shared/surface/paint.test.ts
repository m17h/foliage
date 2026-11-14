import { describe, expect, it } from 'vitest'
import { boxAtlasUv, buildPositionMap, copyRect, emptyMask, MAX_PAINT_OVERLAP, paintDab, stepMask, type MaskPatch } from './paint'

/** A unit box as triangles (positions only), like the Shape. */
function box(): { positions: number[]; index: number[] } {
  const positions: number[] = []
  const index: number[] = []
  const faces: [number[], number[], number[]][] = [
    [[1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[-1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [-1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [1, 0, 0], [0, 1, 0]],
  ]
  for (const [n, u, v] of faces) {
    const base = positions.length / 3
    for (const [a, b] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const) {
      positions.push(n[0]! * 0.5 + u[0]! * a + v[0]! * b, n[1]! * 0.5 + u[1]! * a + v[1]! * b, n[2]! * 0.5 + u[2]! * a + v[2]! * b)
    }
    // Wind so the face normal points out.
    const c = (i: number) => [positions[(base + i) * 3]!, positions[(base + i) * 3 + 1]!, positions[(base + i) * 3 + 2]!]
    const [p0, p1, p2] = [c(0), c(1), c(2)]
    const cross = [(p1[1]! - p0[1]!) * (p2[2]! - p0[2]!) - (p1[2]! - p0[2]!) * (p2[1]! - p0[1]!), (p1[2]! - p0[2]!) * (p2[0]! - p0[0]!) - (p1[0]! - p0[0]!) * (p2[2]! - p0[2]!), (p1[0]! - p0[0]!) * (p2[1]! - p0[1]!) - (p1[1]! - p0[1]!) * (p2[0]! - p0[0]!)]
    const out = cross[0]! * n[0]! + cross[1]! * n[1]! + cross[2]! * n[2]! > 0
    index.push(...(out ? [base, base + 1, base + 2, base, base + 2, base + 3] : [base, base + 2, base + 1, base, base + 3, base + 2]))
  }
  return { positions, index }
}

describe('paint masks', () => {
  it('puts each side of a box in its own tile', () => {
    const top = boxAtlasUv([0, 0.5, 0], [0, 1, 0])
    const side = boxAtlasUv([0.5, 0, 0], [1, 0, 0])
    expect(top[0]).toBeGreaterThan(2 / 3)
    expect(top[1]).toBeLessThan(0.5)
    expect(side[0]).toBeLessThan(1 / 3)
  })

  it('maps every side of a box once, with no overlap', () => {
    const { positions, index } = box()
    const map = buildPositionMap(64, positions, index, 'box')
    expect(map.overlap).toBe(0)
    const covered = map.covered.reduce((a, b) => a + b, 0)
    expect(covered / (64 * 64)).toBeGreaterThan(0.85)
  })

  it('finds overlapping UVs', () => {
    // Two triangles on the same UVs.
    const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1]
    const uvs = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
    const map = buildPositionMap(32, positions, null, 'uv', uvs)
    expect(map.overlap).toBeGreaterThan(MAX_PAINT_OVERLAP)
  })

  it('paints by distance on the object, across the edge between two sides', () => {
    const { positions, index } = box()
    const map = buildPositionMap(96, positions, index, 'box')
    const mask = emptyMask(96)
    // At the top front edge of a 2 m box.
    const rect = paintDab(mask, map, 1, { center: [0, 0.5, 0.5], radius: 0.3, strength: 1, softness: 0.2, erase: false }, [2, 2, 2])
    expect(rect).not.toBeNull()
    const at = (p: [number, number, number], n: [number, number, number]) => {
      const [u, v] = boxAtlasUv(p, n)
      return mask[(Math.floor(v * 96) * 96 + Math.floor(u * 96)) * 4 + 1]!
    }
    expect(at([0, 0.5, 0.45], [0, 1, 0])).toBeGreaterThan(200)
    expect(at([0, 0.45, 0.5], [0, 0, 1])).toBeGreaterThan(200)
    expect(at([0, 0.5, -0.4], [0, 1, 0])).toBe(0)
    // Other channels untouched.
    expect(mask.filter((_, i) => i % 4 === 0).every((v) => v === 0)).toBe(true)
  })

  it('erases, and steps back and forth between strokes', () => {
    const { positions, index } = box()
    const size = 48
    const map = buildPositionMap(size, positions, index, 'box')
    const mask = emptyMask(size)
    const patches = new Map<number, MaskPatch>()
    const stroke = (rev: number, erase: boolean) => {
      const before = mask.slice()
      const rect = paintDab(mask, map, 0, { center: [0, 0.5, 0], radius: 0.4, strength: 1, softness: 0, erase }, [1, 1, 1])!
      patches.set(rev, { rect, before: copyRect(before, size, rect), after: copyRect(mask, size, rect) })
    }
    stroke(0, false)
    const painted = mask.slice()
    stroke(1, true)
    expect(mask.reduce((a, b) => a + b, 0)).toBe(0)
    expect(stepMask(mask, size, patches, 2, 1)).toBe(true)
    expect(mask).toEqual(painted)
    expect(stepMask(mask, size, patches, 1, 0)).toBe(true)
    expect(mask.reduce((a, b) => a + b, 0)).toBe(0)
    expect(stepMask(mask, size, patches, 0, 2)).toBe(true)
    expect(mask.reduce((a, b) => a + b, 0)).toBe(0)
    expect(stepMask(mask, size, patches, 2, 5)).toBe(false)
  })
})
