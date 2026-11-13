import { describe, expect, it } from 'vitest'
import {
  fitInBox,
  fitView,
  framesInRect,
  hitFrame,
  hitHandle,
  metersLabel,
  moveRect,
  nextZoom,
  pivotFromPoint,
  pivotPoint,
  rectFromPoints,
  resizeRect,
  screenToImage,
  thumbnailDecodeSize,
  zoomAt,
} from './sheet-geometry'

const bounds = { width: 100, height: 80 }

describe('view', () => {
  it('fits pixel art at a whole zoom and centers it', () => {
    expect(fitView(32, 32, 400, 300, 20)).toEqual({ zoom: 8, x: 72, y: 22 })
  })

  it('keeps the point under the cursor while zooming', () => {
    const view = { zoom: 2, x: 10, y: 20 }
    const before = screenToImage(view, 110, 120)
    const after = screenToImage(zoomAt(view, 5, 110, 120), 110, 120)
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
  })

  it('steps through whole zoom levels when magnified', () => {
    expect(nextZoom(1, 1)).toBe(2)
    expect(nextZoom(2.5, 1)).toBe(3)
    expect(nextZoom(1, -1)).toBe(0.67)
  })
})

describe('hit testing', () => {
  const frames = [
    { x: 0, y: 0, width: 50, height: 50 },
    { x: 10, y: 10, width: 10, height: 10 },
    { x: 60, y: 0, width: 20, height: 20 },
  ]
  it('picks the smallest frame under a point', () => {
    expect(hitFrame(frames, 15, 15)).toBe(1)
    expect(hitFrame(frames, 5, 5)).toBe(0)
    expect(hitFrame(frames, 55, 5)).toBe(-1)
  })
  it('lists frames touched by a selection rectangle', () => {
    expect(framesInRect(frames, { x: 45, y: 0, width: 20, height: 5 })).toEqual([0, 2])
  })
  it('finds handles in screen space at any zoom', () => {
    const view = { zoom: 4, x: 0, y: 0 }
    const rect = { x: 10, y: 10, width: 10, height: 10 }
    expect(hitHandle(view, rect, 40, 40)).toBe('nw')
    expect(hitHandle(view, rect, 82, 60)).toBe('e')
    expect(hitHandle(view, rect, 60, 60)).toBe('move')
    expect(hitHandle(view, rect, 200, 200)).toBeNull()
  })
})

describe('rectangle editing', () => {
  it('builds whole-pixel rectangles from any drag direction, clamped', () => {
    expect(rectFromPoints(10.4, 20.7, 2.2, 5.1, bounds)).toEqual({ x: 2, y: 5, width: 9, height: 16 })
    expect(rectFromPoints(90, 70, 130, 95, bounds)).toEqual({ x: 90, y: 70, width: 10, height: 10 })
  })
  it('moves inside the image', () => {
    expect(moveRect({ x: 80, y: 70, width: 15, height: 8 }, 20, 20, bounds)).toEqual({ x: 85, y: 72, width: 15, height: 8 })
    expect(moveRect({ x: 5, y: 5, width: 10, height: 10 }, -9.6, 2.4, bounds)).toEqual({ x: 0, y: 7, width: 10, height: 10 })
  })
  it('resizes from each handle without flipping or leaving the image', () => {
    const r = { x: 10, y: 10, width: 20, height: 20 }
    expect(resizeRect(r, 'se', 5, -3, bounds)).toEqual({ x: 10, y: 10, width: 25, height: 17 })
    expect(resizeRect(r, 'nw', -20, -20, bounds)).toEqual({ x: 0, y: 0, width: 30, height: 30 })
    expect(resizeRect(r, 'w', 50, 0, bounds)).toEqual({ x: 29, y: 10, width: 1, height: 20 })
    expect(resizeRect(r, 'e', 500, 0, bounds)).toEqual({ x: 10, y: 10, width: 90, height: 20 })
  })
})

describe('pivots', () => {
  const frame = { x: 10, y: 20, width: 40, height: 20 }
  it('converts image points to pivots (y up) and snaps to presets', () => {
    expect(pivotFromPoint(frame, 30, 40)).toEqual([0.5, 0])
    expect(pivotFromPoint(frame, 10, 20)).toEqual([0, 1])
    expect(pivotFromPoint(frame, 20, 30)).toEqual([0.25, 0.5])
  })
  it('round-trips through pivotPoint', () => {
    expect(pivotPoint(frame, [0.25, 0.5])).toEqual({ x: 20, y: 30 })
  })
})

describe('thumbnail sizing', () => {
  it('enlarges small pixel art by a whole factor', () => {
    expect(fitInBox(16, 16, 48, 48)).toEqual({ width: 48, height: 48, magnified: true })
    expect(fitInBox(20, 10, 48, 48)).toEqual({ width: 40, height: 20, magnified: true })
  })
  it('scales smooth art freely and big images down', () => {
    expect(fitInBox(20, 10, 48, 48, { pixelArt: false })).toEqual({ width: 48, height: 24, magnified: true })
    expect(fitInBox(400, 200, 48, 48)).toEqual({ width: 48, height: 24, magnified: false })
  })
  it('caps enlargement', () => {
    expect(fitInBox(2, 2, 100, 100, { maxUpscale: 8 }).width).toBe(16)
  })
  it('decodes big images at tile size and leaves small ones alone', () => {
    expect(thumbnailDecodeSize(1024, 512, 48, 2)).toEqual({ width: 96, height: 48 })
    expect(thumbnailDecodeSize(64, 64, 48, 2)).toBeNull()
  })
  it('labels sizes in meters', () => {
    expect(metersLabel(32, 16)).toBe('2 m')
    expect(metersLabel(24, 100)).toBe('0.24 m')
    expect(metersLabel(5, 0)).toBe('—')
  })
})
