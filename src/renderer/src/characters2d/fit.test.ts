import { describe, expect, it } from 'vitest'
import { placeholderSheet, PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'
import { sheetFrames } from '@shared/sprite'
import { colliderForFrame } from './fit'

describe('fitting Collision to new art', () => {
  it('puts a capsule around the drawn pixels of the standing frame, from the feet up', () => {
    const { image, sheet } = placeholderSheet()
    const frames = sheetFrames(sheet, image.width, image.height)
    const idle = sheet.animations.idle!.frames[0] as number
    const fit = colliderForFrame((x, y) => image.data[(y * image.width + x) * 4 + 3]!, frames[idle]!, sheet.pixelsPerUnit)!
    // The built-in character's hand-made capsule is close to what fitting finds.
    expect(fit.size[0]).toBeCloseTo(PLACEHOLDER_COLLIDER.size[0], 0)
    expect(Math.abs(fit.size[1] - 1.1)).toBeLessThan(0.25) // leaf included
    expect(fit.offset[1]).toBeCloseTo(fit.size[1] / 2, 1) // bottom at the feet (pivot at the bottom)
  })

  it('finds nothing in an empty frame', () => {
    expect(colliderForFrame(() => 0, { x: 0, y: 0, width: 8, height: 8, pivot: [0.5, 0] }, 16)).toBeNull()
  })
})
