import { describe, expect, it } from 'vitest'
import { builtinEffect } from '@shared/effects/library'
import { validatePixelDoc } from '@shared/pixel/format'
import { paletteColors } from '@shared/effects/picture'
import { DRAW_FRAMES, picturePath, pictureSide, startingPicture } from './draw-picture'

describe('Draw your own particle picture', () => {
  const fire = builtinEffect('campfire')!
  const flames = fire.emitters.find((e) => e.name === 'flames')!

  it('is one picture pixel per art pixel of the particle (8 to 32 px), named after the effect and part, never over a file', () => {
    expect(pictureSide(flames, 16)).toBe(Math.max(8, Math.round(Math.max(...[flames.size].flat()) * 16)))
    expect(pictureSide({ ...flames, size: 5 }, 16)).toBe(32)
    expect(pictureSide({ ...flames, size: 0.01 }, 16)).toBe(8)
    expect(picturePath('builtin:campfire', fire, flames, new Set())).toBe('effects/campfire-flames.pixel.json')
    expect(picturePath('fx/my.effect.json', fire, flames, new Set(['fx/campfire-flames.pixel.json']))).toBe('fx/campfire-flames-2.pixel.json')
  })

  it('starts from what the part looks like now, in its colors or the effect\'s palette, without an export', () => {
    const doc = startingPicture(flames, 12, null, 'campfire-flames')
    expect(validatePixelDoc(doc)).toEqual([])
    expect(doc.frames).toHaveLength(DRAW_FRAMES)
    expect(doc.export.enabled).toBe(false)
    const drawn = doc.cels[doc.layers[0]!.id]!.map((cel) => cel!.filter((v) => v > 0).length)
    for (const n of drawn) expect(n).toBeGreaterThan(4)
    const meadow = paletteColors('meadow')!
    const onPalette = startingPicture(flames, 12, meadow, 'x')
    expect(onPalette.palette).toHaveLength(meadow.length)
  })
})
