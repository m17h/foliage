import { describe, expect, it } from 'vitest'
import { createBoard, type BoardDoc } from './board'
import { CARD_HEIGHT, CARD_WIDTH, autoLayout, resolveLayout, sectionFrames, slotAfter, type Point } from './board-layout'

function board(cards: string[], arrows: [string, string][], sections: Record<string, string> = {}): BoardDoc {
  const doc = createBoard('Test')
  doc.cards = cards.map((id) => ({ id, title: id, text: '', status: 'idea', ...(sections[id] ? { section: sections[id] } : {}) }))
  doc.arrows = arrows.map(([from, to]) => ({ from, to }))
  doc.sections = [...new Set(Object.values(sections))].map((id) => ({ id, title: id }))
  return doc
}

function overlapping(positions: Record<string, Point>): string[] {
  const ids = Object.keys(positions)
  const hits: string[] = []
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = positions[ids[i]!]!
      const b = positions[ids[j]!]!
      if (a[0] < b[0] + CARD_WIDTH && a[0] + CARD_WIDTH > b[0] && a[1] < b[1] + CARD_HEIGHT && a[1] + CARD_HEIGHT > b[1]) hits.push(`${ids[i]}/${ids[j]}`)
    }
  }
  return hits
}

/** The owner's intro: fade in -> escape -> (gate | wall) -> fade out -> control. */
const intro = () =>
  board(['fade-in', 'escape', 'gate', 'wall', 'reveal', 'control'], [
    ['fade-in', 'escape'],
    ['escape', 'gate'],
    ['escape', 'wall'],
    ['gate', 'reveal'],
    ['wall', 'reveal'],
    ['reveal', 'control'],
  ])

/** A 60-card quest line in three acts with branches every few steps. */
function questLine(): BoardDoc {
  const ids: string[] = []
  const arrows: [string, string][] = []
  const sections: Record<string, string> = {}
  let previous: string | null = null
  for (let i = 0; i < 44; i++) {
    const id = `step-${i}`
    ids.push(id)
    sections[id] = `act-${Math.floor(i / 14) + 1}`
    if (previous) arrows.push([previous, id])
    if (i % 5 === 2) {
      const a = `${id}-a`
      const b = `${id}-b`
      ids.push(a, b)
      sections[a] = sections[id]!
      sections[b] = sections[id]!
      arrows.push([id, a], [id, b])
      previous = null
      const join = `step-${i + 1}`
      arrows.push([a, join], [b, join])
      continue
    }
    previous = id
  }
  return board(ids, arrows.filter(([, to]) => ids.includes(to)), sections)
}

describe('autoLayout', () => {
  it('lays a chain out in one straight row, left to right', () => {
    const positions = autoLayout(board(['a', 'b', 'c'], [['a', 'b'], ['b', 'c']]))
    expect(positions.a![1]).toBe(positions.b![1])
    expect(positions.b![1]).toBe(positions.c![1])
    expect(positions.a![0]).toBeLessThan(positions.b![0])
    expect(positions.b![0]).toBeLessThan(positions.c![0])
  })

  it('fans branches out around the card they come from and joins them again', () => {
    const positions = autoLayout(intro())
    expect(overlapping(positions)).toEqual([])
    expect(positions.gate![0]).toBe(positions.wall![0])
    expect(positions.gate![1]).not.toBe(positions.wall![1])
    // The escape card sits between its two ways, the reveal card between the two ways into it.
    const middle = (positions.gate![1] + positions.wall![1]) / 2
    expect(positions.escape![1]).toBeCloseTo(middle, 0)
    expect(positions.reveal![1]).toBeCloseTo(middle, 0)
    expect(positions.control![0]).toBeGreaterThan(positions.reveal![0])
  })

  it('flows top to bottom when asked', () => {
    const positions = autoLayout(intro(), 'down')
    expect(overlapping(positions)).toEqual([])
    expect(positions.escape![1]).toBeGreaterThan(positions['fade-in']![1])
    expect(positions.gate![1]).toBe(positions.wall![1])
  })

  it('is stable and handles cycles, loose cards and big boards without overlaps', () => {
    const quest = questLine()
    expect(quest.cards.length).toBeGreaterThanOrEqual(60)
    const first = autoLayout(quest)
    expect(autoLayout(quest)).toEqual(first)
    expect(overlapping(first)).toEqual([])
    // Section frames do not overlap each other.
    const frames = sectionFrames(quest, first)
    for (let i = 0; i < frames.length; i++) {
      for (let j = i + 1; j < frames.length; j++) {
        const a = frames[i]!
        const b = frames[j]!
        const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
        expect(overlap, `${a.id} / ${b.id}`).toBe(false)
      }
    }
    const cyclic = board(['a', 'b', 'c', 'loose-1', 'loose-2'], [['a', 'b'], ['b', 'c'], ['c', 'a']])
    const positions = autoLayout(cyclic)
    expect(Object.keys(positions)).toHaveLength(5)
    expect(overlapping(positions)).toEqual([])
  })

  it('starts the content at 0, 0', () => {
    const positions = autoLayout(intro())
    expect(Math.min(...Object.values(positions).map((p) => p[0]))).toBe(0)
    expect(Math.min(...Object.values(positions).map((p) => p[1]))).toBe(0)
  })
})

describe('resolveLayout', () => {
  it('keeps stored positions and places new cards next to what they connect to', () => {
    const doc = intro()
    doc.layout.cards = autoLayout(doc)
    doc.cards.push({ id: 'credits', title: 'Credits', text: '', status: 'idea' }, { id: 'orphan', title: 'Orphan', text: '', status: 'idea' })
    doc.arrows.push({ from: 'control', to: 'credits' })
    const positions = resolveLayout(doc)
    for (const [id, p] of Object.entries(doc.layout.cards)) expect(positions[id]).toEqual(p)
    expect(positions.credits![0]).toBeGreaterThan(positions.control![0])
    expect(positions.credits![1]).toBe(positions.control![1])
    expect(positions.orphan).toBeDefined()
    expect(overlapping(positions)).toEqual([])
  })

  it('arranges a board with no positions at all', () => {
    expect(resolveLayout(intro())).toEqual(autoLayout(intro()))
  })

  it('finds a free slot for a second way out of a card', () => {
    const doc = intro()
    const positions = autoLayout(doc)
    const slot = slotAfter(doc, positions, 'escape')
    expect(slot[0]).toBe(positions.gate![0])
    expect(overlapping({ ...positions, slot })).toEqual([])
  })
})
