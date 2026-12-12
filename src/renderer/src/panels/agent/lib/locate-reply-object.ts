import { Matrix4, Vector3 } from 'three'
import type { Transform } from '@shared/scene'
import { shellStore } from '@/shell/shell-store'
import { playStore } from '@/store/play'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { localMatrix } from '@/world/transforms'

/** Focus the real object or mark its old position without inserting a ghost into the scene. */
export function locateReplyObject(path: string, id: string, former?: Transform[]): void {
  const project = projectStore.getState().project
  const valid = () => project && projectStore.getState().project === project &&
    sceneStore.getState().path === path && playStore.getState().status === 'stopped'
  if (!valid()) return
  shellStore.getState().setScreen('world')
  requestAnimationFrame(() => {
    if (!valid() || shellStore.getState().screen !== 'world') return
    const view = getViewportHandle()
    const scene = sceneStore.getState()
    if (!view || !scene.doc) return
    if (former?.length) {
      const world = new Matrix4()
      for (const transform of former) world.multiply(localMatrix(transform))
      const at = new Vector3().setFromMatrixPosition(world).toArray()
      if (at.every(Number.isFinite)) view.showSpot?.(at)
    } else if (scene.doc.entities.some((object) => object.id === id)) {
      scene.select(id)
      view.focusSelection()
    }
  })
}
