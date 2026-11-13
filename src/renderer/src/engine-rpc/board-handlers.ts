/**
 * Engine RPC handlers for plan boards (agent tools). Edits go through the
 * boards store like the user's own: they are saved, undoable ("AI: ..."),
 * and the cards they touch light up on the open board.
 */
import { z } from 'zod'
import { BOARD_STATUSES, createBoard, statusCounts, titleFromBoardPath, type BoardDoc } from '@shared/board'
import { boardOutline } from '@shared/board-outline'
import { BoardEditSchema, applyBoardEdit, type BoardEdit } from '@shared/board-ops'
import type { BoardRpcMethods } from '@shared/board-rpc'
import { shellStore } from '@/shell/shell-store'
import { boardsStore, findBoard, sortedBoardPaths, type BoardFile } from '@/store/boards'
import { getBoardCanvasHandle } from '@/panels/board/handle'

type Handlers = {
  [M in keyof BoardRpcMethods]: (params: BoardRpcMethods[M]['params']) => BoardRpcMethods[M]['result'] | Promise<BoardRpcMethods[M]['result']>
}

const store = () => boardsStore.getState()

function boardNames(): string {
  const paths = sortedBoardPaths(store().files)
  return paths.length ? paths.map((p) => `${p} ("${store().files[p]!.doc?.title ?? titleFromBoardPath(p)}")`).join(', ') : '(none yet; create one with create_board)'
}

/** Waits briefly for a board that is still being read. */
async function loaded(file: BoardFile): Promise<BoardFile> {
  for (let i = 0; i < 40 && !store().files[file.path]?.loaded; i++) await new Promise((r) => setTimeout(r, 50))
  return store().files[file.path] ?? file
}

async function requireBoard(ref: string): Promise<{ path: string; doc: BoardDoc; file: BoardFile }> {
  if (!store().connected) throw new Error('No project is open in the editor.')
  const found = findBoard(ref)
  if (!found) throw new Error(`There is no board "${ref}". Boards: ${boardNames()}.`)
  const file = await loaded(found)
  if (file.error || !file.doc) {
    throw new Error(`The board file ${file.path} cannot be read: ${file.error ?? 'not loaded yet'}. Fix the JSON file directly (see the board format in your instructions), then try again.`)
  }
  return { path: file.path, doc: file.doc, file }
}

const aiLabel = (summary: string) => `AI: ${summary.replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase())}`

function commitAi(path: string, summary: string, doc: BoardDoc) {
  store().commit(path, aiLabel(summary), () => doc, { source: 'ai' })
}

export const boardHandlers: Handlers = {
  'board.list'() {
    const { files, viewOpen, activePath, selection } = store()
    return {
      boards: sortedBoardPaths(files).map((path) => {
        const file = files[path]!
        const doc = file.doc
        return {
          path,
          title: doc?.title ?? titleFromBoardPath(path),
          cards: doc?.cards.length ?? 0,
          counts: doc ? statusCounts(doc) : { idea: 0, ready: 0, building: 0, built: 0, changes: 0 },
          ...(file.error ? { error: file.error } : {}),
        }
      }),
      open: viewOpen ? activePath : null,
      selection: viewOpen ? selection : [],
    }
  },

  async 'board.read'({ board, cards, brief }) {
    const { path, doc, file } = await requireBoard(board)
    return { path, outline: boardOutline(doc, path, { cards, brief }), warnings: file.warnings }
  },

  async 'board.create'({ title, description, edit, show }) {
    if (!store().connected) throw new Error('No project is open in the editor.')
    const base = createBoard(title.trim(), description?.trim() || undefined)
    const result = edit ? applyBoardEdit(base, edit) : { doc: base, added: [], summary: 'Created an empty board.' }
    const previous = store().activePath
    const path = store().createBoard(title.trim(), result.doc)
    if (!path) throw new Error('The board could not be created.')
    store().flash(path, result.added.map((a) => a.id), [])
    if (show) {
      shellStore.getState().setScreen('plan')
      requestAnimationFrame(() => getBoardCanvasHandle()?.frame(undefined, { animate: true }))
    } else if (previous && store().viewOpen) {
      // Do not pull the user away from the board they are looking at.
      store().setActive(previous)
    }
    return { path, summary: result.summary, added: result.added }
  },

  async 'board.edit'({ board, edit }) {
    const { path, doc } = await requireBoard(board)
    const result = applyBoardEdit(doc, edit)
    if (result.doc !== doc && result.summary !== 'Nothing changed.') commitAi(path, result.summary, result.doc)
    return { path, summary: result.summary, added: result.added, changed: result.changed, removed: result.removed }
  },

  async 'board.setStatus'({ board, cards }) {
    const { path, doc } = await requireBoard(board)
    const edit: BoardEdit = {
      update: cards.map((card) => ({
        id: card.id,
        status: card.status,
        ...(card.note !== undefined ? { note: card.note } : {}),
        ...(card.links !== undefined ? { links: card.links } : {}),
        ...(card.feedback !== undefined ? { feedback: card.feedback } : {}),
      })),
    }
    const result = applyBoardEdit(doc, edit)
    const statuses = new Set(cards.map((c) => c.status))
    const summary = result.changed.length
      ? `Marked ${result.changed.length === 1 ? `card ${result.changed[0]}` : `${result.changed.length} cards`}${statuses.size === 1 ? ` ${[...statuses][0]}` : ''}.`
      : 'Nothing changed.'
    if (result.changed.length) commitAi(path, summary, result.doc)
    return { path, summary }
  },

  async 'board.show'({ board, cards }) {
    const { path, doc } = await requireBoard(board)
    const ids = (cards ?? []).filter((id) => doc.cards.some((c) => c.id === id))
    shellStore.getState().setScreen('plan')
    store().setActive(path)
    store().select(ids)
    // The canvas mounts on the next frames when the screen was closed.
    requestAnimationFrame(() => requestAnimationFrame(() => getBoardCanvasHandle()?.frame(ids.length ? ids : undefined, { animate: true, maxZoom: 1 })))
    return { path, selection: ids }
  },
}

const ref = z.string().min(1).max(500)
const status = z.enum(BOARD_STATUSES)

export const boardSchemas = {
  'board.list': z.strictObject({}),
  'board.read': z.strictObject({ board: ref, cards: z.array(z.string().min(1).max(300)).max(500).optional(), brief: z.boolean().optional() }),
  'board.create': z.strictObject({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(5000).optional(),
    edit: BoardEditSchema.optional(),
    show: z.boolean().optional(),
  }),
  'board.edit': z.strictObject({ board: ref, edit: BoardEditSchema }),
  'board.setStatus': z.strictObject({
    board: ref,
    cards: z.array(z.strictObject({
      id: z.string().min(1).max(300),
      status,
      note: z.string().max(10_000).optional(),
      links: z.array(z.string().min(1).max(400)).max(50).optional(),
      feedback: z.string().max(10_000).optional(),
    })).min(1).max(500),
  }),
  'board.show': z.strictObject({ board: ref, cards: z.array(z.string().min(1).max(300)).max(500).optional() }),
} satisfies Record<keyof BoardRpcMethods, z.ZodType>
