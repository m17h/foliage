/** Wires the sound files store to the open project, and keeps the list of where sounds are used fresh. Started once from `main.tsx`. */
import type { FileNode } from '@shared/project'
import { bridge } from '@/lib/bridge'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import * as store from './store'
import { usesMayHaveChanged } from './uses'

function allFiles(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.kind === 'directory') allFiles(n.children ?? [], out)
    else out.push(n.path.replaceAll('\\', '/'))
  }
  return out
}

const answer = (result: { ok: true } | { ok: false; error: string }): { ok: true } | { ok: false; error: string } => (result.ok ? { ok: true } : { ok: false, error: result.error })

export function startSoundFiles(): void {
  const connect = (project: string | null): void =>
    void store.connectSoundFiles(
      project
        ? {
            list: async () => allFiles(await bridge.invoke('project:listFiles')).filter(store.followsSoundFile),
            read: readProjectText,
            create: async (path, text) => answer(await bridge.invoke('project:makeFiles', [{ path, text }])),
            write: async (path, text) => answer(await bridge.invoke('project:writeFile', path, text)),
            remove: async (path) => answer(await bridge.invoke('project:trashFile', path)),
          }
        : null,
    )
  connect(projectStore.getState().project?.path ?? null)
  projectStore.subscribe((state, previous) => {
    if (state.project?.path === previous.project?.path) return
    connect(state.project?.path ?? null)
    usesMayHaveChanged()
  })
  bridge.on('project:fileChanged', (event) => {
    if (event.isDirectory) return
    if (store.followsSoundFile(event.path)) void store.soundFileChanged(event.path)
    usesMayHaveChanged()
  })
  if (DEV_HOOKS) {
    setTimeout(() => {
      const hooks = window as unknown as { __foliage?: Record<string, unknown> }
      if (hooks.__foliage) hooks.__foliage.sounds = store
    }, 0)
  }
}
