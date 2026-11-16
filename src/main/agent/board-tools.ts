/**
 * Agent tools for plan boards (`mcp__engine__*_board*`). They act on the
 * live editor through Engine RPC, so the user sees changes at once and can
 * undo them. Results are short text, not JSON: the outline of a board is
 * what a model reads most reliably.
 */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { compactTool } from './compact-tools'
import { z } from 'zod'
import { BOARD_ID_PATTERN, BOARD_STATUSES, CARD_COLORS, STATUS_INFO } from '../../shared/board'
import type { BoardListing } from '../../shared/board-rpc'
import type { EngineRpcMethod, EngineRpcParams, EngineRpcResult } from '../../shared/engine-rpc'
import type { EngineInvoker } from './types'

const board = z.string().min(1).max(500).describe('Board file path (e.g. "boards/intro.board.json") or its exact title')
const cardRef = z.string().min(1).max(300).describe('Card id (or exact card title)')
const status = z.enum(BOARD_STATUSES).describe(BOARD_STATUSES.map((s) => `${s} = ${STATUS_INFO[s].label.toLowerCase()}`).join('; '))
const color = z.enum(CARD_COLORS)
const links = z.array(z.string().min(1).max(400)).max(50)
  .describe('What was built, as "scene:<path>", "entity:<id>" (in the main scene) or "entity:<id>@<scene path>", "behavior:<Name>", "file:<path>". Replaces the card\'s links.')

export const boardEditInput = z.strictObject({
  title: z.string().min(1).max(200).optional().describe('New board title'),
  description: z.string().max(5000).optional().describe('What the board is for; empty clears it'),
  sections: z.array(z.strictObject({
    id: z.string().regex(BOARD_ID_PATTERN).optional().describe('Existing section id to rename, or the id for a new section'),
    title: z.string().min(1).max(200),
    color: color.optional(),
  })).max(100).optional().describe('Create or rename sections (frames that group cards)'),
  add: z.array(z.strictObject({
    id: z.string().regex(BOARD_ID_PATTERN).optional().describe('Short readable id like "escape-castle"; generated from the title when omitted'),
    title: z.string().min(1).max(300).describe('One idea in plain words'),
    text: z.string().max(20_000).optional().describe('Details: what happens, how it should feel'),
    status: status.optional().describe('Default idea'),
    kind: z.string().min(1).max(32).optional().describe('Optional category word: story, cutscene, quest, dialogue, system, place, character, task'),
    color: color.optional(),
    section: z.string().min(1).max(200).optional().describe('Section id or title (created if new)'),
    after: cardRef.optional().describe('Adds an arrow from this card (existing, or added earlier in this call) to the new card'),
    label: z.string().min(1).max(200).optional().describe('Condition on that arrow, e.g. "if the player has the key"'),
  })).max(500).optional().describe('New cards, in order. No coordinates needed: they are placed next to what they connect to.'),
  update: z.array(z.strictObject({
    id: cardRef,
    title: z.string().min(1).max(300).optional(),
    text: z.string().max(20_000).optional(),
    status: status.optional(),
    kind: z.string().max(32).nullable().optional().describe('null clears'),
    color: color.nullable().optional().describe('null clears'),
    section: z.string().max(200).nullable().optional().describe('Section id or title; null takes the card out of its section'),
    feedback: z.string().max(10_000).nullable().optional().describe('What needs to change (normally written by the user); null clears'),
    note: z.string().max(10_000).nullable().optional().describe('What you built and where; null clears'),
    links: links.nullable().optional(),
  })).max(500).optional().describe('Change cards; only the fields given change'),
  remove: z.array(cardRef).max(500).optional().describe('Cards to delete (their arrows go too)'),
  connect: z.array(z.strictObject({
    from: cardRef,
    to: cardRef,
    label: z.string().max(200).nullable().optional().describe('Condition for this way; null removes an existing label'),
  })).max(1000).optional().describe('Add arrows (or relabel existing ones)'),
  disconnect: z.array(z.strictObject({ from: cardRef, to: cardRef })).max(1000).optional().describe('Remove arrows'),
  removeSections: z.array(z.string().min(1).max(200)).max(100).optional().describe('Sections to remove; their cards stay'),
  arrange: z.enum(['right', 'down']).optional().describe('Re-arrange the whole board as a flow (left to right or top to bottom). Only when asked, or for a board you just drafted: it moves the user\'s cards.'),
})

export const boardSchemas = {
  read_board: {
    board: board.optional().describe('Board file path (e.g. "boards/intro.board.json") or its exact title; omit to list the boards'),
    cards: z.array(z.string().min(1).max(300)).max(500).optional().describe('Only these card ids (with what leads to and from them); with show: the cards to select and bring into view'),
    brief: z.boolean().optional().describe('Titles, statuses and arrows only (for large boards)'),
    show: z.boolean().optional().describe('Instead of reading: open the board on the user\'s Plan screen, selecting and framing cards'),
  },
  create_board: {
    title: z.string().min(1).max(200).describe('Board title, e.g. "Intro cutscene"; the file name comes from it'),
    description: z.string().max(5000).optional(),
    edit: boardEditInput.optional().describe('Cards, arrows and sections to start with (same shape as edit_board)'),
    show: z.boolean().optional().describe('Open the board on the user\'s screen. Default false.'),
  },
  edit_board: { board, edit: boardEditInput },
  set_card_status: {
    board,
    cards: z.array(z.strictObject({
      id: cardRef,
      status,
      note: z.string().max(10_000).optional().describe('What you built and where, in a sentence or two the user understands'),
      links: links.optional(),
      feedback: z.string().max(10_000).optional().describe('Only with status "changes": what still needs to change; empty clears it'),
    })).min(1).max(500),
  },
}

type Text = { content: { type: 'text'; text: string }[]; isError?: boolean }

async function call<M extends EngineRpcMethod>(invoke: EngineInvoker, method: M, params: EngineRpcParams<M>, render: (result: EngineRpcResult<M>) => string): Promise<Text> {
  try {
    return { content: [{ type: 'text', text: render(await invoke(method, params)) }] }
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }
  }
}

export function renderListing(result: EngineRpcResult<'board.list'>): string {
  if (!result.boards.length) return 'This project has no boards yet. Create one with create_board.'
  const line = (b: BoardListing) => {
    if (b.error) return `- ${b.path} "${b.title}": cannot be read (${b.error})`
    const parts = BOARD_STATUSES.filter((s) => b.counts[s]).map((s) => `${b.counts[s]} ${s}`)
    return `- ${b.path} "${b.title}": ${b.cards} card${b.cards === 1 ? '' : 's'}${parts.length ? ` (${parts.join(', ')})` : ''}`
  }
  const lines = ['Boards:', ...result.boards.map(line)]
  if (result.open) lines.push(`The user has ${result.open} open${result.selection.length ? ` with ${result.selection.join(', ')} selected` : ''}.`)
  return lines.join('\n')
}

export function boardTools(invoke: EngineInvoker) {
  return [
    tool('read_board', 'Read a plan board as an outline: each card\'s id, [status, kind], title, text, what needs to change, what was built (note, links) and its arrows ("-> id (condition)"), in reading order and grouped by section. Read the relevant board before building what it describes. No board: lists the project\'s boards (story, quests, systems...) with card counts by status and which one the user has open. show: open it for the user instead.', boardSchemas.read_board,
      ({ board: path, cards, brief, show }) => {
        if (!path) {
          if (cards || brief || show) return Promise.resolve({ isError: true, content: [{ type: 'text' as const, text: 'Give board for cards, brief or show (no board lists the boards).' }] })
          return call(invoke, 'board.list', {}, renderListing)
        }
        if (show) {
          if (brief) return Promise.resolve({ isError: true, content: [{ type: 'text' as const, text: 'show opens the board for the user; brief is for reading it. Give one of them.' }] })
          return call(invoke, 'board.show', { board: path, cards }, (r) => `Showing ${r.path}${r.selection.length ? ` with ${r.selection.join(', ')} selected` : ''}.`)
        }
        return call(invoke, 'board.read', { board: path, cards, brief }, (r) => (r.warnings.length ? `${r.outline}\n\nRepaired when the file was read: ${r.warnings.join(' ')}` : r.outline))
      }),
    compactTool('create_board', 'Create a plan board (boards/<name>.board.json), optionally with cards, arrows and sections in one go. Cards need no positions. Use it when the user asks to map out a plan; start new cards as status idea.', boardSchemas.create_board, { loose: { edit: 'Cards, arrows and sections to start with, same shape as edit_board edit' }, topic: 'board-edit' },
      (p) => call(invoke, 'board.create', p, (r) => `Created ${r.path}. ${r.summary}${r.added.length ? `\nCard ids: ${r.added.map((a) => a.id).join(', ')}` : ''}`)),
    compactTool('edit_board', 'Change a plan board in one undoable step: add cards (connected with "after"), update or remove cards, add/remove/label arrows, manage sections. Cards are referenced by id or exact title, including cards added earlier in the same call. Fails without changing anything when a reference is wrong. Exact fields: engine_reference("board-edit").', boardSchemas.edit_board, { shallow: ['edit'], topic: 'board-edit' },
      (p) => call(invoke, 'board.edit', p, (r) => `${r.summary}${r.added.length ? `\nNew card ids: ${r.added.map((a) => `${a.id} (${a.title})`).join(', ')}` : ''}`)),
    tool('set_card_status', 'Report progress on board cards: set status (building while you work, built when done) and, when built, note what you made and where with links (scene, entity, behavior, file). The user sees it on the card.', boardSchemas.set_card_status,
      (p) => call(invoke, 'board.setStatus', p, (r) => `${r.summary} (${r.path})`)),
  ]
}
