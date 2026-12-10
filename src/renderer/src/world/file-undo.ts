/**
 * Scene steps that also changed a file (Apply to the original, Save as
 * reusable): undoing the step writes the file back as it was, redoing it
 * writes it again. The step is found by its identity in the history (`id`,
 * kept while it is undone, redone and rebased), never by its place: a full
 * history keeps its length when a step is added.
 *
 * A step can also have made several files (Duplicate as unique): undoing it
 * takes them away, redoing it brings them back as they were when it was
 * undone, with whatever was painted or changed in them since.
 */
import type { MadeFiles } from '@shared/project'
import { isObjectPath } from '@shared/objects/format'
import { bridge } from '@/lib/bridge'
import { onHistoryMove, sceneStore, type SceneState } from '@/store/scene'
import { toast } from '@/components/ui'
import { readFiles, removeMade } from '@/duplicate/files'
import { reloadObject } from './library'

interface FileStep {
  /** The scene history step's `id`. */
  id: number
  label: string
  path: string
  /** Text before the step; null when the step created the file. */
  before: string | null
  after: string
}

let steps: FileStep[] = []

interface MadeStep {
  id: number
  made: MadeFiles
  /** The files' contents while the step is undone. */
  kept: { path: string; base64: string }[]
  /** Undo and redo pressed quickly: one after the other. */
  work: Promise<void>
}

let madeSteps: MadeStep[] = []

type FileStepListener = (path: string, text: string | null, direction: 'undo' | 'redo') => void
const fileListeners = new Set<FileStepListener>()

/**
 * Hears a step's file going back or coming again, just before the scene changes (the file itself is
 * written a moment later): the UI-document store takes the document at once, so the game has it before
 * the setting that names it, and keeps the file's own undo steps for when it comes back.
 */
export function onFileStepMove(listener: FileStepListener): () => void {
  fileListeners.add(listener)
  return () => fileListeners.delete(listener)
}

/** A step's file after it: the drag that made a screen one's own ends in the same step (one undo). */
export function replaceFileStepAfter(id: number, after: string): void {
  steps = steps.map((s) => (s.id === id ? { ...s, after } : s))
}

async function write(path: string, text: string | null): Promise<void> {
  const result = text === null ? await bridge.invoke('project:trashFile', path) : await bridge.invoke('project:writeFile', path, text)
  if (!result.ok) console.warn(`Could not restore ${path}: ${result.error}`)
  await reloadObject(path)
}

/** Commits a scene step that goes with a file change already written (`after`). Returns the step's `id` (null: no step). */
export function commitWithFile(label: string, update: (doc: NonNullable<SceneState['doc']>) => NonNullable<SceneState['doc']>, file: { path: string; before: string | null; after: string }): number | null {
  const store = sceneStore.getState()
  if (!store.doc) return null
  // Always a step, even when the scene itself looks the same afterwards (the file changed).
  store.commit(label, (doc) => {
    const next = update(doc)
    return next === doc ? { ...doc } : next
  })
  const id = sceneStore.getState().past.at(-1)?.id
  if (id === undefined) return null
  steps = steps.filter((s) => s.id !== id)
  steps.push({ id, label, ...file })
  return id
}

/** Commits a scene step that goes with files already made (none: an ordinary step). Undo takes both away. */
export function commitWithMadeFiles(label: string, update: (doc: NonNullable<SceneState['doc']>) => NonNullable<SceneState['doc']>, made: MadeFiles): void {
  sceneStore.getState().commit(label, update)
  const id = sceneStore.getState().past.at(-1)?.id
  if (id === undefined || !made.files.length) return
  madeSteps = madeSteps.filter((s) => s.id !== id)
  madeSteps.push({ id, made, kept: [], work: Promise.resolve() })
}

async function takeAway(step: MadeStep): Promise<void> {
  // Kept first: a file that could not be read is not removed either.
  step.kept = await readFiles(step.made.files)
  const result = await removeMade({ files: step.kept.map((f) => f.path), folders: step.made.folders })
  if (!result.ok) console.warn(`Could not remove files of an undone step: ${result.error}`)
}

async function bringBack(step: MadeStep): Promise<void> {
  if (!step.kept.length) return
  const result = await bridge.invoke('project:makeFiles', step.kept)
  if (!result.ok) {
    toast.error('Could not bring the files of this step back', { description: result.error })
    return
  }
  step.kept = []
  for (const path of step.made.files) if (isObjectPath(path)) await reloadObject(path)
}

/** Resolves when files of undone and redone steps are where they belong (tests, and reading them right after). */
export async function fileStepsSettled(): Promise<void> {
  await Promise.all(madeSteps.map((s) => s.work))
}

export function startFileUndo(): () => void {
  const offMove = onHistoryMove((entry, direction) => {
    const step = steps.find((s) => s.id === entry.id)
    if (!step) return
    const text = direction === 'undo' ? step.before : step.after
    for (const listener of fileListeners) {
      try {
        listener(step.path, text, direction)
      } catch (error) {
        console.warn(`A file undo listener failed: ${String(error)}`)
      }
    }
  })
  const off = sceneStore.subscribe((state, previous) => {
    if (state.path !== previous.path) {
      steps = []
      madeSteps = []
      return
    }
    if (state.past === previous.past && state.future === previous.future) return
    const lastBefore = previous.past.at(-1)
    const nextNow = state.future.at(-1)
    const nextBefore = previous.future.at(-1)
    const lastNow = state.past.at(-1)
    const undone = !!lastBefore && nextNow?.id === lastBefore.id && nextBefore?.id !== lastBefore.id
    const redone = !!nextBefore && lastNow?.id === nextBefore.id && lastBefore?.id !== nextBefore.id
    if (undone) {
      const step = steps.find((s) => s.id === lastBefore.id)
      if (step) void write(step.path, step.before)
      const made = madeSteps.find((s) => s.id === lastBefore.id)
      if (made) made.work = made.work.then(() => takeAway(made)).catch((error: unknown) => console.warn(`Could not undo files: ${String(error)}`))
    } else if (redone) {
      const step = steps.find((s) => s.id === nextBefore.id)
      if (step) void write(step.path, step.after)
      const made = madeSteps.find((s) => s.id === nextBefore.id)
      if (made) made.work = made.work.then(() => bringBack(made)).catch((error: unknown) => console.warn(`Could not redo files: ${String(error)}`))
    } else if (state.future.length === 0 && previous.future.length > 0) {
      // A new step replaced what could be redone: forget steps no longer in the history.
      const kept = new Set(state.past.map((e) => e.id))
      steps = steps.filter((s) => kept.has(s.id))
      madeSteps = madeSteps.filter((s) => kept.has(s.id))
    }
  })
  return () => {
    offMove()
    off()
  }
}
