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
  start: vi.fn(), input: vi.fn(), stop: vi.fn(), close: vi.fn(), reopen: vi.fn(), saved: vi.fn(), speed: vi.fn(),
}))
vi.mock('./agent', () => ({ playGame: fake.start, sendGameInput: fake.input, stopGame: fake.stop }))
vi.mock('./controller', () => ({
  playRunToken: () => fake.token,
  closeCheckForReopen: fake.close, reopenCheck: fake.reopen, checkHasSave: fake.saved, setCheckSpeed: fake.speed,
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
  fake.close.mockResolvedValue(undefined)
  fake.saved.mockReturnValue(false)
  fake.reopen.mockImplementation(() => {
    fake.stop()
    return fake.start()
  })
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
  it('replays recorded steps without waiting for intermediate reports and stops at the selected time', async () => {
    vi.useFakeTimers()
    const sendInput = vi.fn(), beforeStop = vi.fn(async () => {})
    playStore.setState({ sendInput })
    const result = runPlayCheck({ name: 'Jump', seed: 0, steps: [wait, keys, wait] }, { stopAtMs: 215, beforeStop })
    await vi.runAllTimersAsync()
    expect((await result).ok).toBe(true)
    expect(sendInput.mock.calls.map(([events]) => events[0].down)).toEqual([true, false])
    expect(fake.input).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    expect(beforeStop).toHaveBeenCalledOnce()
    expect(fake.stop).toHaveBeenCalledOnce()
  })

  it('refuses partial playback for saved checks with assertions', async () => {
    const result = await runPlayCheck({ name: 'Count', seed: 0, steps: [wait, keys, scene] }, { stopAtMs: 200, beforeStop: async () => {} })
    expect(result.ok).toBe(false)
    expect(fake.start).not.toHaveBeenCalled()
  })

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

  it('asks for a specific owner and item and distinguishes missing game data from an empty inventory', async () => {
    const check: CheckStep = { kind: 'item', inventory: 'bag', item: 'items/key', owner: 'Shop', value: 0 }
    expect((await run([check])).ok).toBe(true)
    expect(read).toHaveBeenCalledWith(undefined, { kind: 'item', inventory: 'bag', item: 'items/key', owner: 'Shop' })
    read.mockResolvedValueOnce(snapshot)
    expect(await run([check])).toMatchObject({ ok: false, message: expect.stringMatching(/items\/key.*bag.*Shop.*missing/) })
    read.mockResolvedValueOnce({ ...snapshot, reading: 3 })
    expect(await run([check])).toMatchObject({ ok: false, message: expect.stringMatching(/to be 0.*was 3/) })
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

  it('waits for the final save, reopens a new run and forgets pre-quit events', async () => {
    const reopen: CheckStep = { kind: 'reopen' }
    fake.close.mockImplementationOnce(async () => {
      emit()
      fake.saved.mockReturnValue(true)
    })
    const result = await run([{ kind: 'saved', present: false }, reopen, { kind: 'saved', present: true }, event])
    expect(result).toMatchObject({ ok: false, step: 3, message: expect.stringContaining('opened') })
    expect(fake.reopen).toHaveBeenCalledOnce()
    expect(fake.stop).toHaveBeenCalledTimes(2)
    expect(await run([reopen, scene])).toMatchObject({ ok: true })
    fake.close.mockRejectedValueOnce(new Error('No saved progress'))
    expect(await run([reopen])).toMatchObject({ ok: false, step: 0, message: 'No saved progress' })
    expect(fake.reopen).toHaveBeenCalledTimes(2)
  })

  it('reapplies speed after restart, matches input timing and leaves subsequent checks at normal speed', async () => {
    const result = await runPlayCheck({ name: 'Faster', speed: 2, steps: [keys, { kind: 'reopen' }, wait] })
    expect(result.ok).toBe(true)
    expect(fake.speed.mock.calls).toEqual([[2], [2]])
    expect(fake.input.mock.calls.map((args) => args[2])).toEqual([2, 2])
    expect((await run([keys])).ok).toBe(true)
    expect(fake.speed).toHaveBeenCalledTimes(2)
    expect(fake.input.mock.calls[2]).toHaveLength(1)
  })

  it('keeps cancellation effective during closing and the new startup', async () => {
    for (const operation of [fake.close, fake.reopen]) {
      const controller = new AbortController()
      operation.mockImplementationOnce(() => {
        if (operation === fake.reopen) {
          fake.stop()
          fake.token++
          playStore.setState({ status: 'starting' })
        }
        queueMicrotask(() => controller.abort())
        return new Promise(() => {})
      })
      const result = await run([{ kind: 'reopen' }], { signal: controller.signal })
      expect(result).toMatchObject({ ok: false, step: 0, message: expect.stringContaining('cancelled') })
      expect(playStore.getState().status).toBe('stopped')
    }
    expect(fake.reopen).toHaveBeenCalledOnce()
  })

  it('plays a held chord as one sequence and reports each editable row', async () => {
    const onStep = vi.fn()
    fake.input.mockImplementationOnce(async (_params, select) => {
      select(1)
      return { snapshot }
    })
    const chord = { ...keys, keys: ['KeyD', 'Space'] }
    const result = await run([{ ...keys, keys: ['KeyD'], join: true }, chord, keys], { onStep })
    expect(result.ok).toBe(true)
    expect(fake.input).toHaveBeenCalledTimes(2)
    expect(fake.input.mock.calls[0]![0].steps).toEqual([{ keys: ['KeyD'], ms: 100 }, { keys: ['KeyD', 'Space'], ms: 100 }])
    expect(onStep.mock.calls.flat()).toEqual([0, 1, 2])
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

  it('says so when the time went to a game that stood still', async () => {
    vi.useFakeTimers()
    fake.start.mockImplementationOnce(() => {
      playStore.setState({ status: 'starting', stats: { breakdown: { stop: { ms: 4210, at: 3, count: 6, causes: [] } } } as never })
      return new Promise(() => {})
    })
    const pending = run([scene])
    await vi.advanceTimersByTimeAsync(90_000)
    expect((await pending).message).toMatch(/stood still 6 times, for up to 4\.2 seconds.*run the check again before changing the game/)
    playStore.setState({ stats: null })
  })
})
