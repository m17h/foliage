/**
 * Plan boards: maps of cards connected by arrows, kept in the project as
 * `boards/<name>.board.json`.
 *
 * A board is the game's plan and memory, shared by the user and the coding
 * agent. A card is one idea in plain words (a story beat, a cutscene step,
 * a quest step, a game system, a place, a to-do) with a status, so the
 * board is both the plan and the progress. Arrows give order; a card may
 * branch into several, each arrow optionally labelled with its condition.
 * Nothing on a board runs: the agent turns cards into the actual game and
 * notes on the card what it made and where.
 *
 * The file is written for people and agents editing it by hand:
 *
 * - Every field except a card's title has a default; a card can be just a
 *   string. Unknown statuses, missing ids, duplicate ids, arrows to cards
 *   that do not exist and similar slips are repaired with a warning instead
 *   of failing the whole board.
 * - Layout lives apart from content, at the end of the file
 *   (`layout.cards`). Cards without a position are placed automatically
 *   (see `board-layout.ts`), so nobody has to invent coordinates.
 * - Ids are stable, short and readable; arrows and links refer to them.
 */
import { z } from 'zod'
import { isFormat } from './naming'
import { stringifyPretty } from './scene'

export const BOARD_FORMAT = 'foliage.board'
export const BOARD_VERSION = 1
/** Folder new boards are created in. Boards anywhere in the project are found by suffix. */
export const BOARDS_DIR = 'boards'
export const BOARD_SUFFIX = '.board.json'

export function isBoardPath(path: string): boolean {
  return path.toLowerCase().endsWith(BOARD_SUFFIX)
}

// --- statuses -------------------------------------------------------------------

export const BOARD_STATUSES = ['idea', 'ready', 'building', 'built', 'changes'] as const
export type BoardStatus = (typeof BOARD_STATUSES)[number]

/** Labels and one-line meanings, shared by the editor and the agent guide. */
export const STATUS_INFO: Record<BoardStatus, { label: string; description: string }> = {
  idea: { label: 'Idea', description: 'Still being thought through; not ready to build.' },
  ready: { label: 'Ready to build', description: 'Clear enough to build.' },
  building: { label: 'Being built', description: 'Someone (usually the AI) is working on it.' },
  built: { label: 'Built', description: 'Exists in the game.' },
  changes: { label: 'Needs changes', description: 'Built, but something is wrong; see what needs to change.' },
}

const STATUS_ALIASES: Record<string, BoardStatus> = {
  idea: 'idea', ideas: 'idea', draft: 'idea', todo: 'ready', 'to-do': 'ready', 'to do': 'ready', ready: 'ready',
  'ready to build': 'ready', planned: 'ready', next: 'ready', building: 'building', 'being built': 'building',
  'in progress': 'building', 'in-progress': 'building', inprogress: 'building', wip: 'building', doing: 'building',
  built: 'built', done: 'built', complete: 'built', completed: 'built', finished: 'built',
  changes: 'changes', 'needs changes': 'changes', 'needs-changes': 'changes', 'needs change': 'changes',
  fix: 'changes', 'needs fix': 'changes', broken: 'changes', bug: 'changes', rework: 'changes',
}

// --- kinds and colors -------------------------------------------------------------

/** Suggested card kinds. Any short word is allowed; these are offered in the editor. */
export const CARD_KINDS = ['story', 'cutscene', 'quest', 'dialogue', 'system', 'place', 'character', 'task'] as const

/** Named card colors (the editor maps them onto its palette). */
export const CARD_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const
export type CardColor = (typeof CARD_COLORS)[number]

// --- links ------------------------------------------------------------------------

/**
 * Links from a card to what was built for it, written as short strings:
 *
 *   "scene:scenes/intro.scene.json"
 *   "entity:player"                         (in the project's main scene)
 *   "entity:gate@scenes/castle.scene.json"  (in another scene)
 *   "behavior:IntroCutscene"
 *   "file:behaviors/IntroCutscene.ts"
 */
export const LINK_KINDS = ['scene', 'entity', 'behavior', 'file'] as const
export type LinkKind = (typeof LINK_KINDS)[number]

export interface BoardLink {
  kind: LinkKind
  /** Path (scene, file), entity id or behavior name. */
  target: string
  /** Scene of an entity link; omitted for the main scene. */
  scene?: string
}

export function parseLink(value: unknown): BoardLink | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const raw = value as Record<string, unknown>
    const kind = String(raw.kind ?? raw.type ?? '').toLowerCase()
    const target = raw.target ?? raw.path ?? raw.id ?? raw.name ?? raw.file
    if (typeof target !== 'string' || !target.trim()) return null
    const scene = typeof raw.scene === 'string' && raw.scene.trim() ? raw.scene.trim() : undefined
    return parseLink(`${kind || guessKind(target)}:${target.trim()}${scene ? `@${scene}` : ''}`)
  }
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > 400) return null
  const match = /^([a-z]+):(.+)$/i.exec(text)
  let kind = match ? match[1]!.toLowerCase() : guessKind(text)
  let target = match ? match[2]!.trim() : text
  if (kind === 'component' || kind === 'script' || kind === 'code') kind = 'file'
  if (kind === 'object' || kind === 'node') kind = 'entity'
  if (!(LINK_KINDS as readonly string[]).includes(kind)) {
    // "C:/..." or an unknown prefix: treat the whole thing as a path.
    kind = guessKind(text)
    target = text
  }
  target = target.replaceAll('\\', '/')
  if (!target) return null
  if (kind === 'entity') {
    const at = target.lastIndexOf('@')
    if (at > 0 && at < target.length - 1) return { kind, target: target.slice(0, at), scene: target.slice(at + 1) }
  }
  return { kind: kind as LinkKind, target }
}

function guessKind(target: string): LinkKind {
  // "gate@scenes/castle.scene.json": an object in a scene.
  if (/^[^/@]+@.+\.scene\.json$/i.test(target)) return 'entity'
  if (/\.scene\.json$/i.test(target)) return 'scene'
  if (/[/.]/.test(target)) return 'file'
  return /^[A-Z]/.test(target) ? 'behavior' : 'entity'
}

export function formatLink(link: BoardLink): string {
  return `${link.kind}:${link.target}${link.kind === 'entity' && link.scene ? `@${link.scene}` : ''}`
}

/** How a link is shown to the user. */
export function describeLink(link: BoardLink): string {
  switch (link.kind) {
    case 'scene':
      return link.target.split('/').pop()?.replace(/\.scene\.json$/i, '') ?? link.target
    case 'entity':
      return link.target
    case 'behavior':
      return link.target
    case 'file':
      return link.target.split('/').pop() ?? link.target
  }
}

// --- document -----------------------------------------------------------------------

/** Card and section ids: short, readable, stable. */
export const BOARD_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

const Id = z.string().regex(BOARD_ID_PATTERN)
const Point = z.tuple([z.number(), z.number()])

export const BoardCardSchema = z.object({
  id: Id,
  title: z.string().max(300),
  /** Free text: what happens, how it should feel, details. */
  text: z.string().max(20_000).default(''),
  status: z.enum(BOARD_STATUSES).default('idea'),
  /** Optional category word ("story", "quest", "system"...). */
  kind: z.string().min(1).max(32).optional(),
  color: z.enum(CARD_COLORS).optional(),
  /** Id of the section the card belongs to. */
  section: Id.optional(),
  /** What needs to change (written by the user, mostly with status "changes"). */
  feedback: z.string().max(10_000).optional(),
  /** What was built for this card and where (written by the agent). */
  note: z.string().max(10_000).optional(),
  /** What was built, as link strings (see `parseLink`). */
  links: z.array(z.string().min(1).max(400)).max(500).optional(),
})
export type BoardCard = z.infer<typeof BoardCardSchema>

export const BoardArrowSchema = z.object({
  from: Id,
  to: Id,
  /** Condition or reason for this way ("if the player has the key", "otherwise"). */
  label: z.string().min(1).max(200).optional(),
})
export type BoardArrow = z.infer<typeof BoardArrowSchema>

export const BoardSectionSchema = z.object({
  id: Id,
  title: z.string().max(200),
  color: z.enum(CARD_COLORS).optional(),
})
export type BoardSection = z.infer<typeof BoardSectionSchema>

export const BOARD_DIRECTIONS = ['right', 'down'] as const
export type BoardDirection = (typeof BOARD_DIRECTIONS)[number]

export const BoardLayoutSchema = z.object({
  /** Which way the flow reads when the board is arranged automatically. */
  direction: z.enum(BOARD_DIRECTIONS).default('right'),
  /** Top-left corner of each placed card, in board units. Cards not listed are placed automatically. */
  cards: z.record(Id, Point).default({}),
})
export type BoardLayout = z.infer<typeof BoardLayoutSchema>

export const BoardDocSchema = z.object({
  format: z.literal(BOARD_FORMAT),
  version: z.literal(BOARD_VERSION),
  title: z.string().max(200),
  description: z.string().max(5000).optional(),
  cards: z.array(BoardCardSchema).max(5000),
  arrows: z.array(BoardArrowSchema).max(20_000),
  sections: z.array(BoardSectionSchema).max(500),
  layout: BoardLayoutSchema,
})
export type BoardDoc = z.infer<typeof BoardDocSchema>

export function createBoard(title: string, description?: string): BoardDoc {
  return {
    format: BOARD_FORMAT,
    version: BOARD_VERSION,
    title,
    ...(description ? { description } : {}),
    cards: [],
    arrows: [],
    sections: [],
    layout: { direction: 'right', cards: {} },
  }
}

// --- ids ----------------------------------------------------------------------------

/** Lower-case, dash-separated id from free text ("Player escapes!" -> "player-escapes"). */
export function slugify(text: string, max = 32): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (slug.length <= max) return slug
  const cut = slug.slice(0, max)
  const dash = cut.lastIndexOf('-')
  let words = (dash > max / 2 ? cut.slice(0, dash) : cut).replace(/-+$/, '').split('-')
  // A cut-off id reads better without trailing filler ("escapes-the" -> "escapes").
  while (words.length > 1 && FILLER.has(words[words.length - 1]!)) words = words.slice(0, -1)
  return words.join('-')
}

const FILLER = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'and', 'or', 'for', 'with', 'from', 'into', 'by', 'is', 'its'])

/** A unique id based on `base` (slugified), adding -2, -3... when taken. */
export function uniqueId(base: string, taken: ReadonlySet<string> | ((id: string) => boolean), fallback = 'card'): string {
  const has = typeof taken === 'function' ? taken : (id: string) => taken.has(id)
  const root = slugify(base) || fallback
  if (!has(root)) return root
  for (let n = 2; ; n++) {
    const id = `${root.slice(0, 60)}-${n}`
    if (!has(id)) return id
  }
}

let idCounter = 0
/** Short random id for cards made in the editor (titles are not known yet). */
export function randomCardId(taken: ReadonlySet<string>): string {
  for (;;) {
    const id = `c${(Date.now() + idCounter++ * 7919).toString(36).slice(-3)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`
    if (!taken.has(id)) return id
  }
}

// --- lenient parsing ------------------------------------------------------------------

export type BoardParseResult =
  | { ok: true; doc: BoardDoc; warnings: string[] }
  | { ok: false; error: string }

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : undefined)

function textOf(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.filter((line) => typeof line === 'string').join('\n')
  return str(value)
}

function normalizeStatus(value: unknown, where: string, warnings: string[]): BoardStatus {
  if (value === undefined || value === null || value === '') return 'idea'
  const key = String(value).trim().toLowerCase().replaceAll('_', ' ')
  const status = STATUS_ALIASES[key] ?? STATUS_ALIASES[key.replaceAll(' ', '-')]
  if (status) return status
  warnings.push(`${where}: unknown status "${String(value)}", using "idea". Use one of: ${BOARD_STATUSES.join(', ')}.`)
  return 'idea'
}

function normalizeColor(value: unknown, where: string, warnings: string[]): CardColor | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const key = String(value).trim().toLowerCase()
  const alias: Record<string, CardColor> = { grey: 'gray', violet: 'purple', cyan: 'teal', magenta: 'pink' }
  const color = (CARD_COLORS as readonly string[]).includes(key) ? (key as CardColor) : alias[key]
  if (!color) warnings.push(`${where}: unknown color "${String(value)}" ignored. Use one of: ${CARD_COLORS.join(', ')}.`)
  return color
}

function normalizeId(value: unknown): string | undefined {
  const text = str(value)?.trim()
  if (!text) return undefined
  if (BOARD_ID_PATTERN.test(text)) return text
  return slugify(text, 64) || undefined
}

function point(value: unknown): [number, number] | undefined {
  if (Array.isArray(value) && value.length >= 2 && Number.isFinite(value[0]) && Number.isFinite(value[1])) {
    return [Math.round(value[0] as number), Math.round(value[1] as number)]
  }
  if (value && typeof value === 'object') {
    const raw = value as Record<string, unknown>
    if (Number.isFinite(raw.x) && Number.isFinite(raw.y)) return [Math.round(raw.x as number), Math.round(raw.y as number)]
  }
  return undefined
}

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text)

/**
 * Turns anything board-shaped into a valid board, repairing what it can and
 * describing every repair in `warnings`. Fails only when the value is not a
 * board at all. `fallbackTitle` names untitled boards (usually from the file name).
 */
export function normalizeBoard(input: unknown, fallbackTitle = 'Board'): BoardParseResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'A board file must contain a JSON object with a "cards" list.' }
  }
  const raw = input as Record<string, unknown>
  if (raw.format !== undefined && !isFormat(raw.format, BOARD_FORMAT)) {
    return { ok: false, error: `This is not a board file (its "format" is ${JSON.stringify(raw.format)}, expected "${BOARD_FORMAT}").` }
  }
  if (typeof raw.version === 'number' && raw.version > BOARD_VERSION) {
    return { ok: false, error: `This board was made by a newer version of the engine (version ${raw.version}).` }
  }
  const warnings: string[] = []
  const doc = createBoard(clip(str(raw.title ?? raw.name)?.trim() || fallbackTitle, 200))
  const description = textOf(raw.description)?.trim()
  if (description) doc.description = clip(description, 5000)

  const layoutRaw = raw.layout && typeof raw.layout === 'object' ? (raw.layout as Record<string, unknown>) : {}
  const direction = str(layoutRaw.direction ?? raw.direction)?.toLowerCase()
  doc.layout.direction = direction === 'down' || direction === 'vertical' || direction === 'top-down' ? 'down' : 'right'

  // Sections first, so cards can refer to them.
  const sectionIds = new Set<string>()
  const sectionsRaw = Array.isArray(raw.sections) ? raw.sections : []
  sectionsRaw.forEach((value, index) => {
    const item = typeof value === 'string' ? { title: value } : value && typeof value === 'object' ? (value as Record<string, unknown>) : null
    if (!item) {
      warnings.push(`sections[${index}] is not a section and was ignored.`)
      return
    }
    const title = clip(str(item.title ?? item.name)?.trim() ?? '', 200)
    let id = normalizeId(item.id)
    if (!id || sectionIds.has(id)) {
      const next = uniqueId(title || 'section', sectionIds, 'section')
      if (id) warnings.push(`Section id "${id}" is used twice; the second one is now "${next}".`)
      id = next
    }
    sectionIds.add(id)
    const color = normalizeColor(item.color, `Section "${title || id}"`, warnings)
    doc.sections.push({ id, title: title || id, ...(color ? { color } : {}) })
  })

  // Cards: a list (or an object keyed by id); a card may be a plain string.
  let cardsRaw: unknown[] = []
  if (Array.isArray(raw.cards)) cardsRaw = raw.cards
  else if (raw.cards && typeof raw.cards === 'object') {
    cardsRaw = Object.entries(raw.cards as Record<string, unknown>).map(([id, value]) =>
      value && typeof value === 'object' ? { id, ...(value as object) } : { id, title: value },
    )
  } else if (raw.cards !== undefined) warnings.push('"cards" should be a list; it was ignored.')

  const cardIds = new Set<string>()
  const positions: Record<string, [number, number]> = {}
  const inlineArrows: { from: string; raw: unknown }[] = []
  /** Original ids that were renamed, so arrows written against them still connect. */
  const renamed = new Map<string, string>()
  cardsRaw.forEach((value, index) => {
    const item =
      typeof value === 'string' ? { title: value } : value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
    if (!item) {
      warnings.push(`cards[${index}] is not a card and was ignored.`)
      return
    }
    let title = textOf(item.title ?? item.name ?? item.label)?.trim() ?? ''
    let text = textOf(item.text ?? item.description ?? item.body ?? item.details)?.trim() ?? ''
    if (!title && text) {
      const [first, ...rest] = text.split('\n')
      title = first!.trim()
      text = rest.join('\n').trim()
    }
    title = clip(title.replace(/\s*\n\s*/g, ' '), 300)
    const where = `Card "${title || index + 1}"`
    const original = str(item.id)?.trim()
    let id = normalizeId(original)
    if (!id || cardIds.has(id)) {
      const next = uniqueId(title || `card-${index + 1}`, cardIds)
      if (id) warnings.push(`Card id "${id}" is used twice; the second card is now "${next}".`)
      id = next
    }
    // Arrows may still use the id as written ("Fade In" for "fade-in").
    if (original && original !== id && !renamed.has(original)) renamed.set(original, id)
    cardIds.add(id)

    const card: BoardCard = { id, title, text: clip(text, 20_000), status: normalizeStatus(item.status, where, warnings) }
    const kind = str(item.kind ?? item.type ?? item.category)?.trim().toLowerCase()
    if (kind) card.kind = clip(kind, 32)
    const color = normalizeColor(item.color, where, warnings)
    if (color) card.color = color
    const sectionRef = str(item.section ?? item.group)?.trim()
    if (sectionRef) {
      const match = doc.sections.find((s) => s.id === sectionRef || s.title.toLowerCase() === sectionRef.toLowerCase())
      if (match) card.section = match.id
      else {
        // A section named only on cards: create it.
        const sectionId = uniqueId(sectionRef, sectionIds, 'section')
        sectionIds.add(sectionId)
        doc.sections.push({ id: sectionId, title: clip(sectionRef, 200) })
        card.section = sectionId
      }
    }
    const feedback = textOf(item.feedback ?? item.changes)?.trim()
    if (feedback) card.feedback = clip(feedback, 10_000)
    const note = textOf(item.note ?? item.built ?? item.notes)?.trim()
    if (note) card.note = clip(note, 10_000)
    const linksRaw = Array.isArray(item.links) ? item.links : item.links !== undefined ? [item.links] : []
    const links: string[] = []
    for (const entry of linksRaw) {
      const link = parseLink(entry)
      if (link) {
        const formatted = formatLink(link)
        if (!links.includes(formatted) && links.length < 50) links.push(formatted)
      } else warnings.push(`${where}: link ${JSON.stringify(entry)} is not a scene, entity, behavior or file and was ignored.`)
    }
    if (links.length) card.links = links
    const position = point(item.position ?? (Number.isFinite(item.x) && Number.isFinite(item.y) ? { x: item.x, y: item.y } : undefined))
    if (position) positions[id] = position
    // Arrows written on the card: "next": ["b", { "to": "c", "label": "if ..." }]
    const next = item.next ?? item.to ?? item.arrows
    if (next !== undefined) for (const entry of Array.isArray(next) ? next : [next]) inlineArrows.push({ from: id, raw: entry })
    doc.cards.push(card)
  })

  const resolveCard = (value: unknown): string | undefined => {
    const text = str(value)?.trim()
    if (!text) return undefined
    if (cardIds.has(text)) return text
    const renamedId = renamed.get(text)
    if (renamedId) return renamedId
    const slug = normalizeId(text)
    if (slug && cardIds.has(slug)) return slug
    // An arrow naming a card by its title.
    return doc.cards.find((card) => card.title.toLowerCase() === text.toLowerCase())?.id
  }

  const arrowKeys = new Set<string>()
  const addArrow = (fromRaw: unknown, toRaw: unknown, labelRaw: unknown, where: string) => {
    const from = resolveCard(fromRaw)
    const to = resolveCard(toRaw)
    if (!from || !to) {
      const missing = !from ? fromRaw : toRaw
      warnings.push(`${where}: card ${JSON.stringify(missing ?? null)} does not exist, so the arrow was dropped.`)
      return
    }
    if (from === to) {
      warnings.push(`${where}: an arrow from "${from}" to itself was dropped.`)
      return
    }
    const key = `${from}\u0000${to}`
    const label = clip(str(labelRaw)?.trim() ?? '', 200)
    if (arrowKeys.has(key)) {
      const existing = doc.arrows.find((a) => a.from === from && a.to === to)
      if (existing && !existing.label && label) existing.label = label
      return
    }
    arrowKeys.add(key)
    doc.arrows.push({ from, to, ...(label ? { label } : {}) })
  }

  for (const { from, raw: entry } of inlineArrows) {
    if (entry && typeof entry === 'object') {
      const item = entry as Record<string, unknown>
      addArrow(from, item.to ?? item.id ?? item.card, item.label ?? item.when ?? item.if, `Card "${from}" next`)
    } else addArrow(from, entry, undefined, `Card "${from}" next`)
  }
  const arrowsRaw = Array.isArray(raw.arrows) ? raw.arrows : Array.isArray(raw.links) ? raw.links : Array.isArray(raw.edges) ? raw.edges : []
  arrowsRaw.forEach((value, index) => {
    if (Array.isArray(value)) return addArrow(value[0], value[1], value[2], `arrows[${index}]`)
    if (typeof value === 'string') {
      // "a -> b" shorthand.
      const parts = value.split(/\s*(?:->|→)\s*/)
      if (parts.length === 2) return addArrow(parts[0], parts[1], undefined, `arrows[${index}]`)
    }
    if (!value || typeof value !== 'object') {
      warnings.push(`arrows[${index}] is not an arrow and was ignored.`)
      return
    }
    const item = value as Record<string, unknown>
    addArrow(item.from ?? item.source, item.to ?? item.target, item.label ?? item.when ?? item.if, `arrows[${index}]`)
  })

  // Layout: positions from the layout block win over positions written on cards.
  const layoutCards = layoutRaw.cards && typeof layoutRaw.cards === 'object' ? (layoutRaw.cards as Record<string, unknown>) : {}
  for (const [key, value] of Object.entries(layoutCards)) {
    const id = resolveCard(key)
    const position = point(value)
    if (id && position) positions[id] = position
  }
  for (const card of doc.cards) if (positions[card.id]) doc.layout.cards[card.id] = positions[card.id]!

  const checked = BoardDocSchema.safeParse(doc)
  if (!checked.success) {
    const issue = checked.error.issues[0]
    return { ok: false, error: `The board could not be repaired: ${issue?.path.join('.') || '(root)'}: ${issue?.message ?? 'invalid'}` }
  }
  return { ok: true, doc: checked.data, warnings }
}

/** Parses board file text. Never throws. */
export function parseBoard(text: string, fallbackTitle?: string): BoardParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `The file is not valid JSON: ${(err as Error).message}` }
  }
  return normalizeBoard(raw, fallbackTitle)
}

/** Strict check of a board built in code (editor edits, agent operations). */
export function validateBoard(doc: unknown): { ok: true; doc: BoardDoc } | { ok: false; error: string } {
  const parsed = BoardDocSchema.safeParse(doc)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: `${issue?.path.join('.') || '(root)'}: ${issue?.message ?? 'invalid'}` }
  }
  const ids = new Set<string>()
  for (const card of parsed.data.cards) {
    if (ids.has(card.id)) return { ok: false, error: `Card id "${card.id}" is used twice.` }
    ids.add(card.id)
  }
  const sections = new Set(parsed.data.sections.map((s) => s.id))
  for (const card of parsed.data.cards) {
    if (card.section && !sections.has(card.section)) return { ok: false, error: `Card "${card.id}" is in section "${card.section}", which does not exist.` }
  }
  const keys = new Set<string>()
  for (const arrow of parsed.data.arrows) {
    if (!ids.has(arrow.from) || !ids.has(arrow.to)) return { ok: false, error: `The arrow ${arrow.from} -> ${arrow.to} points at a card that does not exist.` }
    if (arrow.from === arrow.to) return { ok: false, error: `The arrow from "${arrow.from}" points at itself.` }
    const key = `${arrow.from}\u0000${arrow.to}`
    if (keys.has(key)) return { ok: false, error: `There are two arrows ${arrow.from} -> ${arrow.to}.` }
    keys.add(key)
  }
  return { ok: true, doc: parsed.data }
}

/**
 * Board file text: stable key order, content first and layout last, empty
 * optional fields left out, positions only for cards that still exist.
 */
export function serializeBoard(doc: BoardDoc): string {
  const checked = validateBoard(doc)
  if (!checked.ok) throw new Error(`Cannot save the board: ${checked.error}`)
  const ids = new Set(doc.cards.map((card) => card.id))
  const out = {
    format: BOARD_FORMAT,
    version: BOARD_VERSION,
    title: doc.title,
    description: doc.description || undefined,
    cards: doc.cards.map((card) => ({
      id: card.id,
      title: card.title,
      text: card.text || undefined,
      status: card.status,
      kind: card.kind,
      color: card.color,
      section: card.section,
      feedback: card.feedback || undefined,
      note: card.note || undefined,
      links: card.links?.length ? card.links : undefined,
    })),
    arrows: doc.arrows.map((arrow) => ({ from: arrow.from, to: arrow.to, label: arrow.label || undefined })),
    sections: doc.sections.length ? doc.sections.map((s) => ({ id: s.id, title: s.title, color: s.color })) : undefined,
    layout: {
      direction: doc.layout.direction,
      cards: Object.fromEntries(Object.entries(doc.layout.cards).filter(([id]) => ids.has(id))),
    },
  }
  return stringifyPretty(out)
}

/** File name for a new board ("Intro cutscene" -> "boards/intro-cutscene.board.json"). */
export function boardPathFor(title: string, taken: ReadonlySet<string>): string {
  const lower = new Set([...taken].map((p) => p.toLowerCase()))
  const base = slugify(title, 40) || 'board'
  for (let n = 1; ; n++) {
    const path = `${BOARDS_DIR}/${n === 1 ? base : `${base}-${n}`}${BOARD_SUFFIX}`
    if (!lower.has(path.toLowerCase())) return path
  }
}

/** Title for a board file without one ("boards/intro-cutscene.board.json" -> "Intro cutscene"). */
export function titleFromBoardPath(path: string): string {
  const base = (path.split('/').pop() ?? path).replace(/\.board\.json$/i, '').replace(/[-_]+/g, ' ').trim()
  return base ? base[0]!.toUpperCase() + base.slice(1) : 'Board'
}

export function findCard(doc: BoardDoc, id: string): BoardCard | undefined {
  return doc.cards.find((card) => card.id === id)
}

export function statusCounts(doc: BoardDoc): Record<BoardStatus, number> {
  const counts = { idea: 0, ready: 0, building: 0, built: 0, changes: 0 }
  for (const card of doc.cards) counts[card.status]++
  return counts
}
