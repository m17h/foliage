import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { BoardEditSchema } from '../../shared/board-ops'
import { BOARD_GUIDE, buildEngineGuideFile } from '../../shared/agent-guide'
import { boardSchemas, boardTools, renderListing } from './board-tools'
import { toolLabel, userPrompt } from './mapping'
import { needsApproval } from './permissions'

describe('board tools', () => {
  it('accept what the editor accepts, and nothing it would refuse', () => {
    const edit = z.object(boardSchemas.edit_board)
    const valid = {
      board: 'boards/intro.board.json',
      edit: {
        add: [{ title: 'Through the gate', after: 'escape', label: 'if the player has the key', status: 'idea' }],
        update: [{ id: 'fade-in', status: 'built', note: 'IntroCutscene on Game', links: ['behavior:IntroCutscene'], kind: null }],
        connect: [{ from: 'a', to: 'b', label: null }],
        arrange: 'right',
      },
    }
    const parsed = edit.parse(valid)
    expect(BoardEditSchema.safeParse(parsed.edit).success).toBe(true)
    expect(edit.safeParse({ ...valid, edit: { add: [{ title: 'x', position: [1, 2] }] } }).success).toBe(false)
    expect(edit.safeParse({ ...valid, edit: { update: [{ id: 'a', status: 'done' }] } }).success).toBe(false)
    expect(edit.safeParse({ ...valid, edit: { add: [{ id: 'Not An Id!', title: 'x' }] } }).success).toBe(false)
    const status = z.object(boardSchemas.set_card_status)
    expect(status.safeParse({ board: 'b', cards: [] }).success).toBe(false)
    expect(status.safeParse({ board: 'b', cards: [{ id: 'a', status: 'built', note: 'n', links: ['entity:player'] }] }).success).toBe(true)
  })

  it('read_board lists the boards without a board, reads one, or opens it for the user', async () => {
    const calls: [string, unknown][] = []
    const invoke = (async (m: string, params: unknown) => { calls.push([m, params]); return m === 'board.list' ? { boards: [], open: null, selection: [] } : m === 'board.show' ? { path: 'boards/a.board.json', selection: ['x'] } : { outline: 'A', warnings: [] } }) as never
    const read = boardTools(invoke).find((t) => t.name === 'read_board')!.handler as (a: unknown, e: unknown) => Promise<{ isError?: boolean; content: { text: string }[] }>
    expect((await read({}, {})).content[0]!.text).toMatch(/no boards yet/)
    await read({ board: 'A', brief: true }, {})
    expect((await read({ board: 'A', show: true, cards: ['x'] }, {})).content[0]!.text).toBe('Showing boards/a.board.json with x selected.')
    expect((await read({ cards: ['x'] }, {})).isError).toBe(true)
    expect(calls).toEqual([['board.list', {}], ['board.read', { board: 'A', brief: true }], ['board.show', { board: 'A', cards: ['x'] }]])
  })

  it('render listings as short text', () => {
    expect(renderListing({ boards: [], open: null, selection: [] })).toMatch(/no boards yet/)
    expect(renderListing({
      boards: [{ path: 'boards/intro.board.json', title: 'Intro', cards: 3, counts: { idea: 1, ready: 0, building: 0, built: 2, changes: 0 } }],
      open: 'boards/intro.board.json',
      selection: ['escape'],
    })).toBe('Boards:\n- boards/intro.board.json "Intro": 3 cards (1 idea, 2 built)\nThe user has boards/intro.board.json open with escape selected.')
  })

  it('are engine tools: titled, never asking for permission', () => {
    expect(toolLabel('mcp__engine__read_board', { board: 'Intro' }, '/p')).toEqual({ kind: 'engine', title: 'Read board "Intro"' })
    expect(toolLabel('mcp__engine__set_card_status', { board: 'Intro' }, '/p').title).toBe('Update cards on "Intro"')
    expect(needsApproval('mcp__engine__edit_board', {}, 'ask', '/p')).toBe(false)
  })

  it('pass the open board and selected cards in the turn context, compactly', () => {
    const base = { threadId: 't', provider: 'claude' as const, text: 'make this card more dramatic', permissionMode: 'ask' as const, model: null }
    const prompt = userPrompt({
      ...base,
      context: { scenePath: 'scenes/main.scene.json', selection: [], board: { path: 'boards/intro.board.json', title: 'Intro', open: true, cards: [{ id: 'escape', title: 'Player escapes', status: 'idea' }] } },
    })
    expect(prompt).toContain('"board":{"path":"boards/intro.board.json","title":"Intro","open":true,"selectedCards":[{"id":"escape","title":"Player escapes","status":"idea"}]}')
    expect(userPrompt({ ...base, context: { scenePath: null, selection: [], board: null } })).not.toContain('board')
  })

  it('are explained in the engine reference', () => {
    expect(BOARD_GUIDE).toContain('read_board')
    expect(BOARD_GUIDE).toContain('set_card_status')
    expect(buildEngineGuideFile()).toContain(BOARD_GUIDE)
    // Kept short: it is paid for on every turn.
    expect(BOARD_GUIDE.length).toBeLessThan(2200)
  })
})
