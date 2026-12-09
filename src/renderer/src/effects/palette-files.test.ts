import { describe, expect, it } from 'vitest'
import { isParticlePicture, projectPalettes } from './palette-files'

describe('palettes and particle pictures', () => {
  const effects = ['effects/my-campfire.effect.json', 'fx/hit.effect.json']
  it('a pixel art document drawn as a particle picture is not a palette', () => {
    // "Draw your own…" and "Edit a copy" put pictures next to the effect, or in effects/.
    expect(isParticlePicture('effects/my-campfire-rising-embers.pixel.json', effects)).toBe(true)
    expect(isParticlePicture('fx/hit-sparks.pixel.json', effects)).toBe(true)
    expect(isParticlePicture('art/effects/coin.pixel.json', [])).toBe(true)
    // One an effect draws with, wherever it is.
    expect(isParticlePicture('art/coin.pixel.json', effects, new Set(['art/coin.pixel.json']))).toBe(true)
    // Art of the game and pixel styles are palettes.
    expect(isParticlePicture('art/hero.pixel.json', effects)).toBe(false)
    expect(isParticlePicture('effects/look.pixelstyle.json', effects)).toBe(false)
  })

  it('lists the palettes, pixel styles first', () => {
    const files = ['art/hero.pixel.json', 'effects/my-campfire-rising-embers.pixel.json', 'look.pixelstyle.json', 'art/hero.png', 'effects/my-campfire.effect.json']
    expect(projectPalettes(files, effects)).toEqual(['look.pixelstyle.json', 'art/hero.pixel.json'])
  })
})
