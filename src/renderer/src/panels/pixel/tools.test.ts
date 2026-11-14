import { describe, expect, it } from 'vitest'
import { buildPaletteModel } from '@shared/pixel/palette-model'
import { parseHex } from '@shared/pixel/color'
import type { Point } from '@shared/pixel/raster'
import { applyInk, connectPoints, constrainEnd, coverageBounds, fillCoverage, rebaseCel, shapeBox, shapeCoverage, strokeCoverage } from './strokes'
import { clampPan, fitViewport, nextZoom, pixelAt, snapZoom, wheelSteps, zoomAt } from './view'

const W = 8
const H = 8
const brush = { size: 1, shape: 'square' as const, mirror: null, perfect: false }
const covered = (c: Uint8Array) => [...c].reduce<[number, number][]>((out, v, i) => (v ? [...out, [i % W, Math.floor(i / W)]] : out), [])

describe('stroke generation', () => {
  it('connects sampled positions into a continuous run without repeating joints', () => {
    expect(connectPoints([[0, 0], [3, 0], [3, 2]])).toEqual([[0, 0], [1, 0], [2, 0], [3, 0], [3, 1], [3, 2]])
  })

  it('pixel-perfect drops the doubled corner of an L-shaped step', () => {
    const path: Point[] = [[0, 0], [1, 0], [1, 1], [2, 1]]
    expect(covered(strokeCoverage(W, H, path, brush))).toHaveLength(4)
    const perfect = covered(strokeCoverage(W, H, path, { ...brush, perfect: true }))
    expect(perfect).toHaveLength(3)
    expect(perfect).not.toContainEqual([1, 0])
  })

  it('keeps corners for bigger brushes (pixel-perfect only applies to 1 px)', () => {
    const c = strokeCoverage(W, H, [[2, 2]], { ...brush, size: 2, perfect: true })
    expect(covered(c)).toEqual([[2, 2], [3, 2], [2, 3], [3, 3]])
  })

  it('mirrors across the canvas center', () => {
    const c = strokeCoverage(W, H, [[1, 2]], { ...brush, mirror: 'x' })
    expect(covered(c)).toEqual([[1, 2], [6, 2]])
    const both = strokeCoverage(W, H, [[0, 0]], { ...brush, mirror: 'xy' })
    expect(covered(both)).toEqual([[0, 0], [7, 0], [0, 7], [7, 7]])
  })
})

describe('shapes', () => {
  it('rectangles span both corner pixels; filled or outlined', () => {
    expect(shapeBox([5, 1], [2, 3])).toEqual({ x: 2, y: 1, w: 4, h: 3 })
    expect(covered(shapeCoverage(W, H, 'rect', [1, 1], [3, 3], { ...brush, fill: false }))).toHaveLength(8)
    expect(covered(shapeCoverage(W, H, 'rect', [1, 1], [3, 3], { ...brush, fill: true }))).toHaveLength(9)
  })

  it('grows from the center with Alt', () => {
    expect(shapeBox([4, 4], [6, 5], true)).toEqual({ x: 2, y: 3, w: 5, h: 3 })
  })

  it('ellipses stay inside their box', () => {
    const c = shapeCoverage(W, H, 'ellipse', [0, 0], [7, 5], { ...brush, fill: true })
    const b = coverageBounds(c, W)
    expect(b).toEqual({ x: 0, y: 0, w: 8, h: 6 })
  })

  it('Shift snaps lines to clean pixel-art angles and boxes to squares', () => {
    expect(constrainEnd('line', [0, 0], [9, 1])).toEqual([9, 0])
    expect(constrainEnd('line', [0, 0], [8, 5])).toEqual([8, 4])
    expect(constrainEnd('line', [0, 0], [5, 6])).toEqual([6, 6])
    expect(constrainEnd('line', [0, 0], [-1, -9])).toEqual([0, -9])
    expect(constrainEnd('rect', [2, 2], [5, 9])).toEqual([9, 9])
    expect(constrainEnd('ellipse', [5, 5], [3, 2])).toEqual([2, 2])
  })

  it('a 2:1 line steps two across, one down', () => {
    const c = shapeCoverage(W, H, 'line', [0, 0], [5, 2], { ...brush, fill: false })
    expect(covered(c)).toEqual([[0, 0], [1, 0], [2, 1], [3, 1], [4, 2], [5, 2]])
  })
})

describe('fills', () => {
  const cel = new Uint8Array(W * H)
  for (let x = 0; x < W; x++) cel[3 * W + x] = 2 // a wall across row 3
  it('contiguous fills stop at other colors', () => {
    expect(covered(fillCoverage(cel, W, H, 0, 0, { contiguous: true }))).toHaveLength(3 * W)
  })
  it('global fills take every pixel of the color', () => {
    expect(covered(fillCoverage(cel, W, H, 0, 0, { contiguous: false }))).toHaveLength(7 * W)
  })
  it('outside the canvas fills nothing', () => {
    expect(covered(fillCoverage(cel, W, H, -1, 0, { contiguous: true }))).toHaveLength(0)
  })
})

describe('inks', () => {
  const palette = ['#101010', '#404040', '#808080', '#c0c0c0'].map(parseHex)
  const model = buildPaletteModel(palette, [{ colors: [1, 2, 3, 4] }])
  const all = new Uint8Array(4).fill(1)

  it('paint and erase, honoring alpha lock and the selection', () => {
    const base = new Uint8Array([0, 2, 0, 2])
    expect([...applyInk(base, all, 4, { ink: 'paint', color: 3 })]).toEqual([3, 3, 3, 3])
    expect([...applyInk(base, all, 4, { ink: 'paint', color: 3, lockAlpha: true })]).toEqual([0, 3, 0, 3])
    expect([...applyInk(base, all, 4, { ink: 'erase', color: 0, mask: new Uint8Array([0, 1, 0, 0]) })]).toEqual([0, 0, 0, 2])
  })

  it('returns the same array when nothing changes (no empty undo steps)', () => {
    const base = new Uint8Array([3, 3, 3, 3])
    expect(applyInk(base, all, 4, { ink: 'paint', color: 3 })).toBe(base)
  })

  it('the shading brush steps along the ramp, once per stroke, and skips empty pixels', () => {
    const base = new Uint8Array([0, 2, 3, 4])
    expect([...applyInk(base, all, 4, { ink: 'shade', color: 0, model, steps: 1 })]).toEqual([0, 1, 2, 3])
    expect([...applyInk(base, all, 4, { ink: 'shade', color: 0, model, steps: -1 })]).toEqual([0, 3, 4, 4])
  })

  it('the dither brush alternates two colors in a checker', () => {
    const base = new Uint8Array(4)
    expect([...applyInk(base, all, 2, { ink: 'dither', color: 1, secondary: 4, pattern: 'checker' })]).toEqual([1, 4, 4, 1])
    expect([...applyInk(base, all, 2, { ink: 'dither', color: 1, secondary: null, pattern: 'checker' })]).toEqual([1, 0, 0, 1])
  })

  it('keeps the AI’s pixels that arrive mid-stroke where the stroke has not drawn', () => {
    const base = new Uint8Array(4)
    const theirs = new Uint8Array([2, 2, 2, 2])
    const ours = new Uint8Array([1, 0, 0, 0])
    expect([...rebaseCel(base, theirs, ours, { x: 0, y: 0, w: 4, h: 1 }, 4)]).toEqual([0, 2, 2, 2])
  })
})

describe('zoom and pan', () => {
  it('zoom steps are whole numbers once magnified', () => {
    expect(nextZoom(1, 1)).toBe(2)
    expect(nextZoom(8, 1)).toBe(10)
    expect(nextZoom(1, -1)).toBe(0.67)
    expect(snapZoom(3.4)).toBe(3)
    expect(snapZoom(0.4)).toBe(0.4)
  })

  it('fits on a whole zoom, centered', () => {
    expect(fitViewport(32, 32, 600, 400)).toEqual({ zoom: 10, x: 140, y: 40 })
    expect(fitViewport(1024, 1024, 600, 400).zoom).toBe(0.25)
  })

  it('zooming keeps the pixel under the pointer in place', () => {
    const v = { zoom: 4, x: 100, y: 50 }
    const before = pixelAt(v, 230, 170)
    const next = zoomAt(v, 8, 230, 170)
    expect(pixelAt(next, 230, 170)).toEqual(before)
  })

  it('adds up small wheel deltas into whole steps', () => {
    expect(wheelSteps(0, -100)).toEqual({ steps: 1, rest: 40 })
    expect(wheelSteps(0, 20)).toEqual({ steps: 0, rest: -20 })
    expect(wheelSteps(-50, 20).steps).toBe(-1)
  })

  it('never loses the picture off screen', () => {
    const v = clampPan({ zoom: 4, x: -5000, y: 9000 }, 32, 32, 800, 600)
    expect(v.x).toBeGreaterThan(-128)
    expect(v.y).toBeLessThan(600)
  })
})

import { createPixelDoc } from '@shared/pixel/format'
import { applyPixelOps } from '@shared/pixel/ops'
import { animateParts } from '@shared/pixel/animate'
import { presetSpec } from './motion'

describe('moving parts', () => {
  it('appends frames where the part moves as a solid piece', () => {
    let doc = createPixelDoc({ width: 8, height: 8, palette: [{ name: 'ink', color: '#111111' }], layers: ['Body'] })
    doc = applyPixelOps(doc, [{ op: 'rect', x: 2, y: 2, w: 3, h: 3, color: 1 }]).doc
    const res = animateParts(doc, presetSpec('bob', ['l1'], { from: 0, frames: 4, amount: 1, name: 'idle', duration: 120 }))
    expect(res.frames).toEqual([1, 2, 3, 4])
    expect(res.doc.animations).toEqual([{ name: 'idle', from: 1, to: 4, loop: true, direction: 'forward' }])
    // The same 9 pixels in every frame: moved, never redrawn.
    for (const f of res.frames) expect(res.doc.cels.l1![f]!.filter((v) => v).length).toBe(9)
  })
})
