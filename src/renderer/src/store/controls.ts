/**
 * Controls store: the open project's input actions (`controls.json`).
 *
 * `doc` is always usable: a project without the file has the default
 * controls. Edits are saved to the file; changes made to the file by an
 * agent or another tool are picked up as undoable steps.
 *
 * The store itself never touches IPC. `connectControls(io)` wires it to a
 * project (reading, writing, watching); `startControlsSync()` in
 * `controls-sync.ts` does that with the real bridge. Tests pass a fake `io`.
 */
import { create } from 'zustand'
import type { EditOrigin } from '@shared/agent'
import { currentAiOrigin } from './ai-edits'
import {
  CONTROLS_FILE,
  DEFAULT_CONTROLS,
  parseControls,
  serializeControls,
  validateControls,
  type ControlsDoc,
} from '@shared/controls'

const MAX_HISTORY = 200
/** Consecutive `setDoc` calls with the same label within this time form one undo step (slider drags, typing). */
const MERGE_WINDOW_MS = 1000

export interface ControlsHistoryEntry {
  label: string
  /** The controls before the change. */
  doc: ControlsDoc
  /** Whether `controls.json` existed before the change. */
  exists: boolean
  /** The reply and action of Claude's that made this step (ai-edits.ts); absent for the user's. */
  origin?: EditOrigin | null
}

export interface ControlsState {
  /** The controls in effect. */
  doc: ControlsDoc
  /** False while the project has no `controls.json` (the defaults are in effect). */
  exists: boolean
  /** Set when `controls.json` exists but cannot be used; `doc` then holds the defaults. */
  error: string | null

  /** Replaces the controls and saves them. Undoable with `undo`. */
  setDoc(doc: ControlsDoc, label?: string): void
  undo(): void
  redo(): void
  /** Restores the default controls. */
  reset(): void

  // --- additions used by the Controls screen (not part of the original placeholder)
  /** True while the file of a newly opened project is being read. */
  loading: boolean
  /** True while a project is connected (edits can be saved). */
  connected: boolean
  /** Undo stack (last = most recent) and redo stack. */
  past: ControlsHistoryEntry[]
  future: ControlsHistoryEntry[]
  /** Set when the last save failed; cleared by the next successful save. */
  saveError: string | null
}

/** File access for one open project. */
export interface ControlsIo {
  /** Text of a project file, or null when it does not exist. */
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>
}

const initial = {
  doc: DEFAULT_CONTROLS,
  exists: false,
  error: null,
  loading: false,
  connected: false,
  past: [],
  future: [],
  saveError: null,
} satisfies Partial<ControlsState>

/** Set by `connectControls`: saves the current doc. */
let saver: ((doc: ControlsDoc) => void) | null = null
let lastMerge: { label: string; at: number } | null = null

export const useControlsStore = create<ControlsState>((set, get) => {
  /** Applies a local change as one undo step (or merged into the previous one) and saves it. */
  const change = (doc: ControlsDoc, label: string, merge: boolean) => {
    const state = get()
    if (!state.connected || state.loading) return
    const checked = validateControls(doc)
    if (!checked.ok) {
      console.warn('[controls] rejected invalid controls:', checked.error)
      return
    }
    const now = Date.now()
    const canMerge =
      merge && lastMerge !== null && lastMerge.label === label && now - lastMerge.at < MERGE_WINDOW_MS && state.past.length > 0
    lastMerge = merge ? { label, at: now } : null
    const entry: ControlsHistoryEntry = { label, doc: state.doc, exists: state.exists, origin: currentAiOrigin() }
    set({
      doc: checked.doc,
      exists: true,
      error: null,
      past: canMerge ? state.past : [...state.past, entry].slice(-MAX_HISTORY),
      future: [],
    })
    saver?.(checked.doc)
  }

  return {
    ...initial,

    setDoc(doc, label = 'Change controls') {
      change(doc, label, true)
    },

    reset() {
      change(structuredClone(DEFAULT_CONTROLS), 'Reset to defaults', false)
    },

    undo() {
      const { past, future, doc, exists, connected, loading } = get()
      const entry = past[past.length - 1]
      if (!entry || !connected || loading) return
      lastMerge = null
      set({
        doc: entry.doc,
        exists: true,
        error: null,
        past: past.slice(0, -1),
        future: [...future, { label: entry.label, doc, exists, origin: entry.origin }],
      })
      saver?.(entry.doc)
    },

    redo() {
      const { past, future, doc, exists, connected, loading } = get()
      const entry = future[future.length - 1]
      if (!entry || !connected || loading) return
      lastMerge = null
      set({
        doc: entry.doc,
        exists: true,
        error: null,
        past: [...past, { label: entry.label, doc, exists, origin: entry.origin }],
        future: future.slice(0, -1),
      })
      saver?.(entry.doc)
    },
  }
})

/** Non-React access to the controls store. */
export const controlsStore = useControlsStore

export const selectCanUndoControls = (s: ControlsState) => s.connected && !s.loading && s.past.length > 0
export const selectCanRedoControls = (s: ControlsState) => s.connected && !s.loading && s.future.length > 0

// --- syncing with the project ---------------------------------------------------

export interface ControlsConnection {
  /** Call when the watcher reports that `controls.json` was added, changed or removed. */
  fileChanged(kind: 'added' | 'changed' | 'removed'): void
  /** Resolves once pending writes are on disk. */
  flush(): Promise<void>
  /** Stops syncing and resets the store to the defaults. */
  disconnect(): void
}

let session = 0

/**
 * Connects the store to a newly opened project: resets it, reads
 * `controls.json`, saves local edits and applies external changes. Only one
 * connection is active; connecting again (another project) replaces it.
 */
export function connectControls(io: ControlsIo, path: string = CONTROLS_FILE): ControlsConnection {
  const id = ++session
  const live = () => id === session
  lastMerge = null
  controlsStore.setState({ ...initial, loading: true, connected: true })

  /** Text we believe is on disk (null: no file). */
  let diskText: string | null = null
  /** Texts written by us whose watcher echo may still arrive. */
  const echoes: string[] = []
  let writing: Promise<void> | null = null
  let pending: ControlsDoc | null = null
  let readId = 0
  /** An external change arrived while we were writing: read again once the write is done. */
  let reloadAfterWrite = false

  const remember = (text: string) => {
    echoes.push(text)
    if (echoes.length > 8) echoes.shift()
  }

  const writeLoop = async () => {
    while (pending && live()) {
      const doc = pending
      pending = null
      let text: string
      try {
        text = serializeControls(doc)
      } catch (err) {
        controlsStore.setState({ saveError: String(err) })
        continue
      }
      if (text === diskText) continue
      remember(text)
      try {
        const result = await io.write(path, text)
        if (!live()) return
        if (result.ok) {
          diskText = text
          if (controlsStore.getState().saveError) controlsStore.setState({ saveError: null })
        } else controlsStore.setState({ saveError: result.error })
      } catch (err) {
        if (live()) controlsStore.setState({ saveError: String(err) })
      }
    }
  }

  const save = (doc: ControlsDoc) => {
    if (!live()) return
    pending = doc
    writing ??= writeLoop().finally(() => {
      writing = null
      if (reloadAfterWrite && live()) {
        reloadAfterWrite = false
        void load(false)
      }
    })
  }

  /** Applies what is on disk now. `initialLoad` replaces without history. */
  const load = async (initialLoad: boolean) => {
    const request = ++readId
    let text: string | null
    try {
      text = await io.read(path)
    } catch {
      text = null
    }
    if (!live() || request !== readId) return
    // Our write in flight would overwrite what we just read; decide once disk and store agree again.
    if (!initialLoad && writing) {
      reloadAfterWrite = true
      return
    }
    // Our own write (or an echo of it) or no change at all: nothing to do.
    if (!initialLoad && (text === diskText || (text !== null && echoes.includes(text)))) {
      diskText = text
      return
    }
    diskText = text
    const state = controlsStore.getState()
    let next: Pick<ControlsState, 'doc' | 'exists' | 'error'>
    if (text === null) next = { doc: DEFAULT_CONTROLS, exists: false, error: null }
    else {
      const parsed = parseControls(text)
      next = parsed.ok
        ? { doc: parsed.doc, exists: true, error: null }
        : { doc: DEFAULT_CONTROLS, exists: true, error: parsed.error }
    }
    if (initialLoad) {
      controlsStore.setState({ ...next, loading: false })
      return
    }
    // External edit: one undo step, so the user can get their version back.
    const label = text === null ? 'Remove controls.json' : next.error ? 'Broken controls.json' : 'Change from file'
    lastMerge = null
    controlsStore.setState({
      ...next,
      past: [...state.past, { label, doc: state.doc, exists: state.exists }].slice(-MAX_HISTORY),
      future: [],
    })
  }

  saver = save
  void load(true)

  return {
    fileChanged() {
      if (live()) void load(false)
    },
    async flush() {
      while (writing && live()) await writing
    },
    disconnect() {
      if (!live()) return
      session++
      saver = null
      lastMerge = null
      controlsStore.setState({ ...initial })
    },
  }
}
