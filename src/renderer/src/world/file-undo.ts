/**
 * Scene steps that also changed a file (Apply to the original, Save as
 * reusable): undoing the step writes the file back as it was, redoing it
 * writes it again. The step is found by its identity in the history (`id`,
 * kept while it is undone, redone and rebased), never by its place: a full
 * history keeps its length when a step is added.
 */
import { bridge } from '@/lib/bridge'
import { sceneStore, type SceneState } from '@/store/scene'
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

async function write(path: string, text: string | null): Promise<void> {
  const result = text === null ? await bridge.invoke('project:trashFile', path) : await bridge.invoke('project:writeFile', path, text)
  if (!result.ok) console.warn(`Could not restore ${path}: ${result.error}`)
  await reloadObject(path)
}

/** Commits a scene step that goes with a file change already written (`after`). */
export function commitWithFile(label: string, update: (doc: NonNullable<SceneState['doc']>) => NonNullable<SceneState['doc']>, file: { path: string; before: string | null; after: string }): void {
  const store = sceneStore.getState()
  if (!store.doc) return
  // Always a step, even when the scene itself looks the same afterwards (the file changed).
  store.commit(label, (doc) => {
    const next = update(doc)
    return next === doc ? { ...doc } : next
  })
  const id = sceneStore.getState().past.at(-1)?.id
  if (id === undefined) return
  steps = steps.filter((s) => s.id !== id)
  steps.push({ id, label, ...file })
}

export function startFileUndo(): () => void {
  return sceneStore.subscribe((state, previous) => {
    if (state.path !== previous.path) {
      steps = []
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
    } else if (redone) {
      const step = steps.find((s) => s.id === nextBefore.id)
      if (step) void write(step.path, step.after)
    } else if (state.future.length === 0 && previous.future.length > 0) {
      // A new step replaced what could be redone: forget steps no longer in the history.
      const kept = new Set(state.past.map((e) => e.id))
      steps = steps.filter((s) => kept.has(s.id))
    }
  })
}
