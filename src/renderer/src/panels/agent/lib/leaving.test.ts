import { expect, it } from 'vitest'
import { withLeaving } from './leaving'

const item = (id: string) => ({ id })
const ids = (entries: ReturnType<typeof withLeaving>) => entries.map((e) => `${e.item.id}${e.leaving ? '-' : ''}${e.fresh ? '+' : ''}`)

it('keeps removed entries at their place while they leave, and takes one back that returns', () => {
  const first = new Set(['a', 'b', 'c'])
  const start = withLeaving([], ['a', 'b', 'c'].map(item), first)
  expect(ids(start)).toEqual(['a', 'b', 'c'])
  const without = withLeaving(start, ['a', 'c', 'd'].map(item), first)
  expect(ids(without)).toEqual(['a', 'b-', 'c', 'd+'])
  expect(ids(withLeaving(without, [], first))).toEqual(['a-', 'b-', 'c-', 'd-+'])
  expect(ids(withLeaving(without, ['a', 'b', 'c'].map(item), first))).toEqual(['a', 'b', 'c', 'd-+'])
})
