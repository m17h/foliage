import { afterEach, describe, expect, it, vi } from 'vitest'
import { observeReplay } from './observe'

const fake = vi.hoisted(() => ({
  token: 4, hash: 'first', count: 2,
  photo: vi.fn(async () => ({ base64: 'picture' })),
}))
vi.mock('@/store/play', () => ({
  playStore: { getState: () => ({
    status: 'playing',
    snapshot: async () => ({ scene: 'level', entities: [], time: 0, frame: 1, truncated: false }),
  }) },
}))
vi.mock('../controller', () => ({
  replayBuild: () => ({ scene: 'level', id: 5, hash: fake.hash }),
  currentSession: () => ({ buildId: 5, hash: fake.hash }),
  playRunToken: () => fake.token,
  captureGameCanvas: fake.photo,
}))
vi.mock('../trace-store', () => ({
  useTraceStore: { getState: () => ({
    lost: 0, entries: [{ kind: 'emit', event: 'jump', t: 1, count: fake.count, seq: 1 }],
  }) },
}))

afterEach(() => {
  fake.photo.mockClear()
  fake.hash = 'first'
  fake.count = 2
  vi.useRealTimers()
})

describe('replay observation', () => {
  it('rejects a changed starting scene before reading a frame', () => {
    expect(() => observeReplay('wrong').onReady()).toThrow('starting scene changed')
    expect(fake.photo).not.toHaveBeenCalled()
  })

  it('counts new occurrences without duplicating the previous batch and marks a mixed build', async () => {
    vi.useFakeTimers()
    const observer = observeReplay('level')
    observer.onReady()
    await observer.sample(0)
    fake.count++
    fake.hash = 'rebuild'
    await observer.sample(250)
    observer.dispose()
    const { run } = observer
    expect(run.moments[0]?.events[0]?.text).toContain('×2')
    expect(run.moments[1]?.events[0]?.text).not.toContain('×')
    expect(run.partial).toBe(true)
    expect(run.error).toContain('code changed')
    expect(run.build.hash).toBe('first')
  })

  it('bounds in-flight capture and discards a late response from a replaced frame', async () => {
    vi.useFakeTimers()
    let finish!: (photo: { base64: string }) => void
    fake.photo.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const observer = observeReplay('level')
    observer.onReady()
    const pending = observer.sample(0)
    await vi.advanceTimersByTimeAsync(3000)
    expect(fake.photo).toHaveBeenCalledTimes(1)
    fake.token++
    finish({ base64: 'stale' })
    await pending
    observer.dispose()
    expect(observer.run.moments).toEqual([])
    expect(observer.run.partial).toBe(true)
  })
})
