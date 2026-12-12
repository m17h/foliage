import { expect, it } from 'vitest'
import { replayRandom, replaySeedFrom } from './replay-seed'

it('only enables replay randomness on explicit editor Play requests', () => {
  expect(replaySeedFrom(new URLSearchParams('mode=play&replay=0'), true)).toBe(0)
  expect(replaySeedFrom(new URLSearchParams('mode=play&replay=7'), false)).toBeUndefined()
  for (const query of ['mode=inspect&replay=1', 'mode=play', 'mode=play&replay=-1', 'mode=play&replay=4294967296']) {
    expect(replaySeedFrom(new URLSearchParams(query), true)).toBeUndefined()
  }
  const values = (seed: number) => Array.from({ length: 50 }, replayRandom(seed))
  expect(values(0)).toEqual(values(0))
  expect(values(0)).not.toEqual(values(1))
  expect(values(1).every((n) => n >= 0 && n < 1)).toBe(true)
})
