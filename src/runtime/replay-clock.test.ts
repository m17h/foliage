import { expect, it } from 'vitest'
import { ReplayClock } from './replay-clock'

it('advances only requested ticks, even across a mid-batch load and a final-tick load', () => {
  const clock = new ReplayClock()
  const times: number[] = []
  let blocked = true
  const pump = () => clock.pump((ms) => {
    times.push(ms)
    if (times.length === 4 || times.length === 7) blocked = true
  }, () => blocked)
  clock.request(1, 0)
  expect(pump()).toBeUndefined()
  blocked = false
  expect(pump()).toBe(1)
  expect(times).toEqual([0])
  clock.request(2, 6)
  expect(pump()).toBeUndefined()
  clock.request(3, 12)
  for (let i = 0; i < 100; i++) expect(pump()).toBeUndefined()
  expect(times).toHaveLength(4)
  blocked = false
  expect(pump()).toBeUndefined()
  expect(times).toHaveLength(7)
  blocked = false
  expect(pump()).toBe(2)
  expect(pump()).toBeUndefined()
  expect(times).toEqual(Array.from({ length: 7 }, (_, i) => i * 1000 / 60))
})

it('rejects unbounded or fractional work and resumes at the next tick', () => {
  const clock = new ReplayClock()
  const times: number[] = []
  for (const ticks of [-1, 1.5, NaN, Infinity, 16, 9000]) clock.request(1, ticks)
  clock.request(2, 15)
  expect(clock.pump(t => times.push(t), () => false)).toBe(2)
  expect(times).toHaveLength(16)
  expect(times.at(-1)).toBe(250)
})
