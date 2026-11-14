/** Following a card's links to what was built: scenes open, objects get selected, files are shown. */
import { toast } from '@/components/ui'
import { findEntity } from '@shared/scene-ops'
import type { BoardLink } from '@shared/board'
import type { FileNode } from '@shared/project'
import { bridge } from '@/lib/bridge'
import { shellStore } from '@/shell/shell-store'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { ENGINE_BEHAVIORS } from '@shared/animator/rpc'

function findFile(nodes: readonly FileNode[], match: (path: string) => boolean): string | null {
  for (const node of nodes) {
    if (node.kind === 'directory') {
      const found = findFile(node.children ?? [], match)
      if (found) return found
    } else if (match(node.path)) return node.path
  }
  return null
}

async function reveal(path: string) {
  try {
    await bridge.invoke('project:reveal', path)
  } catch {
    toast.error('Could not show the file')
  }
}

export async function openLink(link: BoardLink): Promise<void> {
  const project = projectStore.getState()
  switch (link.kind) {
    case 'scene': {
      const ok = await project.openScene(link.target)
      if (ok) shellStore.getState().setScreen('world')
      else toast.error('That scene could not be opened', { description: link.target })
      return
    }
    case 'entity': {
      const want = link.scene ?? null
      if (want && sceneStore.getState().path !== want) {
        const ok = await project.openScene(want)
        if (!ok) {
          toast.error('That scene could not be opened', { description: want })
          return
        }
      }
      const scene = sceneStore.getState()
      if (!scene.doc || !findEntity(scene.doc, link.target)) {
        toast.warning(`There is no object “${link.target}” in the open scene`, {
          description: 'It may have been renamed or removed. Ask the AI to update the card’s links.',
        })
        return
      }
      shellStore.getState().setScreen('world')
      scene.select([link.target])
      requestAnimationFrame(() => getViewportHandle()?.focusSelection())
      return
    }
    case 'behavior': {
      const name = link.target.toLowerCase()
      const path = findFile(project.files, (p) => {
        const base = p.split('/').pop()?.toLowerCase() ?? ''
        return base === `${name}.ts` || base === `${name}.js`
      })
      if (path) await reveal(path)
      else if ((ENGINE_BEHAVIORS as readonly string[]).includes(link.target)) {
        // An engine behavior has no file in the project: show the objects that use it.
        const scene = sceneStore.getState()
        const ids = scene.doc?.entities.filter((e) => (e.components.behaviors as Record<string, unknown> | undefined)?.[link.target]).map((e) => e.id) ?? []
        if (ids.length) {
          shellStore.getState().setScreen('world')
          scene.select(ids)
          requestAnimationFrame(() => getViewportHandle()?.focusSelection())
        } else toast.info(`“${link.target}” comes with the engine`, { description: 'No object in the open scene uses it.' })
      } else toast.warning(`No file for the behavior “${link.target}” was found`)
      return
    }
    case 'file':
      await reveal(link.target)
  }
}
