import { describe, expect, it } from 'vitest'
import { numberTables } from './tables'

const tables = (text: string, file = 'behaviors/A.ts') => numberTables(text, file).map((t) => [t.name, t.line, t.rows.length])

describe('lists of positions in code', () => {
  it('finds them however they are written', () => {
    expect(tables(`const starts=[[0,14],[-3,8],[3,-6],[-17,7]]
const posts = [{ x: 1, z: 2 }, { x: 3, z: 4 }, { x: 5, z: 6 }, { x: 7, z: 8 }] as const
const crates = [{ at: [1, 0, 2], big: true }, { at: [2, 0, 3] }, { at: [4, 0, 5] }, { at: [6, 0, 9] }]
const flags = [new Vector3(1, 0, 2), new Vector3(2, 0, 2), new Vector3(3, 0, 2), new Vector3(4, 0, 2)]`)).toEqual([['starts', 1, 4], ['posts', 2, 4], ['crates', 3, 4], ['flags', 4, 4]])
  })

  it('leaves other lists and broken files alone', () => {
    expect(tables(`const a = [1, 2, 3, 4, 5]; const b = ['x', 'y', 'z', 'w']; const c = [[1, 2], [3, 4]]; const d = [[f(1), 2], [f(2), 2], [f(3), 2], [f(4), 2]]`)).toEqual([])
    expect(tables('const = = [[[')).toEqual([])
  })
})
