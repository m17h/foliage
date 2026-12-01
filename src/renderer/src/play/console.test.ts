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

describe('type check entries (possible mistakes, the game still runs)', () => {
  it('lists errors as warnings with their place, and counts the rest', async () => {
    const { typeEntries, isTypeEntry } = await import('./console')
    const list = typeEntries([{ text: "Property 'plya' does not exist", file: 'behaviors/a.ts', line: 4, column: 9 }], 3, 5)
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ level: 'warn', source: 'build', check: 'types', location: { file: 'behaviors/a.ts', line: 4, column: 9 } })
    expect(list[1]).toMatchObject({ level: 'info', check: 'types', text: expect.stringContaining('2 more possible mistakes') })
    expect(list[1]!.location).toBeUndefined()
    expect(list.every((e) => isTypeEntry(e))).toBe(true)
    expect(isTypeEntry({ source: 'build' })).toBe(false)
  })

  it('replaces the previous check, keeps the state when nothing changed, and leaves other entries alone', async () => {
    const { replaceTypeEntries, typeEntries } = await import('./console')
    const next = ids()
    let state = appendConsole(empty, [entry('hello'), entry('broken', 'error', { source: 'build' })], next)
    state = replaceTypeEntries(state, typeEntries([{ text: 'a', file: 'x.ts', line: 1 }], 1, 2), next)
    expect(state.console.map((e) => e.text)).toEqual(['hello', 'broken', 'a'])
    expect(state.warningCount).toBe(1)
    const same = replaceTypeEntries(state, typeEntries([{ text: 'a', file: 'x.ts', line: 1 }], 1, 9), next)
    expect(same).toBe(state)
    state = replaceTypeEntries(state, typeEntries([{ text: 'b', file: 'x.ts', line: 2 }], 1, 3), next)
    expect(state.console.map((e) => e.text)).toEqual(['hello', 'broken', 'b'])
    state = replaceTypeEntries(state, [], next)
    expect(state.console.map((e) => e.text)).toEqual(['hello', 'broken'])
    expect(state.warningCount).toBe(0)
  })

  it('a type entry never merges with a build error of the same text', () => {
    const next = ids()
    const state = appendConsole(empty, [entry('x', 'warn', { source: 'build' }), entry('x', 'warn', { source: 'build', check: 'types' })], next)
    expect(state.console).toHaveLength(2)
  })
})
