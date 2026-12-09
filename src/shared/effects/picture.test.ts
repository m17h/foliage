import { describe, expect, it } from 'vitest'
import { BUILTIN_EFFECTS, builtinEffect, builtinEffectSource } from './library'
import { validateEffect } from './format'
import { applyOps } from './edit'
import { effectFiles, paletteColors, paletteMatcher, paletteOps, paletteProblem, pictureFrame, pictureKind, pixelSpan, quarterTurn, steppedTime } from './picture'

describe('particle pictures in effect files', () => {
  it('old effect files read exactly as before: no picture, no steps, no palette', () => {
    for (const b of BUILTIN_EFFECTS) {
      const doc = builtinEffect(b.id)!
      expect(Object.keys(doc.pixel), b.id).not.toContain('fps')
      expect(Object.keys(doc.pixel), b.id).not.toContain('palette')
      expect(doc.pixel.fps).toBeUndefined()
      expect(doc.pixel.palette).toBeUndefined()
      // Built-ins only ever draw the engine's own pictures (they need no files).
      for (const e of doc.emitters) if (e.render.picture) expect(e.render.picture.file, b.id).toMatch(/^builtin:/)
    }
    const plain = validateEffect({ emitters: [{ render: { shape: 'spark' } }] })
    expect(plain.ok && Object.keys(plain.doc.emitters[0]!.render)).not.toContain('picture')
  })

  it('reads a picture with its defaults, and names what is wrong', () => {
    const ok = validateEffect({ emitters: [{ render: { picture: { file: 'art/coin.pixel.json' } } }], pixel: { fps: 12, palette: 'meadow' } })
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.doc.emitters[0]!.render.picture).toEqual({ file: 'art/coin.pixel.json', columns: 1, rows: 1, play: 'life', loop: true, tint: false })
      expect(effectFiles(ok.doc)).toEqual(['art/coin.pixel.json'])
    }
    const notPicture = validateEffect({ emitters: [{ render: { picture: { file: 'art/coin.json' } } }] })
    expect(notPicture.ok).toBe(false)
    if (!notPicture.ok) expect(notPicture.error).toContain('render.picture.file')
    const badPalette = validateEffect({ emitters: [{}], pixel: { palette: 'nope' } })
    expect(badPalette.ok).toBe(false)
    if (!badPalette.ok) expect(badPalette.error).toContain('meadow')
    expect(validateEffect({ emitters: [{}], pixel: { palette: ['#000000', '#ffffff'] } }).ok).toBe(true)
    expect(validateEffect({ emitters: [{}], pixel: { palette: 'art/hero.pixel.json' } }).ok).toBe(true)
    expect(validateEffect({ emitters: [{ render: { picture: { file: 'a.png', play: 'sometimes' } } }] }).ok).toBe(false)
    expect(paletteProblem('nope')).toContain('Built-ins')
    expect(pictureKind('a/b.PNG')).toBe('image')
    expect(pictureKind('a/b.sprite.json')).toBe('sheet')
    expect(pictureKind('a/b.pixel.json')).toBe('pixel')
    expect(pictureKind('a/b.txt')).toBeNull()
    expect(pictureKind('builtin:sparkle')).toBe('builtin')
  })
})

describe('which frame a particle shows', () => {
  it('over its life: evenly, ending on the last frame; repeats wrap', () => {
    expect([0, 0.24, 0.26, 0.5, 0.99, 1].map((life) => pictureFrame('life', 4, life, 0, 0.5, 12, true))).toEqual([0, 0, 1, 2, 3, 3])
    expect([0, 0.3, 0.5, 0.8].map((life) => pictureFrame('life', 4, life, 0, 0.5, 12, true, 2))).toEqual([0, 2, 0, 2])
    expect(pictureFrame('life', 1, 0.7, 0, 0, 12, true)).toBe(0)
  })

  it('one at random: from the particle\'s own number, kept all its life', () => {
    expect([0, 0.3, 0.74, 0.99].map((rand) => pictureFrame('random', 4, 0.5, 1, rand, 12, true))).toEqual([0, 1, 2, 3])
  })

  it('per second: steps at the speed; looping particles start on their own frame, others stop on the last', () => {
    expect([0, 0.05, 0.09, 0.17, 0.25].map((age) => pictureFrame('fps', 6, 0, age, 0, 12, true))).toEqual([0, 0, 1, 2, 3])
    expect(pictureFrame('fps', 6, 0, 0, 0.5, 12, true)).toBe(3)
    expect(pictureFrame('fps', 6, 0, 0.5, 0.5, 12, true)).toBe((6 + 3) % 6)
    expect(pictureFrame('fps', 6, 0, 10, 0.5, 12, false)).toBe(5)
  })
})

describe('pixel art sizes, turns and steps', () => {
  it('a picture grows in whole multiples and shrinks in whole pixels', () => {
    expect([1, 1.3, 1.6, 2, 3.4].map((s) => pixelSpan(12, s))).toEqual([12, 12, 24, 24, 36])
    expect([0.5, 0.26, 0.01, 0].map((s) => pixelSpan(12, s))).toEqual([6, 3, 1, 1])
  })

  it('turns in quarter turns only', () => {
    const q = Math.PI / 2
    expect(quarterTurn(0.7)).toBeCloseTo(0)
    expect(quarterTurn(0.8)).toBeCloseTo(q)
    expect(quarterTurn(-2.5)).toBeCloseTo(-2 * q)
  })

  it('stepped time holds each moment for 1/fps', () => {
    expect(steppedTime(0.13, 12)).toBeCloseTo(1 / 12)
    expect(steppedTime(1 / 6, 12)).toBeCloseTo(2 / 12)
    expect(steppedTime(0.13, undefined)).toBe(0.13)
  })
})

describe('palettes', () => {
  it('finds the nearest palette color by how it looks', () => {
    const m = paletteMatcher(['#000000', '#ffffff', '#e0463c', '#4aa3df'])
    expect(m.nearest('#ffffff')).toBe('#ffffff')
    expect(m.nearest('#d03020')).toBe('#e0463c')
    expect(m.nearest('#3366cc')).toBe('#4aa3df')
    expect(m.nearest('#111')).toBe('#000000')
  })

  it('moves a whole effect onto a palette: every color it writes lands on the palette', () => {
    for (const b of BUILTIN_EFFECTS) {
      const raw = builtinEffectSource(b.id)!
      const colors = paletteColors('meadow')!
      const result = validateEffect(applyOps(raw, paletteOps(raw, 'meadow', colors)))
      expect(result.ok, b.id).toBe(true)
      if (!result.ok) continue
      const on = new Set(colors)
      const hexes = JSON.stringify(result.doc).match(/#[0-9a-fA-F]{6}\b/g) ?? []
      for (const hex of hexes) expect(on.has(hex.toLowerCase()), `${b.id} ${hex}`).toBe(true)
    }
  })
})
