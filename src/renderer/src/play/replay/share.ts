/** The creator explicitly shares one still in an unsent draft. No frame list
 * or file access. Replacing or clearing the clip invalidates the old handle. */
import { projectStore } from '@/store/project'

const shared = new WeakMap<object, { key: string; photo: string; description: string }>()

export function clearSharedMoment(): void {
  const project = projectStore.getState().project
  if (project) shared.delete(project)
}

export function shareMoment(photo: string, description: string): string {
  const key = crypto.randomUUID()
  const project = projectStore.getState().project
  if (project) shared.set(project, { key, photo, description })
  return key
}

export function sharedMoment(key: string): { photo: string; description: string } | null {
  const project = projectStore.getState().project
  const entry = project && shared.get(project)
  return entry?.key === key ? { photo: entry.photo, description: entry.description } : null
}
