import { describe, expect, it } from 'vitest'
import { parsePictureSize, PLAYER_VIEW, saneViewSize, sameSize } from './player-view'

describe('the size of a picture of the game', () => {
  it('is a wide window unless another is asked for', () => {
    expect(PLAYER_VIEW.width / PLAYER_VIEW.height).toBeCloseTo(16 / 9)
  })

  it('reads sizes as they are written, and "panel"', () => {
    expect(parsePictureSize('390x844')).toEqual({ width: 390, height: 844 })
    expect(parsePictureSize(' 1920 × 1080 ')).toEqual({ width: 1920, height: 1080 })
    expect(parsePictureSize('Panel')).toBe('panel')
    for (const wrong of ['wide', '1280', '0x0x0', '']) expect(parsePictureSize(wrong), wrong).toBeNull()
  })

  it('keeps the shape of sizes too large or too small to lay out', () => {
    expect(saneViewSize({ width: 8192, height: 4608 })).toEqual({ width: 4096, height: 2304 })
    expect(saneViewSize({ width: 160, height: 80 })).toEqual({ width: 320, height: 160 })
    expect(saneViewSize({ width: 0, height: NaN })).toEqual(PLAYER_VIEW)
    expect(sameSize(PLAYER_VIEW, { width: 1280, height: 720.4 })).toBe(true)
  })
})
