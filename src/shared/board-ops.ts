/**
 * Pure operations on boards: what the editor and the agent tools do to a
 * board, plus the three-way merge that lets an agent's file edits and the
 * user's in-flight edits coexist. Nothing here touches files or stores.
 */
import { z } from 'zod'
import { isFormat } from './naming'
import {
  BOARD_ID_PATTERN,
  BOARD_STATUSES,
  CARD_COLORS,
  findCard,
  formatLink,
  parseLink,
  slugify,
  uniqueId,
  validateBoard,
  type BoardArrow,
  type BoardCard,
  type BoardDirection,
  type BoardDoc,
  type BoardSection,
  type BoardStatus,
  type CardColor,
} from './board'
import { autoLayout, placeMissing, resolveLayout, type Point } from './board-layout'

const arrowKey = (from: string, to: string) => `${from}\u0000${to}`

// --- small edits (editor) ------------------------------------------------------------

export type CardPatch = Partial<Pick<BoardCard, 'title' | 'text' | 'status'>> & {
  /** null (or an empty value) removes the optional field. */
  kind?: string | null | undefined
  color?: CardColor | null | undefined
  section?: string | null | undefined
  feedback?: string | null | undefined
  note?: string | null | undefined
  links?: string[] | null | undefined
}

export function updateCard(doc: BoardDoc, id: string, patch: CardPatch): BoardDoc {
  const index = doc.cards.findIndex((card) => card.id === id)
  if (index < 0) return doc
  const current = doc.cards[index]!
  const next: Record<string, unknown> = { ...current }
  let changed = false
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    const empty = value === null || (typeof value === 'string' && value === '' && key !== 'title' && key !== 'text') ||
      (Array.isArray(value) && value.length === 0)
    if (empty) {
      if (key in next) {
        delete next[key]
        changed = true
      }
    } else if (JSON.stringify(next[key]) !== JSON.stringify(value)) {
      next[key] = value
      changed = true
    }
  }
  if (!changed) return doc
  const cards = doc.cards.slice()
  cards[index] = next as BoardCard
  return { ...doc, cards }
}

export function addCard(
  doc: BoardDoc,
  card: Omit<BoardCard, 'status' | 'text'> & { status?: BoardStatus; text?: string },
  options: { after?: string; label?: string; position?: Point } = {},
): BoardDoc {
  const full: BoardCard = { ...card, text: card.text ?? '', status: card.status ?? 'idea' }
  let next: BoardDoc = { ...doc, cards: [...doc.cards, full] }
  if (options.after && findCard(doc, options.after)) next = connect(next, options.after, card.id, options.label)
  if (options.position) next = { ...next, layout: { ...next.layout, cards: { ...next.layout.cards, [card.id]: options.position } } }
  return next
}

export function removeCards(doc: BoardDoc, ids: readonly string[]): BoardDoc {
  const gone = new Set(ids)
  if (!doc.cards.some((card) => gone.has(card.id))) return doc
  const cards = Object.fromEntries(Object.entries(doc.layout.cards).filter(([id]) => !gone.has(id)))
  return {
    ...doc,
    cards: doc.cards.filter((card) => !gone.has(card.id)),
    arrows: doc.arrows.filter((arrow) => !gone.has(arrow.from) && !gone.has(arrow.to)),
    layout: { ...doc.layout, cards },
  }
}

/** Adds an arrow (or changes the label of an existing one). Self arrows are ignored. */
export function connect(doc: BoardDoc, from: string, to: string, label?: string | null): BoardDoc {
  if (from === to || !findCard(doc, from) || !findCard(doc, to)) return doc
  const index = doc.arrows.findIndex((a) => a.from === from && a.to === to)
  const clean = label?.trim() || undefined
  if (index >= 0) {
    const current = doc.arrows[index]!
    if (label === undefined || current.label === clean) return doc
    const arrows = doc.arrows.slice()
    arrows[index] = clean ? { from, to, label: clean } : { from, to }
    return { ...doc, arrows }
  }
  return { ...doc, arrows: [...doc.arrows, clean ? { from, to, label: clean } : { from, to }] }
}

export function disconnect(doc: BoardDoc, pairs: readonly { from: string; to: string }[]): BoardDoc {
  const keys = new Set(pairs.map((p) => arrowKey(p.from, p.to)))
  const arrows = doc.arrows.filter((a) => !keys.has(arrowKey(a.from, a.to)))
  return arrows.length === doc.arrows.length ? doc : { ...doc, arrows }
}

/** Points an arrow somewhere else (reconnecting one end). */
export function reconnect(doc: BoardDoc, arrow: { from: string; to: string }, next: { from: string; to: string }): BoardDoc {
  const current = doc.arrows.find((a) => a.from === arrow.from && a.to === arrow.to)
  if (!current || next.from === next.to || !findCard(doc, next.from) || !findCard(doc, next.to)) return doc
  if (arrow.from === next.from && arrow.to === next.to) return doc
  const without = disconnect(doc, [arrow])
  return connect(without, next.from, next.to, current.label)
}

export function moveCards(doc: BoardDoc, positions: Record<string, Point>): BoardDoc {
  let changed = false
  const cards = { ...doc.layout.cards }
  for (const [id, p] of Object.entries(positions)) {
    if (!findCard(doc, id)) continue
    const point: Point = [Math.round(p[0]), Math.round(p[1])]
    const current = cards[id]
    if (current && current[0] === point[0] && current[1] === point[1]) continue
    cards[id] = point
    changed = true
  }
  return changed ? { ...doc, layout: { ...doc.layout, cards } } : doc
}

/** Stores positions for every card (after the first edit, nothing moves on its own any more). */
export function materializeLayout(doc: BoardDoc): BoardDoc {
  if (doc.cards.every((card) => doc.layout.cards[card.id])) return doc
  return moveCards(doc, resolveLayout(doc))
}

export function arrangeBoard(doc: BoardDoc, direction: BoardDirection = doc.layout.direction): BoardDoc {
  return { ...doc, layout: { direction, cards: autoLayout(doc, direction) } }
}

export function upsertSection(doc: BoardDoc, section: { id?: string; title: string; color?: CardColor }): { doc: BoardDoc; id: string } {
  const existing = section.id ? doc.sections.find((s) => s.id === section.id) : undefined
  if (existing) {
    const next: BoardSection = { ...existing, title: section.title, ...(section.color ? { color: section.color } : {}) }
    return { doc: { ...doc, sections: doc.sections.map((s) => (s.id === existing.id ? next : s)) }, id: existing.id }
  }
  const taken = new Set([...doc.sections.map((s) => s.id), ...doc.cards.map((c) => c.id)])
  const id = section.id && BOARD_ID_PATTERN.test(section.id) && !taken.has(section.id) ? section.id : uniqueId(section.title, taken, 'section')
  return { doc: { ...doc, sections: [...doc.sections, { id, title: section.title, ...(section.color ? { color: section.color } : {}) }] }, id }
}

/** Removes sections; their cards stay on the board. */
export function removeSections(doc: BoardDoc, ids: readonly string[]): BoardDoc {
  const gone = new Set(ids)
  if (!doc.sections.some((s) => gone.has(s.id))) return doc
  return {
    ...doc,
    sections: doc.sections.filter((s) => !gone.has(s.id)),
    cards: doc.cards.map((card) => {
      if (!card.section || !gone.has(card.section)) return card
      const { section: _section, ...rest } = card
      return rest
    }),
  }
}

/** Copies of cards (with the arrows between them), offset, with fresh ids. Returns the new ids. */
export function duplicateCards(
  doc: BoardDoc,
  ids: readonly string[],
  offset: Point,
  makeId: (taken: ReadonlySet<string>) => string,
): { doc: BoardDoc; ids: string[] } {
  const source = doc.cards.filter((card) => ids.includes(card.id))
  if (!source.length) return { doc, ids: [] }
  const positions = resolveLayout(doc)
  const taken = new Set(doc.cards.map((c) => c.id))
  const map = new Map<string, string>()
  for (const card of source) {
    const id = makeId(taken)
    taken.add(id)
    map.set(card.id, id)
  }
  const cards = source.map((card) => ({ ...card, id: map.get(card.id)! }))
  const arrows = doc.arrows
    .filter((a) => map.has(a.from) && map.has(a.to))
    .map((a) => ({ ...a, from: map.get(a.from)!, to: map.get(a.to)! }))
  const layout = { ...doc.layout.cards }
  for (const card of source) {
    const p = positions[card.id]
    if (p) layout[map.get(card.id)!] = [p[0] + offset[0], p[1] + offset[1]]
  }
  return {
    doc: { ...doc, cards: [...doc.cards, ...cards], arrows: [...doc.arrows, ...arrows], layout: { ...doc.layout, cards: layout } },
    ids: [...map.values()],
  }
}

// --- clipboard -----------------------------------------------------------------------

export const BOARD_CLIPBOARD_FORMAT = 'foliage.board.clip'

export interface BoardClip {
  format: typeof BOARD_CLIPBOARD_FORMAT
  cards: BoardCard[]
  arrows: BoardArrow[]
  /** Positions relative to the top-left card. */
  positions: Record<string, Point>
}

export function copyCards(doc: BoardDoc, ids: readonly string[]): BoardClip | null {
  const set = new Set(ids)
  const cards = doc.cards.filter((card) => set.has(card.id)).map(({ section: _section, ...card }) => card)
  if (!cards.length) return null
  const all = resolveLayout(doc)
  const minX = Math.min(...cards.map((c) => all[c.id]![0]))
  const minY = Math.min(...cards.map((c) => all[c.id]![1]))
  return {
    format: BOARD_CLIPBOARD_FORMAT,
    cards,
    arrows: doc.arrows.filter((a) => set.has(a.from) && set.has(a.to)),
    positions: Object.fromEntries(cards.map((c) => [c.id, [all[c.id]![0] - minX, all[c.id]![1] - minY] as Point])),
  }
}

export function pasteCards(
  doc: BoardDoc,
  clip: BoardClip,
  at: Point,
  makeId: (taken: ReadonlySet<string>) => string,
): { doc: BoardDoc; ids: string[] } {
  const taken = new Set(doc.cards.map((c) => c.id))
  const map = new Map<string, string>()
  for (const card of clip.cards) {
    const id = makeId(taken)
    taken.add(id)
    map.set(card.id, id)
  }
  const cards = clip.cards.map((card) => ({ ...card, id: map.get(card.id)! }))
  const layout = { ...doc.layout.cards }
  for (const card of clip.cards) {
    const p = clip.positions[card.id] ?? [0, 0]
    layout[map.get(card.id)!] = [Math.round(at[0] + p[0]), Math.round(at[1] + p[1])]
  }
  const arrows = clip.arrows
    .filter((a) => map.has(a.from) && map.has(a.to))
    .map((a) => ({ ...a, from: map.get(a.from)!, to: map.get(a.to)! }))
  return { doc: { ...doc, cards: [...doc.cards, ...cards], arrows: [...doc.arrows, ...arrows], layout: { ...doc.layout, cards: layout } }, ids: [...map.values()] }
}

export function parseClip(text: string): BoardClip | null {
  try {
    const raw = JSON.parse(text) as BoardClip
    if (!isFormat(raw?.format, BOARD_CLIPBOARD_FORMAT) || !Array.isArray(raw.cards)) return null
    return { ...raw, format: BOARD_CLIPBOARD_FORMAT }
  } catch {
    return null
  }
}

// --- align / tidy --------------------------------------------------------------------

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'row' | 'column'

/** Lines selected cards up, or spaces them evenly in a row / column. */
export function alignCards(doc: BoardDoc, ids: readonly string[], mode: AlignMode, size: { w: number; h: number }): BoardDoc {
  const all = resolveLayout(doc)
  const points = ids.filter((id) => all[id]).map((id) => ({ id, p: all[id]! }))
  if (points.length < 2) return doc
  const xs = points.map((e) => e.p[0])
  const ys = points.map((e) => e.p[1])
  const next: Record<string, Point> = {}
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  for (const { id, p } of points) {
    switch (mode) {
      case 'left': next[id] = [minX, p[1]]; break
      case 'right': next[id] = [maxX, p[1]]; break
      case 'center': next[id] = [Math.round((minX + maxX) / 2), p[1]]; break
      case 'top': next[id] = [p[0], minY]; break
      case 'bottom': next[id] = [p[0], maxY]; break
      case 'middle': next[id] = [p[0], Math.round((minY + maxY) / 2)]; break
      default: break
    }
  }
  if (mode === 'row' || mode === 'column') {
    const sorted = points.slice().sort((a, b) => (mode === 'row' ? a.p[0] - b.p[0] : a.p[1] - b.p[1]))
    const y = Math.round(sorted.reduce((sum, e) => sum + e.p[1], 0) / sorted.length)
    const x = Math.round(sorted.reduce((sum, e) => sum + e.p[0], 0) / sorted.length)
    sorted.forEach((e, i) => {
      next[e.id] = mode === 'row' ? [sorted[0]!.p[0] + i * (size.w + 64), y] : [x, sorted[0]!.p[1] + i * (size.h + 32)]
    })
  }
  return moveCards(materializeLayout(doc), next)
}

// --- agent edits ---------------------------------------------------------------------

const Text = (max: number) => z.string().max(max)
const CardRef = z.string().min(1).max(300)
const Color = z.enum(CARD_COLORS)

export const BoardEditSchema = z.strictObject({
  title: Text(200).min(1).optional(),
  description: Text(5000).optional(),
  sections: z.array(z.strictObject({ id: z.string().regex(BOARD_ID_PATTERN).optional(), title: Text(200).min(1), color: Color.optional() })).max(100).optional(),
  add: z.array(z.strictObject({
    id: z.string().regex(BOARD_ID_PATTERN).optional(),
    title: Text(300).min(1),
    text: Text(20_000).optional(),
    status: z.enum(BOARD_STATUSES).optional(),
    kind: z.string().min(1).max(32).optional(),
    color: Color.optional(),
    section: z.string().min(1).max(200).optional(),
    after: CardRef.optional(),
    label: Text(200).min(1).optional(),
  })).max(500).optional(),
  update: z.array(z.strictObject({
    id: CardRef,
    title: Text(300).min(1).optional(),
    text: Text(20_000).optional(),
    status: z.enum(BOARD_STATUSES).optional(),
    kind: z.string().max(32).nullable().optional(),
    color: Color.nullable().optional(),
    section: z.string().max(200).nullable().optional(),
    feedback: Text(10_000).nullable().optional(),
    note: Text(10_000).nullable().optional(),
    links: z.array(z.string().min(1).max(400)).max(500).nullable().optional(),
  })).max(500).optional(),
  remove: z.array(CardRef).max(500).optional(),
  connect: z.array(z.strictObject({ from: CardRef, to: CardRef, label: Text(200).nullable().optional() })).max(1000).optional(),
  disconnect: z.array(z.strictObject({ from: CardRef, to: CardRef })).max(1000).optional(),
  removeSections: z.array(z.string().min(1).max(200)).max(100).optional(),
  arrange: z.enum(['right', 'down']).optional(),
})
export type BoardEdit = z.infer<typeof BoardEditSchema>

export interface BoardEditResult {
  doc: BoardDoc
  /** Cards added, in order. */
  added: { id: string; title: string }[]
  /** Ids of cards whose content changed. */
  changed: string[]
  removed: string[]
  summary: string
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * Applies an agent's edit in one step. Cards can be referred to by id or by
 * exact title (cards added in the same edit included). Unknown references
 * fail the whole edit with a message that says what exists, so nothing is
 * half-applied. New cards are placed next to what they connect to.
 */
export function applyBoardEdit(doc: BoardDoc, edit: BoardEdit): BoardEditResult {
  let next: BoardDoc = { ...doc }
  const added: { id: string; title: string }[] = []
  const changed = new Set<string>()
  const removedIds: string[] = []
  const counts = { connected: 0, disconnected: 0, sections: 0 }

  const ids = () => new Set(next.cards.map((card) => card.id))
  const resolve = (ref: string, role: string): string => {
    const text = ref.trim()
    if (findCard(next, text)) return text
    const byTitle = next.cards.filter((card) => card.title.trim().toLowerCase() === text.toLowerCase())
    if (byTitle.length === 1) return byTitle[0]!.id
    if (byTitle.length > 1) throw new Error(`${role} "${ref}" matches ${byTitle.length} cards by title (${byTitle.map((c) => c.id).join(', ')}); use the id.`)
    const known = next.cards.slice(0, 40).map((c) => c.id).join(', ')
    throw new Error(`${role} "${ref}" is not a card on this board. Card ids: ${known || '(none)'}${next.cards.length > 40 ? ', …' : ''}. Use read_board to see them.`)
  }
  const resolveSection = (ref: string): string => {
    const text = ref.trim()
    const match = next.sections.find((s) => s.id === text || s.title.trim().toLowerCase() === text.toLowerCase())
    if (match) return match.id
    const created = upsertSection(next, { title: text })
    next = created.doc
    counts.sections++
    return created.id
  }
  const links = (values: readonly string[]) => {
    const out: string[] = []
    for (const value of values) {
      const link = parseLink(value)
      if (!link) throw new Error(`Link "${value}" is not valid. Use "scene:<path>", "entity:<id>[@<scene path>]", "behavior:<Name>" or "file:<path>".`)
      const text = formatLink(link)
      if (!out.includes(text)) out.push(text)
    }
    return out
  }

  if (edit.title !== undefined) next.title = edit.title.trim()
  if (edit.description !== undefined) {
    const description = edit.description.trim()
    if (description) next.description = description
    else delete next.description
  }
  for (const section of edit.sections ?? []) {
    next = upsertSection(next, { id: section.id, title: section.title.trim(), color: section.color }).doc
    counts.sections++
  }
  if (edit.removeSections?.length) {
    const gone = edit.removeSections.map((ref) => {
      const match = next.sections.find((s) => s.id === ref || s.title.toLowerCase() === ref.toLowerCase())
      if (!match) throw new Error(`Section "${ref}" does not exist. Sections: ${next.sections.map((s) => s.id).join(', ') || '(none)'}.`)
      return match.id
    })
    next = removeSections(next, gone)
  }

  for (const item of edit.add ?? []) {
    const taken = ids()
    let id = item.id
    if (id && taken.has(id)) throw new Error(`A card with id "${id}" already exists. Leave id out to get a new one, or use update to change it.`)
    id ??= uniqueId(item.title, taken)
    const after = item.after ? resolve(item.after, 'after') : undefined
    const card: BoardCard = { id, title: item.title.trim(), text: item.text?.trim() ?? '', status: item.status ?? 'idea' }
    if (item.kind) card.kind = item.kind.trim().toLowerCase()
    if (item.color) card.color = item.color
    if (item.section) card.section = resolveSection(item.section)
    next = addCard(next, card, { after, label: item.label })
    added.push({ id, title: card.title })
  }

  for (const item of edit.update ?? []) {
    const id = resolve(item.id, 'update.id')
    const patch: CardPatch = {}
    if (item.title !== undefined) patch.title = item.title.trim()
    if (item.text !== undefined) patch.text = item.text.trim()
    if (item.status !== undefined) patch.status = item.status
    if (item.kind !== undefined) patch.kind = item.kind?.trim().toLowerCase() || null
    if (item.color !== undefined) patch.color = item.color
    if (item.section !== undefined) patch.section = item.section?.trim() ? resolveSection(item.section) : null
    if (item.feedback !== undefined) patch.feedback = item.feedback?.trim() || null
    if (item.note !== undefined) patch.note = item.note?.trim() || null
    if (item.links !== undefined) patch.links = item.links ? links(item.links) : null
    const before = next
    next = updateCard(next, id, patch)
    if (next !== before) changed.add(id)
  }

  for (const pair of edit.connect ?? []) {
    const from = resolve(pair.from, 'connect.from')
    const to = resolve(pair.to, 'connect.to')
    if (from === to) throw new Error(`An arrow cannot point from "${from}" to itself.`)
    const before = next
    next = connect(next, from, to, pair.label === undefined ? undefined : pair.label ?? null)
    if (next !== before) counts.connected++
  }
  for (const pair of edit.disconnect ?? []) {
    const from = resolve(pair.from, 'disconnect.from')
    const to = resolve(pair.to, 'disconnect.to')
    const before = next
    next = disconnect(next, [{ from, to }])
    if (next !== before) counts.disconnected++
  }
  if (edit.remove?.length) {
    const gone = edit.remove.map((ref) => resolve(ref, 'remove'))
    next = removeCards(next, gone)
    removedIds.push(...gone)
    for (const id of gone) changed.delete(id)
  }

  if (edit.arrange) next = arrangeBoard(next, edit.arrange)
  else if (added.length) {
    // Existing cards stay where the user sees them; new cards get real positions next to what they connect to.
    const shown = resolveLayout(doc)
    const placed: Record<string, Point> = {}
    for (const card of next.cards) if (shown[card.id]) placed[card.id] = shown[card.id]!
    const cards = Object.keys(placed).length ? placeMissing(next, placed) : autoLayout(next)
    next = { ...next, layout: { ...next.layout, cards } }
  }

  const checked = validateBoard(next)
  if (!checked.ok) throw new Error(`The edit would make the board invalid: ${checked.error}`)

  const parts: string[] = []
  if (added.length) parts.push(`added ${plural(added.length, 'card')} (${added.map((a) => a.id).join(', ')})`)
  if (changed.size) parts.push(`updated ${plural(changed.size, 'card')}`)
  if (removedIds.length) parts.push(`removed ${plural(removedIds.length, 'card')}`)
  if (counts.connected) parts.push(`connected ${plural(counts.connected, 'arrow')}`)
  if (counts.disconnected) parts.push(`removed ${plural(counts.disconnected, 'arrow')}`)
  if (counts.sections) parts.push(`changed ${plural(counts.sections, 'section')}`)
  if (edit.arrange) parts.push(`arranged the board (${edit.arrange === 'right' ? 'left to right' : 'top to bottom'})`)
  if (edit.title !== undefined) parts.push('renamed the board')
  const summary = parts.length ? parts.join(', ').replace(/^./, (c) => c.toUpperCase()) + '.' : 'Nothing changed.'
  return { doc: checked.doc, added, changed: [...changed], removed: removedIds, summary }
}

// --- three-way merge -----------------------------------------------------------------

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** Ours when only we changed it, theirs otherwise. */
const pick = <T>(base: T, ours: T, theirs: T): T => (!same(ours, base) && same(theirs, base) ? ours : theirs)

function mergeRecord<T extends object>(base: T, ours: T, theirs: T): T {
  const keys = new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    const value = pick((base as Record<string, unknown>)[key], (ours as Record<string, unknown>)[key], (theirs as Record<string, unknown>)[key])
    if (value !== undefined) out[key] = value
  }
  return out as T
}

/**
 * Combines the board as it was last on disk (`base`), the editor's version
 * (`ours`, with edits not yet saved) and the new file (`theirs`, usually an
 * agent's edit). Field by field, whatever only one side changed is kept;
 * when both changed the same field, the file wins, except for cards the
 * user is still editing, which `ours` keeps.
 */
export function mergeBoards(base: BoardDoc, ours: BoardDoc, theirs: BoardDoc, keepOurs: ReadonlySet<string> = new Set()): BoardDoc {
  if (same(ours, base)) return theirs
  if (same(theirs, base)) return ours
  const baseCards = new Map(base.cards.map((c) => [c.id, c]))
  const ourCards = new Map(ours.cards.map((c) => [c.id, c]))
  const cards: BoardCard[] = []
  const emitted = new Set<string>()
  const emit = (card: BoardCard) => {
    if (emitted.has(card.id)) return
    emitted.add(card.id)
    cards.push(card)
  }
  for (const card of theirs.cards) {
    const b = baseCards.get(card.id)
    const o = ourCards.get(card.id)
    if (!b) emit(o && keepOurs.has(card.id) ? o : card) // new in theirs
    else if (!o) {
      // We deleted it; keep their copy only if they changed it meanwhile.
      if (!same(card, b)) emit(card)
    } else emit(keepOurs.has(card.id) ? mergeRecord(b, card, o) : mergeRecord(b, o, card))
  }
  for (const card of ours.cards) {
    if (emitted.has(card.id)) continue
    const b = baseCards.get(card.id)
    if (!b) emit(card) // new in ours
    else if (!same(card, b) || keepOurs.has(card.id)) emit(card) // they deleted it, we changed it: keep ours
  }
  const live = new Set(cards.map((c) => c.id))

  const keyed = (list: BoardArrow[]) => new Map(list.map((a) => [arrowKey(a.from, a.to), a]))
  const baseArrows = keyed(base.arrows)
  const ourArrows = keyed(ours.arrows)
  const theirArrows = keyed(theirs.arrows)
  const arrows: BoardArrow[] = []
  const seen = new Set<string>()
  for (const [key, arrow] of [...theirArrows, ...ourArrows]) {
    if (seen.has(key)) continue
    seen.add(key)
    const b = baseArrows.get(key)
    const o = ourArrows.get(key)
    const t = theirArrows.get(key)
    let result: BoardArrow | undefined
    if (b) {
      if (!o || !t) result = undefined // removed on one side
      else result = mergeRecord(b, o, t)
    } else result = t ?? o ?? arrow
    if (result && live.has(result.from) && live.has(result.to)) arrows.push(result)
  }

  const sectionMap = (list: BoardSection[]) => new Map(list.map((s) => [s.id, s]))
  const baseSections = sectionMap(base.sections)
  const ourSections = sectionMap(ours.sections)
  const sections: BoardSection[] = []
  const sectionSeen = new Set<string>()
  for (const s of [...theirs.sections, ...ours.sections]) {
    if (sectionSeen.has(s.id)) continue
    sectionSeen.add(s.id)
    const b = baseSections.get(s.id)
    const o = ourSections.get(s.id)
    const t = theirs.sections.find((x) => x.id === s.id)
    if (b && (!o || !t)) continue
    sections.push(b && o && t ? mergeRecord(b, o, t) : (t ?? o ?? s))
  }
  const sectionIds = new Set(sections.map((s) => s.id))
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i]!
    if (card.section && !sectionIds.has(card.section)) {
      const { section: _section, ...rest } = card
      cards[i] = rest
    }
  }

  const layoutCards: Record<string, Point> = {}
  for (const id of live) {
    const p = pick(base.layout.cards[id], ours.layout.cards[id], theirs.layout.cards[id])
    if (p) layoutCards[id] = p
  }
  const merged: BoardDoc = {
    ...theirs,
    title: pick(base.title, ours.title, theirs.title),
    cards,
    arrows,
    sections,
    layout: { direction: pick(base.layout.direction, ours.layout.direction, theirs.layout.direction), cards: layoutCards },
  }
  const description = pick(base.description, ours.description, theirs.description)
  if (description) merged.description = description
  else delete merged.description
  const checked = validateBoard(merged)
  return checked.ok ? checked.doc : theirs
}

// --- change detection (for highlighting what an agent changed) -------------------------

/** Cards added or changed in content (not just moved) from `before` to `after`. */
export function diffCards(before: BoardDoc | null, after: BoardDoc): { added: string[]; changed: string[] } {
  if (!before) return { added: [], changed: [] }
  const old = new Map(before.cards.map((c) => [c.id, c]))
  const added: string[] = []
  const changed: string[] = []
  for (const card of after.cards) {
    const prev = old.get(card.id)
    if (!prev) added.push(card.id)
    else if (!same(prev, card)) changed.push(card.id)
  }
  const arrows = (doc: BoardDoc) => new Map(doc.arrows.map((a) => [arrowKey(a.from, a.to), a.label ?? '']))
  const oldArrows = arrows(before)
  for (const [key, label] of arrows(after)) {
    if (oldArrows.get(key) === label) continue
    const to = key.split('\u0000')[1]!
    if (!added.includes(to) && !changed.includes(to)) changed.push(to)
  }
  return { added, changed }
}

export { slugify }
