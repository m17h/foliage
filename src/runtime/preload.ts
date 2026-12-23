/**
 * `game.preload(names)`: what game code makes by itself (an effect named in code, an enemy spawned from a
 * file) made ready before it is first seen. What a scene names in its objects and parameters is
 * made ready without asking (warm.ts).
 */
import { isObjectPath, normalizeObjectPath } from '@shared/objects/format'
import type { Entity as SceneEntity } from '@shared/scene'
import { namesEffect } from './warm'

export interface PreloadPlan {
  /** Objects that only stand for their files (sprites, models), and the parts of object files. */
  entities: SceneEntity[]
  effects: string[]
  sounds: string[]
}

const MODEL = /\.(?:glb|gltf|fbx|obj)$/i
const PICTURE = /\.(?:png|jpe?g|webp|gif|avif|sprite\.json|pixel\.json|rig\.json)$/i

/** Sorts names by what they are. `parts`: the objects of an object file (throws, with words, when there is none). */
export function preloadPlan(names: readonly unknown[], parts: (path: string) => SceneEntity[]): PreloadPlan {
  const plan: PreloadPlan = { entities: [], effects: [], sounds: [] }
  const stand = (id: number, components: object) => plan.entities.push({ id: `preload-${id}`, name: 'Preload', parent: null, enabled: true, components } as unknown as SceneEntity)
  for (const [i, name] of names.entries()) {
    if (typeof name !== 'string' || !name) throw new TypeError(`game.preload(names): names are files or built-in effects and sounds, like "effects/zap.effect.json" (got ${JSON.stringify(name)}).`)
    if (isObjectPath(name) || /^2D kit\//.test(name) || (name.includes('/') && !/\.[a-z0-9]+$/i.test(name))) plan.entities.push(...parts(normalizeObjectPath(name)))
    else if (namesEffect(name)) plan.effects.push(name)
    else if (MODEL.test(name)) stand(i, { model: { file: name } })
    else if (PICTURE.test(name)) stand(i, { sprite: { image: name } })
    else plan.sounds.push(name)
  }
  return plan
}
