import { describe, expect, it } from 'vitest'
import { placeBox, type UiAnchor } from '@runtime/gameplay/ui-style'
import { docPlaceContext, docPlaceForRect, fixedSides, handleCorner, scaleRatio, scaledRect, snapMove, steppedSize, widthAt } from './box-math'

const view = { width: 1000, height: 600 }

describe('snapping a dragged box', () => {
  it('snaps its middle to the view’s middle and shows the guide; Ctrl lets it go free', () => {
    const r = snapMove({ x: 403, y: 100, width: 200, height: 50 }, view, { x: 25, y: 15 })
    expect(r.rect.x).toBe(400)
    expect(r.guides).toEqual([{ axis: 'x', at: 500 }])
    expect(snapMove({ x: 403, y: 100, width: 200, height: 50 }, view, { x: 25, y: 15 }, true).rect.x).toBe(403)
  })

  it('snaps its edges to the view’s margins', () => {
    const r = snapMove({ x: 29, y: 600 - 15 - 50 + 4, width: 200, height: 50 }, view, { x: 25, y: 15 })
    expect(r.rect).toMatchObject({ x: 25, y: 535 })
    expect(r.guides).toEqual([{ axis: 'x', at: 25 }, { axis: 'y', at: 585 }])
  })
})

describe('sizing from the point it grows from', () => {
  it('puts the handle across from the anchor', () => {
    expect(handleCorner(fixedSides('top-left'))).toEqual({ right: true, bottom: true })
    expect(handleCorner(fixedSides('bottom-right'))).toEqual({ right: false, bottom: false })
    expect(handleCorner(fixedSides('auto'))).toEqual({ right: true, bottom: true })
  })

  it('keeps the corner under the pointer: twice as far from the middle is twice the size', () => {
    const rect = { x: 400, y: 250, width: 200, height: 100 }
    const sides = fixedSides('center')
    // The corner (600, 350) dragged to (700, 400): the middle (500, 300) is now twice as far.
    const ratio = scaleRatio(rect, sides, { x: 700, y: 400 })
    expect(ratio).toBeCloseTo(2)
    expect(scaledRect(rect, sides, ratio)).toEqual({ x: 300, y: 200, width: 400, height: 200 })
    // A top-left anchored box grows to the right and down only.
    const left = fixedSides('top-left')
    expect(scaledRect(rect, left, scaleRatio(rect, left, { x: 700, y: 400 }))).toMatchObject({ x: 400, y: 250 })
  })

  it('widens from the side that stays put, and rounds sizes to steps in range', () => {
    expect(widthAt({ x: 100, y: 0, width: 200, height: 20 }, 'start', 450)).toBe(350)
    expect(widthAt({ x: 100, y: 0, width: 200, height: 20 }, 'middle', 450)).toBe(500)
    expect(steppedSize(100, 1.234, 5, 40, 300)).toBe(125)
    expect(steppedSize(1, 9, 0.05, 0.2, 5)).toBe(5)
  })
})

describe('a dropped box as a document place', () => {
  it('lands where it was dropped when the renderer places it back', () => {
    for (const pixel of [false, true]) {
      const ctx = docPlaceContext(view.width, view.height, pixel)
      for (const rect of [{ x: 40, y: 30, width: 180, height: 40 }, { x: 420, y: 280, width: 160, height: 40 }, { x: 760, y: 520, width: 200, height: 50 }]) {
        const place = docPlaceForRect(rect, ctx, 1)
        expect(place.at).not.toBe('auto')
        const box = placeBox({ at: place.at as UiAnchor }, place, ctx)
        // Back to pixels the same way the renderer's CSS does (an anchor edge plus the shift).
        const px = (css: string, of: number) => {
          const m = /^calc\((.+?) ([+-]) (\d+(?:\.\d+)?)px\)$/.exec(css)
          const one = (v: string) => (v.endsWith('%') ? (parseFloat(v) / 100) * of : parseFloat(v))
          return m ? one(m[1]!) + (m[2] === '-' ? -1 : 1) * Number(m[3]) : one(css)
        }
        const left = box.left ? px(box.left, view.width) - (box.transform.includes('-50%') && !box.transform.startsWith('translateY') ? rect.width / 2 : 0) : view.width - px(box.right, view.width) - rect.width
        expect(Math.abs(left - rect.x)).toBeLessThanOrEqual(pixel ? 6 : 6)
      }
    }
  })
})
