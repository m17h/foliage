import { describe, expect, it } from 'vitest'
import { boxOnView, pictureArea, within } from './boxes'
import { compact, point } from './facts'
import { matchMentions, mentionAt, type MentionItem } from './mention'

describe('boxes on the screen', () => {
  const flat = (p: readonly number[]) => ({ x: p[0]! * 10, y: 100 - p[1]! * 10 })

  it('covers the bounds, inside the view', () => {
    expect(boxOnView({ min: [1, 1, 0], max: [3, 2, 0] }, flat, 200, 100)).toEqual({ x: 10, y: 80, width: 20, height: 10 })
    expect(boxOnView({ min: [-5, 0, 0], max: [2, 2, 0] }, flat, 200, 100)).toEqual({ x: 0, y: 80, width: 20, height: 20 })
    expect(boxOnView({ min: [50, 0, 0], max: [60, 2, 0] }, flat, 200, 100)).toBeNull()
    expect(boxOnView({ min: [0, 0, 0], max: [1, 1, 1] }, () => null, 200, 100)).toBeNull()
  })

  it('a picture shows the thing with its surroundings and never leaves the view', () => {
    const view = { x: 100, y: 50, width: 800, height: 600 }
    const small = pictureArea({ x: 110, y: 60, width: 20, height: 20 }, view)
    expect(small).toEqual({ x: 100, y: 50, width: 360, height: 240 })
    expect(pictureArea({ x: 100, y: 50, width: 800, height: 600 }, view)).toEqual(view)
    expect(within(small, view)).toEqual(small)
  })
})

describe('values told to the agent', () => {
  it('are rounded, and long ones told by their size', () => {
    expect(point([1.23456, -0.0001, 3])).toEqual([1.23, 0, 3])
    expect(compact({ tiles: Array.from({ length: 900 }, () => 1), size: 0.123456, name: 'x'.repeat(300) })).toEqual({ tiles: '(900 values)', size: 0.123, name: `${'x'.repeat(160)}… (300 characters)` })
    expect(compact({ a: { b: { c: 1 } } }, 1)).toEqual({ a: '(1 settings)' })
  })
})

describe('"@" while writing', () => {
  const item = (name: string): MentionItem => ({ key: name, kind: 'object', ref: {}, name, note: '' })

  it('starts at a word, not inside one (an email address)', () => {
    expect(mentionAt('make @cra', 9)).toEqual({ start: 5, query: 'cra' })
    expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' })
    expect(mentionAt('me@home', 7)).toBeNull()
    expect(mentionAt('make @cra big', 13)).toBeNull()
  })

  it('finds names that start with it first, then words inside, then anywhere', () => {
    const items = ['Old crate', 'Scrap', 'Crate 3', 'Tree', 'big-crab.png'].map(item)
    expect(matchMentions(items, 'cra').map((i) => i.name)).toEqual(['Crate 3', 'Old crate', 'big-crab.png', 'Scrap'])
    expect(matchMentions(items, 'crate3').map((i) => i.name)).toEqual(['Crate 3'])
    expect(matchMentions(items, '', 2)).toHaveLength(2)
  })
})
