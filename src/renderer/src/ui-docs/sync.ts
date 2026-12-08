/**
 * Wires the UI-document store (store.ts) to the open project: connects when
 * a project opens (and forgets the last one's documents and steps), saves
 * through `project:writeFile` (tracked by the main process as the editor's
 * own writes) and forwards watcher events for the documents it has read.
 * Started once from `main.tsx`.
 */
import { isUiDocPath } from '@shared/ui-doc/format'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { onFileStepMove } from '@/world/file-undo'
import { connectUiDocs, fileChanged, fileRestored, knowsUiDoc } from './store'

export function startUiDocsSync(): () => void {
  const connect = (projectPath: string | null) =>
    connectUiDocs(
      projectPath
        ? {
            read: readProjectText,
            write: async (path, text) => {
              const result = await bridge.invoke('project:writeFile', path, text)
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
    if (event.isDirectory) return
    const path = event.path.replaceAll('\\', '/')
    if (isUiDocPath(path) && knowsUiDoc(path)) void fileChanged(path)
  })
  // Undo / redo of Make this screen my own: the document goes and comes back with its own steps.
  const offSteps = onFileStepMove((path, text) => {
    if (isUiDocPath(path)) fileRestored(path, text)
  })
  return () => {
    offProject()
    offFiles()
    offSteps()
    connectUiDocs(null)
  }
}
