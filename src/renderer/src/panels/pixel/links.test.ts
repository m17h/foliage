import { describe, expect, it } from 'vitest'
import { createPixelDoc } from '@shared/pixel/format'
import { changedPixels } from './ai-activity'
import { pixelDocForSprite } from './sprite-link'

describe('AI change highlight', () => {
  it('lists exactly the pixels that changed inside the dirty rectangle', () => {
    const before = new Uint8Array(16)
    const after = before.slice()
    after[5] = 2
    after[10] = 1
    expect([...changedPixels(before, after, { x: 0, y: 0, w: 4, h: 4 }, 4)]).toEqual([5, 10])
    expect([...changedPixels(null, after, { x: 1, y: 1, w: 1, h: 1 }, 4)]).toEqual([5])
  })
})

describe('sprite to pixel document', () => {
  const doc = createPixelDoc({ width: 8, height: 8, base: 'hero' })
  const loaded = { doc, path: 'art/hero.pixel.json' } as never

  it('finds the document that exports a sheet or image by its export settings', () => {
    const state = { paths: ['art/hero.pixel.json'], files: { 'art/hero.pixel.json': loaded } }
    expect(pixelDocForSprite('art/hero.sprite.json', state)).toBe('art/hero.pixel.json')
    expect(pixelDocForSprite('art/hero.png', state)).toBe('art/hero.pixel.json')
    expect(pixelDocForSprite('art/other.png', state)).toBeNull()
  })

  it('guesses by name for documents not loaded yet', () => {
    expect(pixelDocForSprite('art\\coin.sprite.json', { paths: ['art/coin.pixel.json'], files: {} })).toBe('art/coin.pixel.json')
  })
})
