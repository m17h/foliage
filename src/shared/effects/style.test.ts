/**
 * The project's effect style (style.ts): reading the file (broken files fall
 * back to the default with why), what it writes, and the changes that put a
 * new effect in the style (palette with its colors moved, the chunky look,
 * pixel size), which never touch what the effect already says.
 */
import { describe, expect, it } from 'vitest'
import { builtinEffectSource } from './library'
import { applyOps, readField } from './edit'
import { paletteColors } from './picture'
import { validateEffect } from './format'
import { CHUNKY_COLORS, CHUNKY_FPS, DEFAULT_PARTICLE_BUDGET, defaultEffectStyle, effectStyleJson, effectStyleWords, isPlainStyle, opsToPatch, parseEffectStyle, styleOps } from './style'

describe('effect style file', () => {
  it('no file is the default style: no palette, soft, as made, the default budget', () => {
    const { style, error } = parseEffectStyle(null)
    expect(error).toBeNull()
    expect(style).toMatchObject({ look: 'soft', pixelSize: 1, budget: DEFAULT_PARTICLE_BUDGET })
    expect(style.palette).toBeUndefined()
    expect(isPlainStyle(style)).toBe(true)
  })

  it('reads every field and refuses unknown ones with the field named', () => {
    const ok = parseEffectStyle(JSON.stringify({ format: 'foliage.effectstyle', version: 1, palette: 'meadow', look: 'chunky', pixelSize: 2, budget: 900 }))
    expect(ok.error).toBeNull()
    expect(ok.style).toMatchObject({ palette: 'meadow', look: 'chunky', pixelSize: 2, budget: 900 })
    expect(effectStyleWords(ok.style)).toContain('meadow palette')
    const bad = parseEffectStyle(JSON.stringify({ look: 'blurry' }))
    expect(bad.error).toMatch(/look/)
    expect(bad.style).toEqual(defaultEffectStyle())
    expect(parseEffectStyle('{ nope').error).toMatch(/not readable JSON/)
    expect(parseEffectStyle(JSON.stringify({ colours: 'x' })).error).toMatch(/unknown field colours/)
  })

  it('writes only what differs from the default', () => {
    expect(effectStyleJson(defaultEffectStyle())).toEqual({ format: 'foliage.effectstyle', version: 1 })
    expect(effectStyleJson({ ...defaultEffectStyle(), palette: ['#000000', '#ffffff'], budget: 500 })).toEqual({ format: 'foliage.effectstyle', version: 1, palette: ['#000000', '#ffffff'], budget: 500 })
  })
})

describe('putting an effect in the style', () => {
  const campfire = builtinEffectSource('campfire')!

  it('a plain style changes nothing', () => {
    expect(styleOps(campfire, defaultEffectStyle(), null)).toEqual([])
  })

  it('a palette sets pixel.palette and moves every color onto it', () => {
    const style = { ...defaultEffectStyle(), palette: 'meadow' }
    const colors = paletteColors('meadow')!
    const next = applyOps(campfire, styleOps(campfire, style, colors))
    expect(next.pixel).toMatchObject({ palette: 'meadow' })
    const checked = validateEffect(next)
    expect(checked.ok).toBe(true)
    if (!checked.ok) return
    const on = new Set(colors)
    for (const e of checked.doc.emitters) for (const c of typeof e.color === 'string' ? [e.color] : (e.color as string[])) expect(on.has(c), c).toBe(true)
  })

  it('chunky steps the pixel art where the effect does not say, and keeps what it says', () => {
    const style = { ...defaultEffectStyle(), look: 'chunky' as const, pixelSize: 1.5 }
    const next = applyOps(campfire, styleOps(campfire, style, null))
    expect(next.pixel).toMatchObject({ fps: CHUNKY_FPS, colors: CHUNKY_COLORS, size: 1.5 })
    const own = { ...campfire, pixel: { fps: 8, size: 3 } }
    const kept = applyOps(own, styleOps(own, style, null))
    expect(kept.pixel).toEqual({ fps: 8, size: 3, colors: CHUNKY_COLORS })
  })

  it('field changes become a view_effect set patch (effect fields nested, parts by name)', () => {
    const patch = opsToPatch([
      { emitter: null, path: ['pixel', 'palette'], value: 'ember' },
      { emitter: 'flames', path: ['color'], value: ['#ffffff'] },
      { emitter: 'flames', path: ['render', 'trail', 'color'], value: '#000000' },
      { emitter: null, path: ['light', 'color'], value: undefined },
    ])
    expect(patch).toEqual({ pixel: { palette: 'ember' }, light: { color: null }, emitters: [{ name: 'flames', color: ['#ffffff'], render: { trail: { color: '#000000' } } }] })
    expect(readField(applyOps(campfire, [{ emitter: null, path: ['pixel', 'palette'], value: 'ember' }]), { emitter: null, path: ['pixel', 'palette'] })).toBe('ember')
  })
})
