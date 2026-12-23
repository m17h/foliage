import { afterEach, expect, it, vi } from 'vitest'
import type { GameMessage } from '@shared/play'
import { PlayHands, type HandsContext } from './hands'

afterEach(() => vi.restoreAllMocks())

it('counts the time the game ran, not the time it stood still in one long frame', () => {
  let now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const posted: GameMessage[] = []
  const hands = new PlayHands({ post: (message: GameMessage) => posted.push(message) } as unknown as HandsContext)
  hands.ask(7, { do: 'pass', ms: 420 })
  const frames = (n: number, ms: number) => { for (let i = 0; i < n; i++) { now += ms; hands.frame() } }
  frames(10, 16)
  // Two seconds for one shader: worth one long frame.
  frames(1, 2000)
  frames(9, 16)
  expect(posted).toEqual([])
  frames(1, 16)
  expect(posted).toEqual([{ type: 'hands', requestId: 7, ok: true, said: '' }])
  frames(5, 16)
  expect(posted).toHaveLength(1)
})
