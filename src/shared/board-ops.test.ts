import { describe, expect, it } from 'vitest'
import { createBoard, type BoardDoc } from './board'
import {
  BoardEditSchema,
  applyBoardEdit,
  connect,
  copyCards,
  diffCards,
  materializeLayout,
  mergeBoards,
  pasteCards,
  reconnect,
  removeCards,
  updateCard,
} from './board-ops'

function intro(): BoardDoc {
  const doc = createBoard('Intro')
  doc.cards = [
    { id: 'fade-in', title: 'Fade into the scene', text: '', status: 'idea' },
    { id: 'escape', title: 'Player escapes the castle', text: '', status: 'idea' },
  ]
  doc.arrows = [{ from: 'fade-in', to: 'escape' }]
  return doc
}

describe('board operations', () => {
  it('updates cards, clearing optional fields with null', () => {
    let doc = updateCard(intro(), 'escape', { status: 'built', note: 'Done', kind: 'story' })
    expect(doc.cards[1]).toMatchObject({ status: 'built', note: 'Done', kind: 'story' })
    doc = updateCard(doc, 'escape', { note: null, kind: null })
    expect(doc.cards[1]).toEqual({ id: 'escape', title: 'Player escapes the castle', text: '', status: 'built' })
    expect(updateCard(doc, 'escape', { status: 'built' })).toBe(doc)
  })

  it('connects, relabels, reconnects and removes', () => {
    let doc = intro()
    doc.cards.push({ id: 'gate', title: 'Gate', text: '', status: 'idea' })
    doc = connect(doc, 'escape', 'gate', 'if the player has the key')
    expect(doc.arrows[1]).toEqual({ from: 'escape', to: 'gate', label: 'if the player has the key' })
    expect(connect(doc, 'escape', 'escape')).toBe(doc)
    doc = connect(doc, 'escape', 'gate', null)
    expect(doc.arrows[1]).toEqual({ from: 'escape', to: 'gate' })
    doc = reconnect(doc, { from: 'escape', to: 'gate' }, { from: 'fade-in', to: 'gate' })
    expect(doc.arrows.map((a) => `${a.from}>${a.to}`)).toEqual(['fade-in>escape', 'fade-in>gate'])
    doc = removeCards(doc, ['fade-in'])
    expect(doc.arrows).toEqual([])
  })

  it('materializes positions once and copies / pastes cards with fresh ids', () => {
    const doc = materializeLayout(intro())
    expect(Object.keys(doc.layout.cards).sort()).toEqual(['escape', 'fade-in'])
    const clip = copyCards(doc, ['fade-in', 'escape'])!
    let n = 0
    const pasted = pasteCards(doc, clip, [1000, 1000], (taken) => {
      let id: string
      do id = `copy-${n++}`
      while (taken.has(id))
      return id
    })
    expect(pasted.ids).toEqual(['copy-0', 'copy-1'])
    expect(pasted.doc.arrows).toContainEqual({ from: 'copy-0', to: 'copy-1' })
    expect(pasted.doc.layout.cards['copy-0']).toEqual([1000, 1000])
  })
})

describe('agent edits', () => {
  it('adds a branching chain in one call, by title or id, with positions', () => {
    const result = applyBoardEdit(materializeLayout(intro()), {
      add: [
        { title: 'Through the gate', after: 'escape', label: 'if the player has the key' },
        { title: 'Climb the wall', after: 'Player escapes the castle', label: 'otherwise' },
        { id: 'reveal', title: 'Fade out and back in: the castle is gone', after: 'through-the-gate' },
      ],
      connect: [{ from: 'climb-the-wall', to: 'reveal' }],
      update: [{ id: 'fade-in', status: 'built', note: 'IntroCutscene on Game', links: ['behavior:IntroCutscene', 'gate@scenes/castle.scene.json'] }],
    })
    expect(result.added.map((a) => a.id)).toEqual(['through-the-gate', 'climb-the-wall', 'reveal'])
    expect(result.changed).toEqual(['fade-in'])
    expect(result.doc.arrows).toContainEqual({ from: 'escape', to: 'climb-the-wall', label: 'otherwise' })
    expect(result.doc.cards[0]!.links).toEqual(['behavior:IntroCutscene', 'entity:gate@scenes/castle.scene.json'])
    for (const id of ['through-the-gate', 'climb-the-wall', 'reveal']) expect(result.doc.layout.cards[id]).toBeDefined()
    expect(result.summary).toBe('Added 3 cards (through-the-gate, climb-the-wall, reveal), updated 1 card, connected 1 arrow.')
  })

  it('fails the whole edit with a helpful message on a wrong reference', () => {
    const doc = intro()
    expect(() => applyBoardEdit(doc, { add: [{ title: 'X' }], update: [{ id: 'nope', status: 'built' }] })).toThrow(/"nope" is not a card on this board\. Card ids: fade-in, escape/)
    expect(() => applyBoardEdit(doc, { add: [{ id: 'escape', title: 'Again' }] })).toThrow(/already exists/)
    expect(() => applyBoardEdit(doc, { update: [{ id: 'fade-in', links: ['not a link at all ::'] }] })).not.toThrow()
    expect(doc.cards).toHaveLength(2)
  })

  it('creates sections on the fly and validates the schema strictly', () => {
    const result = applyBoardEdit(intro(), { add: [{ title: 'Credits', section: 'Ending' }], arrange: 'down' })
    expect(result.doc.sections).toEqual([{ id: 'ending', title: 'Ending' }])
    expect(result.doc.layout.direction).toBe('down')
    expect(BoardEditSchema.safeParse({ add: [{ title: 'x', x: 1 }] }).success).toBe(false)
    expect(BoardEditSchema.safeParse({ update: [{ id: 'a', status: 'done' }] }).success).toBe(false)
  })
})

describe('mergeBoards', () => {
  it('keeps the user’s unsaved edit and the agent’s file change', () => {
    const base = intro()
    const ours = updateCard(base, 'fade-in', { text: 'Black screen, birdsong.' })
    const theirs = applyBoardEdit(base, { update: [{ id: 'escape', status: 'built', note: 'Escape cutscene' }], add: [{ title: 'Gate', after: 'escape' }] }).doc
    const merged = mergeBoards(base, ours, theirs)
    expect(merged.cards.find((c) => c.id === 'fade-in')!.text).toBe('Black screen, birdsong.')
    expect(merged.cards.find((c) => c.id === 'escape')!.status).toBe('built')
    expect(merged.cards.map((c) => c.id)).toContain('gate')
    expect(merged.arrows).toContainEqual({ from: 'escape', to: 'gate' })
  })

  it('lets the file win conflicts, except on the card being edited', () => {
    const base = intro()
    const ours = updateCard(base, 'escape', { title: 'Mine' })
    const theirs = updateCard(base, 'escape', { title: 'Theirs' })
    expect(mergeBoards(base, ours, theirs).cards[1]!.title).toBe('Theirs')
    expect(mergeBoards(base, ours, theirs, new Set(['escape'])).cards[1]!.title).toBe('Mine')
  })

  it('handles deletions on either side', () => {
    const base = intro()
    const theirs = removeCards(base, ['escape'])
    expect(mergeBoards(base, base, theirs).cards).toHaveLength(1)
    // We changed a card they deleted: ours survives.
    const ours = updateCard(base, 'escape', { text: 'Still needed' })
    expect(mergeBoards(base, ours, theirs).cards.map((c) => c.id)).toEqual(['fade-in', 'escape'])
  })

  it('reports what changed for highlighting', () => {
    const before = intro()
    const after = applyBoardEdit(before, { add: [{ title: 'Gate', after: 'escape' }], update: [{ id: 'fade-in', status: 'ready' }] }).doc
    expect(diffCards(before, after)).toEqual({ added: ['gate'], changed: ['fade-in'] })
  })
})
