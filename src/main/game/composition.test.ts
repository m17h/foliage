import { describe, expect, it } from 'vitest'
import { compositionNote } from './composition'

const enemy = { kind: 'enemy', x: 0.75, y: 0.4, height: 0.25, underUi: false } as const

/** A 30-pixel-tall character with a small bright detail against gray stones. */
function scene(rgb: number[]) {
  const width = 200
  const height = 120
  const bytes = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const gray = (x + y) % 3 === 1 ? 78 : 98
      const color = Math.abs(x - 150) <= 6 && Math.abs(y - 48) <= 15
        ? y < 39 ? [255, 240, 40] : rgb
        : [gray, gray, gray]
      bytes.set([...color, 255], 4 * (y * width + x))
    }
  }
  return { bytes, width, height }
}

describe('Play picture hints', () => {
  it('finds low local contrast even with a bright detail, but leaves bold or colorful silhouettes alone', () => {
    expect(compositionNote([enemy], scene([77, 70, 64]))).toContain('enemy near 75% across, 40% down may blend')
    expect(compositionNote([enemy], scene([15, 20, 12]))).toBeNull()
    expect(compositionNote([enemy], scene([175, 70, 45]))).toBeNull()
  })

  it('gives one UI hint even when the game picture has no HTML, and skips unreliable color checks', () => {
    const hazard = { ...enemy, kind: 'hazard' as const, underUi: true }
    const picture = scene([75, 75, 64])
    expect(compositionNote([enemy, hazard], picture)).toMatch(/hazard .*behind the game's UI/)
    expect(compositionNote([hazard])).toMatch(/HUD visible/)
    expect(compositionNote([enemy])).toBeNull()
    expect(compositionNote([enemy], { ...picture, bytes: new Uint8Array() })).toBeNull()
    for (const overrides of [{ x: 0 }, { y: 0.99 }, { height: 0.05 }, { height: 0.6 }]) {
      expect(compositionNote([{ ...enemy, ...overrides }], picture)).toBeNull()
    }
  })
})
