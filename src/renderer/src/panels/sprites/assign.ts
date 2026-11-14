/** Putting an image or sprite sheet on entities, as one undo step. */
import { SpriteComponentSchema } from '@shared/scene'
import { isSpriteSheetPath } from '@shared/sprite'
import { commitEntities, describeEntities } from '../inspector/edit'
import { readSheet } from './sprite-assets'
import { isRigPath } from '@shared/rig/format'
import { rigAnimationNames } from '@/lib/rig-source'
import { basename } from './sheet-model'

/**
 * Sets the sprite image of entities (adding a Sprite when `addMissing`).
 * The frame goes back to the first one; the animation is kept only when the
 * new sheet has one with the same name.
 */
export async function assignSpriteImage(ids: readonly string[], path: string, options: { addMissing?: boolean } = {}): Promise<void> {
  let animations: string[] = []
  if (path && isSpriteSheetPath(path)) {
    const read = await readSheet(path)
    if (read.ok) animations = Object.keys(read.sheet.animations)
  } else if (path && isRigPath(path)) animations = await rigAnimationNames(path)
  commitEntities(
    () => (path ? `Use ${basename(path)} on ${describeEntities(ids)}` : `Clear ${describeEntities(ids)} image`),
    ids,
    (entity) => {
      const current = entity.components.sprite ?? (options.addMissing ? SpriteComponentSchema.parse({}) : undefined)
      if (!current || current.image === path) return null
      const animation = current.animation && animations.includes(current.animation) ? current.animation : ''
      return { components: { sprite: { ...current, image: path, frame: 0, animation } } }
    },
  )
}
