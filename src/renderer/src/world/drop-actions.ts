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
 *                        image (keeping its size), Alt over a Shape (3D) makes it the
 *                        Shape's material. How images land (sprite sheets, pixel scale,
 *                        collision): world/placed-art.ts
 *
 * `dropIntent` is pure (the drop hint names what will happen); the actions
 * commit one undo step each.
 */
import { isMaterialPath, isTextureImagePath } from '@shared/material'
import { isObjectPath } from '@shared/objects/format'
import { isModelPath, type Entity, type Vec3 } from '@shared/scene'
import { findEntity, updateEntity } from '@shared/scene-ops'
import { isConvertibleModelPath } from '@shared/model-convert'
import { isSoundDropPath } from '@/sound/viewport'
import { sceneStore } from '@/store/scene'
import { isSpriteAssetPath, spriteNameFromPath } from '@/viewport/engine/drop'
import { keptSpriteScale, scenePixelsPerUnit } from './placed-art'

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
  /** In words, for the hint shown while dragging ("Alt: paint Crate with grass", "Alt: Platform shows stone instead"). */
  hint: string
}

/** What a dropped file is called in hints: "gem.sprite.json" -> "gem", "models/House.glb" -> "House". */
export function friendlyName(path: string): string {
  const file = path.replace(/\\/g, '/').split('/').pop() ?? path
  const base = file.replace(/\.(sprite|rig|material|object|sound|terrain|map|effect|filter|ui)\.json$/i, '').replace(/\.[^.]+$/, '').trim()
  return base || file
}

/**
 * What a drop of `path` does. `target`: the object under the pointer (null: nothing, the ground);
 * `alt` / `shift`: the keys held; `flat`: a 2D scene. The hint names the file and the object in plain
 * words; while Alt is held it says what Alt does, and without Alt it mentions what Alt would do.
 */
export function dropIntent(path: string, options: { target: Entity | null; alt: boolean; shift: boolean; flat: boolean }): DropIntent {
  const { target, alt, shift, flat } = options
  const file = friendlyName(path)
  const name = target?.name ?? ''
  if (isObjectPath(path)) return { action: 'place-object', hint: `Place ${spriteNameFromPath(path).replace(/\.object$/i, '')} here` }
  if (shift && !flat && isTextureImagePath(path)) return { action: 'decal', hint: `Shift: put ${file} on the surface as a decal` }
  if (isModelPath(path) || isConvertibleModelPath(path)) {
    const replaceable = !!target?.components.model && isModelPath(path)
    if (alt && replaceable && target) return { action: 'replace-model', targetId: target.id, hint: `Alt: ${name} shows ${file} instead` }
    if (alt) return { action: 'place-model', hint: `Place ${file} here  ·  Alt over a model: show ${file} there instead` }
    return { action: 'place-model', hint: replaceable ? `Place ${file} here  ·  Alt: ${name} shows it instead` : `Place ${file} here` }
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
    if (alt && target?.components.sprite) return { action: 'replace-image', targetId: target.id, hint: `Alt: ${name} shows ${file} instead` }
    if (alt && !flat && target?.components.mesh) return { action: 'material', targetId: target.id, hint: `Alt: paint ${name} with ${file}` }
    if (alt) return { action: 'place-sprite', hint: `Place ${file} here  ·  Alt over ${flat ? 'a sprite' : 'a sprite or Shape'}: use ${file} there instead` }
    const more = target?.components.sprite ? `  ·  Alt: ${name} shows it instead` : !flat && target?.components.mesh ? `  ·  Alt: paint ${name} with it` : ''
    return { action: 'place-sprite', hint: `Place ${file} here${more}` }
  }
  return { action: 'none', hint: '' }
}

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
  // Loaded when used: it reads project files (and keeps this module's rules importable anywhere).
  const { measureSprite, spriteForPlacing } = await import('./placed-art-io')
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
