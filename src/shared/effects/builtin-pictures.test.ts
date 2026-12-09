/**
 * The engine's own particle pictures (`builtin:<name>`): well-formed art, read by
 * effect files like any picture but needing no file, editable as a copy.
 */
import { describe, expect, it } from 'vitest'
import { validatePixelDoc } from '../pixel/format'
import { BUILTIN_PICTURES, BUILTIN_PICTURE_NAMES, builtinPicture, builtinPictureDoc, builtinPictureFrames, isBuiltinPicture, shadeSilhouette } from './builtin-pictures'
import { validateEffect } from './format'
import { effectFiles } from './picture'

describe('built-in pictures', () => {
  it('every frame of a picture is the same size, drawn only in its tones', () => {
    expect(new Set(BUILTIN_PICTURE_NAMES).size).toBe(BUILTIN_PICTURE_NAMES.length)
    for (const p of BUILTIN_PICTURES) {
      const height = p.frames[0]!.length
      const width = p.frames[0]![0]!.length
      expect(width * height, p.name).toBeGreaterThan(0)
      for (const frame of p.frames) {
        expect(frame.length, p.name).toBe(height)
        for (const row of frame) {
          expect(row.length, `${p.name}: "${row}"`).toBe(width)
          expect(row, p.name).toMatch(/^[.#o+\-x]+$/)
        }
      }
      const { frames, fps } = builtinPictureFrames(p)
      expect(frames).toHaveLength(p.frames.length)
      expect(fps === null ? 1 : frames.length).toBe(frames.length)
      // Something is drawn in the first frame.
      expect(frames[0]!.data.some((v, i) => i % 4 === 3 && v > 0), p.name).toBe(true)
    }
  })

  it('silhouettes are shaded light at the top left and dark at the bottom right; lone specks stay light', () => {
    expect(shadeSilhouette(['....', '.xx.', '.xx.', '....'])).toEqual(['....', '.#-.', '.--.', '....'])
    expect(shadeSilhouette(['.....', '.xxx.', '.xxx.', '.xxx.', '.....'])[2]).toBe('.#+-.')
    expect(shadeSilhouette(['...', '.x.', '...'])[1]).toBe('.o.')
  })

  it('effect files name them as builtin:<name>; an unknown one is an error that lists them', () => {
    const ok = validateEffect({ emitters: [{ render: { picture: { file: 'builtin:sparkle', tint: true, pixelOnly: true } } }] })
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.doc.emitters[0]!.render.picture?.pixelOnly).toBe(true)
      expect(effectFiles(ok.doc)).toEqual([])
    }
    const bad = validateEffect({ emitters: [{ render: { picture: { file: 'builtin:nope' } } }] })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error).toContain('builtin:sparkle')
    expect(isBuiltinPicture('builtin:puff')).toBe(true)
    expect(builtinPicture('builtin:puff')?.label).toBe('Puff')
    expect(builtinPicture('effects/puff.pixel.json')).toBeNull()
  })

  it('a copy for the project is a valid pixel art document with the same frames', () => {
    for (const p of BUILTIN_PICTURES) {
      const doc = builtinPictureDoc(p)
      expect(validatePixelDoc(doc), p.name).toEqual([])
      expect(doc.frames).toHaveLength(p.frames.length)
      expect(doc.width).toBe(p.frames[0]![0]!.length)
      expect(doc.export.enabled).toBe(false)
    }
  })
})
