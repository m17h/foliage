import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { registerViewportHandle, type ViewportHandle } from '@/viewport/handle'
import { beginOpening, cancelOpening, finishOpening, openingProgress, openingScene, useOpening } from './opening'

let loading = { done: 0, total: 0 }
let off: () => void
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame'] })
  vi.stubGlobal('requestAnimationFrame', (fn: (t: number) => void) => setTimeout(() => fn(performance.now()), 16))
  loading = { done: 0, total: 4 }
  off = registerViewportHandle({ loading: () => loading } as unknown as ViewportHandle)
})
afterEach(() => {
  off()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const now = () => useOpening.getState().opening

it('follows the scene’s objects, only ever forward, and goes once the view is there', async () => {
  const token = beginOpening('newtest', 'opening')
  const seen = [openingProgress(now()!)]
  openingScene(token, 'New test')
  seen.push(openingProgress(now()!))
  void finishOpening(token)
  // Not counted yet: the bar waits, it doesn't run ahead.
  seen.push(openingProgress(now()!))
  for (let done = 0; done <= 4; done++) {
    loading = { done, total: 4 }
    await vi.advanceTimersByTimeAsync(100)
    if (now()) seen.push(openingProgress(now()!))
    if (done === 2) expect(now()).toMatchObject({ name: 'New test', step: 'objects', done: 2, total: 4 })
  }
  expect(seen).toEqual([...seen].sort((a, b) => a - b))
  await vi.advanceTimersByTimeAsync(700)
  expect(now()).toBeNull()
})

it('never stays for something that does not arrive, and goes at once when opening failed', async () => {
  const token = beginOpening('Stuck', 'opening')
  void finishOpening(token)
  await vi.advanceTimersByTimeAsync(19_000)
  expect(now()).not.toBeNull()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(now()).toBeNull()
  cancelOpening(beginOpening('Broken', 'copying'))
  expect(now()).toBeNull()
})

it('a project opened meanwhile takes the box over', async () => {
  const first = beginOpening('One', 'opening')
  void finishOpening(first)
  const second = beginOpening('Two', 'making')
  cancelOpening(first)
  openingScene(first, 'One')
  expect(now()).toMatchObject({ name: 'Two', step: 'making' })
  cancelOpening(second)
})
