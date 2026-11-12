/**
 * The currently open project. Other main-process modules (the agent host)
 * read it from here rather than reaching into the project service.
 */
import type { ProjectInfo } from '@shared/project'

type Listener = (project: ProjectInfo | null) => void

let current: ProjectInfo | null = null
const listeners = new Set<Listener>()

export function getCurrentProject(): ProjectInfo | null {
  return current
}

export function setCurrentProject(project: ProjectInfo | null): void {
  current = project
  for (const listener of listeners) listener(project)
}

/** Called whenever a project is opened or closed. Returns an unsubscribe function. */
export function onCurrentProjectChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
