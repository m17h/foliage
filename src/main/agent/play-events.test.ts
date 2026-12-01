/**
 * The event trace as Claude reads it in play_game results: its own block
 * (failures first, capped) after start and after each input step, and the
 * static link check as a block of its own. The trace's lines themselves are
 * made in the editor (shared/event-trace.ts traceSummary).
 */
import { describe, expect, it } from 'vitest'
import { traceSummary, type TraceEntry } from '../../shared/event-trace'
import { eventsText, linksText, playStarted, playTest } from './play-test'
import type { EngineInvoker } from './types'

const state = (extra: Record<string, unknown> = {}) => ({ status: 'playing', scene: 's', build: { status: 'ok', buildId: 1, errors: [], warnings: [] }, errorCount: 0, warningCount: 0, stats: { fps: 60 }, pointerLocked: false, console: [], consoleOmitted: 0, snapshot: null, ...extra })

const lever = { id: 'lever', name: 'Lever', kind: 'Switch' }
const entries: TraceEntry[] = [
  { seq: 1, t: 0.5, count: 1, kind: 'event', source: lever, event: 'on', links: 1, listeners: 0 },
  { seq: 2, t: 0.5, count: 1, kind: 'link', source: lever, event: 'on', action: 'open', target: null, wanted: 'gate', ok: false, reason: 'there is no object “gate” in the game', index: 0 },
]
const events = traceSummary(entries)
const links = ['“Lever” (lever) link 1 “on → open”: acts on “gate”, which is not in this scene']

describe('events in play_game results', () => {
  it('start: the link check and the events are blocks of their own, not buried in the JSON', async () => {
    const invoke = (async () => ({ ok: true, ...state({ events, links }) })) as unknown as EngineInvoker
    const r = await playStarted(invoke, {})
    const texts = r.content.map((c) => (c as { text: string }).text)
    expect(JSON.parse(texts[0]!)).not.toHaveProperty('events')
    expect(texts[1]).toBe(linksText(links))
    expect(texts[1]).toContain('acts on “gate”, which is not in this scene')
    expect(texts[2]).toBe(['events (1 failed, listed first):', '  [0.5 s] Switch “Lever” on → “gate”: open ✗ there is no object “gate” in the game', '  [0.5 s] Switch “Lever”: on'].join('\n'))
  })

  it('a test: events after start and after each step, capped per step', async () => {
    const many = traceSummary(Array.from({ length: 30 }, (_, i) => ({ seq: i + 1, t: i, count: 1, kind: 'emit' as const, event: `tick${i}`, listeners: 1 })), { limit: 20 })
    const invoke = (async (method: string) => {
      if (method === 'game.play') return { ok: true, ...state({ events }) }
      if (method === 'game.input') return state({ events: many })
      return { status: 'stopped' }
    }) as unknown as EngineInvoker
    const r = await playTest(invoke, {}, { steps: [{ ms: 100 }], stop: true })
    const text = (r.content[0] as { text: string }).text
    expect(text).toContain('✗ there is no object “gate” in the game')
    expect(text).toContain('  … 12 more')
    // Failed links are information, not a failed test (runtime errors are what fail it).
    expect(r.isError).toBeUndefined()
  })

  it('says nothing when nothing happened', () => {
    expect(eventsText(undefined)).toBeNull()
    expect(eventsText([])).toBeNull()
  })
})
