/**
 * Wires the filters store to the open project (reading the `filters/` files,
 * following their changes, writing them) and to the Console. Started once
 * from `main.tsx`.
 */
import type { FileNode } from '@shared/project'
import { bridge } from '@/lib/bridge'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { connectFilters, filterFileChanged, filtersStore, isFilterFile } from './store'

function allFiles(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.kind === 'directory') allFiles(n.children ?? [], out)
    else out.push(n.path)
  }
  return out
}

export function startFiltersSync(): () => void {
  let disconnect: (() => void) | null = null
  const connect = (projectPath: string | null) => {
    disconnect?.()
    disconnect = projectPath
      ? connectFilters({
          list: async () => allFiles(await bridge.invoke('project:listFiles')).map((p) => p.replaceAll('\\', '/')).filter(isFilterFile),
          read: readProjectText,
          write: async (path, text) => {
            const result = await bridge.invoke('project:writeFile', path, text)
            return result.ok ? { ok: true } : { ok: false, error: result.error }
          },
          remove: async (path) => {
            const result = await bridge.invoke('project:trashFile', path)
            return result.ok ? { ok: true } : { ok: false, error: result.error }
          },
          report: (message) => void import('@/play/controller').then((m) => m.logEngine('error', message)),
        })
      : null
  }
  connect(projectStore.getState().project?.path ?? null)
  const unsubscribeProject = projectStore.subscribe((state, previous) => {
    if (state.project?.path !== previous.project?.path) connect(state.project?.path ?? null)
  })
  const unsubscribeFiles = bridge.on('project:fileChanged', (event) => {
    if (!event.isDirectory && isFilterFile(event.path)) void filterFileChanged(event.path.replaceAll('\\', '/'))
  })
  if (DEV_HOOKS) {
    setTimeout(() => {
      const hooks = window as unknown as { __foliage?: Record<string, unknown> }
      if (hooks.__foliage) hooks.__foliage.filters = filtersStore
    }, 0)
  }
  return () => {
    unsubscribeProject()
    unsubscribeFiles()
    disconnect?.()
    disconnect = null
  }
}
