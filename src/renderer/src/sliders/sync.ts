/**
 * Wires the sliders store to the open project (reading, saving, watching
 * `sliders.json` and the material files sliders drive). Started once from
 * `main.tsx`.
 */
import { bridge } from '@/lib/bridge'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { installCleanCapture } from '@/shell/clean-capture'
import type { FileNode } from '@shared/project'
import { connectSliders, isSceneFile, slidersStore, type SlidersConnection } from './store'

let connection: SlidersConnection | null = null

/** Scene files in a project file tree (forward slashes). */
function sceneFiles(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.kind === 'directory') sceneFiles(n.children ?? [], out)
    else if (isSceneFile(n.path)) out.push(n.path.replaceAll('\\', '/'))
  }
  return out
}

const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '')

/** Resolves once pending `sliders.json` writes are on disk. */
export function flushSlidersSave(): Promise<void> {
  return connection?.flush() ?? Promise.resolve()
}

export function startSlidersSync(): () => void {
  // The Sliders panel (and every other editor overlay) stays out of pictures of the game.
  installCleanCapture()
  const connect = (projectPath: string | null) => {
    connection?.disconnect()
    connection = projectPath
      ? connectSliders({
          read: readProjectText,
          write: async (path, text) => {
            const result = await bridge.invoke('project:writeFile', path, text)
            return result.ok ? { ok: true } : { ok: false, error: result.error }
          },
          // The project's file tree as the editor has it (read when the project opened), else asked for.
          listScenes: async () => {
            const files = projectStore.getState().files
            return sceneFiles(files.length ? files : await bridge.invoke('project:listFiles'))
          },
        })
      : null
  }
  connect(projectStore.getState().project?.path ?? null)
  const unsubscribeProject = projectStore.subscribe((state, previous) => {
    if (state.project?.path !== previous.project?.path) connect(state.project?.path ?? null)
  })
  const unsubscribeFiles = bridge.on('project:fileChanged', (event) => {
    if (!event.isDirectory) connection?.fileChanged(normalize(event.path), event.kind)
  })
  if (DEV_HOOKS) {
    const hooks = window as unknown as { __foliage?: Record<string, unknown>; __foliageSliders?: unknown }
    hooks.__foliageSliders = slidersStore
    void import('./actions').then((m) => ((hooks as Record<string, unknown>).__slidersDev = m))
    // window.__foliage is set up after the stores start (main.tsx).
    setTimeout(() => {
      if (hooks.__foliage) hooks.__foliage.sliders = slidersStore
    }, 0)
  }
  return () => {
    unsubscribeProject()
    unsubscribeFiles()
    connection?.disconnect()
    connection = null
  }
}
