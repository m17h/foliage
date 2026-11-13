import { describe, expect, it } from 'vitest'
import { beginGesture, cancelGesture, commit, createHistory, endGesture, isDirty, markSaved, redo, redoLabel, undo, undoLabel, updateGesture } from './history'

describe('editor history', () => {
  it('undoes and redoes discrete edits', () => {
    let h = createHistory(1)
    h = commit(h, 2, 'two')
    h = commit(h, 3, 'three')
    expect(undoLabel(h)).toBe('three')
    h = undo(h)
    expect(h.present).toBe(2)
    expect(redoLabel(h)).toBe('three')
    h = redo(h)
    expect(h.present).toBe(3)
    h = undo(undo(h))
    expect(h.present).toBe(1)
    expect(undo(h)).toBe(h)
  })

  it('drops the redo stack on a new edit and skips no-op edits', () => {
    let h = commit(commit(createHistory(1), 2, 'a'), 3, 'b')
    h = commit(undo(h), 9, 'c')
    expect(h.future).toEqual([])
    expect(commit(h, 9, 'same')).toBe(h)
  })

  it('records a gesture as one step, or none when it ends where it began', () => {
    let h = beginGesture(createHistory(0))
    h = updateGesture(h, 1)
    h = updateGesture(h, 2)
    h = endGesture(h, 'drag')
    expect(h.past).toHaveLength(1)
    expect(undo(h).present).toBe(0)
    let back = beginGesture(h)
    back = endGesture(updateGesture(updateGesture(back, 5), 2), 'noop')
    expect(back.past).toHaveLength(1)
  })

  it('cancels gestures and undo during a gesture reverts it', () => {
    const h = updateGesture(beginGesture(createHistory('a')), 'b')
    expect(cancelGesture(h).present).toBe('a')
    expect(undo(h).present).toBe('a')
  })

  it('tracks unsaved changes against the saved version', () => {
    let h = createHistory({ v: 1 })
    expect(isDirty(h)).toBe(false)
    h = commit(h, { v: 2 }, 'edit')
    expect(isDirty(h)).toBe(true)
    h = markSaved(h)
    expect(isDirty(h)).toBe(false)
    expect(isDirty(undo(h))).toBe(true)
    const equal = (a: { v: number }, b: { v: number }) => a.v === b.v
    expect(isDirty(commit(h, { v: 2 }, 'same', equal), equal)).toBe(false)
  })
})
