import { describe, expect, it } from 'vitest'
import { autoPixelize, compareToReference, detailCeiling, detectPixelGrid, fitPlacement, referenceToCanvas, removeBackground } from './reference'
import { indexedToRgba } from './quantize'
import { seededRandom } from './script-runtime'

/** A 20x20 two-tone sprite with a ring and a dot. */
function sprite(): Uint8ClampedArray {
  const d = new Uint8ClampedArray(20 * 20 * 4)
  for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
    const r = Math.hypot(x - 9.5, y - 9.5)
    const c = r < 4 ? [40, 30, 60, 255] : r < 8 ? [220, 80, 60, 255] : r < 9 ? [40, 30, 60, 255] : [0, 0, 0, 0]
    d.set(c, (y * 20 + x) * 4)
  }
  return d
}

/** The sprite upscaled by a fractional factor, off-grid, on a noisy light backdrop, slightly blurred. */
function fakePixelArt(scale: number, offset: number) {
  const src = sprite()
  const W = Math.round(20 * scale + 2 * offset + 4)
  const out = new Uint8ClampedArray(W * W * 4)
  const rnd = seededRandom(3)
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const sx = Math.floor((x - offset) / scale)
    const sy = Math.floor((y - offset) / scale)
    let c = [230, 235, 240, 255]
    if (sx >= 0 && sy >= 0 && sx < 20 && sy < 20 && src[(sy * 20 + sx) * 4 + 3]) c = Array.from(src.subarray((sy * 20 + sx) * 4, (sy * 20 + sx) * 4 + 4))
    const n = (rnd() - 0.5) * 14
    out.set([c[0]! + n, c[1]! + n, c[2]! + n, 255], (y * W + x) * 4)
  }
  return { width: W, height: W, data: out }
}

function smoothPicture() {
  const W = 200
  const out = new Uint8ClampedArray(W * W * 4)
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const r = Math.hypot(x - 100, y - 110) / 70
    const t = Math.max(0, Math.min(1, (x + y) / 400))
    out.set(r < 1 ? [250 - t * 100, 180 - t * 80, 90 - t * 40, 255] : [240, 240, 240, 255], (y * W + x) * 4)
  }
  return { width: W, height: W, data: out }
}

describe('reference images', () => {
  it('finds the hidden grid of upscaled pixel art (fractional, off-grid, noisy) and rejects pictures', () => {
    for (const [scale, offset] of [[7.3, 3], [6, 0], [10.5, 5]] as const) {
      const img = removeBackground(fakePixelArt(scale, offset)).image
      const grid = detectPixelGrid(img)
      expect(grid).not.toBeNull()
      expect(Math.abs(grid!.cellW - scale)).toBeLessThan(0.15)
    }
    expect(detectPixelGrid(removeBackground(smoothPicture()).image)).toBeNull()
  })

  it('removes a flat backdrop, including enclosed parts, but keeps small details', () => {
    const img = fakePixelArt(6, 2)
    const { image, removed } = removeBackground(img)
    expect(removed).toBeGreaterThan(img.width * 4)
    expect(image.data[3]).toBe(0)
    const center = (Math.floor(image.height / 2) * image.width + Math.floor(image.width / 2)) * 4
    expect(image.data[center + 3]).toBe(255)
  })

  it('recovers upscaled pixel art 1:1 and scores it near the ceiling', () => {
    const r = autoPixelize(fakePixelArt(7.3, 3), { width: 24, height: 24, colors: 4 })
    expect(r.grid).not.toBeNull()
    expect(r.placement.width).toBe(18)
    const art = indexedToRgba(r.raster, r.palette)
    const ref = referenceToCanvas(removeBackground(fakePixelArt(7.3, 3)).image, r.placement, 24, 24, 1)
    const cmp = compareToReference(art, ref, { palette: r.palette })
    expect(cmp.score).toBeGreaterThan(90)
  })

  it('scores a better drawing higher and names what is wrong where', () => {
    const pic = removeBackground(smoothPicture()).image
    const placement = fitPlacement(pic, 24, 24, null)
    const first = autoPixelize(smoothPicture(), { width: 24, height: 24, colors: 6, placement })
    const ref = referenceToCanvas(pic, placement, 24, 24, 1)
    const good = compareToReference(indexedToRgba(first.raster, first.palette), ref, { palette: first.palette })
    // Damage: erase the left third of the drawing.
    const damaged = { ...first.raster, data: first.raster.data.map((v, i) => (i % 24 < 8 ? 0 : v)) }
    const bad = compareToReference(indexedToRgba(damaged, first.palette), ref, { palette: first.palette })
    expect(good.score).toBeGreaterThan(bad.score + 10)
    expect(bad.regions[0]!.kind).toBe('missing-shape')
    expect(bad.regions[0]!.rect.x).toBeLessThan(8)
    const ceiling = detailCeiling(pic, placement, 24, 24, first.palette)
    expect(ceiling.ceiling).toBeGreaterThanOrEqual(good.score - 3)
  })
})
