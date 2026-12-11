import { describe, expect, it } from 'vitest'
import { darknessNote, measureDarkness } from './darkness'

/** A picture of `share` pixels at brightness `dark` and the rest at `light` (0..255). */
function picture(share: number, dark: number, light: number, size = 100): Uint8Array {
  const bytes = new Uint8Array(size * size * 4)
  for (let p = 0; p < size * size; p++) {
    const v = p < share * size * size ? dark : light
    bytes.set([v, v, v, 255], p * 4)
  }
  return bytes
}

describe('murky pictures', () => {
  it('measures how much of a picture is near-black and how bright its middle is', () => {
    const d = measureDarkness(picture(0.8, 8, 200), 100, 100)
    expect(d.black).toBeCloseTo(0.8, 1)
    expect(d.median).toBeLessThan(0.05)
    expect(d.high).toBeGreaterThan(0.7)
  })

  it('speaks up for a murky cave (most of it near-black), not for a moody one or a day scene', () => {
    // Measured on real pictures: a murky cave 0.81 black, median 0.04; a moody night station 0.23 black, median 0.15.
    expect(darknessNote(measureDarkness(picture(0.81, 8, 40), 100, 100))).toMatch(/very dark: 81%/)
    expect(darknessNote(measureDarkness(picture(0.23, 10, 40), 100, 100))).toBeNull()
    expect(darknessNote(measureDarkness(picture(0.05, 10, 130), 100, 100))).toBeNull()
  })

  it('handles an empty picture', () => {
    expect(measureDarkness(new Uint8Array(0), 0, 0)).toEqual({ black: 0, median: 0, high: 0 })
  })
})
