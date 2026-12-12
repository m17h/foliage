import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckStep } from '@shared/play-checks'
import type { GameSnapshot, SnapshotReading } from '@shared/play'
import { playStore } from '@/store/play'
import { addTrace, beginTraceRun, useTraceStore } from './trace-store'
import { runPlayCheck } from './checks'

const main = 'scenes/main.scene.json'
const snapshot: GameSnapshot = { scene: main, frame: 1, time: 0, paused: false, entities: [], truncated: false }
const fake = vi.hoisted(() => ({
  token: 0, error: undefined as string | undefined,
  start: vi.fn(), input: vi.fn(), stop: vi.fn(),
}))
vi.mock('./agent', () => ({ playGame: fake.start, sendGameInput: fake.input, stopGame: fake.stop }))
vi.mock('./controller', () => ({
  playRunToken: () => fake.token,
  currentSession: () => ({ firstError: fake.error }),
}))
const run = (steps: CheckStep[], options?: Parameters<typeof runPlayCheck>[1]) =>
  runPlayCheck({ name: 'Open gate', steps }, options)
const wait: CheckStep = { kind: 'wait', ms: 200 }
const keys: CheckStep = { kind: 'keys', keys: ['KeyE'], ms: 100 }
const scene: CheckStep = { kind: 'scene', path: main }
const event: CheckStep = { kind: 'event', name: 'opened' }
const emit = () => addTrace(useTraceStore.getState().run, [{ seq: 1, kind: 'emit', event: 'opened', count: 1, t: 0 }], 0)
const read = vi.fn(async (_watch?: string[], query?: SnapshotReading): Promise<GameSnapshot | null> => {
  if (query) return { ...snapshot, reading: query.kind === 'health' ? 2 : query.kind === 'score' ? 7 : 0 }
  return snapshot
})

beforeEach(() => {
  vi.resetAllMocks()
  fake.error = undefined
  fake.start.mockImplementation(async () => {
    fake.token++
    beginTraceRun(main)
    playStore.setState({ status: 'playing' })
    return { ok: true, snapshot }
  })
  fake.input.mockImplementation(async () => ({ snapshot }))
  fake.stop.mockImplementation(() => {
    fake.token++
    playStore.setState({ status: 'stopped' })
  })
  playStore.setState({ status: 'stopped', snapshot: read })
})
afterEach(() => vi.useRealTimers())

describe('running Play checks', () => {
  it('uses the isolated save, sends real commands and queries only the requested reading', async () => {
    const onStep = vi.fn()
    fake.input.mockImplementationOnce(async () => {
      emit()
      return { snapshot }
    })
    const result = await run([
      keys, wait, event, scene, { kind: 'score', value: 7 },
      { kind: 'health', id: 'hero', value: 2 }, { kind: 'counter', name: 'rings', value: 0 },
    ], { onStep })
    expect(result).toMatchObject({ ok: true, step: -1 })
    expect(fake.start).toHaveBeenCalledWith({ waitMs: 250 }, 'check')
    expect(fake.input.mock.calls).toEqual([[{ steps: [{ keys: ['KeyE'], ms: 100 }] }], [{ steps: [{ ms: 200 }] }]])
    expect(read).toHaveBeenCalledWith(['hero'], { kind: 'health', id: 'hero' })
    expect(read).toHaveBeenCalledWith(undefined, { kind: 'counter', name: 'rings' })
    expect(onStep.mock.calls.flat()).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(fake.stop).toHaveBeenCalledOnce()
  })

  it('fails on a broken object state, reports the step and passes after repair', async () => {
    const check: CheckStep = { kind: 'object', id: 'gate', enabled: false }
    const gate = { id: 'gate', name: 'Gate', position: [0, 0, 0], rotation: [0, 0, 0], behaviors: [] } satisfies Omit<GameSnapshot['entities'][number], 'enabled'>
    read.mockResolvedValueOnce({ ...snapshot, entities: [{ ...gate, enabled: true }] })
    expect(await run([wait, check, keys])).toMatchObject({ ok: false, step: 1, message: expect.stringMatching(/disabled.*enabled/) })
    expect(read).toHaveBeenCalledWith(['gate'], undefined)
    expect(fake.input).toHaveBeenCalledOnce()
    read.mockResolvedValueOnce({ ...snapshot, entities: [{ ...gate, enabled: false }] })
    expect((await run([wait, check, keys])).ok).toBe(true)
    expect(await run([check])).toMatchObject({ ok: false, message: expect.stringContaining('missing') })
    expect(fake.stop).toHaveBeenCalledTimes(3)
  })

  it('never passes on older events, unavailable readings or unanswered snapshots', async () => {
    emit()
    expect(await run([event])).toMatchObject({ ok: false, message: expect.stringContaining('opened') })
    read.mockResolvedValueOnce(snapshot)
    expect((await run([{ kind: 'score', value: 0 }])).ok).toBe(false)
    expect(await run([{ kind: 'score', value: 3 }])).toMatchObject({ ok: false, message: expect.stringMatching(/3.*7/) })
    read.mockResolvedValueOnce(null)
    expect((await run([scene])).ok).toBe(false)
    fake.input.mockResolvedValueOnce({ snapshot: null })
    expect((await run([keys])).ok).toBe(false)
  })

  it('does not count ignored triggers and reports lost events', async () => {
    const trigger = (lost: number) => addTrace(useTraceStore.getState().run, [
      { seq: 1, kind: 'event', event: 'opened', count: 1, t: 0, reason: 'ignored' },
    ], lost)
    expect(await run([event], { onStep: () => trigger(0) })).toMatchObject({ ok: false, step: 0 })
    expect(await run([event], { onStep: () => trigger(3) })).toMatchObject({ ok: false, message: expect.stringContaining('dropped') })
  })

  it('leaves an active or paused game untouched and rejects invalid input before Play', async () => {
    expect((await run([])).ok).toBe(false)
    for (const status of ['playing', 'paused', 'starting'] as const) {
      playStore.setState({ status })
      expect((await run([wait])).ok).toBe(false)
    }
    expect(fake.start).not.toHaveBeenCalled()
    expect(fake.stop).not.toHaveBeenCalled()
  })

  it('fails even if the runtime error fell out of the console', async () => {
    fake.input.mockImplementationOnce(async () => {
      fake.error = 'Game error'
      return { snapshot }
    })
    expect(await run([keys, scene])).toMatchObject({ ok: false, step: 0, message: expect.stringContaining('Game error') })
    expect(fake.stop).toHaveBeenCalledOnce()
  })

  it('cancels a pending step promptly and cleans up only its own run', async () => {
    const controller = new AbortController()
    fake.input.mockImplementationOnce(() => new Promise(() => {}))
    const pending = run([keys], { signal: controller.signal, onStep: () => queueMicrotask(() => controller.abort()) })
    expect(await pending).toMatchObject({ ok: false, message: expect.stringContaining('cancelled') })
    expect(fake.stop).toHaveBeenCalledOnce()
    fake.stop.mockClear()
    fake.input.mockImplementationOnce(() => {
      fake.token++
      playStore.setState({ status: 'stopped' })
      playStore.setState({ status: 'playing' })
      return new Promise(() => {})
    })
    expect((await run([keys])).ok).toBe(false)
    expect(fake.stop).not.toHaveBeenCalled()
    expect(playStore.getState().status).toBe('playing')
  })

  it('times out and stops a stalled startup', async () => {
    vi.useFakeTimers()
    fake.start.mockImplementationOnce(() => {
      playStore.setState({ status: 'starting' })
      return new Promise(() => {})
    })
    const pending = run([scene])
    await vi.advanceTimersByTimeAsync(90_000)
    expect(await pending).toMatchObject({ ok: false, step: -1, message: expect.stringContaining('90 seconds') })
    expect(fake.stop).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
})
