import { describe, expect, it } from 'vitest'
import { isEmptyPlan, restoreRows, restoreSummary } from './restore'

const plan = (revert: string[], remove: string[], recreate: string[]) => ({ revert, remove, recreate, laterEdits: [], unavailable: [] })

describe('what "Undo Claude’s changes" will do, in plain words', () => {
  it('counts each kind of change', () => {
    expect(restoreSummary(plan(['a', 'b', 'c'], ['n'], ['d']), 'undo')).toBe('3 files will go back to how they were, 1 new file will be removed and 1 deleted file will come back.')
    expect(restoreSummary(plan(['a'], [], []), 'undo')).toBe('1 file will go back to how it was.')
    expect(restoreSummary(plan([], ['x', 'y'], []), 'undo')).toBe('2 new files will be removed.')
  })

  it('says it the other way round when bringing changes back', () => {
    expect(restoreSummary(plan(['a'], ['n'], ['d']), 'redo')).toBe('1 file will get Claude’s changes again, 1 file Claude made will come back and 1 file Claude deleted will be removed again.')
  })

  it('lists files in path order with what happens to each', () => {
    expect(restoreRows(plan(['b.json'], ['c.ts'], ['a.md']), 'undo')).toEqual([
      { path: 'a.md', change: 'comes back' },
      { path: 'b.json', change: 'goes back' },
      { path: 'c.ts', change: 'removed' },
    ])
    expect(isEmptyPlan(plan([], [], []))).toBe(true)
    expect(restoreSummary(plan([], [], []), 'undo')).toBe('')
  })
})
