/**
 * What 2D kit things get when a map generator places them (tilemap_create's
 * dressing, Add › Tilemap, the populate op): plants sway with the wind and
 * bend when walked through like the map's plant tiles do (shared/sway.ts),
 * hanging things swing from their top, and solid props (pillars, crates,
 * barrels, rocks, buildings) block 2D light with a box at their base
 * (shared/layers2d/shadows.ts). Only new placements get these; objects
 * already in a scene keep what they have, and the reusable objects
 * themselves stay as they are (a thing added by hand starts still).
 *
 * Decided from the item's tags, so every kit item of a kind is covered.
 */
import type { SpriteSway } from '../sway'
import type { SpriteOccluder } from '../layers2d/shadows'
import type { KitItemDef } from './item'
import type { KitView } from './looks'

const has = (def: KitItemDef, ...tags: string[]) => tags.some((t) => def.tags.includes(t))

/** How a placed kit item sways, or null when it stands still (rocks, buildings, flat things, pickups). */
export function placedKitSway(def: KitItemDef): SpriteSway | null {
  if (def.flat || def.category === 'items' || def.category === 'characters') return null
  const sway = (amount: number, anchor: SpriteSway['anchor'], stiffness: number, touch: number): SpriteSway => ({ amount, anchor, touch, stiffness, speed: 1 })
  // Hanging things swing from their top.
  if (has(def, 'hanging', 'vines')) return sway(0.8, 'top', 0.3, 0.6)
  if (has(def, 'banner')) return sway(0.5, 'top', 0.4, 0.3)
  if (has(def, 'background', 'dead', 'mushroom', 'log', 'stump')) return null
  // Soft, tall plants move most; bushes a little; trees at the crown only.
  if (has(def, 'grass')) return sway(0.75, 'bottom', 0.3, 0.85)
  if (has(def, 'reeds')) return sway(0.65, 'bottom', 0.35, 0.8)
  if (has(def, 'flowers')) return sway(0.6, 'bottom', 0.45, 0.75)
  if (has(def, 'wheat', 'grain')) return sway(0.6, 'bottom', 0.35, 0.8)
  if (has(def, 'crop')) return has(def, 'vegetable') && !def.id.includes('carrot') ? null : sway(0.4, 'bottom', 0.55, 0.6)
  if (has(def, 'bush')) return sway(0.35, 'bottom', 0.6, 0.55)
  if (has(def, 'tree')) return sway(0.2, 'bottom', 0.25, 0.1)
  return null
}

/** Tags of props that stand solid and block 2D light at their base. */
const BLOCKERS = ['pillar', 'column', 'statue', 'crate', 'barrel', 'boulder', 'shelf', 'cauldron', 'house', 'building', 'tower', 'well', 'woodpile', 'haystack']

/** How a placed kit item blocks 2D light (when the scene's shadows are on), or null when light passes it. */
export function placedKitOccluder(def: KitItemDef, view: KitView): SpriteOccluder | null {
  if (def.flat || def.glow || def.category === 'items' || def.category === 'characters') return null
  const blocks = has(def, ...BLOCKERS) || (has(def, 'rock') && has(def, 'big', 'moss'))
  if (!blocks) return null
  // Side view: the drawn shape is what stands in the light's way. Top-down: a box where it stands.
  if (view === 'side') return { shape: 'art', size: [0.6, 0.3] }
  if (has(def, 'pillar', 'column', 'statue')) return { shape: 'box', size: [0.7, 0.18] }
  if (has(def, 'house', 'building', 'tower')) return { shape: 'box', size: [0.85, 0.3] }
  return { shape: 'box', size: [0.85, 0.35] }
}
