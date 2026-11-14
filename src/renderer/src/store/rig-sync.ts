/**
 * Wires the rig store to the open project: connects when a project opens,
 * disconnects when it closes or changes, and forwards watcher events (rig
 * files are merged when open; any changed file drops cached part images).
 * Started once from `main.tsx`.
 */
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectRigIO } from '@/lib/rig-source'
import { agentStore } from './agent'
import { projectStore } from './project'
import { connectRigs, type RigsConnection } from './rig'

let connection: RigsConnection | null = null

const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '')

export function startRigSync(): () => void {
  const connect = (projectPath: string | null) => {
    connection?.disconnect()
    connection = projectPath
      ? connectRigs({
          read: readProjectText,
          write: async (path, text) => {
            const result = await bridge.invoke('project:writeFile', path, text)
            return result.ok ? { ok: true } : { ok: false, error: result.error }
          },
          assets: projectRigIO(),
          externalLabel: () => (agentStore.getState().threads.some((thread) => thread.running) ? 'Changes by the AI' : 'Changes from the file'),
        })
      : null
  }
  connect(projectStore.getState().project?.path ?? null)
  const unsubscribeProject = projectStore.subscribe((state, previous) => {
    if (state.project?.path !== previous.project?.path) connect(state.project?.path ?? null)
  })
  const unsubscribeFiles = bridge.on('project:fileChanged', (event) => {
    if (event.isDirectory) return
    connection?.fileChanged(normalize(event.path), event.kind)
  })
  return () => {
    unsubscribeProject()
    unsubscribeFiles()
    connection?.disconnect()
    connection = null
  }
}
