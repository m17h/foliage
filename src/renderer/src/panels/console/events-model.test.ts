import { describe, expect, it } from 'vitest'
import type { TraceEntry } from '@shared/event-trace'
import { addTrace, beginTraceRun, mergeTrace, useTraceStore } from '@/play/trace-store'
import { countProblems, filterTrace, linkRunResult, linkRunText } from './events-model'

const lever = { id: 'lever', name: 'Lever', kind: 'Switch' }
const gate = { id: 'gate', name: 'Gate', kind: 'Door' }
const plate = { id: 'plate', name: 'Plate', kind: 'Switch' }

let seq = 0
const entry = (e: Partial<TraceEntry>): TraceEntry => ({ seq: ++seq, t: 1, count: 1, kind: 'link', ...e })

const run: TraceEntry[] = [
  entry({ kind: 'event', source: lever, event: 'on', links: 2, listeners: 0 }),
  entry({ source: lever, event: 'on', action: 'open', target: gate, ok: true, index: 0 }),
  entry({ source: lever, event: 'on', action: 'open', target: null, wanted: 'exit', ok: false, reason: 'there is no object “exit” in the game', index: 1 }),
  entry({ kind: 'event', source: plate, event: 'on', links: 0, listeners: 0 }),
  entry({ kind: 'counter', event: 'coins', value: '3' }),
  entry({ source: lever, event: 'on', action: 'open', target: gate, ok: true, index: 0, count: 2 }),
]

describe('Events view filters', () => {
  it('narrows to an object (as source or target), to problems, and to search words', () => {
    expect(filterTrace(run, {})).toBe(run)
    expect(filterTrace(run, { objectId: 'gate' })).toHaveLength(2)
    expect(filterTrace(run, { objectId: 'plate' })).toEqual([run[3]])
    expect(filterTrace(run, { problemsOnly: true })).toEqual([run[2]])
    expect(filterTrace(run, { query: 'coins' })).toEqual([run[4]])
    expect(filterTrace(run, { query: 'nothing linked' })).toEqual([run[3]])
    expect(filterTrace(run, { objectId: 'lever', problemsOnly: true, query: 'exit' })).toEqual([run[2]])
    expect(countProblems(run)).toBe(1)
  })
})

describe('a link row on the card', () => {
  it('says how its link went in the last run', () => {
    const first = linkRunResult(run, 'lever', 0)!
    expect(first).toEqual({ ok: true, times: 3 })
    expect(linkRunText(first)).toBe('Last run: worked (3 times)')
    const second = linkRunResult(run, 'lever', 1)!
    expect(linkRunText(second)).toBe('Last run: didn’t work: there is no object “exit” in the game')
    expect(linkRunResult(run, 'lever', 5)).toBeNull()
    expect(linkRunResult(run, 'plate', 0)).toBeNull()
  })
})

describe('trace store', () => {
  it('appends new entries, replaces ones sent again with a higher count, and caps the oldest', () => {
    const a = { seq: 1, t: 0, count: 1, kind: 'emit', event: 'a' } as TraceEntry
    const b = { seq: 2, t: 0, count: 1, kind: 'emit', event: 'b' } as TraceEntry
    const c = { seq: 3, t: 0, count: 1, kind: 'emit', event: 'c' } as TraceEntry
    let kept = mergeTrace([], [a, b])
    kept = mergeTrace(kept, [{ ...a, count: 5 }, c])
    expect(kept.map((e) => [e.event, e.count])).toEqual([['a', 5], ['b', 1], ['c', 1]])
    expect(mergeTrace(kept, [{ ...c, seq: 4 }, { ...c, seq: 5 }], 3).map((e) => e.seq)).toEqual([3, 4, 5])
  })

  it('keeps one run at a time; a late batch of an older run is ignored', () => {
    const first = beginTraceRun('scenes/a.scene.json')
    addTrace(first, [entry({ kind: 'scene', event: 'scenes/a.scene.json' })], 0)
    expect(useTraceStore.getState().entries).toHaveLength(1)
    const second = beginTraceRun('scenes/a.scene.json')
    expect(useTraceStore.getState().entries).toHaveLength(0)
    addTrace(first, [entry({ kind: 'scene', event: 'late' })], 0)
    expect(useTraceStore.getState().entries).toHaveLength(0)
    addTrace(second, [entry({ kind: 'emit', event: 'x', listeners: 0 })], 2)
    expect(useTraceStore.getState()).toMatchObject({ run: second, lost: 2 })
  })
})
