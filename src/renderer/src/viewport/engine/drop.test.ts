import { describe, expect, it } from 'vitest'
import { flatDropPosition, isSpriteAssetPath, spriteNameFromPath, surfaceDropPosition } from './drop'

describe('dropping assets', () => {
  it('accepts images and sprite sheets only', () => {
    expect(isSpriteAssetPath('art/hero.png')).toBe(true)
    expect(isSpriteAssetPath('art/Hero.JPEG')).toBe(true)
    expect(isSpriteAssetPath('art/hero.sprite.json')).toBe(true)
    expect(isSpriteAssetPath('scenes/main.scene.json')).toBe(false)
    expect(isSpriteAssetPath('behaviors/jump.ts')).toBe(false)
  })

  it('names the entity after the file', () => {
    expect(spriteNameFromPath('art/Hero Idle.sprite.json')).toBe('Hero Idle')
    expect(spriteNameFromPath('tiles\\grass_01.png')).toBe('grass_01')
    expect(spriteNameFromPath('.png')).toBe('Sprite')
  })

  it('flat view: lands under the cursor at z = 0, edges on the grid when snapping', () => {
    // 2 x 3 sprite with a bottom-center pivot (quad center 1.5 above the origin).
    const layout = { width: 2, height: 3, centerX: 0, centerY: 1.5 }
    expect(flatDropPosition(1.3, 0.2, layout, 0)).toEqual([1.3, 0.2, 0])
    const [x, y, z] = flatDropPosition(1.3, 0.2, layout, 1)
    expect(x - 1).toBeCloseTo(0) // edges at 0 and 2
    expect(y).toBeCloseTo(0)
    expect(z).toBe(0)
    // Unknown size (still loading): its position snaps.
    expect(flatDropPosition(1.3, 0.2, null, 0.5)).toEqual([1.5, 0, 0])
  })

  it('3D view: the bottom of the sprite rests on the point', () => {
    expect(surfaceDropPosition({ x: 1, y: 2, z: 3 }, { width: 1, height: 1, centerX: 0, centerY: 0 })).toEqual([1, 2.5, 3])
    expect(surfaceDropPosition({ x: 1, y: 2, z: 3 }, { width: 1, height: 2, centerX: 0, centerY: 1 })).toEqual([1, 2, 3])
    expect(surfaceDropPosition({ x: 1, y: 2, z: 3 }, null)).toEqual([1, 2, 3])
  })
})
