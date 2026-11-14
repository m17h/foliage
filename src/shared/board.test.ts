import { describe, expect, it } from 'vitest'
import {
  boardPathFor,
  createBoard,
  formatLink,
  normalizeBoard,
  parseBoard,
  parseLink,
  serializeBoard,
  slugify,
  titleFromBoardPath,
  validateBoard,
} from './board'

describe('board files', () => {
  it('round-trips a board exactly and keeps layout at the end', () => {
    const doc = createBoard('Intro cutscene')
    doc.cards = [
      { id: 'fade-in', title: 'Fade into the scene', text: 'Slow fade with birdsong.', status: 'built', note: 'IntroCutscene on Game.', links: ['behavior:IntroCutscene'] },
      { id: 'escape', title: 'Player escapes the castle', text: '', status: 'ready', kind: 'story', color: 'blue' },
    ]
    doc.arrows = [{ from: 'fade-in', to: 'escape', label: 'after 2 seconds' }]
    doc.layout.cards = { 'fade-in': [0, 0], escape: [344, 0] }
    const text = serializeBoard(doc)
    const parsed = parseBoard(text)
    expect(parsed.ok && parsed.warnings).toEqual([])
    expect(parsed.ok && parsed.doc).toEqual(doc)
    expect(serializeBoard((parsed as { doc: typeof doc }).doc)).toBe(text)
    // Content first, coordinates last; empty optional fields left out.
    expect(text.indexOf('"layout"')).toBeGreaterThan(text.indexOf('"arrows"'))
    expect(text).not.toContain('"text": ""')
    expect(text).toContain('"fade-in": [0, 0]')
  })

  it('reads a hand-written board without ids or positions and with a dangling arrow', () => {
    const parsed = normalizeBoard({
      title: 'Quest',
      cards: [
        'Get the quest',
        { title: 'Find the cave', status: 'todo', text: ['Up the hill.', 'Past the bridge.'] },
        { id: 'boss', title: 'Fight the boss', status: 'Done', color: 'violet', next: ['reward', { to: 'Get the quest', label: 'if the player loses' }] },
        { title: 'Reward', section: 'Ending', status: 'shiny' },
      ],
      arrows: [
        { from: 'get-the-quest', to: 'find-the-cave' },
        { from: 'find-the-cave', to: 'boss' },
        { from: 'boss', to: 'ghost' },
        'find-the-cave -> boss',
      ],
    })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const { doc, warnings } = parsed
    expect(doc.cards.map((c) => c.id)).toEqual(['get-the-quest', 'find-the-cave', 'boss', 'reward'])
    expect(doc.cards.map((c) => c.status)).toEqual(['idea', 'ready', 'built', 'idea'])
    expect(doc.cards[1]!.text).toBe('Up the hill.\nPast the bridge.')
    expect(doc.cards[2]!.color).toBe('purple')
    expect(doc.sections).toEqual([{ id: 'ending', title: 'Ending' }])
    expect(doc.cards[3]!.section).toBe('ending')
    expect(doc.arrows).toEqual([
      { from: 'boss', to: 'reward' },
      { from: 'boss', to: 'get-the-quest', label: 'if the player loses' },
      { from: 'get-the-quest', to: 'find-the-cave' },
      { from: 'find-the-cave', to: 'boss' },
    ])
    expect(doc.layout.cards).toEqual({})
    expect(warnings.some((w) => w.includes('"ghost"') && w.includes('dropped'))).toBe(true)
    expect(warnings.some((w) => w.includes('"shiny"'))).toBe(true)
  })

  it('repairs duplicate ids and keeps arrows written against renamed ids', () => {
    const parsed = normalizeBoard({
      cards: [
        { id: 'A Card', title: 'One' },
        { id: 'a-card', title: 'Two' },
      ],
      arrows: [{ from: 'A Card', to: 'two' }],
      layout: { cards: { 'A Card': [10, 20], 'a-card-2': { x: 5, y: 6 } } },
    }, 'Fallback')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.doc.title).toBe('Fallback')
    expect(parsed.doc.cards.map((c) => c.id)).toEqual(['a-card', 'two'])
    expect(parsed.warnings.some((w) => w.includes('used twice'))).toBe(true)
    expect(parsed.doc.arrows).toEqual([{ from: 'a-card', to: 'two' }])
    expect(parsed.doc.layout.cards).toEqual({ 'a-card': [10, 20] })
  })

  it('refuses things that are not boards, and newer versions', () => {
    expect(parseBoard('{ nope').ok).toBe(false)
    expect(parseBoard('[]').ok).toBe(false)
    expect(parseBoard(JSON.stringify({ format: 'foliage.scene', cards: [] })).ok).toBe(false)
    const newer = parseBoard(JSON.stringify({ format: 'foliage.board', version: 9, cards: [] }))
    expect(!newer.ok && newer.error).toContain('newer version')
  })

  it('validates what code builds: arrows must point at cards, no duplicates', () => {
    const doc = createBoard('B')
    doc.cards = [{ id: 'a', title: 'A', text: '', status: 'idea' }]
    expect(validateBoard({ ...doc, arrows: [{ from: 'a', to: 'b' }] }).ok).toBe(false)
    expect(validateBoard({ ...doc, cards: [...doc.cards, ...doc.cards] }).ok).toBe(false)
    expect(validateBoard(doc).ok).toBe(true)
  })

  it('reads and writes link strings', () => {
    expect(parseLink('entity:gate@scenes/castle.scene.json')).toEqual({ kind: 'entity', target: 'gate', scene: 'scenes/castle.scene.json' })
    expect(parseLink('scenes/intro.scene.json')).toEqual({ kind: 'scene', target: 'scenes/intro.scene.json' })
    expect(parseLink('behaviors\\Intro.ts')).toEqual({ kind: 'file', target: 'behaviors/Intro.ts' })
    expect(parseLink({ type: 'behavior', name: 'IntroCutscene' })).toEqual({ kind: 'behavior', target: 'IntroCutscene' })
    expect(parseLink('')).toBeNull()
    expect(formatLink({ kind: 'entity', target: 'gate', scene: 'scenes/castle.scene.json' })).toBe('entity:gate@scenes/castle.scene.json')
  })

  it('names board files from titles and titles from file names', () => {
    const taken = new Set(['boards/intro-cutscene.board.json'])
    expect(boardPathFor('Intro cutscene!', taken)).toBe('boards/intro-cutscene-2.board.json')
    expect(boardPathFor('Quêtes', new Set())).toBe('boards/quetes.board.json')
    expect(titleFromBoardPath('boards/main_quest-line.board.json')).toBe('Main quest line')
    expect(slugify('Player character escapes the castle')).toBe('player-character-escapes')
    expect(slugify('Fades out and back in: the castle has disappeared')).toBe('fades-out-and-back')
  })
})
