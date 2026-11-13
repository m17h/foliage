import { describe, expect, it } from 'vitest'
import { createBoard } from '@shared/board'
import { buildRequest, changesRequest, mapOutRequest } from './requests'

function board() {
  const doc = createBoard('Intro cutscene')
  doc.cards = [
    { id: 'fade-in', title: 'Fade into the scene', text: '', status: 'ready' },
    { id: 'escape', title: 'Player escapes the castle', text: '', status: 'changes', feedback: 'Too fast' },
    { id: 'control', title: 'Player gets control', text: '', status: 'idea' },
  ]
  return doc
}

const PATH = 'boards/intro-cutscene.board.json'

describe('requests handed to the agent', () => {
  it('names the board file and the cards by id, and asks to mark them built with notes', () => {
    const text = buildRequest(PATH, board(), ['fade-in', 'escape'])
    expect(text).toContain('the plan board "Intro cutscene" (boards/intro-cutscene.board.json)')
    expect(text).toContain('- fade-in: Fade into the scene\n- escape: Player escapes the castle')
    expect(text).toContain('One is marked Needs changes')
    expect(text).toContain('mark it Built and note on it what you made and where')
  })

  it('builds what is ready on the whole board, asking before ideas', () => {
    const text = buildRequest(PATH, board(), [])
    expect(text).toContain('- fade-in: Fade into the scene\n- escape: Player escapes the castle')
    expect(text).not.toContain('- control')
    expect(text).toContain('1 card still marked Idea')
  })

  it('hands over what needs to change, and leaves room to describe an idea', () => {
    const doc = board()
    expect(changesRequest(PATH, doc, doc.cards[1]!)).toContain('What needs to change: Too fast')
    expect(mapOutRequest(PATH, createBoard('Empty'), []).endsWith('My idea: ')).toBe(true)
    expect(mapOutRequest(PATH, doc, ['control'])).toContain('Extend the plan board "Intro cutscene" (boards/intro-cutscene.board.json) from this card:\n- control: Player gets control')
  })
})
