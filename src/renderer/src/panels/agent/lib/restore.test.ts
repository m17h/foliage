import { describe, expect, it } from 'vitest'
import { conflictReason, isEmptyPlan, restoreRows, restoreSummary, WHOLE_FILES_NOTE, withChosen } from './restore'

const plan = (revert: string[], remove: string[], recreate: string[]) => ({ revert, remove, recreate, laterEdits: [], unavailable: [], conflicts: [], kept: [], seen: {} })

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

describe('files both Claude and someone else changed', () => {
  const withConflicts = {
    ...plan(['a.ts'], [], []),
    conflicts: [
      { path: 'scenes/main.scene.json', reason: 'both' as const, change: 'revert' as const, later: false },
      { path: 'art/new.png', reason: 'unknown' as const, change: 'remove' as const, later: true },
    ],
  }
  it('restores them only when chosen', () => {
    expect(restoreSummary(withChosen(withConflicts, new Set()), 'undo')).toBe('1 file will go back to how it was.')
    const chosen = withChosen(withConflicts, new Set(['scenes/main.scene.json', 'art/new.png']))
    expect(restoreSummary(chosen, 'undo')).toBe('2 files will go back to how they were and 1 new file will be removed.')
    expect(chosen.laterEdits).toEqual(['art/new.png'])
  })
  it('says why each is offered, and that whole files go back', () => {
    expect(conflictReason('both', 'undo')).toContain('You changed it too')
    expect(conflictReason('unknown', 'undo')).toContain('Unknown origin')
    expect(WHOLE_FILES_NOTE).toContain('Whole files')
  })
})
