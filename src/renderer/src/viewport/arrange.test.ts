import { describe, expect, it } from 'vitest'
import { arrange, ORDER_LIMIT, type ArrangeItem } from './arrange'

const item = (id: string, order: number, index: number, x = 0, z = 0): ArrangeItem => ({
  id,
  z,
  order,
  index,
  minX: x,
  minY: 0,
  maxX: x + 1,
  maxY: 1,
})

describe('arrange', () => {
  it('brings forward past the next overlapping sprite only', () => {
    const items = [item('a', 0, 0), item('b', 0, 1), item('c', 5, 2), item('far', 9, 3, 10)]
    const result = arrange(items, new Set(['a']), 'forward')
    // b is in front of a (same order, later in the file): a goes just in front of b, still behind c.
    expect(result.orders.get('a')).toBe(1)
  })

  it('sends backward behind the next overlapping sprite', () => {
    const items = [item('a', 0, 0), item('b', 2, 1), item('c', 4, 2)]
    expect(arrange(items, new Set(['c']), 'backward').orders.get('c')).toBe(1)
  })

  it('front and back use the whole layer and keep the selection stacking', () => {
    const items = [item('a', 0, 0), item('b', 1, 1), item('c', 3, 2), item('d', 2, 3)]
    const front = arrange(items, new Set(['a', 'b']), 'front')
    expect(front.orders.get('a')).toBe(4)
    expect(front.orders.get('b')).toBe(5)
    const back = arrange(items, new Set(['c', 'd']), 'back')
    // c was in front of d and stays in front of it, both behind a and b.
    expect(back.orders.get('c')).toBe(-1)
    expect(back.orders.get('d')).toBe(-2)
  })

  it('does nothing when already in front, and other layers are untouched', () => {
    const items = [item('a', 3, 0), item('b', 0, 1), item('bg', 50, 2, 0, -5)]
    const result = arrange(items, new Set(['a']), 'front')
    expect(result.orders.size).toBe(0)
  })

  it('reports sprites on nearer layers that keep covering', () => {
    const items = [item('a', 0, 0), item('fg', 0, 1, 0, 2)]
    const result = arrange(items, new Set(['a']), 'forward')
    expect(result.orders.size).toBe(0)
    expect(result.blockedBy).toEqual(['fg'])
  })

  it('clamps to the order range', () => {
    const items = [item('a', 0, 0), item('b', ORDER_LIMIT, 1)]
    expect(arrange(items, new Set(['a']), 'front').orders.get('a')).toBe(ORDER_LIMIT)
  })
})
