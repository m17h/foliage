/**
 * Wires the controls store to the open project: connects when a project
 * opens, disconnects when it closes or changes, and forwards watcher events
 * for `controls.json`. Started once from `main.tsx`.
 */
import { CONTROLS_FILE } from '@shared/controls'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { connectControls, type ControlsConnection } from './controls'
import { projectStore } from './project'

let connection: ControlsConnection | null = null

const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase()

/** Resolves once pending controls writes are on disk. */
export function flushControlsSave(): Promise<void> {
  return connection?.flush() ?? Promise.resolve()
}

export function startControlsSync(): () => void {
  const connect = (projectPath: string | null) => {
    connection?.disconnect()
    connection = projectPath
      ? connectControls({
          read: readProjectText,
          write: async (path, text) => {
            const result = await bridge.invoke('project:writeFile', path, text)
            return result.ok ? { ok: true } : { ok: false, error: result.error }
          },
        })
      : null
  }
  connect(projectStore.getState().project?.path ?? null)
  const unsubscribeProject = projectStore.subscribe((state, previous) => {
    if (state.project?.path !== previous.project?.path) connect(state.project?.path ?? null)
  })
  const target = normalize(CONTROLS_FILE)
  const unsubscribeFiles = bridge.on('project:fileChanged', (event) => {
    if (!event.isDirectory && normalize(event.path) === target) connection?.fileChanged(event.kind)
  })
  return () => {
    unsubscribeProject()
    unsubscribeFiles()
    connection?.disconnect()
    connection = null
  }
}
