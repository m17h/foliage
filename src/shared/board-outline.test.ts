import { describe, expect, it } from 'vitest'
import { createBoard } from './board'
import { boardOutline, readingOrder } from './board-outline'

function intro() {
  const doc = createBoard('Intro cutscene')
  doc.description = 'The first minute of the game.'
  doc.cards = [
    { id: 'control', title: 'Player gets control', text: '', status: 'idea' },
    { id: 'fade-in', title: 'Fade into the scene', text: 'Black screen; the picture fades in over two seconds.', status: 'built', kind: 'cutscene', note: 'IntroCutscene behavior on the Game entity.', links: ['behavior:IntroCutscene', 'entity:game'] },
    { id: 'escape', title: 'Player escapes the castle', text: '', status: 'changes', feedback: 'Too fast; let the camera linger.' },
    { id: 'gate', title: 'Through the gate', text: '', status: 'ready' },
    { id: 'wall', title: 'Climbs the wall', text: '', status: 'idea' },
  ]
  doc.arrows = [
    { from: 'fade-in', to: 'escape' },
    { from: 'escape', to: 'gate', label: 'if the player has the key' },
    { from: 'escape', to: 'wall', label: 'otherwise' },
    { from: 'gate', to: 'control' },
    { from: 'wall', to: 'control' },
  ]
  doc.layout.cards = { control: [900, 0], 'fade-in': [0, 0] }
  return doc
}

describe('board outline for agents', () => {
  it('reads in arrow order with statuses, notes, links and conditions, and no coordinates', () => {
    const text = boardOutline(intro(), 'boards/intro-cutscene.board.json')
    expect(text).toBe(`Board "Intro cutscene" (boards/intro-cutscene.board.json)
The first minute of the game.
5 cards: 2 idea, 1 ready, 1 built, 1 changes. Arrows: "-> id (condition)".

- fade-in [built, cutscene] Fade into the scene
  Black screen; the picture fades in over two seconds.
  Built: IntroCutscene behavior on the Game entity.
  Links: behavior:IntroCutscene, entity:game
  -> escape
- escape [changes] Player escapes the castle
  Needs to change: Too fast; let the camera linger.
  -> gate (if the player has the key)
  -> wall (otherwise)
- gate [ready] Through the gate
  -> control
- control [idea] Player gets control
- wall [idea] Climbs the wall
  -> control`)
    expect(text).not.toMatch(/900|layout/)
  })

  it('shows a few cards with what leads to them, and groups sections', () => {
    const doc = intro()
    doc.sections = [{ id: 'act-1', title: 'Act 1' }]
    doc.cards[1]!.section = 'act-1'
    const text = boardOutline(doc, 'b.board.json', { cards: ['escape', 'ghost'], brief: true })
    expect(text).toContain('Not on this board: ghost.')
    expect(text).toContain('- escape [changes] Player escapes the castle\n  -> gate (if the player has the key)\n  -> wall (otherwise)\n  <- fade-in')
    expect(text).not.toContain('Needs to change')
    const full = boardOutline(doc, 'b.board.json')
    expect(full).toContain('## Not in a section')
    expect(full).toContain('## Act 1 [section act-1]\n- fade-in [built, cutscene]')
  })

  it('visits every card even in cycles', () => {
    const doc = intro()
    doc.arrows.push({ from: 'control', to: 'fade-in' })
    expect(readingOrder(doc).map((c) => c.id).sort()).toEqual(['control', 'escape', 'fade-in', 'gate', 'wall'])
  })
})
