/**
 * The Console's Events view as markup (no DOM needed): a row reads as a
 * sentence, a problem stands out and offers the AI, repeats show a count;
 * an empty list invites to play. (Server rendering reads the stores' initial
 * state, so filters and selection are covered by events-model.test.ts.)
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { TraceEntry } from '@shared/event-trace'

// The editor's modules reach for the app bridge when loaded; none of it is needed here.
vi.hoisted(() => {
  ;(globalThis as { window?: unknown }).window = { bridge: { on: () => () => undefined, send: () => undefined, invoke: async () => null } }
  ;(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => undefined }
})
const { EventRow, EventsList } = await import('./EventsView')

const lever = { id: 'lever', name: 'Lever', kind: 'Switch' }
const gate = { id: 'gate', name: 'Gate', kind: 'Door' }

describe('an event row', () => {
  it('reads as a sentence with the objects named; a failure stands out and offers the AI', () => {
    const failed: TraceEntry = { seq: 1, t: 3.25, count: 2, kind: 'link', source: lever, event: 'on', action: 'open', target: gate, ok: false, reason: '“Gate” was removed at 2.0 s', index: 0 }
    const html = renderToStaticMarkup(createElement(EventRow, { entry: failed }))
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toContain('Switch “Lever” on → Door “Gate”: open ✗ “Gate” was removed at 2.0 s')
    expect(html).toContain('aria-label="Didn’t work"')
    expect(html).toContain('bg-danger')
    expect(text).toContain('Ask AI')
    expect(text).toContain('×2')
    expect(text).toContain('3.3 s')
    const ok = renderToStaticMarkup(createElement(EventRow, { entry: { ...failed, ok: true, reason: undefined, count: 1 } }))
    expect(ok).not.toContain('Ask AI')
    expect(ok).not.toContain('bg-danger')
    expect(ok.replace(/<[^>]+>/g, '')).toContain('open ✓')
  })
})

describe('the list', () => {
  it('invites to play when nothing happened yet', () => {
    const text = renderToStaticMarkup(createElement(EventsList)).replace(/<[^>]+>/g, '')
    expect(text).toContain('Play to see what happens')
    expect(text).toContain('The last run stays here after you stop.')
  })
})
