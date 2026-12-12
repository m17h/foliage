import { describe, expect, it } from 'vitest'
import { GUIDE_FILE, changedGuideFields, checkPixelStyle, defaultPixelStyle, mergeGuide, parseGuide, patchGuide, serializeGuide, worldColors } from './art-guide'
import { groupColor, PALETTE_GROUPS, presetDoc } from './kit2d/palette'
import { createPixelDoc } from './pixel/format'
import { builtinPalette } from './pixel/palettes'
import { BUILTIN_STYLES } from './pixel/styles'

describe('game art direction', () => {
  it('stores sparse preferences in a separate, strict document', () => {
    expect(parseGuide(null)).toEqual({})
    const guide = { style: 'modern-indie', lighting: 'Rim from the right', environment: 'Cave', architecture: 'Arches', interface: 'Flat panels' }
    expect(parseGuide(serializeGuide(guide))).toEqual(guide)
    expect(patchGuide(guide, { style: null, lighting: '  Mist  ', preview: true })).toEqual({ lighting: 'Mist', environment: 'Cave', architecture: 'Arches', interface: 'Flat panels' })
    expect(changedGuideFields(guide, patchGuide(guide, { architecture: null }))).toEqual(['architecture'])
    expect(() => patchGuide(guide, { lighting: 'a'.repeat(141) })).toThrow()
    expect(() => patchGuide(guide, { style: '../custom.json' })).toThrow()
    expect(() => patchGuide(guide, { unknown: 'oops' } as never)).toThrow()
    expect(() => parseGuide(serializeGuide(guide).replace('"version": 1', '"version": 2'))).toThrow()
    expect(() => parseGuide('broken')).toThrow(/invalid JSON/)
    expect(() => parseGuide('{}')).toThrow()
  })

  it('merges concurrent edits and identifies same-field conflicts, including deletions', () => {
    const before = { style: 'handheld', lighting: 'Sun', animation: 'Fast' }
    const current = { style: 'handheld', lighting: 'Moon', texture: 'Dotted' }
    expect(mergeGuide(before, { ...before, outlines: 'Soft' }, current)).toEqual({ guide: { ...current, outlines: 'Soft' }, conflicts: [] })
    expect(mergeGuide(before, { animation: 'Soft' }, current)).toEqual({ guide: { animation: 'Soft', texture: 'Dotted' }, conflicts: ['lighting', 'animation'] })
    expect(mergeGuide(before, current, current)).toEqual({ guide: current, conflicts: [] })
  })

  it('reads defaults only when present and supports an absent or damaged file', async () => {
    expect(await defaultPixelStyle(async () => null)).toBeUndefined()
    expect(await defaultPixelStyle(async () => '[]')).toBeUndefined()
    expect(await defaultPixelStyle(async (path) => path === GUIDE_FILE ? serializeGuide({ style: 'modern-indie' }) : null)).toBe('modern-indie')
  })

  it('shares the exact world swatches with material overrides and palette adjustments', () => {
    const palette = { ...presetDoc('dusk'), brightness: 0.2, materials: { grass: '#111111' } }
    const swatches = worldColors(palette)
    for (const group of PALETTE_GROUPS) expect(swatches[group.id]).toBe(groupColor(palette, group))
    expect(swatches.grass).not.toBe('#111111')
  })

  it('checks the palette, light and scale of each style without repainting the picture', () => {
    for (const style of BUILTIN_STYLES) {
      const doc = createPixelDoc({ width: 8, height: 8, palette: builtinPalette(style.palette as string)!.colors, pixelsPerUnit: style.pixelsPerUnit })
      doc.light = style.light
      expect(checkPixelStyle(doc, {})).toEqual([])
      expect(checkPixelStyle(doc, { style: style.name }).map((check) => check.match)).toEqual([true, true, true])
      doc.palette[0]!.color = [1, 2, 3, 255]
      doc.light = [0, 1]
      doc.export.pixelsPerUnit = 5
      expect(checkPixelStyle(doc, { style: style.name }).map((check) => check.match)).toEqual([false, false, false])
      expect(doc.palette[0]!.color).toEqual([1, 2, 3, 255])
    }
  })
})
