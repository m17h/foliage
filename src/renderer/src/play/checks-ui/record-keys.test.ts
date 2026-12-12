import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parsePlayCheck, type CheckStep } from '@shared/play-checks'
import { playStore } from '@/store/play'
import { recordKeys } from './record-keys'

const fake = vi.hoisted(() => ({ token: 0, start: vi.fn(), stop: vi.fn(), send: vi.fn() }))
vi.mock('../agent', () => ({ playGame: fake.start, stopGame: fake.stop }))
vi.mock('../controller', () => ({ playRunToken: () => fake.token }))

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  fake.start.mockImplementation(async () => {
    fake.token++
    playStore.setState({ status: 'playing' })
    return { ok: true }
  })
  fake.stop.mockImplementation(() => {
    fake.token++
    playStore.setState({ status: 'stopped' })
  })
  playStore.setState({ status: 'stopped', sendInput: fake.send })
})
afterEach(() => vi.useRealTimers())

async function start(previous: CheckStep[] = []) {
  const ready = vi.fn()
  const capture = recordKeys(previous, ready)
  await Promise.resolve()
  expect(ready).toHaveBeenCalledOnce()
  return capture
}

it('records waits, held movement and chords with the same input as Play checks', async () => {
  const c = await start()
  expect(fake.start).toHaveBeenCalledWith({ waitMs: 250 }, 'check')
  vi.advanceTimersByTime(125)
  c.key('KeyD', true)
  vi.advanceTimersByTime(100)
  c.key('KeyD', true)
  vi.advanceTimersByTime(80)
  c.key('Space', true)
  vi.advanceTimersByTime(110)
  c.key('Space', false)
  vi.advanceTimersByTime(200)
  c.key('KeyD', false)
  vi.advanceTimersByTime(100)
  c.finish()
  expect((await c.outcome).steps).toEqual([
    { kind: 'wait', ms: 125 },
    { kind: 'keys', keys: ['KeyD'], ms: 180, join: true },
    { kind: 'keys', keys: ['KeyD', 'Space'], ms: 110, join: true },
    { kind: 'keys', keys: ['KeyD'], ms: 200 },
    { kind: 'wait', ms: 100 },
  ])
  expect(fake.send.mock.calls.flat(2)).toEqual([
    { kind: 'key', code: 'KeyD', down: true },
    { kind: 'key', code: 'Space', down: true },
    { kind: 'key', code: 'Space', down: false },
    { kind: 'key', code: 'KeyD', down: false },
    { kind: 'release-all' },
  ])
  expect(fake.stop).toHaveBeenCalledOnce()
})

it('releases on blur and keeps two fast taps distinct, even at the same timestamp', async () => {
  const c = await start()
  c.key('KeyE', true)
  c.release()
  c.key('KeyE', true)
  c.finish()
  expect((await c.outcome).steps).toEqual(Array(2).fill({ kind: 'keys', keys: ['KeyE'], ms: 50 }))
  expect(fake.send).toHaveBeenCalledWith([{ kind: 'release-all' }])
})

it('uses only the remaining time and splits long holds without an invalid short final step', async () => {
  const previous: CheckStep[] = [15_000, 15_000, 14_980].map((ms) => ({ kind: 'wait', ms }))
  const c = await start(previous)
  expect(c.budget).toBe(15_020)
  c.key('KeyD', true)
  vi.advanceTimersByTime(c.budget)
  const { steps, note } = await c.outcome
  expect(note).toContain('limit')
  expect(steps).toEqual([
    { kind: 'keys', keys: ['KeyD'], ms: 14_970, join: true },
    { kind: 'keys', keys: ['KeyD'], ms: 50 },
  ])
  expect(parsePlayCheck({ name: 'Long', steps: [...previous, ...steps] }).ok).toBe(true)
  expect(fake.stop).toHaveBeenCalledOnce()
})

it('stops at the step limit, ignoring invalid keys and clicks', async () => {
  const previous: CheckStep[] = Array(49).fill({ kind: 'score', value: 1 })
  const c = await start(previous)
  vi.advanceTimersByTime(500)
  c.key('Mouse0', true)
  c.key('not a key', true)
  c.key('Space', true)
  vi.advanceTimersByTime(100)
  c.key('Space', false)
  expect((await c.outcome).steps).toEqual([{ kind: 'keys', keys: ['Space'], ms: 100 }])
  expect(() => recordKeys([...previous, { kind: 'wait', ms: 10 }], vi.fn())).toThrow(/room/)
})

it('declines a running Play and never stops or sends keys to an interrupting Play', async () => {
  const c = await start()
  expect(() => recordKeys([], vi.fn())).toThrow(/Stop Play/)
  fake.token++
  playStore.setState({ status: 'playing' })
  c.key('KeyE', true)
  c.cancel()
  expect(await c.outcome).toMatchObject({ steps: [], note: expect.stringContaining('interrupted') })
  expect(fake.stop).not.toHaveBeenCalled()
  expect(fake.send).not.toHaveBeenCalled()
})

it('cancels during startup, ignores late success and times out on a stalled game', async () => {
  let finish!: () => void
  fake.start.mockImplementation(() => {
    playStore.setState({ status: 'starting' })
    return new Promise((resolve) => { finish = () => resolve({ ok: true }) })
  })
  const ready = vi.fn()
  const cancelled = recordKeys([], ready)
  cancelled.key('KeyD', true)
  cancelled.cancel()
  finish()
  expect((await cancelled.outcome).steps).toEqual([])
  const stalled = recordKeys([], ready)
  vi.advanceTimersByTime(30_000)
  expect((await stalled.outcome).note).toContain('too long')
  expect(fake.stop).toHaveBeenCalledTimes(2)
  expect(ready).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})
