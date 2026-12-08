/**
 * What dropping a file from the Assets panel onto something does, shared by
 * the editor viewport (ViewportEngine.onDrop) and the paused game
 * (play/edit): the same rules, the same undo steps and labels, so a texture
 * dropped on a crate does the same thing whether the game runs or not.
 *
 *   reusable object      placed there (standing on what is under it)
 *   image + Shift (3D)   a decal on the surface there
 *   model                placed there; Alt over a model replaces its file
 *   sound                onto an object: it plays from it; else a sound object there
 *   material (3D)        onto a Shape: its material
 *   image / sprite sheet placed there as a sprite; Alt over a sprite replaces its
 *                        image, Alt over a Shape (3D) makes it the Shape's material
 *
 * `dropIntent` is pure (the drop hint names what will happen); the actions
 * commit one undo step each.
 */
import { isMaterialPath, isTextureImagePath } from '@shared/material'
import { isObjectPath } from '@shared/objects/format'
import { isModelPath, type Entity } from '@shared/scene'
import { updateEntity } from '@shared/scene-ops'
import { isConvertibleModelPath } from '@shared/model-convert'
import { isSoundDropPath } from '@/sound/viewport'
import { sceneStore } from '@/store/scene'
import { isSpriteAssetPath, spriteNameFromPath } from '@/viewport/engine/drop'

export type DropAction =
  | 'place-object'
  | 'decal'
  | 'replace-model'
  | 'place-model'
  | 'attach-sound'
  | 'place-sound'
  | 'material'
  | 'replace-image'
  | 'place-sprite'
  | 'none'

export interface DropIntent {
  action: DropAction
  /** The object it changes (replace, material, sound). */
  targetId?: string
  /** In words, for the hint shown while dragging ("Alt: paint Crate with grass.png"). */
  hint: string
}

const fileName = (path: string) => path.replace(/\\/g, '/').split('/').pop() ?? path

/**
 * What a drop of `path` does. `target`: the object under the pointer (null: nothing, the ground);
 * `alt` / `shift`: the keys held; `flat`: a 2D scene.
 */
export function dropIntent(path: string, options: { target: Entity | null; alt: boolean; shift: boolean; flat: boolean }): DropIntent {
  const { target, alt, shift, flat } = options
  const file = fileName(path)
  const name = target?.name ?? ''
  if (isObjectPath(path)) return { action: 'place-object', hint: `Place ${spriteNameFromPath(path).replace(/\.object$/i, '')} here` }
  if (shift && !flat && isTextureImagePath(path)) return { action: 'decal', hint: `Shift: put ${file} on the surface as a decal` }
  if (isModelPath(path) || isConvertibleModelPath(path)) {
    if (alt && target?.components.model && isModelPath(path)) return { action: 'replace-model', targetId: target.id, hint: `Alt: use ${file} for ${name}` }
    return { action: 'place-model', hint: target?.components.model ? `Place ${file} here  ·  Alt: replace ${name}'s model` : `Place ${file} here` }
  }
  if (isSoundDropPath(path)) {
    if (target && !target.components.terrain) return { action: 'attach-sound', targetId: target.id, hint: `${name} plays ${file}` }
    return { action: 'place-sound', hint: `A sound object here plays ${file}` }
  }
  if (isMaterialPath(path)) {
    if (!flat && target?.components.mesh) return { action: 'material', targetId: target.id, hint: `Paint ${name} with ${file}` }
    return { action: 'none', hint: 'Drop a material on a Shape' }
  }
  if (isSpriteAssetPath(path)) {
    if (alt && target?.components.sprite) return { action: 'replace-image', targetId: target.id, hint: `Alt: use ${file} for ${name}` }
    if (alt && !flat && target?.components.mesh) return { action: 'material', targetId: target.id, hint: `Alt: paint ${name} with ${file}` }
    const more = target?.components.sprite ? `  ·  Alt: replace ${name}'s image` : !flat && target?.components.mesh ? `  ·  Alt: paint ${name}` : ''
    return { action: 'place-sprite', hint: `Place ${file} here${more}` }
  }
  return { action: 'none', hint: '' }
}

/** A material file, or an image used as one, becomes a Shape's material ("Use stone on Crate"). */
export function paintWithMaterial(target: Entity, path: string): void {
  const store = sceneStore.getState()
  const mesh = target.components.mesh
  if (!mesh) return
  store.commit(`Use ${spriteNameFromPath(path)} on ${target.name}`, (doc) => updateEntity(doc, target.id, { components: { mesh: { ...mesh, material: path } } }))
  store.select(target.id, 'replace')
}

/** A sprite shows another image (its frame and animation start over). */
export function replaceImageOf(target: Entity, path: string): void {
  const store = sceneStore.getState()
  const sprite = target.components.sprite
  if (!sprite) return
  store.commit(`Replace image of ${target.name}`, (doc) => updateEntity(doc, target.id, { components: { sprite: { ...sprite, image: path, frame: 0, animation: '' } } }))
  store.select(target.id, 'replace')
}

/** A model shows another file (its animation starts over). */
export function replaceModelOf(target: Entity, path: string): void {
  const store = sceneStore.getState()
  const model = target.components.model
  if (!model) return
  store.commit(`Replace model of ${target.name}`, (doc) => updateEntity(doc, target.id, { components: { model: { ...model, file: path, animation: '' } } }))
  store.select(target.id, 'replace')
}
