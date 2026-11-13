/**
 * Wires the boards store to the open project: connects when a project
 * opens, disconnects when it closes or changes, forwards watcher events for
 * `*.board.json` files and rescans when the file list changes. Started once
 * from `main.tsx`.
 */
import { isBoardPath } from '@shared/board'
import type { FileNode } from '@shared/project'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { agentStore } from './agent'
import { connectBoards, type BoardsConnection } from './boards'
import { projectStore } from './project'

let connection: BoardsConnection | null = null

const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '')

function boardPaths(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.kind === 'directory') boardPaths(node.children ?? [], out)
    else if (isBoardPath(node.path)) out.push(node.path)
  }
  return out
}

export function startBoardsSync(): () => void {
  const connect = (projectPath: string | null) => {
    connection?.disconnect()
    connection = projectPath
      ? connectBoards({
          list: async () => boardPaths(await bridge.invoke('project:listFiles')),
          read: readProjectText,
          write: async (path, text) => {
            const result = await bridge.invoke('project:writeFile', path, text)
            return result.ok ? { ok: true } : { ok: false, error: result.error }
          },
          trash: async (path) => {
            const result = await bridge.invoke('project:trashFile', path)
            return result.ok ? { ok: true } : { ok: false, error: result.error }
          },
          externalLabel: () =>
            agentStore.getState().threads.some((thread) => thread.running) ? 'Changes by the AI' : 'Changes from the file',
        })
      : null
  }
  connect(projectStore.getState().project?.path ?? null)
  const unsubscribeProject = projectStore.subscribe((state, previous) => {
    if (state.project?.path !== previous.project?.path) connect(state.project?.path ?? null)
    else if (state.files !== previous.files) connection?.rescan()
  })
  const unsubscribeFiles = bridge.on('project:fileChanged', (event) => {
    if (event.isDirectory) {
      // A removed folder takes its boards with it.
      if (event.kind === 'removed') connection?.rescan()
      return
    }
    const path = normalize(event.path)
    if (isBoardPath(path)) connection?.fileChanged(path, event.kind)
  })
  return () => {
    unsubscribeProject()
    unsubscribeFiles()
    connection?.disconnect()
    connection = null
  }
}
