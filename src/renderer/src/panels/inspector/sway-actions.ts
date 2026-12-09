/**
 * Turning sway on and off for sprites: the inspector's "Sway in the wind"
 * and the Edit command of the same name (Find, Mod+K) for many selected
 * objects at once. Turning it on guesses how the art is held from its name
 * (banners, vines and lanterns hang; the rest are plants).
 */
import type { Entity, SpriteComponent } from '@shared/scene'
import { updateEntity, type EntityPatch } from '@shared/scene-ops'
import { nextSway, type SwayAnchor } from '@shared/sway'
import { sceneStore } from '@/store/scene'

/** Art that hangs: banners, flags, vines, lanterns, chains. */
const HANGING = /banner|flag|pennant|vine|lantern|chain|rope|curtain|bell|sign/i

/** The anchor a sprite starts with when its sway is turned on. */
export function guessSwayAnchor(image: string): SwayAnchor {
  return HANGING.test(image.split('/').pop() ?? '') ? 'top' : 'bottom'
}

/** The patch turning one object's sway on or off (null: nothing to change, or not a sprite). */
export function swayPatch(entity: Entity, on: boolean): EntityPatch | null {
  const sprite = entity.components.sprite as SpriteComponent | undefined
  if (!sprite || !!sprite.sway === on) return null
  const copy: Record<string, unknown> = { ...sprite }
  if (on) copy.sway = nextSway(undefined, { anchor: guessSwayAnchor(sprite.image) })
  else delete copy.sway
  return { components: { sprite: copy as SpriteComponent } }
}

/** Turns sway on for the sprites among `ids` (off when all of them sway already). One undo step. */
export function toggleSway(ids: readonly string[]): void {
  const state = sceneStore.getState()
  const doc = state.doc
  if (!doc) return
  const sprites = ids.map((id) => doc.entities.find((e) => e.id === id)).filter((e): e is Entity => !!e?.components.sprite)
  if (!sprites.length) return
  const on = !sprites.every((e) => !!(e.components.sprite as SpriteComponent).sway)
  state.commit(on ? 'Sway in the wind' : 'Stop swaying', (d) => {
    let next = d
    for (const e of sprites) {
      const patch = swayPatch(e, on)
      if (patch) next = updateEntity(next, e.id, patch)
    }
    return next
  })
}
