import { describe, expect, it } from 'vitest'
import { appendConsole, buildEntries, countLevels, formatBuildMessage, formatLocation, removeConsole, type ConsoleInput, type ConsoleState } from './console'

const empty: ConsoleState = { console: [], errorCount: 0, warningCount: 0 }
const ids = () => {
  let id = 1
  return () => id++
}
const entry = (text: string, level: ConsoleInput['level'] = 'log', extra: Partial<ConsoleInput> = {}): ConsoleInput => ({ time: 1, level, source: 'game', text, ...extra })

describe('console reducer', () => {
  it('coalesces identical consecutive entries into a count', () => {
    const next = ids()
    let state = appendConsole(empty, [entry('tick'), entry('tick'), entry('tick', 'log', { time: 9 })], next)
    state = appendConsole(state, [entry('tick', 'log', { count: 5 })], next)
    expect(state.console).toHaveLength(1)
    expect(state.console[0]).toMatchObject({ id: 1, text: 'tick', count: 8, time: 1 })
    state = appendConsole(state, [entry('tock'), entry('tick')], next)
    expect(state.console.map((e) => [e.text, e.count])).toEqual([['tick', 8], ['tock', 1], ['tick', 1]])
  })

  it('keeps entries that differ in level, location or origin apart', () => {
    const state = appendConsole(empty, [
      entry('x'),
      entry('x', 'warn'),
      entry('x', 'warn', { location: { file: 'a.ts', line: 1 } }),
      entry('x', 'warn', { location: { file: 'a.ts', line: 2 } }),
      entry('x', 'warn', { location: { file: 'a.ts', line: 2 }, origin: { behavior: 'B' } }),
    ], ids())
    expect(state.console).toHaveLength(5)
    expect(state.warningCount).toBe(4)
  })

  it('caps the list and keeps the counts right while dropping old entries', () => {
    const inputs = Array.from({ length: 30 }, (_, i) => entry(`e${i}`, i % 3 === 0 ? 'error' : i % 3 === 1 ? 'warn' : 'log'))
    const state = appendConsole(empty, inputs, ids(), 10)
    expect(state.console).toHaveLength(10)
    expect(state.console[0]!.text).toBe('e20')
    expect({ errorCount: state.errorCount, warningCount: state.warningCount }).toEqual(countLevels(state.console))
  })

  it('returns the same state for no input and removes matching entries', () => {
    expect(appendConsole(empty, [], ids())).toBe(empty)
    const state = appendConsole(empty, [...buildEntries([{ text: 'bad', file: 'a.ts', line: 2, column: 3 }], [{ text: 'meh' }], 5), entry('game', 'error')], ids())
    expect(state.errorCount).toBe(2)
    expect(state.warningCount).toBe(1)
    expect(state.console[0]).toMatchObject({ source: 'build', level: 'error', location: { file: 'a.ts', line: 2, column: 3 } })
    expect(state.console[1]).not.toHaveProperty('location')
    const cleared = removeConsole(state, (e) => e.source === 'build')
    expect(cleared.console.map((e) => e.text)).toEqual(['game'])
    expect(cleared.errorCount).toBe(1)
    expect(cleared.warningCount).toBe(0)
    expect(removeConsole(cleared, () => false)).toBe(cleared)
  })

  it('formats locations and build messages', () => {
    expect(formatLocation({ file: 'behaviors/A.ts', line: 12, column: 5 })).toBe('behaviors/A.ts:12:5')
    expect(formatLocation({ file: 'behaviors/A.ts' })).toBe('behaviors/A.ts')
    expect(formatLocation(undefined)).toBeUndefined()
    expect(formatBuildMessage({ text: 'Expected ";"', file: 'a.ts', line: 3, column: 1 })).toBe('a.ts:3:1: Expected ";"')
    expect(formatBuildMessage({ text: 'No output' })).toBe('No output')
  })
})
