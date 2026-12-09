/**
 * Add › Water area: a rectangle of 2D water where the view is looking, seen
 * from the side in a platformer and from above where nothing falls (gravity
 * off), selected so it can be sized at once.
 */
import { addEntity, createEntity } from '@shared/scene-ops'
import type { SceneDoc, Vec3 } from '@shared/scene'
import { newWaterArea, type WaterView } from '@shared/water/format'
import { sceneStore } from '@/store/scene'
import { worldViewport } from '@/world/viewport-tools'

/** Side view unless the scene is seen from above (nothing falls). */
export function waterViewFor(doc: Pick<SceneDoc, 'gravity'>): WaterView {
  const [gx, gy, gz] = doc.gravity
  return Math.abs(gx) + Math.abs(gy) + Math.abs(gz) < 1e-6 ? 'top' : 'side'
}

export function addWaterArea(options: { at?: { x: number; y: number } } = {}): string | null {
  const store = sceneStore.getState()
  if (!store.doc) return null
  const place = worldViewport()?.placePoint(options.at) ?? { position: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3 }
  const area = newWaterArea(waterViewFor(store.doc))
  // Side view: the surface goes where the view is looking (the area hangs below it).
  const y = area.view === 'side' ? place.position[1] - area.size[1] / 2 : place.position[1]
  const entity = createEntity('empty', { name: 'Water', transform: { position: [place.position[0], y, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { water: area } })
  store.commit('Add water', (doc) => addEntity(doc, entity))
  sceneStore.getState().select(entity.id, 'replace')
  return entity.id
}
