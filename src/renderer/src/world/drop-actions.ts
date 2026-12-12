import type { Entity, Vec3 } from '@shared/scene'
import { findEntity, updateEntity } from '@shared/scene-ops'
import { sceneStore } from '@/store/scene'
import { friendlyName } from './drop-intent'
import { keptSpriteScale, scenePixelsPerUnit } from './placed-art'
import { measureSprite, spriteForPlacing } from './placed-art-io'

/** A material file, or an image used as one, becomes a Shape's material ("Use stone on Crate"). */
export function paintWithMaterial(target: Entity, path: string): void {
  const store = sceneStore.getState()
  const mesh = target.components.mesh
  if (!mesh) return
  store.commit(`Use ${friendlyName(path)} on ${target.name}`, (doc) => updateEntity(doc, target.id, { components: { mesh: { ...mesh, material: path } } }))
  store.select(target.id, 'replace')
}

/**
 * A sprite shows another image (its frame and animation start over), as one undo step. The image is
 * placed as `placeAssets` would (its sprite sheet, or a pixel sheet at the scene's pixel scale), and the
 * object keeps its size: pixel art at the scene's scale keeps that scale (crisp, like the rest of the
 * level); otherwise it keeps its size along its longer side (a wide platform its width, a tall one its
 * height). Returns at once; the step is made when the files are read (a few milliseconds).
 */
export function replaceImageOf(target: Entity, path: string): void {
  void replaceImage(target.id, path).catch(() => commitImage(target.id, path, null))
}

async function replaceImage(id: string, path: string): Promise<void> {
  const image = await spriteForPlacing(path, sceneStore.getState().doc)
  const now = sceneStore.getState().doc
  const entity = now ? findEntity(now, id) : undefined
  const before = entity?.components.sprite?.image ?? ''
  if (!entity || !now) return
  const [was, will] = await Promise.all([measureSprite(before), measureSprite(image)])
  commitImage(id, image, keptSpriteScale(was, will, entity.transform.scale as Vec3, scenePixelsPerUnit(now)))
}

function commitImage(id: string, image: string, scale: Vec3 | null): void {
  const store = sceneStore.getState()
  const entity = store.doc ? findEntity(store.doc, id) : undefined
  const sprite = entity?.components.sprite
  if (!entity || !sprite) return
  store.commit(`Replace image of ${entity.name}`, (doc) =>
    updateEntity(doc, id, {
      components: { sprite: { ...sprite, image, frame: 0, animation: '' } },
      ...(scale ? { transform: { ...entity.transform, scale } } : {}),
    }),
  )
  store.select(id, 'replace')
}

/** A model shows another file (its animation starts over). */
export function replaceModelOf(target: Entity, path: string): void {
  const store = sceneStore.getState()
  const model = target.components.model
  if (!model) return
  store.commit(`Replace model of ${target.name}`, (doc) => updateEntity(doc, target.id, { components: { model: { ...model, file: path, animation: '' } } }))
  store.select(target.id, 'replace')
}
