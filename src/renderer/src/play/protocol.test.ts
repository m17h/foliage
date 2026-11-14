import { describe, expect, it } from 'vitest'
import { isConsoleMessage, MAX_STACK, MAX_TEXT, parseGameEnvelope, peekGameMessage, RateLimiter } from './protocol'

const wrap = (message: unknown) => ({ channel: 'age-game', message })

describe('game message validation', () => {
  it('ignores anything without the envelope or with an unknown shape', () => {
    for (const data of [null, 'started', 42, { type: 'started', scene: 's' }, { channel: 'other', message: { type: 'started', scene: 's' } }]) {
      expect(parseGameEnvelope(data)).toBeNull()
    }
    for (const message of [
      { type: 'nope' },
      { type: 'log', level: 'shout', text: 'x' },
      { type: 'log', level: 'log', text: 5 },
      { type: 'stats', stats: { fps: Infinity, frameMs: 1, entities: 1, bodies: 0 } },
      { type: 'stats', stats: { fps: -1, frameMs: 1, entities: 1, bodies: 0 } },
      { type: 'snapshot', requestId: -1, snapshot: {} },
      { type: 'pointer-lock', locked: 'yes' },
      { type: 'ready', mode: 'debug', behaviors: [] },
    ]) expect(parseGameEnvelope(wrap(message)), JSON.stringify(message)).toBeNull()
  })

  it('caps text and stacks instead of rejecting them', () => {
    const log = parseGameEnvelope(wrap({ type: 'log', level: 'warn', text: 'x'.repeat(MAX_TEXT * 3), stack: 's'.repeat(MAX_STACK * 2) }))
    expect(log?.type).toBe('log')
    if (log?.type !== 'log') return
    expect(log.text.length).toBe(MAX_TEXT + 1)
    expect(log.stack!.length).toBe(MAX_STACK + 1)
    const error = parseGameEnvelope(wrap({ type: 'error', message: 'bad', origin: { behavior: 'B'.repeat(500), hook: 'update', extra: 1 }, fatal: true }))
    expect(error).toMatchObject({ type: 'error', fatal: true, origin: { hook: 'update' } })
    if (error?.type === 'error') expect(error.origin!.behavior!.length).toBe(81)
  })

  it('bounds snapshots', () => {
    const entity = { id: 'a', name: 'A', enabled: true, position: [0, 1, 2], rotation: [0, 0, 0], behaviors: ['Spin'] }
    const ok = parseGameEnvelope(wrap({ type: 'snapshot', requestId: 3, snapshot: { scene: 's', time: 1, frame: 2, paused: false, truncated: false, entities: [entity] } }))
    expect(ok).toMatchObject({ type: 'snapshot', requestId: 3, snapshot: { entities: [entity] } })
    const tooMany = Array.from({ length: 201 }, () => entity)
    expect(parseGameEnvelope(wrap({ type: 'snapshot', requestId: 3, snapshot: { scene: 's', time: 1, frame: 2, paused: false, truncated: true, entities: tooMany } }))).toBeNull()
    expect(parseGameEnvelope(wrap({ type: 'snapshot', requestId: 3, snapshot: { scene: 's', time: 1, frame: 2, paused: false, truncated: false, entities: [{ ...entity, position: [0, NaN, 0] }] } }))).toBeNull()
  })

  it('validates each behavior and reports the invalid ones by name', () => {
    const ready = parseGameEnvelope(wrap({
      type: 'ready',
      mode: 'inspect',
      behaviors: [
        { name: 'Spin', description: 'Spins', params: { speed: { type: 'number', default: 1, min: 0 } }, source: 'behaviors/Spin.ts' },
        { name: 'Broken', params: { size: { type: 'number', default: 'big' } } },
        { name: 'Spin', params: {} },
        { description: 'no name' },
        { name: 'Huge', params: Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`p${i}`, { type: 'boolean', default: false }])) },
      ],
    }))
    expect(ready?.type).toBe('ready')
    if (ready?.type !== 'ready') return
    expect(ready.behaviors.map((b) => b.name)).toEqual(['Spin'])
    expect(ready.behaviors[0]).toEqual({ name: 'Spin', description: 'Spins', params: { speed: { type: 'number', default: 1, min: 0 } }, source: 'behaviors/Spin.ts', needs: {} })
    expect(ready.invalid).toHaveLength(4)
    expect(ready.invalid[0]).toMatch(/^Broken: params\.size\.default/)
    expect(ready.invalid[1]).toBe('Spin: defined more than once')
    expect(ready.invalid[2]).toMatch(/^\(unnamed\)/)
    expect(ready.invalid[3]).toBe('Huge: more than 100 parameters')
  })
})

describe('message peeking', () => {
  it('finds the type cheaply and spots fatal errors', () => {
    expect(peekGameMessage(wrap({ type: 'log', level: 'log', text: 'x' }))).toEqual({ type: 'log', fatal: false })
    expect(peekGameMessage(wrap({ type: 'error', message: 'x', fatal: true }))).toEqual({ type: 'error', fatal: true })
    expect(peekGameMessage({ channel: 'age-game', message: 'log' })).toBeNull()
    expect(peekGameMessage({ channel: 'x', message: { type: 'log' } })).toBeNull()
    expect(isConsoleMessage('log') && isConsoleMessage('error') && !isConsoleMessage('snapshot')).toBe(true)
  })
})

describe('rate limiting', () => {
  it('allows bursts, then the steady rate', () => {
    const limiter = new RateLimiter(10, 5, 0)
    let accepted = 0
    for (let i = 0; i < 100; i++) if (limiter.take(0)) accepted++
    expect(accepted).toBe(5)
    accepted = 0
    for (let t = 0; t <= 1000; t += 10) if (limiter.take(t)) accepted++
    expect(accepted).toBeGreaterThanOrEqual(9)
    expect(accepted).toBeLessThanOrEqual(11)
  })
})
