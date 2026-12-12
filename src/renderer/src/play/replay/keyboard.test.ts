import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SyntheticInput } from '@shared/play'
import { playRecording, type TimedStep } from './keyboard'

const steps: TimedStep[] = [
  { kind: 'wait', ms: 100 },
  { kind: 'keys', keys: ['KeyD'], ms: 300, join: true },
  { kind: 'keys', keys: ['KeyD', 'Space'], ms: 150 },
  { kind: 'wait', ms: 80 },
  { kind: 'keys', keys: ['KeyA'], ms: 300 },
]
function start(stopAtMs?: number, speed = 1) {
  const controller = new AbortController()
  const edges: [number, SyntheticInput[]][] = []
  const enter = vi.fn()
  const result = playRecording(steps, {
    signal: controller.signal, speed, enter, stopAtMs,
    send: events => edges.push([performance.now(), events]),
  })
  return { controller, result, edges, enter }
}
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('recorded keyboard playback', () => {
  it('stops inside a held chord without tapping surviving keys or starting the next step', async () => {
    const { result, edges, enter } = start(420)
    await vi.runAllTimersAsync()
    expect(await result).toBe(0)
    expect(enter).toHaveBeenCalledTimes(3)
    expect(edges).toEqual([
      [100, [{ kind: 'key', code: 'KeyD', down: true }]],
      [400, [{ kind: 'key', code: 'Space', down: true }]],
      [420, [{ kind: 'key', code: 'KeyD', down: false }, { kind: 'key', code: 'Space', down: false }]],
    ])
  })

  it('keeps a single playback clock, including waits, and never starts a key at the endpoint', async () => {
    const { result, edges } = start(630, 2)
    await vi.runAllTimersAsync()
    expect(await result).toBe(0)
    expect(performance.now()).toBe(315)
    expect(edges.map(([t]) => t)).toEqual([50, 200, 275])
  })

  it('cancels synchronously without sending to a later game or leaving timers behind', async () => {
    const { controller, result, edges } = start()
    await vi.advanceTimersByTimeAsync(120)
    controller.abort()
    await result
    expect(edges).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('makes up scheduler delays at the next deadline and reports the worst drift', async () => {
    const started = Date.now()
    const times = [0, 0, 121, 121, 400, 400, 430]
    vi.spyOn(performance, 'now').mockImplementation(() => times.shift() ?? 430)
    try {
      const result = playRecording(steps, { speed: 1, signal: new AbortController().signal, enter: vi.fn(), send: vi.fn(), stopAtMs: 430 })
      await vi.runAllTimersAsync()
      expect(await result).toBe(21)
      expect(Date.now() - started).toBe(409)
      expect(times).toHaveLength(0)
    } finally { vi.restoreAllMocks() }
  })
})
