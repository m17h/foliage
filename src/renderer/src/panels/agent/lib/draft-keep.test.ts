import { describe, expect, it, vi } from 'vitest'
import type { AgentTag } from '@shared/agent-tags'

vi.stubGlobal('window', { bridge: { invoke: vi.fn(async () => null), on: vi.fn(() => () => undefined), send: vi.fn() }, addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() })
const { draftsJson, readDrafts } = await import('./draft-keep')

const tag: AgentTag = { id: 'a', label: 'Crate', kind: 'object', ref: { id: 'crate' }, facts: { id: 'crate' }, picture: { mimeType: 'image/jpeg', base64: 'x'.repeat(500), width: 9, height: 9 } }

describe('messages being written are kept', () => {
  it('with their tags, and read back', () => {
    const drafts = { t1: { home: '/game', text: 'Make [Crate] big', tags: [tag], at: 5, shown: true } }
    expect(readDrafts(draftsJson(drafts))).toEqual(drafts)
  })

  it('ignores what is not a draft', () => {
    expect(readDrafts(null)).toEqual({})
    expect(readDrafts('{broken')).toEqual({})
    expect(readDrafts(JSON.stringify({ a: null, b: { home: 1, text: 'x' }, c: { home: '/g', text: '  ' }, d: { home: '/g', text: 'ok', tags: 'no' } }))).toEqual({ d: { home: '/g', text: 'ok', tags: [], at: 0 } })
  })

  it('drops the pictures of the oldest first when it is too much, never the words', () => {
    const drafts = { old: { home: '/g', text: 'old', tags: [tag], at: 1 }, fresh: { home: '/g', text: 'new', tags: [tag], at: 2 } }
    const back = readDrafts(draftsJson(drafts, 1000))
    expect(back.old!.tags[0]!.picture).toBeUndefined()
    expect(back.old!.text).toBe('old')
    expect(back.fresh!.tags[0]!.picture).toBeDefined()
  })
})
