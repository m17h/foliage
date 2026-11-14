/**
 * Scene steps that also changed a file (Apply to the original, Save as
 * reusable): undoing the step writes the file back as it was, redoing it
 * writes it again. The step is found by its place in the history and its
 * label, so it survives documents being rebased.
 */
import { bridge } from '@/lib/bridge'
import { sceneStore, type SceneState } from '@/store/scene'
import { reloadObject } from './library'

interface FileStep {
  /** `past.length` right after the step was made. */
  index: number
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
  const index = sceneStore.getState().past.length
  steps = steps.filter((s) => s.index < index)
  steps.push({ index, label, ...file })
}

export function startFileUndo(): () => void {
  return sceneStore.subscribe((state, previous) => {
    if (state.path !== previous.path) {
      steps = []
      return
    }
    const undone = state.past.length === previous.past.length - 1 && state.future.length === previous.future.length + 1
    const redone = state.past.length === previous.past.length + 1 && state.future.length === previous.future.length - 1
    if (undone) {
      const step = steps.find((s) => s.index === previous.past.length && s.label === state.future[state.future.length - 1]?.label)
      if (step) void write(step.path, step.before)
    } else if (redone) {
      const step = steps.find((s) => s.index === state.past.length && s.label === state.past[state.past.length - 1]?.label)
      if (step) void write(step.path, step.after)
    } else if (state.future.length === 0 && previous.future.length > 0) {
      // A new step replaced what could be redone.
      steps = steps.filter((s) => s.index <= state.past.length)
    }
  })
}
