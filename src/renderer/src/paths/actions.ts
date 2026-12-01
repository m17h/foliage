/** Add › Path: a new Path object where the view is looking, selected so its points can be dragged at once. */
import { defaultPath } from '@shared/path/format'
import { addEntity, createEntity } from '@shared/scene-ops'
import type { Vec3 } from '@shared/scene'
import { sceneStore } from '@/store/scene'
import { worldViewport } from '@/world/viewport-tools'
import { pathPointStore } from './store'

export function addPath(options: { at?: { x: number; y: number } } = {}): string | null {
  const store = sceneStore.getState()
  if (!store.doc) return null
  const mode = store.doc.mode === '2d' ? '2d' : '3d'
  const place = worldViewport()?.placePoint(options.at) ?? { position: [0, 0, 0] as Vec3, normal: [0, 1, 0] as Vec3 }
  // In 3D the route sits a little above the surface so it is not hidden in it.
  const position: Vec3 = mode === '3d' ? [place.position[0], place.position[1] + 0.05, place.position[2]] : [place.position[0], place.position[1], 0]
  const entity = createEntity('empty', { name: 'Path', transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { path: defaultPath(mode, mode === '2d' ? 6 : 8) } })
  store.commit('Add path', (doc) => addEntity(doc, entity))
  sceneStore.getState().select(entity.id, 'replace')
  pathPointStore.getState().pick(null)
  return entity.id
}
