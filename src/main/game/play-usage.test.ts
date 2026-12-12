import { expect, it } from 'vitest'
import { PlayUsage } from './play-usage'

it('separates recent Play reads by project and rejects stale and inspector frames', () => {
  const history = new PlayUsage()
  history.start('game', 'age-game-play-1')
  history.loaded('game', 'age-game-play-1', 'old.png')
  history.start('copy', 'age-game-play-2')
  history.loaded('copy', 'age-game-play-1', 'old.png')
  history.start('game', 'age-game-inspect-3')
  history.loaded('game', 'age-game-inspect-3', 'thumbnail.png')
  expect(history.saw('copy', 'old.png')).toBe(false)
  expect(history.saw('game', 'old.png')).toBe(true)
  expect(history.saw('game', 'thumbnail.png')).toBe(false)
  history.start('game', 'age-game-play-4')
  history.loaded('game', 'age-game-play-1', 'old.png')
  expect(history.saw('game', 'old.png')).toBe(false)
})

it('bounds path and project retention', () => {
  const history = new PlayUsage()
  const frame = 'age-game-play-1'
  history.start('a', frame)
  history.loaded('a', frame, 'a'.repeat(1025))
  for (let i = 0; i <= 4096; i++) history.loaded('a', frame, String(i))
  expect(history.saw('a', '4095')).toBe(true)
  expect(history.saw('a', '4096')).toBe(false)
  for (const name of 'bcde') history.start(name, frame)
  expect(history.saw('a', '0')).toBe(false)
})
