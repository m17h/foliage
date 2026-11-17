/**
 * The collision a built-in 2D character gets when it has none yet: a 2D kit
 * sprite uses the size its kit item declares for that view (the kit's
 * humanoids: a 0.5 x 1.5 m capsule from the side, drawn about as tall), any
 * other built-in sprite the placeholder sprout's capsule. A collider already
 * on the object (set by hand or by an earlier set-up) is never replaced; that
 * choice is the caller's.
 */
import { kitFacts, parseKitSprite } from '../kit2d/catalog'
import { PLACEHOLDER_COLLIDER } from './placeholder'

export interface BuiltinCharacterCollider {
  shape: 'box' | 'sphere' | 'capsule'
  size: [number, number, number]
  offset: [number, number, number]
  /** Where the size came from: the kit item's own collision, or the placeholder's. */
  from: 'kit' | 'placeholder'
}

export function builtinCharacterCollider(image: string): BuiltinCharacterCollider {
  const kit = parseKitSprite(image)
  const c = kit ? kitFacts(kit).collider : null
  if (c) {
    const [w, h] = c.size
    return { shape: c.shape === 'circle' ? 'sphere' : c.shape, size: [w, h, w], offset: [c.offset[0], c.offset[1], 0], from: 'kit' }
  }
  return { shape: PLACEHOLDER_COLLIDER.shape, size: [...PLACEHOLDER_COLLIDER.size], offset: [...PLACEHOLDER_COLLIDER.offset], from: 'placeholder' }
}
