/**
 * Wires the pixel store to the open project with the real bridge: connects
 * when a project opens, forwards watcher events for `*.pixel.json` files,
 * rescans when the file list changes. Started once from `main.tsx`.
 */
import { isPixelDocPath } from '@shared/pixel/format'
import { bytesToBase64 } from '@shared/pixel/base64'
import type { FileNode } from '@shared/project'
import { bridge } from '@/lib/bridge'
import { projectFileUrl, readProjectText } from '@/lib/project-files'
import { agentStore } from './agent'
import { connectPixel, type PixelConnection } from './pixel'
import { projectStore } from './project'

let connection: PixelConnection | null = null

const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '')

function pixelPaths(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.kind === 'directory') pixelPaths(node.children ?? [], out)
    else if (isPixelDocPath(node.path)) out.push(node.path)
  }
  return out
}

export async function readProjectBytes(path: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(projectFileUrl(path), { cache: 'no-store' })
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null
  } catch {
    return null
  }
}

export function startPixelSync(): () => void {
  const connect = (projectPath: string | null) => {
    connection?.disconnect()
    connection = projectPath
      ? connectPixel({
          list: async () => pixelPaths(await bridge.invoke('project:listFiles')),
          read: readProjectText,
          readBytes: readProjectBytes,
          write: async (path, text) => {
            const result = await bridge.invoke('project:writeFile', path, text)
            return result.ok ? { ok: true } : { ok: false, error: result.error }
          },
          writeBytes: async (path, bytes) => {
            const result = await bridge.invoke('project:writeBytes', path, bytesToBase64(bytes))
            return result.ok ? { ok: true } : { ok: false, error: result.error }
          },
          runScript: (request) => bridge.invoke('pixel:runScript', request),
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
      if (event.kind === 'removed') connection?.rescan()
      return
    }
    const path = normalize(event.path)
    if (isPixelDocPath(path)) connection?.fileChanged(path, event.kind)
  })
  return () => {
    unsubscribeProject()
    unsubscribeFiles()
    connection?.disconnect()
    connection = null
  }
}
