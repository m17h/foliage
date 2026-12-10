/**
 * Rig store: the layered characters (`*.rig.json`) open in the editor.
 *
 * The single path for editing characters: the (future) character editor
 * screen and the agent's tools both commit here. Every change is one undo
 * step per file (consecutive commits with the same `merge` key in quick
 * succession form one, for dragging a slider), is validated through the
 * lenient reader, and is saved to the file right away. Changes that arrive
 * from disk (an agent or a person editing the JSON) are merged into the open
 * document as one undoable step (`mergeRigs`), keeping edits not saved yet.
 *
 * Composing for previews and tool images: `composeOpenRig(path)` returns the
 * composed sheet of the current document, recomposing only animations that
 * changed (the composer caches per animation).
 *
 * The store never touches IPC; `connectRigs(io)` wires it to a project
 * (rig-sync.ts does with the real bridge), tests pass a fake `io`.
 */
import { create } from 'zustand'
import { RigComposer, type ComposedSheet } from '@shared/rig/compose'
import { parseRig, serializeRig, type RigAnimation, type RigDoc } from '@shared/rig/format'
import { loadRigImages, loadRigSets, type LoadedRig, type RigLoadIO } from '@shared/rig/load'
import { mergeRigs, normalizeRig } from '@shared/rig/ops'
import { rigSources, sourceKey } from '@shared/rig/format'
import type { EditOrigin } from '@shared/agent'
import { currentAiOrigin } from './ai-edits'

const MAX_HISTORY = 200
const MERGE_WINDOW_MS = 1200

export interface RigHistoryEntry {
  label: string
  doc: RigDoc
  /** The reply and action of Claude's that made this step (ai-edits.ts); absent for the user's. */
  origin?: EditOrigin | null
}

export interface RigFile {
  path: string
  /** Last good document; null until loaded or when the file never parsed. */
  doc: RigDoc | null
  /** The file exists but is not a layered character; editing waits until it is fixed. */
  error: string | null
  /** Repairs made while reading (unknown parts, bad values...). */
  warnings: string[]
  loaded: boolean
  past: RigHistoryEntry[]
  future: RigHistoryEntry[]
  saveError: string | null
  /** Bumped on every change of `doc`. */
  revision: number
  /**
   * The latest change of `doc`: who made it (`ai`: an agent tool, `file`: an
   * outside edit of the file merged in, `user`: the editor, undo and redo
   * included) and the document before it, so editors can show what changed.
   */
  lastChange: RigChange | null
}

export interface RigChange {
  label: string
  source: 'user' | 'ai' | 'file'
  /** `revision` after the change. */
  revision: number
  before: RigDoc | null
}

export interface RigCommitOptions {
  /** Commits with the same key within about a second form one undo step. */
  merge?: string
  source?: 'user' | 'ai'
}

export interface RigsState {
  connected: boolean
  /** Bumped when part images or animation sets of open characters changed on disk (editors reload them). */
  assetsRevision: number
  files: Record<string, RigFile>
  /** Opens a character (reads it the first time). Resolves once it is loaded or failed. */
  open(path: string): Promise<RigFile>
  /** Creates a new character file and opens it. Fails when the file exists. */
  create(path: string, doc: RigDoc): Promise<RigFile>
  /** Applies a change as one undo step and saves it. Throws when the result is not valid. Returns the new document. */
  commit(path: string, label: string, change: (doc: RigDoc) => RigDoc, options?: RigCommitOptions): RigDoc
  undo(path: string): void
  redo(path: string): void
  /** Forgets an open character (after its edits are saved). */
  close(path: string): void
}

export interface RigIo {
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** Reads part images and sets (for composing). */
  assets: RigLoadIO
  externalLabel?(): string
}

const emptyFile = (path: string): RigFile => ({ path, doc: null, error: null, warnings: [], loaded: false, past: [], future: [], saveError: null, revision: 0, lastChange: null })

let sync: Sync | null = null
let lastMerge: { path: string; key: string; at: number } | null = null

interface Sync {
  load(path: string): Promise<void>
  save(path: string, doc: RigDoc): void
  create(path: string, doc: RigDoc): Promise<void>
  io: RigIo
}

export const useRigsStore = create<RigsState>((set, get) => {
  const patch = (path: string, change: Partial<RigFile>) =>
    set((state) => {
      const file = state.files[path]
      return file ? { files: { ...state.files, [path]: { ...file, ...change } } } : state
    })

  const travel = (path: string, direction: 'undo' | 'redo') => {
    const file = get().files[path]
    if (!file?.doc || file.error || !sync) return
    const from = direction === 'undo' ? file.past : file.future
    const entry = from[from.length - 1]
    if (!entry) return
    lastMerge = null
    const opposite: RigHistoryEntry = { label: entry.label, doc: file.doc, origin: entry.origin }
    const lastChange: RigChange = { label: `${direction === 'undo' ? 'Undo' : 'Redo'} ${entry.label}`, source: 'user', revision: file.revision + 1, before: file.doc }
    patch(path, direction === 'undo'
      ? { doc: entry.doc, past: file.past.slice(0, -1), future: [...file.future, opposite], revision: file.revision + 1, lastChange }
      : { doc: entry.doc, future: file.future.slice(0, -1), past: [...file.past, opposite], revision: file.revision + 1, lastChange })
    sync.save(path, entry.doc)
  }

  return {
    connected: false,
    assetsRevision: 0,
    files: {},

    async open(path) {
      if (!sync) throw new Error('No project is open in the editor.')
      const existing = get().files[path]
      if (existing?.loaded) return existing
      if (!existing) set((s) => ({ files: { ...s.files, [path]: emptyFile(path) } }))
      await sync.load(path)
      return get().files[path] ?? emptyFile(path)
    },

    async create(path, doc) {
      if (!sync) throw new Error('No project is open in the editor.')
      if (get().files[path]?.doc) throw new Error(`"${path}" is already open.`)
      if ((await sync.io.read(path)) !== null) throw new Error(`"${path}" already exists. Pick another name, or edit it.`)
      const checked = normalizeRig(doc)
      set((s) => ({ files: { ...s.files, [path]: { ...emptyFile(path), doc: checked, loaded: true, revision: 1 } } }))
      await sync.create(path, checked)
      return get().files[path]!
    },

    commit(path, label, change, options = {}) {
      const file = get().files[path]
      if (!sync) throw new Error('No project is open in the editor.')
      if (!file?.doc) throw new Error(file?.error ? `"${path}" cannot be read: ${file.error}` : `"${path}" is not open.`)
      if (file.error) throw new Error(`"${path}" cannot be read right now: ${file.error}. Fix the JSON file first.`)
      const next = change(file.doc)
      if (next === file.doc) return file.doc
      const checked = normalizeRig(next)
      if (JSON.stringify(checked) === JSON.stringify(file.doc)) return file.doc
      const now = Date.now()
      const canMerge = options.merge !== undefined && lastMerge?.path === path && lastMerge.key === options.merge && now - lastMerge.at < MERGE_WINDOW_MS && file.past.length > 0
      lastMerge = options.merge !== undefined ? { path, key: options.merge, at: now } : null
      patch(path, {
        doc: checked,
        past: canMerge ? file.past : [...file.past, { label, doc: file.doc, origin: currentAiOrigin() }].slice(-MAX_HISTORY),
        future: [],
        revision: file.revision + 1,
        lastChange: { label, source: options.source ?? 'user', revision: file.revision + 1, before: file.doc },
      })
      sync.save(path, checked)
      return checked
    },

    undo: (path) => travel(path, 'undo'),
    redo: (path) => travel(path, 'redo'),

    close(path) {
      set((s) => {
        if (!s.files[path]) return s
        const { [path]: _gone, ...files } = s.files
        return { files }
      })
    },
  }
})

export const rigsStore = useRigsStore

// --- composing ----------------------------------------------------------------------------

interface Preview {
  key: string
  loaded: Promise<{ images: LoadedRig['images']; warnings: string[]; files: string[]; animations: Record<string, RigAnimation> }>
  composer: RigComposer | null
  lookup: LoadedRig['lookup'] | null
  serial: number
}
const previews = new Map<string, Preview>()

/** Forgets cached images of characters built from a file that changed. */
export function invalidateRigAssets(file: string): void {
  for (const [path, preview] of previews) {
    void preview.loaded.then((l) => {
      if (l.files.includes(file) && previews.get(path) === preview) {
        previews.delete(path)
        rigsStore.setState((s) => ({ assetsRevision: s.assetsRevision + 1 }))
      }
    })
  }
}

/** Part images and shared animations of an open character's document (no composing). */
export interface OpenRigAssets {
  lookup: LoadedRig['lookup']
  /** Animations from the character's shared sets (`use`), before its own. */
  shared: Record<string, RigAnimation>
  warnings: string[]
  /** Changes when images or sets were (re)loaded: composers keyed on it can keep their caches otherwise. */
  key: string
}

/**
 * Images and shared animation sets of a document of an open character,
 * loaded once per set of sources (cached with `composeOpenRig`). Editors
 * compose what they show themselves.
 */
export async function openRigAssets(path: string, doc: RigDoc): Promise<OpenRigAssets> {
  if (!sync) throw new Error('No project is open in the editor.')
  const preview = previewFor(path, doc)
  const loaded = await preview.loaded
  return { lookup: preview.lookup ??= (source) => loaded.images.get(sourceKey(source)) ?? null, shared: loaded.animations, warnings: loaded.warnings, key: preview.key + '#' + preview.serial }
}

/** How the editor reads project files for characters (null with no project open): gear looks load through it too. */
export function rigLoadIO(): RigLoadIO | null {
  return sync?.io.assets ?? null
}

let previewSerial = 0

function previewFor(path: string, doc: RigDoc): Preview {
  // Images and sets depend on the sources and `use` only, not on animations or poses.
  const key = JSON.stringify([rigSources(doc).map(sourceKey), doc.use])
  let preview = previews.get(path)
  if (!preview || preview.key !== key) {
    const io = sync!.io.assets
    const warnings: string[] = []
    const files = new Set<string>([path])
    const loaded = (async () => {
      const [images, animations] = await Promise.all([loadRigImages(path, doc, io, warnings, files), loadRigSets(path, { ...doc, animations: {} }, io, warnings, files)])
      return { images, warnings, files: [...files], animations }
    })()
    preview = { key, loaded, composer: preview?.key === key ? preview.composer : null, lookup: null, serial: ++previewSerial }
    previews.set(path, preview)
  }
  return preview
}

/**
 * The composed sheet of an open character's current document, with its
 * images, shared animations and warnings. Recomposes only what changed.
 */
export async function composeOpenRig(path: string): Promise<{ doc: RigDoc; composed: ComposedSheet; animations: Record<string, RigAnimation>; lookup: LoadedRig['lookup']; warnings: string[] }> {
  if (!sync) throw new Error('No project is open in the editor.')
  const file = await rigsStore.getState().open(path)
  if (!file.doc) throw new Error(file.error ? `"${path}" cannot be read: ${file.error}` : `"${path}" could not be opened.`)
  const doc = file.doc
  const preview = previewFor(path, doc)
  const loaded = await preview.loaded
  const lookup: LoadedRig['lookup'] = (source) => loaded.images.get(sourceKey(source)) ?? null
  preview.composer ??= new RigComposer(lookup)
  const animations = { ...loaded.animations, ...doc.animations }
  const composed = preview.composer.composeSheet(doc, animations)
  return { doc, composed, animations, lookup, warnings: [...file.warnings, ...loaded.warnings] }
}

// --- syncing with the project ------------------------------------------------------------------

export interface RigsConnection {
  /** The watcher reported a change of a project file. */
  fileChanged(path: string, kind: 'added' | 'changed' | 'removed'): void
  flush(): Promise<void>
  disconnect(): void
}

let session = 0
let activeFlush: (() => Promise<void>) | null = null

/** Resolves once pending character writes are on disk. */
export function flushRigSaves(): Promise<void> {
  return activeFlush?.() ?? Promise.resolve()
}

interface FileSync {
  diskText: string | null
  diskDoc: RigDoc | null
  echoes: string[]
  writing: Promise<void> | null
  pending: RigDoc | null
  reloadAfterWrite: boolean
  readId: number
}

export function connectRigs(io: RigIo): RigsConnection {
  const id = ++session
  const live = () => id === session
  lastMerge = null
  previews.clear()
  rigsStore.setState({ connected: true, files: {} })
  const files = new Map<string, FileSync>()
  const entryOf = (path: string) => {
    let e = files.get(path)
    if (!e) files.set(path, (e = { diskText: null, diskDoc: null, echoes: [], writing: null, pending: null, reloadAfterWrite: false, readId: 0 }))
    return e
  }
  const patch = (path: string, change: Partial<RigFile>) =>
    rigsStore.setState((s) => {
      const file = s.files[path]
      return file ? { files: { ...s.files, [path]: { ...file, ...change } } } : s
    })

  const writeLoop = async (path: string, entry: FileSync) => {
    while (entry.pending && live()) {
      const doc = entry.pending
      entry.pending = null
      const text = serializeRig(doc)
      if (text === entry.diskText) continue
      entry.echoes.push(text)
      if (entry.echoes.length > 8) entry.echoes.shift()
      try {
        const result = await io.write(path, text)
        if (!live()) return
        if (result.ok) {
          entry.diskText = text
          entry.diskDoc = doc
          if (rigsStore.getState().files[path]?.saveError) patch(path, { saveError: null })
        } else patch(path, { saveError: result.error })
      } catch (err) {
        if (live()) patch(path, { saveError: String(err) })
      }
    }
  }

  const save = (path: string, doc: RigDoc) => {
    if (!live()) return
    const entry = entryOf(path)
    entry.pending = doc
    entry.writing ??= writeLoop(path, entry).finally(() => {
      entry.writing = null
      if (live() && entry.reloadAfterWrite) {
        entry.reloadAfterWrite = false
        void load(path, false)
      }
    })
  }

  const load = async (path: string, initial: boolean) => {
    const entry = entryOf(path)
    const request = ++entry.readId
    let text: string | null
    try {
      text = await io.read(path)
    } catch {
      text = null
    }
    if (!live() || request !== entry.readId) return
    if (!initial && entry.writing) {
      entry.reloadAfterWrite = true
      return
    }
    const file = rigsStore.getState().files[path]
    if (!file) return
    if (text === null) {
      if (initial) patch(path, { loaded: true, error: 'file not found' })
      else patch(path, { error: 'the file was removed' })
      return
    }
    if (!initial && file.loaded && (text === entry.diskText || entry.echoes.includes(text))) {
      entry.diskText = text
      return
    }
    const parsed = parseRig(text)
    if (!parsed.ok) {
      entry.diskText = text
      patch(path, { error: parsed.error, loaded: true })
      return
    }
    const base = entry.diskDoc
    entry.diskText = text
    entry.diskDoc = parsed.rig
    if (!file.doc || initial || !base) {
      patch(path, { doc: parsed.rig, error: null, warnings: parsed.warnings, loaded: true, revision: file.revision + 1 })
      return
    }
    const merged = mergeRigs(base, file.doc, parsed.rig)
    lastMerge = null
    const changed = JSON.stringify(merged) !== JSON.stringify(file.doc)
    patch(path, {
      doc: merged,
      error: null,
      warnings: parsed.warnings,
      past: changed ? [...file.past, { label: io.externalLabel?.() ?? 'Changes from the file', doc: file.doc }].slice(-MAX_HISTORY) : file.past,
      future: changed ? [] : file.future,
      revision: changed ? file.revision + 1 : file.revision,
      lastChange: changed ? { label: io.externalLabel?.() ?? 'Changes from the file', source: /AI/.test(io.externalLabel?.() ?? '') ? 'ai' : 'file', revision: file.revision + 1, before: file.doc } : file.lastChange,
    })
    if (serializeRig(merged) !== text) save(path, merged)
  }

  sync = {
    io,
    load: (path) => load(path, true),
    save,
    async create(path, doc) {
      const entry = entryOf(path)
      entry.diskText = null
      entry.diskDoc = null
      save(path, doc)
      await entry.writing
    },
  }

  const flush = async () => {
    for (;;) {
      const busy = [...files.values()].map((e) => e.writing).filter(Boolean)
      if (!busy.length || !live()) return
      await Promise.all(busy)
    }
  }
  activeFlush = flush

  return {
    fileChanged(path, kind) {
      if (!live()) return
      invalidateRigAssets(path)
      if (!rigsStore.getState().files[path]) return
      if (kind === 'removed') patch(path, { error: 'the file was removed' })
      else void load(path, false)
    },
    flush,
    disconnect() {
      if (!live()) return
      session++
      sync = null
      activeFlush = null
      lastMerge = null
      previews.clear()
      rigsStore.setState({ connected: false, files: {} })
    },
  }
}
