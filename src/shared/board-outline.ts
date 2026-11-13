/**
 * A board as compact text for coding agents: cards in reading order (along
 * the arrows), grouped by section, each with its id, status and title on
 * one line, then its text, notes, links and arrows indented below. No
 * coordinates, no JSON punctuation. Example:
 *
 *   Board "Intro cutscene" (boards/intro-cutscene.board.json)
 *   4 cards: 1 built, 1 ready, 2 idea. Arrows: "-> id (condition)".
 *
 *   - fade-in [built] Fade into the scene
 *     Black screen; the picture fades in over two seconds.
 *     Built: IntroCutscene behavior on the Game entity.
 *     Links: behavior:IntroCutscene, entity:game
 *     -> escape
 *   - escape [ready] Player escapes the castle
 *     -> gate (if the player has the key)
 *     -> wall (otherwise)
 */
import { BOARD_STATUSES, STATUS_INFO, statusCounts, type BoardCard, type BoardDoc } from './board'

export interface OutlineOptions {
  /** Only these cards (plus one line per card they connect to). */
  cards?: readonly string[]
  /** Titles, statuses and arrows only. */
  brief?: boolean
  /** Longest text shown per card before it is cut (characters). */
  maxText?: number
}

/** Cards in reading order: from each start card along the arrows, depth first. */
export function readingOrder(doc: BoardDoc): BoardCard[] {
  const byId = new Map(doc.cards.map((c) => [c.id, c]))
  const out = new Map<string, string[]>()
  const hasIncoming = new Set<string>()
  for (const arrow of doc.arrows) {
    if (!out.has(arrow.from)) out.set(arrow.from, [])
    out.get(arrow.from)!.push(arrow.to)
    hasIncoming.add(arrow.to)
  }
  const order: BoardCard[] = []
  const seen = new Set<string>()
  const visit = (start: string) => {
    const stack = [start]
    while (stack.length) {
      const id = stack.pop()!
      if (seen.has(id)) continue
      seen.add(id)
      order.push(byId.get(id)!)
      const next = out.get(id) ?? []
      for (let i = next.length - 1; i >= 0; i--) if (!seen.has(next[i]!)) stack.push(next[i]!)
    }
  }
  for (const card of doc.cards) if (!hasIncoming.has(card.id)) visit(card.id)
  for (const card of doc.cards) visit(card.id) // cycles without a start
  return order
}

const indent = (text: string, pad: string) => text.split('\n').map((line) => (line.trim() ? pad + line.trimEnd() : '')).join('\n')

function cut(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max).trimEnd()}… (${text.length - max} more characters; read this card alone to see all)`
}

export function cardLine(card: BoardCard): string {
  const tags = [card.status, card.kind].filter(Boolean).join(', ')
  return `${card.id} [${tags}] ${card.title || '(untitled)'}`
}

export function boardOutline(doc: BoardDoc, path: string, options: OutlineOptions = {}): string {
  const maxText = options.maxText ?? 1200
  const only = options.cards ? new Set(options.cards) : null
  const counts = statusCounts(doc)
  const summary = BOARD_STATUSES.filter((s) => counts[s]).map((s) => `${counts[s]} ${s}`).join(', ')
  const lines: string[] = [`Board "${doc.title}" (${path})`]
  if (doc.description) lines.push(indent(doc.description, ''))
  lines.push(
    doc.cards.length
      ? `${doc.cards.length} card${doc.cards.length === 1 ? '' : 's'}${summary ? `: ${summary}` : ''}. Arrows: "-> id (condition)".`
      : 'No cards yet.',
  )
  if (only) {
    const missing = [...only].filter((id) => !doc.cards.some((c) => c.id === id))
    if (missing.length) lines.push(`Not on this board: ${missing.join(', ')}.`)
  }

  const outgoing = new Map<string, string[]>()
  const incoming = new Map<string, string[]>()
  for (const arrow of doc.arrows) {
    const label = arrow.label ? ` (${arrow.label})` : ''
    if (!outgoing.has(arrow.from)) outgoing.set(arrow.from, [])
    outgoing.get(arrow.from)!.push(`-> ${arrow.to}${label}`)
    if (!incoming.has(arrow.to)) incoming.set(arrow.to, [])
    incoming.get(arrow.to)!.push(`<- ${arrow.from}${label}`)
  }

  const renderCard = (card: BoardCard) => {
    const out = [`- ${cardLine(card)}`]
    if (!options.brief) {
      if (card.text) out.push(indent(cut(card.text, maxText), '  '))
      if (card.feedback) out.push(indent(`Needs to change: ${cut(card.feedback, maxText)}`, '  '))
      if (card.note) out.push(indent(`Built: ${cut(card.note, maxText)}`, '  '))
      if (card.links?.length) out.push(`  Links: ${card.links.join(', ')}`)
    }
    for (const arrow of outgoing.get(card.id) ?? []) out.push(`  ${arrow}`)
    // When showing a few cards, say what leads to them too.
    if (only) for (const arrow of incoming.get(card.id) ?? []) out.push(`  ${arrow}`)
    return out.join('\n')
  }

  const order = readingOrder(doc).filter((card) => !only || only.has(card.id))
  const sections = doc.sections.filter((s) => order.some((c) => c.section === s.id))
  const loose = order.filter((c) => !c.section || !doc.sections.some((s) => s.id === c.section))
  if (loose.length) {
    lines.push('')
    if (sections.length) lines.push('## Not in a section')
    for (const card of loose) lines.push(renderCard(card))
  }
  // Sections in the order their first card is read.
  sections.sort((a, b) => order.findIndex((c) => c.section === a.id) - order.findIndex((c) => c.section === b.id))
  for (const section of sections) {
    lines.push('', `## ${section.title} [section ${section.id}]`)
    for (const card of order) if (card.section === section.id) lines.push(renderCard(card))
  }
  return lines.join('\n')
}

/** One line per board for listings. */
export function boardSummaryLine(doc: BoardDoc, path: string): string {
  const counts = statusCounts(doc)
  const summary = BOARD_STATUSES.filter((s) => counts[s]).map((s) => `${counts[s]} ${STATUS_INFO[s].label.toLowerCase()}`).join(', ')
  return `${path} "${doc.title}": ${doc.cards.length} card${doc.cards.length === 1 ? '' : 's'}${summary ? ` (${summary})` : ''}`
}
