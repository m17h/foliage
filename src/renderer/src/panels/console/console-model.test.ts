import { describe, expect, it } from 'vitest'
import type { ConsoleEntry } from '@shared/play'
import {
  bucketCounts,
  countUnreadErrors,
  describeEntry,
  entryToText,
  filterEntries,
  fixRequest,
  formatLocation,
} from './console-model'
import type { LevelBucket } from './console-model'

let nextId = 1
function entry(partial: Partial<ConsoleEntry>): ConsoleEntry {
  return { id: nextId++, time: new Date(2026, 10, 13, 9, 5, 7).getTime(), level: 'log', source: 'game', text: '', count: 1, ...partial }
}

const all = new Set<LevelBucket>(['error', 'warning', 'message'])

const log = entry({ text: 'Player spawned', origin: { behavior: 'PlayerController', entityName: 'Player', entityId: 'player' } })
const info = entry({ level: 'info', text: 'Level loaded' })
const warn = entry({ level: 'warn', text: 'Low frame rate', count: 4 })
const runtime = entry({
  level: 'error',
  text: "TypeError: Cannot read properties of undefined (reading 'x')",
  stack: 'at update (behaviors/enemy.ts:12:5)',
  location: { file: 'behaviors/enemy.ts', line: 12, column: 5 },
  origin: { behavior: 'EnemyChase', hook: 'update', entityId: 'enemy-1', entityName: 'Enemy' },
  count: 3,
})
const build = entry({
  level: 'error',
  source: 'build',
  text: 'Expected ";" but found "speed"',
  location: { file: 'behaviors/player.ts', line: 8, column: 14 },
})
const entries = [log, info, warn, runtime, build]

describe('filtering', () => {
  it('returns the same array when nothing is filtered', () => {
    expect(filterEntries(entries, { levels: all, query: '' })).toBe(entries)
  })

  it('filters by level bucket', () => {
    expect(filterEntries(entries, { levels: new Set(['error']), query: '' })).toEqual([runtime, build])
    expect(filterEntries(entries, { levels: new Set(['message']), query: '' })).toEqual([log, info])
    expect(filterEntries(entries, { levels: new Set(), query: '' })).toEqual([])
  })

  it('searches text, file, behavior and entity names case-insensitively', () => {
    expect(filterEntries(entries, { levels: all, query: 'frame' })).toEqual([warn])
    expect(filterEntries(entries, { levels: all, query: 'ENEMY' })).toEqual([runtime])
    expect(filterEntries(entries, { levels: all, query: 'player' })).toEqual([log, build])
    expect(filterEntries(entries, { levels: all, query: 'code has a problem' })).toEqual([build])
    expect(filterEntries(entries, { levels: new Set(['message']), query: 'enemy' })).toEqual([])
  })

  it('counts entries per bucket', () => {
    expect(bucketCounts(entries)).toEqual({ error: 2, warning: 1, message: 2 })
  })

  it('counts errors newer than the last seen entry', () => {
    expect(countUnreadErrors(entries, 0)).toBe(2)
    expect(countUnreadErrors(entries, runtime.id)).toBe(1)
    expect(countUnreadErrors(entries, build.id)).toBe(0)
    expect(countUnreadErrors([], 0)).toBe(0)
  })
})

describe('wording', () => {
  it('describes build problems in plain words', () => {
    const wording = describeEntry(build)
    expect(wording.title).toBe("The game's code has a problem")
    expect(wording.detail).toBe('Line 8 of behaviors/player.ts: Expected ";" but found "speed"')
    expect(wording.technical).toBe(build.text)
  })

  it('says where a runtime error happened', () => {
    const wording = describeEntry(runtime, (n) => (n === 'EnemyChase' ? 'Enemy Chase' : n))
    expect(wording.title).toBe(runtime.text)
    expect(wording.detail).toBe('In Enemy Chase on “Enemy” (line 12 of behaviors/enemy.ts)')
    expect(describeEntry(info).detail).toBeNull()
  })

  it('formats locations', () => {
    expect(formatLocation({ file: 'a.ts', line: 3, column: 9 })).toBe('a.ts:3:9')
    expect(formatLocation({ file: 'a.ts', line: 3 })).toBe('a.ts:3')
    expect(formatLocation({ file: 'a.ts' })).toBe('a.ts')
    expect(formatLocation(undefined)).toBeNull()
  })

  it('copies an entry as readable text', () => {
    expect(entryToText(runtime)).toBe(
      [
        "[09:05:07] Error (×3): TypeError: Cannot read properties of undefined (reading 'x')",
        'at behaviors/enemy.ts:12:5',
        'in behavior EnemyChase (update) on entity "Enemy" (id enemy-1)',
        '',
        'at update (behaviors/enemy.ts:12:5)',
      ].join('\n'),
    )
  })
})

describe('fix request', () => {
  it('includes the error, where it happened and the stack', () => {
    const text = fixRequest(runtime, { scene: 'scenes/main.scene.json' })
    expect(text).toContain('My game hit an error while playing. Please find the cause and fix it.')
    expect(text).toContain("Error: TypeError: Cannot read properties of undefined (reading 'x')")
    expect(text).toContain('Behavior: EnemyChase (in update)')
    expect(text).toContain('Entity: "Enemy" (id enemy-1)')
    expect(text).toContain('File: behaviors/enemy.ts:12:5')
    expect(text).toContain('Scene: scenes/main.scene.json')
    expect(text).toContain('It happened 3 times in a row.')
    expect(text).toContain('```\nat update (behaviors/enemy.ts:12:5)\n```')
  })

  it('asks to fix build problems', () => {
    const text = fixRequest(build)
    expect(text.startsWith("My game's code doesn't build.")).toBe(true)
    expect(text).toContain('File: behaviors/player.ts:8:14')
    expect(text).not.toContain('Stack trace')
  })
})
