/**
 * Sounds in the viewport: how far a sound is heard (its ring: RingHandle.tsx)
 * and where a sound dropped from Assets goes.
 */
import { isAudioPath, isBuiltinSound, isSoundPath, SoundComponentSchema } from '@shared/sound/format'
import { builtinSound } from '@shared/sound/library'
import { sceneStore } from '@/store/scene'

/** Files that become sounds when dropped in the world: audio files and sound recipes. */
export function isSoundDropPath(path: string): boolean {
  return isAudioPath(path) || isSoundPath(path)
}

/** The object a dropped sound attaches to (null: the ground, a new sound object): anything but a terrain. */
export function soundDropTarget(id: string | null): string | null {
  if (!id) return null
  const entity = sceneStore.getState().doc?.entities.find((e) => e.id === id)
  if (!entity || entity.components.terrain) return null
  return entity.id
}

/** How far a sound component is heard (its own radius, else its sound's). */
export function soundRadius(component: unknown): number {
  const parsed = SoundComponentSchema.safeParse(component ?? {})
  if (!parsed.success) return 25
  const c = parsed.data
  if (c.radius !== undefined) return c.radius
  return isBuiltinSound(c.sound) ? (builtinSound(c.sound.slice(8))?.radius ?? 25) : 25
}
