/** What map generators give the 2D kit things they place: plants sway, solid props block 2D light. */
import { describe, expect, it } from 'vitest'
import { KIT2D_ITEMS, kit2dItem } from './catalog'
import { placedKitOccluder, placedKitSway } from './placed'
import { SpriteSwaySchema } from '../sway'
import { SpriteOccluderSchema } from '../layers2d/shadows'

const item = (id: string) => kit2dItem(id)!

describe('kit things placed by map generators', () => {
  it('makes every plant sway from its base, hanging things from their top', () => {
    for (const id of ['tall-grass', 'tall-grass-dry', 'flowers-red', 'flowers-blue', 'reeds', 'bush', 'bush-3', 'berry-bush', 'oak', 'pine-2', 'birch', 'palm', 'crop-wheat']) {
      expect(placedKitSway(item(id))?.anchor, id).toBe('bottom')
    }
    expect(placedKitSway(item('vines'))?.anchor).toBe('top')
    expect(placedKitSway(item('banner'))?.anchor).toBe('top')
    // Soft grass moves more than a bush, a bush more than a tree.
    expect(placedKitSway(item('tall-grass'))!.amount).toBeGreaterThan(placedKitSway(item('bush'))!.amount)
    expect(placedKitSway(item('bush'))!.amount).toBeGreaterThan(placedKitSway(item('oak'))!.amount)
  })

  it('leaves still things still', () => {
    for (const id of ['boulder', 'rock', 'log', 'stump', 'mushrooms', 'pebbles', 'crate', 'pillar', 'cottage', 'coin', 'crop-pumpkins', 'dead-tree', 'rug']) expect(placedKitSway(item(id)), id).toBeNull()
  })

  it('gives solid props a box at their base that blocks light (their art from the side)', () => {
    for (const id of ['pillar', 'pillar-broken', 'crate', 'crates', 'barrel', 'barrels', 'boulder', 'bookshelf', 'cottage', 'tower', 'well']) {
      expect(placedKitOccluder(item(id), 'top')?.shape, id).toBe('box')
    }
    expect(placedKitOccluder(item('pillar'), 'side')?.shape).toBe('art')
    for (const id of ['tall-grass', 'flowers-red', 'rug', 'torch', 'brazier', 'coin', 'pebbles', 'bones', 'bush']) expect(placedKitOccluder(item(id), 'top'), id).toBeNull()
  })

  it('writes values the sprite component accepts, for every kit item', () => {
    for (const def of KIT2D_ITEMS) {
      const sway = placedKitSway(def)
      if (sway) expect(SpriteSwaySchema.parse(sway), def.id).toEqual(sway)
      for (const view of ['top', 'side'] as const) {
        const occluder = placedKitOccluder(def, view)
        if (occluder) expect(SpriteOccluderSchema.parse(occluder), def.id).toEqual(occluder)
      }
    }
  })
})
