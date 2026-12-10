/** What map generators give the 2D kit things they place: plants sway, solid props block 2D light. */
import { describe, expect, it } from 'vitest'
import { KIT2D_ITEMS, kit2dItem } from './catalog'
import { kitLightsIn2dUnits, placedKitLight, placedKitOccluder, placedKitSway } from './placed'
import type { Entity, SceneDoc } from '../scene'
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

  it('torches and braziers light a whole room seen from above; other lights stay as made', () => {
    for (const id of ['torch', 'brazier']) {
      expect(placedKitLight(item(id), 'top')!.range, id).toBeGreaterThan(1)
      expect(placedKitLight(item(id), 'side'), id).toBeNull()
    }
    for (const id of ['candle', 'lamp-post', 'campfire', 'pillar']) expect(placedKitLight(item(id), 'top'), id).toBeNull()
  })

  it('a kit light added to a scene in 2D light units is as bright as one that was there when it moved to them', () => {
    const torch = [{ id: 'l', components: { light: { kind: 'point', intensity: 2.2, range: 5.5 } } }] as unknown as Entity[]
    const scene = (light2d?: object) => ({ environment: { light2d } }) as unknown as SceneDoc
    const intensity = (file: string, doc: SceneDoc) => kitLightsIn2dUnits(torch, file, doc)[0]!.components.light!.intensity
    expect(intensity('assets/objects/kit2d/rich-top/torch.object.json', scene({}))).toBeCloseTo(2.2 / Math.PI, 3)
    expect(intensity('assets/objects/kit2d/rich-top/torch.object.json', scene())).toBe(2.2)
    // The person's own objects hold what they were saved with.
    expect(intensity('assets/objects/my-torch.object.json', scene({}))).toBe(2.2)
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
