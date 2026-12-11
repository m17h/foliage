/**
 * Wires the game data store (store.ts) to the open project: reads every data
 * file when a project opens (and forgets the last one's), saves through
 * `project:writeFile` (tracked by the main process as the editor's own
 * writes), removes through the trash, and forwards watcher events. Started
 * once from `main.tsx`.
 */
import type { FileNode } from '@shared/project'
import { bridge } from '@/lib/bridge'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import * as store from './store'

function allFiles(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.kind === 'directory') allFiles(n.children ?? [], out)
    else out.push(n.path.replaceAll('\\', '/'))
  }
  return out
}

export function startGameDataSync(): () => void {
  const connect = (projectPath: string | null) =>
    void store.connectGameData(
      projectPath
        ? {
            list: async () => allFiles(await bridge.invoke('project:listFiles')).filter(store.followsDataPath),
            read: readProjectText,
            create: async (path, text) => {
              const result = await bridge.invoke('project:makeFiles', [{ path, text }])
              return result.ok ? { ok: true } : { ok: false, error: result.error }
            },
            write: async (path, text) => {
              const result = await bridge.invoke('project:writeFile', path, text)
              return result.ok ? { ok: true } : { ok: false, error: result.error }
            },
            remove: async (path) => {
              const result = await bridge.invoke('project:trashFile', path)
              return result.ok ? { ok: true } : { ok: false, error: result.error }
            },
          }
        : null,
    )
  connect(projectStore.getState().project?.path ?? null)
  const offProject = projectStore.subscribe((state, previous) => {
    if (state.project?.path !== previous.project?.path) connect(state.project?.path ?? null)
  })
  const offFiles = bridge.on('project:fileChanged', (event) => {
    if (event.isDirectory || !store.followsDataPath(event.path)) return
    void store.dataFileChanged(event.path)
  })
  if (DEV_HOOKS) {
    setTimeout(() => {
      const hooks = window as unknown as { __foliage?: Record<string, unknown> }
      if (hooks.__foliage) hooks.__foliage.gameData = { store: store.gameDataStore, ...store }
    }, 0)
  }
  return () => {
    offProject()
    offFiles()
    void store.connectGameData(null)
  }
}
