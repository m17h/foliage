import { afterEach, expect, it, vi } from 'vitest'
import { waitForPlayState } from './wait-for-state'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('observes an answer and times out without animation frames', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', () => 7)
  const cancel = vi.fn()
  vi.stubGlobal('cancelAnimationFrame', cancel)
  let ready = false
  const ok = waitForPlayState(() => ready, 500)
  ready = true
  await vi.advanceTimersByTimeAsync(50)
  expect(await ok).toBe(true)
  expect(cancel).toHaveBeenCalledWith(7)
  const timeout = waitForPlayState(() => false, 120)
  await vi.advanceTimersByTimeAsync(120)
  expect(await timeout).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})

it('drops the timer as soon as the animation frame shows the requested state', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 5))
  let ready = false
  const ok = waitForPlayState(() => ready, 100)
  ready = true
  await vi.advanceTimersByTimeAsync(5)
  expect(await ok).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})
