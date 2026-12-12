import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parsePlayCheck } from '@shared/play-checks'
import { playStore } from '@/store/play'
import { liveKeys, playFixed } from './fixed'
import type { TimedStep } from './keyboard'

const fake = vi.hoisted(() => ({ token: 1, advance: vi.fn() }))
vi.mock('../controller', () => ({ playRunToken: () => fake.token, advanceReplay: fake.advance }))

beforeEach(() => {
  vi.useFakeTimers()
  playStore.setState({ status: 'playing' })
})
afterEach(() => vi.useRealTimers())

function observe(cadence: number[]) {
  const held = new Set<string>()
  const frames: string[] = []
  const samples: number[] = []
  let i = 0
  playStore.setState({ sendInput(events) {
    for (const event of events) if (event.kind === 'key') {
      if (event.down) held.add(event.code)
      else held.delete(event.code)
    }
  } })
  fake.advance.mockImplementation(async (ticks: number) => {
    expect(ticks).toBeGreaterThan(0)
    expect(ticks).toBeLessThanOrEqual(6)
    await new Promise<void>(resolve => setTimeout(resolve, cadence[i++ % cadence.length]!))
    for (let j = 0; j < ticks; j++) frames.push([...held].join('+'))
  })
  return { frames, samples, held, sample: async (ms: number) => { samples.push(ms) } }
}

async function simulate(steps: TimedStep[], cadence: number[], speed: number, stop?: number) {
  const { frames, samples, held, sample } = observe(cadence)
  const play = playFixed(steps, new AbortController().signal, speed, () => {}, sample, stop)
  await vi.runAllTimersAsync()
  await play
  expect(held.size).toBe(0)
  return { frames, samples }
}

it('plays the same 60 ticks and samples across refresh rates, speed changes and a stalled load', async () => {
  const steps: TimedStep[] = [
    { kind: 'wait', ms: 17 },
    { kind: 'keys', keys: ['KeyD'], ms: 233, join: true },
    { kind: 'keys', keys: ['KeyD', 'Space'], ms: 17, join: true },
    { kind: 'keys', keys: ['KeyD'], ms: 733 },
  ]
  const normal = await simulate(steps, [16, 17], 1)
  expect(normal.frames).toHaveLength(60)
  expect(normal.frames[0]).toBe('')
  expect(normal.frames[15]).toBe('KeyD+Space')
  expect(normal.frames[16]).toBe('KeyD')
  expect(normal.samples).toEqual([250, 500, 750, 1000])
  expect(await simulate(steps, [33, 85, 1, 770], 1)).toEqual(normal)
  expect(await simulate(steps, [6, 7, 7], 2)).toEqual(normal)
  expect(await simulate(steps, [33], 1.5, 267)).toEqual({ frames: normal.frames.slice(0, 16), samples: [250, 267] })
})

it('round-trips taps made in one wall tick without changing the check format for older recordings', async () => {
  const recording = observe([16, 17])
  const controls = liveKeys(new AbortController().signal, recording.sample)
  controls.key('KeyD', true)
  controls.key('Space', true)
  controls.key('Space', false)
  controls.release()
  controls.finish()
  await vi.runAllTimersAsync()
  const { steps } = await controls.outcome
  expect(recording.frames).toEqual(['', 'KeyD', 'KeyD+Space', 'KeyD', ''])
  const check = { name: 'Jump', steps, seed: 1 }
  expect(parsePlayCheck({ ...check, clock: 'fixed' }).ok).toBe(true)
  expect(parsePlayCheck({ ...check, seed: undefined, clock: 'fixed' }).ok).toBe(false)
  expect(parsePlayCheck(check).ok).toBe(false)
  expect((await simulate(steps, [33, 2], 1)).frames).toEqual(recording.frames)
})

it('cannot feed late keys or a sample to a replacement session', async () => {
  const run = observe([50])
  const controls = liveKeys(new AbortController().signal, run.sample)
  controls.key('KeyD', true)
  fake.token++
  const check = expect(controls.outcome).rejects.toThrow('interrupted')
  await vi.runAllTimersAsync()
  await check
  expect(run.held.size).toBe(0)
  expect(run.samples).toEqual([])
})
