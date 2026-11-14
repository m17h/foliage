/**
 * What the user can do on the open board, outside React so the canvas,
 * menus, keyboard commands and the detail panel share one implementation.
 * Every change is one undoable commit on the boards store.
 */
import { toast } from '@/components/ui'
import {
  BOARD_ID_PATTERN,
  createBoard,
  findCard,
  randomCardId,
  uniqueId,
  type BoardDoc,
  type BoardStatus,
} from '@shared/board'
import { CARD_HEIGHT, CARD_WIDTH, autoLayout, resolveLayout, slotAfter, type Point } from '@shared/board-layout'
import { listToChain, parseCardList, type ListChain } from '@shared/board-list'
import {
  addCard,
  alignCards,
  arrangeBoard,
  copyCards,
  duplicateCards,
  parseClip,
  pasteCards,
  removeCards,
  disconnect,
  upsertSection,
  updateCard,
  type AlignMode,
} from '@shared/board-ops'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { boardsStore } from '@/store/boards'
import { getBoardCanvasHandle } from './handle'
import { buildRequest, changesRequest, fixFileRequest, mapOutRequest, reviewRequest } from './requests'
import { starterBoard, type StarterId } from './templates'

const store = () => boardsStore.getState()

export function activeBoard(): { path: string; doc: BoardDoc } | null {
  const { activePath, files } = store()
  const file = activePath ? files[activePath] : null
  return activePath && file?.doc && !file.error ? { path: activePath, doc: file.doc } : null
}

/** Commits to the active board. Returns false when there is none (or it is read-only). */
function commit(label: string, change: (doc: BoardDoc) => BoardDoc, merge?: string): boolean {
  const board = activeBoard()
  if (!board) return false
  try {
    // A card being created and named is one undo step, however long the typing takes.
    const options = merge ? { merge, mergeWindow: merge.startsWith('fresh:') ? Infinity : undefined } : undefined
    return store().commit(board.path, label, change, options) !== null
  } catch (err) {
    toast.error('That change could not be made', { description: err instanceof Error ? err.message : String(err) })
    return false
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

// --- selection -----------------------------------------------------------------------

export function hasBoardSelection(): boolean {
  return !!activeBoard() && (store().selection.length > 0 || store().selectedArrow !== null)
}

export function deleteBoardSelection(): void {
  const { selection, selectedArrow } = store()
  if (selectedArrow) {
    commit('Delete arrow', (doc) => disconnect(doc, [selectedArrow]))
    store().selectArrow(null)
    return
  }
  if (!selection.length) return
  commit(selection.length === 1 ? 'Delete card' : `Delete ${plural(selection.length, 'card')}`, (doc) => removeCards(doc, selection))
  store().select([])
}

export function duplicateBoardSelection(): void {
  const board = activeBoard()
  const ids = store().selection
  if (!board || !ids.length) return
  let created: string[] = []
  commit(ids.length === 1 ? 'Duplicate card' : `Duplicate ${plural(ids.length, 'card')}`, (doc) => {
    const result = duplicateCards(doc, ids, [32, CARD_HEIGHT + 32], randomCardId)
    created = result.ids
    return result.doc
  })
  store().select(created)
}

export function selectAll(): void {
  const board = activeBoard()
  if (board) store().select(board.doc.cards.map((card) => card.id))
}

// --- status, sections, layout ----------------------------------------------------------

export function setStatus(ids: readonly string[], status: BoardStatus): void {
  if (!ids.length) return
  commit(ids.length === 1 ? 'Change status' : `Change status of ${plural(ids.length, 'card')}`, (doc) =>
    ids.reduce((next, id) => updateCard(next, id, { status }), doc),
  )
}

export function groupIntoSection(ids: readonly string[], title = 'New section'): string | null {
  if (!ids.length) return null
  let sectionId: string | null = null
  commit('Group into section', (doc) => {
    const created = upsertSection(doc, { title })
    sectionId = created.id
    return ids.reduce((next, id) => updateCard(next, id, { section: created.id }), created.doc)
  })
  return sectionId
}

export function moveToSection(ids: readonly string[], section: string | null): void {
  if (!ids.length) return
  commit(section ? 'Move to section' : 'Remove from section', (doc) => ids.reduce((next, id) => updateCard(next, id, { section }), doc))
}

export function arrange(direction?: 'right' | 'down'): void {
  const board = activeBoard()
  if (!board || !board.doc.cards.length) return
  commit(direction && direction !== board.doc.layout.direction ? 'Change flow direction' : 'Arrange board', (doc) => arrangeBoard(doc, direction ?? doc.layout.direction))
  requestAnimationFrame(() => getBoardCanvasHandle()?.frame(undefined, { animate: true }))
}

export function align(mode: AlignMode): void {
  const ids = store().selection
  if (ids.length < 2) return
  commit('Align cards', (doc) => alignCards(doc, ids, mode, { w: CARD_WIDTH, h: CARD_HEIGHT }))
}

// --- creating cards ------------------------------------------------------------------------

/** Cards created in place whose id is still a placeholder: they get a readable id from their first title. */
const freshCards = new Set<string>()

export function isFreshCard(id: string): boolean {
  return freshCards.has(id)
}

function startEditing(id: string) {
  store().select([id])
  store().setEditing({ cardId: id, field: 'title' })
  getBoardCanvasHandle()?.reveal(id)
}

/** Adds an empty card at a board point and starts editing its title. */
export function createCardAt(point: Point, options: { section?: string } = {}): string | null {
  const board = activeBoard()
  if (!board) return null
  const id = randomCardId(new Set(board.doc.cards.map((c) => c.id)))
  const position: Point = [Math.round(point[0] - CARD_WIDTH / 2), Math.round(point[1] - CARD_HEIGHT / 2)]
  if (!commit('Add card', (doc) => addCard(doc, { id, title: '', ...(options.section ? { section: options.section } : {}) }, { position }), `fresh:${id}`)) return null
  freshCards.add(id)
  startEditing(id)
  return id
}

/**
 * Adds a card connected after `from` (`next`), or another way out of the
 * card that leads to `from` (`branch`: a sibling of `from`), and starts
 * editing it.
 */
export function addConnectedCard(from: string, mode: 'next' | 'branch', at?: Point): string | null {
  const board = activeBoard()
  if (!board) return null
  const source = findCard(board.doc, from)
  if (!source) return null
  const parent = mode === 'branch' ? (board.doc.arrows.find((a) => a.to === from)?.from ?? from) : from
  const positions = resolveLayout(board.doc)
  const id = randomCardId(new Set(board.doc.cards.map((c) => c.id)))
  const position = at ? ([Math.round(at[0] - CARD_WIDTH / 2), Math.round(at[1] - CARD_HEIGHT / 2)] as Point) : slotAfter(board.doc, positions, parent)
  const section = findCard(board.doc, parent)?.section
  if (!commit(mode === 'branch' ? 'Add branch' : 'Add card', (doc) => addCard(doc, { id, title: '', ...(section ? { section } : {}) }, { after: parent, position }), `fresh:${id}`)) return null
  freshCards.add(id)
  startEditing(id)
  return id
}

function renameId(doc: BoardDoc, from: string, to: string): BoardDoc {
  const layout = { ...doc.layout.cards }
  if (layout[from]) {
    layout[to] = layout[from]!
    delete layout[from]
  }
  return {
    ...doc,
    cards: doc.cards.map((card) => (card.id === from ? { ...card, id: to } : card)),
    arrows: doc.arrows.map((a) => ({ ...a, from: a.from === from ? to : a.from, to: a.to === from ? to : a.to })),
    layout: { ...doc.layout, cards: layout },
  }
}

/**
 * Saves a title typed in place. A list ("1. a 2. b", several lines)
 * becomes a chain of cards. A fresh card's placeholder id becomes a
 * readable one. Returns the id the card ends up with (or of the chain's
 * last card), or null when the card was discarded.
 */
export function commitTitle(id: string, text: string): string | null {
  const board = activeBoard()
  if (!board) return null
  const card = findCard(board.doc, id)
  if (!card) return null
  const fresh = freshCards.has(id)
  const list = parseCardList(text)
  if (list) {
    freshCards.delete(id)
    return replaceWithChain(id, listToChain(list))
  }
  const title = text.replace(/\s*\n\s*/g, ' ').trim()
  if (!title && fresh && !card.text) {
    // An empty card that was just made: it was never wanted.
    freshCards.delete(id)
    commit('Add card', (doc) => removeCards(doc, [id]), `fresh:${id}`)
    store().select([])
    return null
  }
  if (title === card.title && !fresh) return id
  let finalId = id
  commit(card.title ? 'Rename card' : 'Add card', (doc) => {
    let next = updateCard(doc, id, { title })
    if (fresh && title) {
      const taken = new Set(doc.cards.map((c) => c.id).filter((c) => c !== id))
      const readable = uniqueId(title, taken)
      if (BOARD_ID_PATTERN.test(readable) && readable !== id) {
        next = renameId(next, id, readable)
        finalId = readable
      }
    }
    return next
  }, fresh ? `fresh:${id}` : undefined)
  freshCards.delete(id)
  if (finalId !== id) {
    const { selection, editing } = store()
    store().select(selection.map((s) => (s === id ? finalId : s)))
    if (editing?.cardId === id) store().setEditing({ ...editing, cardId: finalId })
  }
  return finalId
}

export function commitText(id: string, text: string): void {
  const board = activeBoard()
  const card = board ? findCard(board.doc, id) : null
  if (!card || card.text === text.trim()) return
  commit('Edit card text', (doc) => updateCard(doc, id, { text: text.trim() }), `text:${id}`)
}

/** Replaces a card with a chain made from a list, keeping its incoming arrows on the first card. */
function replaceWithChain(id: string, chain: ListChain): string | null {
  const board = activeBoard()
  if (!board || !chain.cards.length) return null
  const positions = resolveLayout(board.doc)
  const origin = positions[id] ?? [0, 0]
  const ids = insertChainInto(board.doc, chain, origin, id)
  if (!ids) return null
  store().select(ids)
  store().setEditing(null)
  requestAnimationFrame(() => getBoardCanvasHandle()?.frame(ids, { animate: true, maxZoom: 1 }))
  return ids[ids.length - 1] ?? null
}

/** Adds a chain at `origin` (top-left). With `replace`, that card becomes the chain's first card. */
function insertChainInto(doc: BoardDoc, chain: ListChain, origin: Point, replace?: string): string[] | null {
  const taken = new Set(doc.cards.map((c) => c.id).filter((c) => c !== replace))
  const ids = chain.cards.map((card) => {
    const id = uniqueId(card.title, taken)
    taken.add(id)
    return id
  })
  // Lay the chain out on its own, then move it to the origin.
  const mini = createBoard('chain')
  mini.layout.direction = doc.layout.direction
  mini.cards = chain.cards.map((card, i) => ({ id: ids[i]!, title: card.title, text: card.text ?? '', status: 'idea' }))
  mini.arrows = chain.arrows.map((a) => ({ from: ids[a.from]!, to: ids[a.to]!, ...(a.label ? { label: a.label } : {}) }))
  const local = autoLayout(mini)
  const section = replace ? findCard(doc, replace)?.section : undefined
  const ok = commit(`Add ${plural(ids.length, 'card')} from a list`, (current) => {
    let next = current
    let incoming: { from: string; label?: string }[] = []
    let outgoing: { to: string; label?: string }[] = []
    if (replace) {
      incoming = current.arrows.filter((a) => a.to === replace).map((a) => ({ from: a.from, label: a.label }))
      outgoing = current.arrows.filter((a) => a.from === replace).map((a) => ({ to: a.to, label: a.label }))
      next = removeCards(next, [replace])
    }
    for (const card of mini.cards) {
      const p = local[card.id] ?? [0, 0]
      next = addCard(next, { ...card, ...(section ? { section } : {}) }, { position: [origin[0] + p[0], origin[1] + p[1]] })
    }
    next = { ...next, arrows: [...next.arrows, ...mini.arrows] }
    const first = ids[0]!
    const last = ids[ids.length - 1]!
    for (const a of incoming) next = { ...next, arrows: [...next.arrows, { from: a.from, to: first, ...(a.label ? { label: a.label } : {}) }] }
    for (const a of outgoing) next = { ...next, arrows: [...next.arrows, { from: last, to: a.to, ...(a.label ? { label: a.label } : {}) }] }
    return next
  })
  return ok ? ids : null
}

// --- clipboard ---------------------------------------------------------------------------

export async function copySelection(cut = false): Promise<void> {
  const board = activeBoard()
  const ids = store().selection
  if (!board || !ids.length) return
  const clip = copyCards(board.doc, ids)
  if (!clip) return
  const text = board.doc.cards
    .filter((c) => ids.includes(c.id))
    .map((c) => (c.text ? `${c.title}\n${c.text}` : c.title))
    .join('\n\n')
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'web application/x-foliage-board': new Blob([JSON.stringify(clip)], { type: 'web application/x-foliage-board' }),
      }),
    ])
  } catch {
    // Custom formats may be refused: fall back to the JSON as text (pasting it back still recognizes it).
    await navigator.clipboard.writeText(JSON.stringify(clip)).catch(() => undefined)
  }
  if (cut) {
    commit(ids.length === 1 ? 'Cut card' : `Cut ${plural(ids.length, 'card')}`, (doc) => removeCards(doc, ids))
    store().select([])
  }
}

/** Pastes cards copied from a board, or text: a list becomes a chain, other text one card. */
export async function pasteAt(point: Point, data?: { clip?: string; text?: string }): Promise<void> {
  let clipText = data?.clip
  let text = data?.text
  if (clipText === undefined && text === undefined) {
    try {
      const items = await navigator.clipboard.read()
      for (const item of items) {
        if (item.types.includes('web application/x-foliage-board')) clipText = await (await item.getType('web application/x-foliage-board')).text()
        else if (item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text()
      }
    } catch {
      text = await navigator.clipboard.readText().catch(() => '')
    }
  }
  pasteData(point, clipText, text)
}

export function pasteData(point: Point, clipText: string | undefined, text: string | undefined): void {
  const board = activeBoard()
  if (!board) return
  const clip = parseClip(clipText ?? '') ?? parseClip(text ?? '')
  if (clip) {
    let created: string[] = []
    commit(clip.cards.length === 1 ? 'Paste card' : `Paste ${plural(clip.cards.length, 'card')}`, (doc) => {
      const result = pasteCards(doc, clip, [point[0] - CARD_WIDTH / 2, point[1] - CARD_HEIGHT / 2], randomCardId)
      created = result.ids
      return result.doc
    })
    store().select(created)
    return
  }
  const content = (text ?? '').trim()
  if (!content) return
  const list = parseCardList(content)
  if (list) {
    const ids = insertChainInto(board.doc, listToChain(list), [point[0] - CARD_WIDTH / 2, point[1] - CARD_HEIGHT / 2])
    if (ids) {
      store().select(ids)
      requestAnimationFrame(() => getBoardCanvasHandle()?.frame(ids, { animate: true, maxZoom: 1 }))
    }
    return
  }
  const [first, ...rest] = content.split('\n')
  const id = uniqueId(first!, new Set(board.doc.cards.map((c) => c.id)))
  commit('Paste card', (doc) =>
    addCard(doc, { id, title: first!.trim().slice(0, 300), text: rest.join('\n').trim() }, { position: [Math.round(point[0] - CARD_WIDTH / 2), Math.round(point[1] - CARD_HEIGHT / 2)] }),
  )
  store().select([id])
}

// --- boards --------------------------------------------------------------------------------

export function createStarterBoard(id: StarterId): void {
  const doc = starterBoard(id)
  store().createBoard(doc.title, doc)
  requestAnimationFrame(() => getBoardCanvasHandle()?.frame(undefined, { maxZoom: 1 }))
}

export function createEmptyBoard(title = 'New board'): string | null {
  return store().createBoard(title)
}

// --- hand-offs to the agent -------------------------------------------------------------------

/** "Build with AI": the selected cards, or what is ready on the whole board. */
export function buildWithAi(ids: readonly string[] = store().selection): void {
  const board = activeBoard()
  if (!board) return
  draftAgentRequest(buildRequest(board.path, board.doc, ids))
}

/** Marks a card as needing changes (if it is not already) and hands what is wrong to the agent. */
export function requestChanges(id: string): void {
  const board = activeBoard()
  const card = board ? findCard(board.doc, id) : null
  if (!board || !card) return
  if (card.status !== 'changes') commit('Change status', (doc) => updateCard(doc, id, { status: 'changes' }))
  draftAgentRequest(changesRequest(board.path, board.doc, { ...card, status: 'changes' }))
}

export function mapOutWithAi(ids: readonly string[] = store().selection): void {
  const board = activeBoard()
  if (!board) return
  draftAgentRequest(mapOutRequest(board.path, board.doc, ids))
}

/** Makes a new empty board and asks the agent to map out the user's idea on it. */
export function newBoardWithAi(): void {
  const path = store().createBoard('My idea')
  const file = path ? store().files[path] : null
  if (path && file?.doc) draftAgentRequest(mapOutRequest(path, file.doc, []))
}

export function reviewWithAi(): void {
  const board = activeBoard()
  if (board) draftAgentRequest(reviewRequest(board.path, board.doc))
}

export function fixWithAi(path: string, error: string): void {
  draftAgentRequest(fixFileRequest(path, error))
}
