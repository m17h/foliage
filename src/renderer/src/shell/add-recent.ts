/**
 * What was added last, per project (the Add menu shows the newest three on
 * top). Kept in localStorage: it is a convenience of this computer, never
 * part of the project.
 */
import { create } from 'zustand'
import { projectStore } from '@/store/project'
import { pushRecent, type RecentKey } from './add-items'

const STORAGE_KEY = 'foliage.addRecent'

function readAll(): Record<string, RecentKey[]> {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, RecentKey[]>) : {}
  } catch {
    return {}
  }
}

interface RecentState {
  byProject: Record<string, RecentKey[]>
}

export const useAddRecent = create<RecentState>(() => ({ byProject: readAll() }))

const projectKey = () => projectStore.getState().project?.path ?? ''

/** Recent keys of the open project, newest first. */
export function useRecentKeys(): RecentKey[] {
  const key = projectStore((s) => s.project?.path ?? '')
  return useAddRecent((s) => s.byProject[key]) ?? EMPTY
}
const EMPTY: RecentKey[] = []

/** Remembers that something was added (an item id, or "object:<path>"). */
export function rememberAdded(key: RecentKey): void {
  const project = projectKey()
  if (!project) return
  const byProject = { ...useAddRecent.getState().byProject, [project]: pushRecent(useAddRecent.getState().byProject[project] ?? [], key) }
  // Only a handful of projects are worth remembering.
  const keys = Object.keys(byProject)
  for (const old of keys.slice(0, Math.max(0, keys.length - 20))) if (old !== project) delete byProject[old]
  useAddRecent.setState({ byProject })
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(byProject))
  } catch {
    /* storage unavailable */
  }
}
