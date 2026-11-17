/**
 * Boards store: the open project's plan boards (`*.board.json`).
 *
 * Every board file in the project is loaded (they are small), so the board
 * view, the agent's context and the agent's board tools all read the same
 * live documents. Edits are undoable per board and saved to the file right
 * away; changes made to a file by an agent or another tool are merged in as
 * one undoable step without losing what the user is typing (see
 * `mergeBoards`), and the cards they touched light up briefly.
 *
 * The store itself never touches IPC. `connectBoards(io)` wires it to a
 * project; `startBoardsSync()` (boards-sync.ts) does that with the real
 * bridge. Tests pass a fake `io`.
 */
import { create } from 'zustand'
import {
  boardPathFor,
  createBoard,
  isBoardPath,
  parseBoard,
  serializeBoard,
  titleFromBoardPath,
  validateBoard,
  type BoardDoc,
  type BoardStatus,
} from '@shared/board'
import { diffCards, materializeLayout, mergeBoards } from '@shared/board-ops'
import type { AgentBoardContext, EditOrigin } from '@shared/agent'
import { currentAiOrigin } from './ai-edits'

const MAX_HISTORY = 200
/** Consecutive commits with the same merge key within this time form one undo step (typing). */
const MERGE_WINDOW_MS = 1200
/** How long cards changed by someone else stay highlighted. */
export const FLASH_MS = 2600

export interface BoardHistoryEntry {
  label: string
  /** The board before the change. */
  doc: BoardDoc
  /** The reply and action of Claude's that made this step (ai-edits.ts); absent for the user's. */
  origin?: EditOrigin | null
}

export interface BoardFile {
  path: string
  /** Last good document; null until loaded or when the file never parsed. */
  doc: BoardDoc | null
  /** The file exists but cannot be used. Editing is paused until it is fixed. */
  error: string | null
  /** Repairs made while reading the file (missing ids, dangling arrows...). */
  warnings: string[]
  loaded: boolean
  past: BoardHistoryEntry[]
  future: BoardHistoryEntry[]
  saveError: string | null
}

export interface BoardCamera {
  x: number
  y: number
  zoom: number
}

export type FlashKind = 'added' | 'changed'

export interface BoardsState {
  connected: boolean
  files: Record<string, BoardFile>
  /** Board shown in the board view. */
  activePath: string | null
  /** Selected cards on the active board. */
  selection: string[]
  /** Selected arrow on the active board (mutually exclusive with cards). */
  selectedArrow: { from: string; to: string } | null
  /** Card whose title or text is being edited in place. */
  editing: { cardId: string; field: 'title' | 'text' } | null
  /** True while the board view is on screen (for the agent's context). */
  viewOpen: boolean
  /** Camera per board, kept while switching screens and boards. */
  cameras: Record<string, BoardCamera>
  /** Find text and status filter of the board view. */
  query: string
  statusFilter: BoardStatus[]
  /** Cards changed by someone else, per board, cleared after `FLASH_MS`. */
  flashes: Record<string, Record<string, FlashKind>>

  setActive(path: string | null): void
  /** Applies a change to a board as one undo step and saves it. Returns the new document, or null if refused. */
  commit(path: string, label: string, change: (doc: BoardDoc) => BoardDoc, options?: CommitOptions): BoardDoc | null
  undo(path?: string): void
  redo(path?: string): void
  /** Creates a board file and opens it. Returns its path. */
  createBoard(title: string, doc?: BoardDoc): string | null
  deleteBoard(path: string): Promise<boolean>
  select(ids: string[]): void
  selectArrow(arrow: { from: string; to: string } | null): void
  setEditing(editing: BoardsState['editing']): void
  setCamera(path: string, camera: BoardCamera): void
  setQuery(query: string): void
  setStatusFilter(statuses: BoardStatus[]): void
  flash(path: string, added: readonly string[], changed: readonly string[]): void
}

export interface CommitOptions {
  /** Commits with the same key in quick succession merge into one undo step. */
  merge?: string
  /** How long a merge key stays open (default about a second; Infinity for a card being created and named). */
  mergeWindow?: number
  /** Who made the change: agent changes light up the cards they touched. */
  source?: 'user' | 'ai'
}

/** File access for one open project. */
export interface BoardsIo {
  /** Project-relative paths of all board files. */
  list(): Promise<string[]>
  /** Text of a project file, or null when it does not exist. */
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** Moves a file to the system trash. */
  trash(path: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** Label for changes that arrive from disk (e.g. "Changes by the AI" while an agent is working). */
  externalLabel?(): string
}

const emptyFile = (path: string): BoardFile => ({
  path,
  doc: null,
  error: null,
  warnings: [],
  loaded: false,
  past: [],
  future: [],
  saveError: null,
})

const initial = {
  connected: false,
  files: {},
  activePath: null,
  selection: [],
  selectedArrow: null,
  editing: null,
  query: '',
  statusFilter: [],
  flashes: {},
} satisfies Partial<BoardsState>

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i])

/** Set by `connectBoards`. */
let sync: Sync | null = null
let lastMerge: { path: string; key: string; at: number } | null = null
const flashTimers = new Map<string, ReturnType<typeof setTimeout>>()

export const useBoardsStore = create<BoardsState>((set, get) => {
  const patchFile = (path: string, patch: Partial<BoardFile>) =>
    set((state) => {
      const file = state.files[path]
      if (!file) return state
      return { files: { ...state.files, [path]: { ...file, ...patch } } }
    })

  /** Moves between history states (undo/redo share this). */
  const travel = (path: string | undefined, direction: 'undo' | 'redo') => {
    const target = path ?? get().activePath
    if (!target) return
    const file = get().files[target]
    if (!file?.doc || file.error || !sync) return
    const from = direction === 'undo' ? file.past : file.future
    const entry = from[from.length - 1]
    if (!entry) return
    lastMerge = null
    const opposite: BoardHistoryEntry = { label: entry.label, doc: file.doc, origin: entry.origin }
    patchFile(target, direction === 'undo'
      ? { doc: entry.doc, past: file.past.slice(0, -1), future: [...file.future, opposite] }
      : { doc: entry.doc, future: file.future.slice(0, -1), past: [...file.past, opposite] })
    pruneSelection()
    sync.save(target, entry.doc)
  }

  /** Drops selected or edited cards that no longer exist. */
  const pruneSelection = () => {
    const { activePath, files, selection, editing, selectedArrow } = get()
    const doc = activePath ? files[activePath]?.doc : null
    const ids = new Set(doc?.cards.map((c) => c.id) ?? [])
    const nextSelection = selection.filter((id) => ids.has(id))
    const arrowOk = selectedArrow && doc?.arrows.some((a) => a.from === selectedArrow.from && a.to === selectedArrow.to)
    const patch: Partial<BoardsState> = {}
    if (!sameIds(nextSelection, selection)) patch.selection = nextSelection
    if (editing && !ids.has(editing.cardId)) patch.editing = null
    if (selectedArrow && !arrowOk) patch.selectedArrow = null
    if (Object.keys(patch).length) set(patch)
  }

  return {
    ...initial,
    viewOpen: false,
    cameras: {},

    setActive(path) {
      if (path === get().activePath) return
      lastMerge = null
      set({ activePath: path, selection: [], selectedArrow: null, editing: null })
    },

    commit(path, label, change, options = {}) {
      const file = get().files[path]
      if (!file?.doc || file.error || !sync) return null
      let next: BoardDoc
      try {
        next = change(file.doc)
      } catch (err) {
        console.warn('[boards] change failed:', err)
        throw err
      }
      if (next === file.doc) return file.doc
      // After the first edit by the user, every card keeps its place.
      if (options.source !== 'ai') next = materializeLayout(next)
      const checked = validateBoard(next)
      if (!checked.ok) {
        console.warn('[boards] rejected invalid board:', checked.error)
        throw new Error(checked.error)
      }
      const now = Date.now()
      const canMerge =
        options.merge !== undefined && lastMerge !== null && lastMerge.path === path && lastMerge.key === options.merge &&
        now - lastMerge.at < (options.mergeWindow ?? MERGE_WINDOW_MS) && file.past.length > 0
      lastMerge = options.merge !== undefined ? { path, key: options.merge, at: now } : null
      // A merged step that ends where it started (a card made and discarded) leaves no trace.
      const undone = canMerge && JSON.stringify(file.past[file.past.length - 1]!.doc) === JSON.stringify(checked.doc)
      patchFile(path, {
        doc: checked.doc,
        past: undone ? file.past.slice(0, -1) : canMerge ? file.past : [...file.past, { label, doc: file.doc, origin: currentAiOrigin() }].slice(-MAX_HISTORY),
        future: [],
      })
      if (options.source === 'ai') {
        const { added, changed } = diffCards(file.doc, checked.doc)
        get().flash(path, added, changed)
      }
      pruneSelection()
      sync.save(path, checked.doc)
      return checked.doc
    },

    undo: (path) => travel(path, 'undo'),
    redo: (path) => travel(path, 'redo'),

    createBoard(title, doc) {
      if (!sync) return null
      const files = get().files
      const path = boardPathFor(title, new Set(Object.keys(files)))
      const board = doc ?? createBoard(title)
      set({ files: { ...files, [path]: { ...emptyFile(path), doc: board, loaded: true } } })
      get().setActive(path)
      sync.create(path, board)
      return path
    },

    async deleteBoard(path) {
      if (!sync || !get().files[path]) return false
      const ok = await sync.trash(path)
      if (!ok) return false
      set((state) => {
        const { [path]: _gone, ...files } = state.files
        const activePath = state.activePath === path ? (sortedBoardPaths(files)[0] ?? null) : state.activePath
        return { files, activePath, ...(state.activePath === path ? { selection: [], selectedArrow: null, editing: null } : {}) }
      })
      return true
    },

    select(ids) {
      const unique = [...new Set(ids)]
      if (sameIds(unique, get().selection) && !get().selectedArrow) return
      set({ selection: unique, selectedArrow: null })
    },

    selectArrow(arrow) {
      set({ selectedArrow: arrow, ...(arrow ? { selection: [] } : {}) })
    },

    setEditing(editing) {
      const current = get().editing
      if (current?.cardId === editing?.cardId && current?.field === editing?.field) return
      set({ editing })
    },

    setCamera(path, camera) {
      set((state) => ({ cameras: { ...state.cameras, [path]: camera } }))
    },

    setQuery: (query) => set({ query }),
    setStatusFilter: (statusFilter) => set({ statusFilter }),

    flash(path, added, changed) {
      if (!added.length && !changed.length) return
      set((state) => {
        const current = { ...state.flashes[path] }
        for (const id of changed) current[id] = current[id] === 'added' ? 'added' : 'changed'
        for (const id of added) current[id] = 'added'
        return { flashes: { ...state.flashes, [path]: current } }
      })
      for (const id of [...added, ...changed]) {
        const key = `${path}\u0000${id}`
        clearTimeout(flashTimers.get(key))
        flashTimers.set(key, setTimeout(() => {
          flashTimers.delete(key)
          set((state) => {
            const current = state.flashes[path]
            if (!current?.[id]) return state
            const { [id]: _done, ...rest } = current
            return { flashes: { ...state.flashes, [path]: rest } }
          })
        }, FLASH_MS))
      }
    },
  }
})

/** Non-React access to the boards store. */
export const boardsStore = useBoardsStore

export function sortedBoardPaths(files: Record<string, BoardFile>): string[] {
  return Object.keys(files).sort((a, b) => {
    const ta = files[a]!.doc?.title ?? titleFromBoardPath(a)
    const tb = files[b]!.doc?.title ?? titleFromBoardPath(b)
    return ta.localeCompare(tb, undefined, { sensitivity: 'base' }) || a.localeCompare(b)
  })
}

export const selectActiveFile = (s: BoardsState): BoardFile | null => (s.activePath ? (s.files[s.activePath] ?? null) : null)
export const selectActiveDoc = (s: BoardsState): BoardDoc | null => selectActiveFile(s)?.doc ?? null
export const selectCanUndoBoard = (s: BoardsState) => {
  const file = selectActiveFile(s)
  return !!file?.doc && !file.error && file.past.length > 0
}
export const selectCanRedoBoard = (s: BoardsState) => {
  const file = selectActiveFile(s)
  return !!file?.doc && !file.error && file.future.length > 0
}

/**
 * What an agent turn should know about boards: the board on screen (or with
 * selected cards) and the selected cards. Null when the user is not looking
 * at a board, so ordinary turns carry nothing extra.
 */
export function boardContext(): AgentBoardContext | null {
  const { viewOpen, activePath, files, selection } = boardsStore.getState()
  const doc = activePath ? files[activePath]?.doc : null
  if (!activePath || !doc || (!viewOpen && !selection.length)) return null
  const cards = selection
    .slice(0, 50)
    .flatMap((id) => {
      const card = doc.cards.find((c) => c.id === id)
      return card ? [{ id, title: card.title.slice(0, 120), status: card.status }] : []
    })
  return { path: activePath, title: doc.title.slice(0, 200), open: viewOpen, cards }
}

/** Finds a board by path or (case-insensitive) title. */
export function findBoard(ref: string): BoardFile | null {
  const { files } = boardsStore.getState()
  const text = ref.trim().replaceAll('\\', '/').replace(/^\.\//, '')
  if (files[text]) return files[text]!
  const lower = text.toLowerCase()
  for (const file of Object.values(files)) if (file.path.toLowerCase() === lower) return file
  const byTitle = Object.values(files).filter((file) => file.doc?.title.trim().toLowerCase() === lower)
  if (byTitle.length === 1) return byTitle[0]!
  // "intro-cutscene" or "intro-cutscene.board.json"
  const base = lower.replace(/\.board\.json$/, '')
  const byName = Object.values(files).filter((file) => file.path.toLowerCase().split('/').pop()!.replace(/\.board\.json$/, '') === base)
  return byName.length === 1 ? byName[0]! : null
}

// --- syncing with the project ----------------------------------------------------------

interface Sync {
  save(path: string, doc: BoardDoc): void
  create(path: string, doc: BoardDoc): void
  trash(path: string): Promise<boolean>
}

export interface BoardsConnection {
  /** Call when the watcher reports that a board file was added, changed or removed. */
  fileChanged(path: string, kind: 'added' | 'changed' | 'removed'): void
  /** Call when the project's file list changed (finds boards added while the watcher was busy). */
  rescan(): void
  /** Resolves once pending writes are on disk. */
  flush(): Promise<void>
  disconnect(): void
}

let session = 0
let activeFlush: (() => Promise<void>) | null = null

/** Resolves once pending board writes are on disk (agents read the files). */
export function flushBoardSaves(): Promise<void> {
  return activeFlush?.() ?? Promise.resolve()
}

interface FileSync {
  /** Text we believe is on disk (null: no file). */
  diskText: string | null
  /** The document `diskText` parsed to: the common ancestor for merges. */
  diskDoc: BoardDoc | null
  /** Texts written by us whose watcher echo may still arrive. */
  echoes: string[]
  writing: Promise<void> | null
  pending: BoardDoc | null
  reloadAfterWrite: boolean
  /** A change by someone else read while our write was in flight (our write then replaced it on disk). */
  external: { text: string; base: BoardDoc | null } | null
  readId: number
}

/**
 * Connects the store to a newly opened project: lists and reads every board,
 * saves local edits and merges external changes. Only one connection is
 * active; connecting again replaces it.
 */
export function connectBoards(io: BoardsIo): BoardsConnection {
  const id = ++session
  const live = () => id === session
  lastMerge = null
  for (const timer of flashTimers.values()) clearTimeout(timer)
  flashTimers.clear()
  // Cameras belong to the project's boards: start fresh.
  boardsStore.setState({ ...initial, cameras: {}, connected: true })

  const files = new Map<string, FileSync>()
  const fileSync = (path: string) => {
    let entry = files.get(path)
    if (!entry) {
      entry = { diskText: null, diskDoc: null, echoes: [], writing: null, pending: null, reloadAfterWrite: false, external: null, readId: 0 }
      files.set(path, entry)
    }
    return entry
  }
  const patch = (path: string, change: Partial<BoardFile>) =>
    boardsStore.setState((state) => {
      const file = state.files[path]
      return file ? { files: { ...state.files, [path]: { ...file, ...change } } } : state
    })

  const writeLoop = async (path: string, entry: FileSync) => {
    while (entry.pending && live()) {
      const doc = entry.pending
      entry.pending = null
      let text: string
      try {
        text = serializeBoard(doc)
      } catch (err) {
        patch(path, { saveError: String(err) })
        continue
      }
      if (text === entry.diskText) continue
      entry.echoes.push(text)
      if (entry.echoes.length > 8) entry.echoes.shift()
      try {
        const result = await io.write(path, text)
        if (!live()) return
        if (result.ok) {
          entry.diskText = text
          entry.diskDoc = doc
          if (boardsStore.getState().files[path]?.saveError) patch(path, { saveError: null })
        } else patch(path, { saveError: result.error })
      } catch (err) {
        if (live()) patch(path, { saveError: String(err) })
      }
    }
  }

  const save = (path: string, doc: BoardDoc) => {
    if (!live()) return
    const entry = fileSync(path)
    entry.pending = doc
    entry.writing ??= writeLoop(path, entry).finally(() => {
      entry.writing = null
      if (!live()) return
      const external = entry.external
      entry.external = null
      if (external) {
        // Merge what they wrote (against what they had read) into ours, and save the result.
        entry.reloadAfterWrite = false
        apply(path, external.text, false, external.base)
      } else if (entry.reloadAfterWrite) {
        entry.reloadAfterWrite = false
        void load(path, false)
      }
    })
  }

  /** Reads a board from disk. `initial` replaces without history. */
  const load = async (path: string, initialLoad: boolean) => {
    const entry = fileSync(path)
    const request = ++entry.readId
    let text: string | null
    try {
      text = await io.read(path)
    } catch {
      text = null
    }
    if (!live() || request !== entry.readId) return
    if (!initialLoad && entry.writing) {
      // Keep their version now: our write in flight is about to replace it on disk.
      if (text !== null && text !== entry.diskText && !entry.echoes.includes(text)) entry.external = { text, base: entry.diskDoc }
      entry.reloadAfterWrite = true
      return
    }
    apply(path, text, initialLoad)
  }

  /** Applies file text read from disk. `baseOverride` is the version the other writer started from. */
  const apply = (path: string, text: string | null, initialLoad: boolean, baseOverride?: BoardDoc | null) => {
    const entry = fileSync(path)
    const state = boardsStore.getState()
    const file = state.files[path]
    if (text === null) {
      // Gone (deleted or renamed outside the editor).
      if (file) removeEntry(path)
      return
    }
    if (!initialLoad && baseOverride === undefined && file?.loaded && (text === entry.diskText || entry.echoes.includes(text))) {
      entry.diskText = text
      return
    }
    const parsed = parseBoard(text, titleFromBoardPath(path))
    if (!parsed.ok) {
      entry.diskText = text
      if (!file) boardsStore.setState((s) => ({ files: { ...s.files, [path]: { ...emptyFile(path), error: parsed.error, loaded: true } } }))
      else patch(path, { error: parsed.error, loaded: true })
      return
    }
    const base = baseOverride !== undefined ? baseOverride : entry.diskDoc
    entry.diskText = text
    entry.diskDoc = parsed.doc
    if (!file || !file.doc || !file.loaded || initialLoad && !file.past.length) {
      boardsStore.setState((s) => ({
        files: { ...s.files, [path]: { ...(s.files[path] ?? emptyFile(path)), doc: parsed.doc, error: null, warnings: parsed.warnings, loaded: true } },
      }))
      return
    }
    // External edit: merge with what the user has not saved yet, as one undo step.
    const editing = state.editing && state.activePath === path ? new Set([state.editing.cardId]) : new Set<string>()
    const merged = mergeBoards(base ?? file.doc, file.doc, parsed.doc, editing)
    const label = io.externalLabel?.() ?? 'Changes from the file'
    lastMerge = null
    const { added, changed } = diffCards(file.doc, merged)
    patch(path, {
      doc: merged,
      error: null,
      warnings: parsed.warnings,
      past: JSON.stringify(merged) === JSON.stringify(file.doc) ? file.past : [...file.past, { label, doc: file.doc }].slice(-MAX_HISTORY),
      future: [],
    })
    boardsStore.getState().flash(path, added, changed)
    // Our unsaved edits survived the merge: write the combined board back.
    if (serializeBoard(merged) !== text) save(path, merged)
  }

  const removeEntry = (path: string) => {
    files.delete(path)
    boardsStore.setState((state) => {
      if (!state.files[path]) return state
      const { [path]: _gone, ...rest } = state.files
      const wasActive = state.activePath === path
      return { files: rest, ...(wasActive ? { activePath: sortedBoardPaths(rest)[0] ?? null, selection: [], selectedArrow: null, editing: null } : {}) }
    })
  }

  const rescan = async () => {
    let paths: string[]
    try {
      paths = (await io.list()).filter(isBoardPath)
    } catch {
      return
    }
    if (!live()) return
    const known = boardsStore.getState().files
    const added = paths.filter((p) => !known[p])
    if (added.length) {
      boardsStore.setState((state) => {
        const next = { ...state.files }
        for (const path of added) next[path] ??= emptyFile(path)
        return { files: next }
      })
      await Promise.all(added.map((path) => load(path, true)))
    }
    // Files that disappeared while nothing was watching.
    const listed = new Set(paths.map((p) => p.toLowerCase()))
    for (const path of Object.keys(boardsStore.getState().files)) {
      const entry = files.get(path)
      // Boards being created have nothing on disk yet.
      if (listed.has(path.toLowerCase()) || !entry || entry.writing || entry.diskText === null) continue
      void load(path, false)
    }
    if (live() && !boardsStore.getState().activePath) {
      const first = sortedBoardPaths(boardsStore.getState().files)[0]
      if (first) boardsStore.getState().setActive(first)
    }
  }

  sync = {
    save,
    create(path, doc) {
      const entry = fileSync(path)
      entry.diskText = null
      entry.diskDoc = null
      save(path, doc)
    },
    async trash(path) {
      const entry = files.get(path)
      if (entry?.writing) await entry.writing
      const result = await io.trash(path)
      if (!live()) return false
      if (!result.ok) {
        patch(path, { saveError: result.error })
        return false
      }
      files.delete(path)
      return true
    },
  }
  void rescan()

  const flush = async () => {
    for (;;) {
      const busy = [...files.values()].map((entry) => entry.writing).filter(Boolean)
      if (!busy.length || !live()) return
      await Promise.all(busy)
    }
  }
  activeFlush = flush

  return {
    fileChanged(path, kind) {
      if (!live() || !isBoardPath(path)) return
      if (kind === 'removed') {
        if (boardsStore.getState().files[path]) void load(path, false)
        return
      }
      if (!boardsStore.getState().files[path]) {
        boardsStore.setState((state) => ({ files: { ...state.files, [path]: emptyFile(path) } }))
        void load(path, true).then(() => {
          if (live() && !boardsStore.getState().activePath) boardsStore.getState().setActive(path)
        })
        return
      }
      void load(path, false)
    },
    rescan() {
      if (live()) void rescan()
    },
    flush,
    disconnect() {
      if (!live()) return
      session++
      sync = null
      activeFlush = null
      lastMerge = null
      boardsStore.setState({ ...initial })
    },
  }
}
