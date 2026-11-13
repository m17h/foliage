import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBoard, parseBoard, serializeBoard, type BoardDoc } from '@shared/board'
import { applyBoardEdit, updateCard } from '@shared/board-ops'
import { boardContext, boardsStore, connectBoards, findBoard, flushBoardSaves, type BoardsConnection } from './boards'
import { boardHandlers } from '@/engine-rpc/board-handlers'

const PATH = 'boards/intro.board.json'

function intro(): BoardDoc {
  const doc = createBoard('Intro')
  doc.cards = [
    { id: 'fade-in', title: 'Fade into the scene', text: '', status: 'idea' },
    { id: 'escape', title: 'Player escapes the castle', text: '', status: 'idea' },
  ]
  doc.arrows = [{ from: 'fade-in', to: 'escape' }]
  return doc
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

let disk: Map<string, string>
let writes: { path: string; text: string }[]
let gate: { promise: Promise<void> } | null
let connection: BoardsConnection
const state = () => boardsStore.getState()
const doc = (path = PATH) => state().files[path]!.doc!
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

beforeEach(() => {
  disk = new Map([[PATH, serializeBoard(intro())]])
  writes = []
  gate = null
})
afterEach(() => {
  connection?.disconnect()
})

async function connect() {
  connection = connectBoards({
    list: async () => [...disk.keys()],
    read: async (path) => disk.get(path) ?? null,
    write: async (path, text) => {
      if (gate) await gate.promise
      disk.set(path, text)
      writes.push({ path, text })
      return { ok: true }
    },
    trash: async (path) => {
      disk.delete(path)
      return { ok: true }
    },
    externalLabel: () => 'Changes by the AI',
  })
  await settle()
}

/** Someone else writes the file and the watcher reports it. */
async function external(next: BoardDoc) {
  disk.set(PATH, serializeBoard(next))
  connection.fileChanged(PATH, 'changed')
  await settle()
}

describe('boards store: files', () => {
  it('loads every board, opens the first and does not rewrite files on load', async () => {
    disk.set('boards/quest.board.json', '{"cards":["A","B"]}')
    await connect()
    expect(Object.keys(state().files).sort()).toEqual(['boards/intro.board.json', 'boards/quest.board.json'])
    expect(state().activePath).toBe(PATH)
    expect(doc('boards/quest.board.json').cards.map((c) => c.id)).toEqual(['a', 'b'])
    expect(writes).toEqual([])
    expect(findBoard('Intro')?.path).toBe(PATH)
    expect(findBoard('quest')?.path).toBe('boards/quest.board.json')
  })

  it('saves edits as undo steps, keeps positions after the first edit, and ignores its own echo', async () => {
    await connect()
    state().commit(PATH, 'Change status', (d) => updateCard(d, 'escape', { status: 'ready' }))
    await flushBoardSaves()
    expect(writes).toHaveLength(1)
    const saved = parseBoard(writes[0]!.text)
    expect(saved.ok && saved.doc.cards[1]!.status).toBe('ready')
    expect(saved.ok && Object.keys(saved.doc.layout.cards).sort()).toEqual(['escape', 'fade-in'])
    connection.fileChanged(PATH, 'changed') // the watcher echo of our own write
    await settle()
    expect(state().files[PATH]!.past.map((e) => e.label)).toEqual(['Change status'])
    state().undo()
    await flushBoardSaves()
    expect(doc().cards[1]!.status).toBe('idea')
    expect(parseBoard(disk.get(PATH)!).ok && (parseBoard(disk.get(PATH)!) as { doc: BoardDoc }).doc.cards[1]!.status).toBe('idea')
    state().redo()
    expect(doc().cards[1]!.status).toBe('ready')
  })

  it('merges a file change by an agent as one undoable step and highlights what changed', async () => {
    await connect()
    const next = applyBoardEdit(doc(), { add: [{ title: 'Through the gate', after: 'escape' }], update: [{ id: 'fade-in', status: 'built' }] }).doc
    await external(next)
    expect(doc().cards.map((c) => c.id)).toEqual(['fade-in', 'escape', 'through-the-gate'])
    expect(state().files[PATH]!.past.at(-1)!.label).toBe('Changes by the AI')
    expect(state().flashes[PATH]).toEqual({ 'through-the-gate': 'added', 'fade-in': 'changed' })
    expect(writes).toEqual([]) // nothing of ours to add
    state().undo()
    expect(doc().cards).toHaveLength(2)
  })

  it('does not clobber an edit that is still being saved when the file changes meanwhile', async () => {
    await connect()
    const hold = deferred()
    gate = hold
    state().commit(PATH, 'Edit card text', (d) => updateCard(d, 'fade-in', { text: 'Black screen, birdsong.' }))
    // The agent writes its own version (based on the old file) before our write lands.
    const theirs = applyBoardEdit(intro(), { update: [{ id: 'escape', status: 'built', note: 'Escape scene' }] }).doc
    disk.set(PATH, serializeBoard(theirs))
    connection.fileChanged(PATH, 'changed')
    await settle()
    gate = null
    hold.resolve()
    await flushBoardSaves()
    await settle()
    await flushBoardSaves()
    // Our write replaced theirs on disk; both changes end up in the store and in the file.
    const onDisk = parseBoard(disk.get(PATH)!)
    expect(onDisk.ok).toBe(true)
    if (!onDisk.ok) return
    for (const board of [doc(), onDisk.doc]) {
      expect(board.cards[0]!.text).toBe('Black screen, birdsong.')
      expect(board.cards[1]).toMatchObject({ status: 'built', note: 'Escape scene' })
    }
    expect(state().files[PATH]!.past.map((e) => e.label)).toEqual(['Edit card text', 'Changes by the AI'])
  })

  it('pauses editing while the file is broken and recovers when it is fixed', async () => {
    await connect()
    disk.set(PATH, '{ "cards": [ oops')
    connection.fileChanged(PATH, 'changed')
    await settle()
    expect(state().files[PATH]!.error).toMatch(/not valid JSON/)
    expect(doc().cards).toHaveLength(2) // last good version stays visible
    expect(state().commit(PATH, 'Edit', (d) => updateCard(d, 'escape', { status: 'built' }))).toBeNull()
    await external(intro())
    expect(state().files[PATH]!.error).toBeNull()
  })

  it('creates and deletes boards, and drops boards removed on disk', async () => {
    await connect()
    const path = state().createBoard('Main quest')!
    await flushBoardSaves()
    expect(path).toBe('boards/main-quest.board.json')
    expect(disk.has(path)).toBe(true)
    expect(state().activePath).toBe(path)
    expect(await state().deleteBoard(path)).toBe(true)
    expect(disk.has(path)).toBe(false)
    expect(state().activePath).toBe(PATH)
    disk.delete(PATH)
    connection.fileChanged(PATH, 'removed')
    await settle()
    expect(state().files[PATH]).toBeUndefined()
    expect(state().activePath).toBeNull()
  })
})

describe('boards: agent context and tools', () => {
  it('describes the open board and selected cards for the agent, nothing otherwise', async () => {
    await connect()
    expect(boardContext()).toBeNull()
    state().select(['escape'])
    expect(boardContext()).toEqual({ path: PATH, title: 'Intro', open: false, cards: [{ id: 'escape', title: 'Player escapes the castle', status: 'idea' }] })
    boardsStore.setState({ viewOpen: true })
    state().select([])
    expect(boardContext()).toEqual({ path: PATH, title: 'Intro', open: true, cards: [] })
    boardsStore.setState({ viewOpen: false })
  })

  it('lists, reads, edits and reports status through the RPC handlers, undoably', async () => {
    await connect()
    const list = await boardHandlers['board.list']({})
    expect(list.boards).toEqual([{ path: PATH, title: 'Intro', cards: 2, counts: { idea: 2, ready: 0, building: 0, built: 0, changes: 0 } }])
    const read = await boardHandlers['board.read']({ board: 'Intro' })
    expect(read.outline).toContain('- fade-in [idea] Fade into the scene\n  -> escape')
    const edit = await boardHandlers['board.edit']({ board: PATH, edit: { add: [{ title: 'Through the gate', after: 'escape', label: 'if the player has the key' }] } })
    expect(edit.added).toEqual([{ id: 'through-the-gate', title: 'Through the gate' }])
    expect(state().files[PATH]!.past.at(-1)!.label).toBe('AI: added 1 card (through-the-gate)')
    expect(state().flashes[PATH]).toMatchObject({ 'through-the-gate': 'added' })
    const status = await boardHandlers['board.setStatus']({ board: PATH, cards: [{ id: 'fade-in', status: 'built', note: 'IntroCutscene on Game', links: ['behavior:IntroCutscene'] }] })
    expect(status.summary).toBe('Marked card fade-in built.')
    expect(doc().cards[0]).toMatchObject({ status: 'built', note: 'IntroCutscene on Game', links: ['behavior:IntroCutscene'] })
    state().undo()
    expect(doc().cards[0]!.status).toBe('idea')
    await expect(boardHandlers['board.read']({ board: 'nope' })).rejects.toThrow(/There is no board "nope"\. Boards: boards\/intro\.board\.json \("Intro"\)/)
    await expect(boardHandlers['board.edit']({ board: PATH, edit: { remove: ['ghost'] } })).rejects.toThrow(/"ghost" is not a card/)
  })

  it('creates a board with cards without switching away from the board the user is looking at', async () => {
    await connect()
    boardsStore.setState({ viewOpen: true })
    const created = await boardHandlers['board.create']({ title: 'Quest', edit: { add: [{ title: 'Get the quest' }, { title: 'Find the cave', after: 'get-the-quest' }] } })
    expect(created.path).toBe('boards/quest.board.json')
    expect(state().activePath).toBe(PATH)
    expect(doc(created.path).arrows).toEqual([{ from: 'get-the-quest', to: 'find-the-cave' }])
    expect(Object.keys(doc(created.path).layout.cards)).toHaveLength(2)
    boardsStore.setState({ viewOpen: false })
  })
})

vi.mock('@/panels/board/handle', () => ({ getBoardCanvasHandle: () => null, setBoardCanvasHandle: () => undefined }))
