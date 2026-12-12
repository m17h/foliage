import { afterEach, expect, it, vi } from 'vitest'
import { buildKitSheet, type KitItemDef } from './item'
import { obtainSheet, setKitSheetMaker, toSheetData } from './sheet-cache'
import { box } from './shapes'

const prop: KitItemDef = {
  id: 'box', category: 'items', name: 'Box', tags: [],
  model: () => [box([0, 0, 0], [0.2, 0.2, 0.2], { mat: 'wood' })],
}
const animation = { ...prop, anims: { walk: { frames: 2, fps: 8 } } }
const build = (key: string, def: KitItemDef) => obtainSheet(key, def, 'classic', 'top')
afterEach(() => setKitSheetMaker(null))

it.each([false, true])('serializes each worker, with a separate animation worker when enabled (%s)', async (parallel) => {
  let finish!: () => void
  const first = new Promise<void>((resolve) => { finish = resolve })
  const calls: string[] = []
  const data = toSheetData(buildKitSheet(prop, 'classic', 'top'))
  setKitSheetMaker(async (value, _palette, lane) => {
    calls.push(value + lane)
    if (value === 'a') await first
    return data
  }, parallel)
  const jobs = [build('a', animation), build('b', animation), build('c', prop)]
  try {
    await vi.waitFor(() => expect(calls).toHaveLength(parallel ? 2 : 1))
    expect(calls).toEqual(parallel ? ['a1', 'c0'] : ['a0'])
  } finally {
    finish()
    await Promise.all(jobs)
  }
  expect(calls).toEqual(parallel ? ['a1', 'c0', 'b1'] : ['a0', 'b0', 'c0'])
})

it('falls back to the same pixels after worker failure and lets the next job run', async () => {
  const maker = vi.fn().mockRejectedValue(new Error('worker stopped'))
  setKitSheetMaker(maker, true)
  const [one, two] = await Promise.all([build('a', prop), build('b', prop)])
  const expected = buildKitSheet(prop, 'classic', 'top')
  expect(maker).toHaveBeenCalledTimes(2)
  expect(one.image).toEqual(expected.image)
  expect(two.normal).toEqual(expected.normal)
})
