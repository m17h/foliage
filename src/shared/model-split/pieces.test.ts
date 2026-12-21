import { describe, expect, it } from 'vitest'
import { loosePieces } from './pieces'

/** Boxes with their own corners per face, as model tools export them. */
function boxes(list: [center: [number, number, number], size: [number, number, number]][]) {
  const positions: number[] = []
  const indices: number[] = []
  for (const [c, s] of list) {
    for (let axis = 0; axis < 3; axis++) {
      for (const side of [-1, 1]) {
        const base = positions.length / 3
        for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
          const p = [0, 0, 0]
          p[axis] = side
          p[(axis + 1) % 3] = u
          p[(axis + 2) % 3] = v
          positions.push(...p.map((d, k) => c[k]! + (d * s[k]!) / 2))
        }
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
      }
    }
  }
  return { positions, indices }
}
const find = (list: Parameters<typeof boxes>[0]) => {
  const { positions, indices } = boxes(list)
  return loosePieces(positions, indices)
}

describe('loosePieces', () => {
  it('keeps the ground, joins what touches and separates what stands apart', () => {
    const pieces = find([
      [[0, -0.25, 0], [40, 0.5, 40]],
      [[5, 0.02, 5], [2, 0.04, 2]], // a tile on the ground
      [[-8, 1, 0], [2, 2, 2]],
      [[-8, 2.1, 0], [1.8, 0.2, 1.8]], // a lid on the crate
      [[8, 1, 0], [2, 2, 2]],
      [[8, 2.1, 0], [1.8, 0.2, 1.8]],
      [[0, 3, 12], [1, 6, 1]],
    ])
    expect(pieces.map((p) => [p.ground, p.triangles.length])).toEqual([[true, 24], [false, 24], [false, 24], [false, 12]])
    expect(pieces[1]!.alike).toBe(pieces[2]!.alike)
    expect(pieces[3]!.alike).not.toBe(pieces[1]!.alike)
  })

  it('finds a yard inside a wider world', () => {
    const far: Parameters<typeof boxes>[0] = [[-100, 100], [100, 100], [100, -100], [-100, -100]].map(([x, z]) => [[x!, 10, z!], [30, 20, 30]])
    const crates: Parameters<typeof boxes>[0] = [[-10, 0], [10, 0], [0, 10], [0, -10], [8, 8]].map(([x, z]) => [[x!, 1, z!], [2, 2, 2]])
    const pieces = find([[[0, -0.25, 0], [40, 0.5, 40]], ...crates, ...far])
    expect(pieces).toHaveLength(10)
    expect(pieces.filter((p) => p.ground)).toHaveLength(1)
  })

  it('leaves one connected thing whole: a table keeps its legs', () => {
    const legs: Parameters<typeof boxes>[0] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => [[x!, 0.5, z!], [0.1, 1, 0.1]])
    const pieces = find([[[0, 1.05, 0], [2.4, 0.1, 2.4]], ...legs])
    expect(pieces.map((p) => [p.ground, p.triangles.length])).toEqual([[false, 60]])
  })

  it('puts the smallest beyond the limit with their neighbours, losing no triangle', () => {
    const many: Parameters<typeof boxes>[0] = Array.from({ length: 30 }, (_, i) => [[(i % 6) * 4, 0.5, Math.floor(i / 6) * 4], [1, 1 + i / 30, 1]])
    const { positions, indices } = boxes(many)
    const pieces = loosePieces(positions, indices, { limit: 10 })
    expect(pieces).toHaveLength(10)
    expect(pieces.reduce((n, p) => n + p.triangles.length, 0)).toBe(indices.length / 3)
  })

  it('answers nothing for nothing', () => {
    expect(loosePieces([], [])).toEqual([])
  })
})
