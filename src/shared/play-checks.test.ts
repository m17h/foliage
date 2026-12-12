import { describe, expect, it } from 'vitest'
import { CHECK_LIMITS, parsePlayCheck } from './play-checks'

describe('Play check files', () => {
  it('round trips typed steps and normalizes names', () => {
    const steps = [
      { kind: 'keys', keys: ['KeyA', 'ShiftLeft'], ms: 50 },
      { kind: 'wait', ms: 1 },
      { kind: 'scene', path: 'scenes/Golden Bridge.scene.json' },
      { kind: 'event', name: 'door opened' },
      { kind: 'object', id: 'gate', enabled: false },
      { kind: 'health', id: 'hero', value: 2.5 },
      { kind: 'score', value: -4 },
      { kind: 'counter', name: 'gold', value: 0 },
      { kind: 'item', inventory: 'backpack', item: 'items/old-key', value: 1 },
      { kind: 'item', inventory: 'chest', item: 'items/potion', owner: 'Old shop', value: 0 },
    ]
    expect(parsePlayCheck({ name: '  Escape  ', steps })).toEqual({ ok: true, check: { name: 'Escape', steps } })
  })

  it.each([
    { kind: 'wait', ms: 0 }, { kind: 'wait', ms: 0.5 }, { kind: 'wait', ms: CHECK_LIMITS.maxStepMs + 1 },
    { kind: 'keys', keys: [], ms: 100 }, { kind: 'keys', keys: ['KeyA', 'KeyA'], ms: 100 },
    { kind: 'keys', keys: ['invalid'], ms: 100 }, { kind: 'keys', keys: ['KeyE'], ms: 49 },
    { kind: 'object', id: '', enabled: false }, { kind: 'object', id: 'a', enabled: 'false' },
    { kind: 'scene', path: '../main.scene.json' }, { kind: 'scene', path: '/main.scene.json' },
    { kind: 'event', name: '  ' }, { kind: 'health', id: 'a', value: -1 },
    { kind: 'counter', name: 'gem', value: Infinity }, { kind: 'score', value: '10' },
    { kind: 'item', inventory: '', item: 'items/key', value: 0 },
    { kind: 'item', inventory: 'bag', item: 'key', value: 0 },
    { kind: 'item', inventory: 'bag', item: 'items/../key', value: 0 },
    { kind: 'item', inventory: 'bag', item: 'items/key', owner: '  ', value: 0 },
    { kind: 'item', inventory: 'bag', item: 'items/key', value: 0.5 },
    { kind: 'item', inventory: 'bag', item: 'items/key', value: -1 },
    { kind: 'wait', ms: 1, run: 'code()' }, { kind: 'unknown' },
  ])('rejects an invalid $kind step at the correct row', (invalid) => {
    expect(parsePlayCheck({ name: 'A', steps: [{ kind: 'wait', ms: 1 }, invalid] }))
      .toMatchObject({ ok: false, error: expect.stringContaining('Step 2') })
  })

  it('bounds playback speeds and validates save and reopen steps', () => {
    const check = { name: 'Continue', steps: [{ kind: 'saved', present: true }, { kind: 'reopen' }] }
    for (const speed of [1, 1.5, 2]) expect(parsePlayCheck({ ...check, speed }).ok).toBe(true)
    for (const speed of [0, 5, Infinity, '2']) expect(parsePlayCheck({ ...check, speed }).ok).toBe(false)
    expect(parsePlayCheck({ ...check, steps: [{ kind: 'reopen', path: 'other' }] }).ok).toBe(false)
    expect(parsePlayCheck({ ...check, steps: [{ kind: 'saved', present: 1 }] }).ok).toBe(false)
  })

  it('rejects unbounded, empty or unexpected content', () => {
    const wait = { kind: 'wait', ms: 15_000 }
    const name = 'Test'
    expect(parsePlayCheck({ name, steps: Array(4).fill(wait) }).ok).toBe(true)
    for (const input of [
      null, { name, steps: [] }, { name: ' ', steps: [wait] }, { name, steps: [wait], more: true },
      { name, steps: Array(5).fill(wait) }, { name, steps: Array(CHECK_LIMITS.steps + 1).fill({ kind: 'wait', ms: 1 }) },
    ]) expect(parsePlayCheck(input).ok).toBe(false)
  })
})
