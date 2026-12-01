import { describe, expect, it } from 'vitest'
import { GAME_CHANNEL } from '@shared/play'
import { parseGameEnvelope } from './protocol'

const wrap = (message: unknown) => ({ channel: GAME_CHANNEL, message })

describe('event trace messages from the game', () => {
  it('accepts a batch, caps long text and refuses malformed entries', () => {
    const entry = { seq: 1, t: 0.5, count: 1, kind: 'link', source: { id: 'lever', name: 'Lever', kind: 'Switch' }, event: 'on', action: 'open', target: null, wanted: 'gate', ok: false, reason: 'x'.repeat(1000), index: 0 }
    const parsed = parseGameEnvelope(wrap({ type: 'trace', entries: [entry], lost: 3 }))
    expect(parsed?.type).toBe('trace')
    if (parsed?.type !== 'trace') return
    expect(parsed.lost).toBe(3)
    expect(parsed.entries[0]!.reason!.length).toBeLessThanOrEqual(401)
    expect(parseGameEnvelope(wrap({ type: 'trace', entries: [{ ...entry, kind: 'nonsense' }], lost: 0 }))).toBeNull()
    expect(parseGameEnvelope(wrap({ type: 'trace', entries: new Array(1000).fill(entry), lost: 0 }))).toBeNull()
  })
})
