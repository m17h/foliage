/**
 * Art for the states of things (an open door, a lever that is on): the
 * 2D kit draws them as their own items ("door" and "door-open", "chest" and
 * "chest-open", "lever" and "lever-on"), so a kit sprite finds its variant
 * here. Other art says it with animations named "open" or "on".
 */
import { kit2dItem, kitSpriteValue, parseKitSprite } from '@shared/kit2d/catalog'

/** The kit sprite of the same look and view for `<id><suffix>` ("-open", "-on"), or null when there is none. */
export function variantArt(image: string, suffix: string): string | null {
  const ref = parseKitSprite(image)
  if (!ref) return null
  const id = `${ref.id}${suffix}`
  if (!kit2dItem(id)) return null
  return kitSpriteValue({ ...ref, id })
}
