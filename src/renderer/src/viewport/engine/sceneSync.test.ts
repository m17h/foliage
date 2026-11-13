import { describe, expect, it } from 'vitest'
import { Box3 } from 'three'
import { createEmptyScene, SpriteComponentSchema, type Entity, type SceneDoc } from '@shared/scene'
import { SceneSync } from './sceneSync'

/** Sheets and images served from memory; images are only sizes (no DOM in tests). */
const files: Record<string, string | { width: number; height: number }> = {
  'art/tree.sprite.json': JSON.stringify({ image: 'tree.png', pixelsPerUnit: 16, filter: 'pixel', pivot: [0.5, 0] }),
  'art/tree.png': { width: 32, height: 48 },
  'art/hero.sprite.json': JSON.stringify({
    image: 'hero.png',
    pixelsPerUnit: 16,
    filter: 'pixel',
    pivot: [0, 0],
    frames: { type: 'grid', frameWidth: 16, frameHeight: 16 },
  }),
  'art/hero.png': { width: 64, height: 16 },
  'art/big.png': { width: 200, height: 100 },
}

function syncWith(entities: Entity[]): Promise<SceneSync> {
  const sync = new SceneSync({
    url: (path) => path,
    io: {
      async fetchText(url) {
        const file = files[url.split('?')[0]!]
        if (typeof file !== 'string') throw new Error('file not found')
        return file
      },
      async loadImage(url) {
        const file = files[url.split('?')[0]!]
        if (!file || typeof file === 'string') throw new Error('file not found')
        return file
      },
    },
  })
  const doc: SceneDoc = { ...createEmptyScene('Test', '2d'), entities }
  sync.sync(doc)
  return sync.spriteAssets.whenSettled(entities.map((e) => e.components.sprite?.image ?? '').filter(Boolean)).then(() => {
    sync.root.updateMatrixWorld(true)
    return sync
  })
}

const sprite = (id: string, image: string, position: [number, number, number], extra: Partial<Entity['components']['sprite']> = {}, scale: [number, number, number] = [1, 1, 1]): Entity => ({
  id,
  name: id,
  parent: null,
  enabled: true,
  transform: { position, rotation: [0, 0, 0], scale },
  components: { sprite: SpriteComponentSchema.parse({ image, ...extra }) },
})

function bounds(sync: SceneSync, id: string): number[] {
  const box = new Box3()
  sync.expandByEntity(id, box)
  return [box.min.x, box.min.y, box.max.x, box.max.y].map((v) => Math.round(v * 1e6) / 1e6)
}

describe('sprite bounds in the viewport', () => {
  it('size = frame pixels / pixels per unit, placed by the pivot', async () => {
    const sync = await syncWith([sprite('tree', 'art/tree.sprite.json', [-3, 0, 0])])
    // 32 x 48 px at 16 px/unit = 2 x 3, bottom-center pivot on (-3, 0).
    expect(bounds(sync, 'tree')).toEqual([-4, 0, -2, 3])
  })

  it('a flip mirrors the sprite around its pivot', async () => {
    const sync = await syncWith([sprite('hero', 'art/hero.sprite.json', [1, 1, 0], { flipX: true, frame: 2 })])
    // One 16 x 16 frame = 1 x 1, bottom-left pivot: flipped, it extends to the left.
    expect(bounds(sync, 'hero')).toEqual([0, 1, 1, 2])
  })

  it('entity scale multiplies the size; plain images use 100 px per unit and a centered pivot', async () => {
    const sync = await syncWith([sprite('big', 'art/big.png', [0, 0, 0], {}, [2, 3, 1])])
    expect(bounds(sync, 'big')).toEqual([-2, -1.5, 2, 1.5])
  })

  it('reports the pixels per unit the sprites use', async () => {
    const sync = await syncWith([sprite('tree', 'art/tree.sprite.json', [0, 0, 0]), sprite('big', 'art/big.png', [0, 0, 0])])
    expect([...sync.spritePixelsPerUnit()].sort((a, b) => a - b)).toEqual([16, 100])
  })

  it('a missing image shows a pickable placeholder instead of nothing', async () => {
    const sync = await syncWith([sprite('gone', 'art/missing.png', [5, 5, 0])])
    expect(sync.views.get('gone')!.sprite!.state).toBe('error')
    expect(bounds(sync, 'gone')).toEqual([4.5, 4.5, 5.5, 5.5])
  })
})
