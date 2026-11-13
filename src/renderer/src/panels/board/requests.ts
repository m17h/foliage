/**
 * Requests the board hands to the coding agent. They go into the agent's
 * composer for the user to read and send, so they are written for both: in
 * plain words, naming the board file and the cards by id.
 */
import { STATUS_INFO, type BoardCard, type BoardDoc } from '@shared/board'

const quote = (text: string) => `"${text.replace(/\s+/g, ' ').trim() || 'untitled'}"`

function cardList(cards: readonly BoardCard[]): string {
  return cards.map((card) => `- ${card.id}: ${card.title.trim() || '(untitled)'}`).join('\n')
}

function boardRef(path: string, doc: BoardDoc): string {
  return `the plan board ${quote(doc.title)} (${path})`
}

const AFTER_BUILD =
  'Read the board first for context. When a card is done, mark it Built and note on it what you made and where (scene, objects, behaviors, files).'

/** "Build with AI" for some cards, or (with none) everything on the board that is not built yet. */
export function buildRequest(path: string, doc: BoardDoc, ids: readonly string[]): string {
  const selected = doc.cards.filter((card) => ids.includes(card.id))
  if (!selected.length) {
    const open = doc.cards.filter((card) => card.status === 'ready' || card.status === 'changes')
    const ideas = doc.cards.filter((card) => card.status === 'idea').length
    const lines = [`Build what is ready on ${boardRef(path, doc)}:`, cardList(open) || '- (no cards are marked Ready to build yet)']
    if (ideas) lines.push(`There ${ideas === 1 ? 'is 1 card' : `are ${ideas} cards`} still marked Idea: ask me before building those.`)
    lines.push(AFTER_BUILD)
    return lines.join('\n')
  }
  const fixes = selected.filter((card) => card.status === 'changes')
  const lines = [
    selected.length === 1
      ? `Build this card from ${boardRef(path, doc)}:`
      : `Build these ${selected.length} cards from ${boardRef(path, doc)}, following the arrows between them:`,
    cardList(selected),
  ]
  if (fixes.length) lines.push(`${fixes.length === 1 ? 'One is' : `${fixes.length} are`} marked Needs changes: read what needs to change on ${fixes.length === 1 ? 'it' : 'them'} and fix what was built.`)
  lines.push(AFTER_BUILD)
  return lines.join('\n')
}

/** Hands "this needs changes" for one card to the agent. */
export function changesRequest(path: string, doc: BoardDoc, card: BoardCard): string {
  const what = card.feedback?.trim()
  return [
    `Card ${card.id} (${quote(card.title)}) on ${boardRef(path, doc)} needs changes.`,
    what ? `What needs to change: ${what}` : 'What needs to change: ',
    'Change what was built for it, then mark it Built again and update its note with what you changed.',
  ].join('\n')
}

/** "Ask AI to map this out": draft an empty board, or extend from the selected cards. */
export function mapOutRequest(path: string, doc: BoardDoc, ids: readonly string[]): string {
  const selected = doc.cards.filter((card) => ids.includes(card.id))
  const rules =
    'Put each step or idea on its own card in plain words (status Idea), connect them with arrows in the order they happen, and label arrows where the way splits. Do not build anything yet; I will review the board first.'
  if (selected.length) {
    return [
      `Extend ${boardRef(path, doc)} from ${selected.length === 1 ? 'this card' : 'these cards'}:`,
      cardList(selected),
      rules,
      'What should come next: ',
    ].join('\n')
  }
  if (doc.cards.length) {
    return [`Add to ${boardRef(path, doc)}. Read it first and keep what is there.`, rules, 'My idea: '].join('\n')
  }
  return [`Map out my idea on ${boardRef(path, doc)}, which is empty.`, rules, 'My idea: '].join('\n')
}

/** Asks the agent to review a board: gaps, unclear cards, what to build next. */
export function reviewRequest(path: string, doc: BoardDoc): string {
  return `Review ${boardRef(path, doc)}: point out gaps in the flow, cards that are unclear or too big to build in one go, and cards marked ${STATUS_INFO.built.label} that do not match the game any more. Suggest what to build next. Do not change the board or the game yet.`
}

/** Fixes a board file that cannot be read. */
export function fixFileRequest(path: string, error: string): string {
  return `The plan board file ${path} cannot be read: ${error}\nFix the file so it is a valid board again, keeping its cards and arrows.`
}
