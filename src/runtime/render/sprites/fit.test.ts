/**
 * `auto` colliders on sprites fit the drawn body, not the frame: the 2D
 * kit's declared collision for kit sprites (the size set_up_character uses),
 * the non-transparent pixels of the rest pose for any other sheet, the frame
 * when nothing is drawn. Explicit collider sizes are never touched.
 */
import { describe, expect, it } from 'vitest'
import { BoxGeometry } from 'three'
import { builtinCharacterCollider } from '@shared/character2d/collider'
import { createImage } from '@shared/rig/image'
import type { FrameRect } from '@shared/sprite'
import { ColliderComponentSchema } from '@shared/scene'
import { planCollider } from '../../physics/colliders'
import { drawnFit, kitFit, lazyOpaque, mirrorFit, opaqueRects } from './fit'

/** A sheet of `n` frames 32 x 32 in a row, each with a filled rectangle drawn in it. */
function sheet(rects: ([number, number, number, number] | null)[], alpha = 255) {
  const img = createImage(32 * rects.length, 32)
  rects.forEach((r, i) => {
    if (!r) return
    const [x0, y0, x1, y1] = r
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img.data[(y * img.width + i * 32 + x) * 4 + 3] = alpha
  })
  const frames: FrameRect[] = rects.map((_, i) => ({ x: i * 32, y: 0, width: 32, height: 32, pivot: [0.5, 0] }))
  return { img, frames }
}

describe('the drawn body of a sprite', () => {
  it('finds each frame\'s non-transparent box; faint pixels and empty frames do not count', () => {
    const { img, frames } = sheet([[10, 4, 22, 32], null])
    // A faint glow around frame 0 (alpha 8) is not part of the body.
    img.data[(0 * img.width + 0) * 4 + 3] = 8
    expect(opaqueRects(img, frames)).toEqual([{ x0: 10, y0: 4, x1: 22, y1: 32 }, null])
  })

  it('places the box around the pivot as the quad is, and unions the frames asked for', () => {
    // Feet pivot (0.5, 0), 16 px per meter: a 12 x 28 px figure, a little right of the middle, standing on the frame's bottom.
    const { img, frames } = sheet([[12, 4, 24, 32], [8, 6, 24, 32]])
    const rects = opaqueRects(img, frames)
    expect(drawnFit(frames, [0], rects, 16)).toEqual({ shape: 'box', width: 0.75, height: 1.75, centerX: 0.125, centerY: 0.875 })
    // Both frames: the widest and tallest of the two.
    expect(drawnFit(frames, [0, 1], rects, 16)).toEqual({ shape: 'box', width: 1, height: 1.75, centerX: 0, centerY: 0.875 })
    // Nothing drawn in what was asked: no fit (the frame is used).
    expect(drawnFit(frames, [5], rects, 16)).toBeNull()
    // Mirrored with the quad around the pivot.
    expect(mirrorFit(drawnFit(frames, [0], rects, 16)!, true, false).centerX).toBe(-0.125)
  })

  it('reads a sheet\'s pixels once, lazily; unreadable images give nothing', () => {
    const { img, frames } = sheet([[0, 0, 32, 32]])
    const read = lazyOpaque(img, frames)
    expect(read()).toEqual([{ x0: 0, y0: 0, x1: 32, y1: 32 }])
    expect(read()).toBe(read())
    // An image the runtime cannot read here (no canvas, no pixels): null.
    expect(lazyOpaque({ width: 32, height: 32 }, frames)()).toBeNull()
  })

  it('2D kit sprites use the kit\'s declared collision: the size set_up_character gives the hero', () => {
    for (const image of ['builtin:kit/classic/side/adventurer', 'builtin:kit/rich/side/knight', 'builtin:kit/classic/top/knight']) {
      const c = builtinCharacterCollider(image)
      expect(c.from).toBe('kit')
      const fit = kitFit(image)!
      expect(fit.shape).toBe(c.shape)
      expect([fit.width, fit.height]).toEqual([c.size[0], c.size[1]])
      expect([fit.centerX, fit.centerY]).toEqual([c.offset[0], c.offset[1]])
    }
    // The side-view adventurer: a 0.5 x 1.5 m capsule standing on its feet, not its 3.9 x 3 m frame.
    expect(kitFit('builtin:kit/classic/side/adventurer')).toEqual({ shape: 'capsule', width: 0.5, height: 1.5, centerX: 0, centerY: 0.75 })
    // Kit items with no collision of their own (a coin) and other images: no kit fit.
    expect(kitFit('builtin:kit/classic/side/coin')).toBeNull()
    expect(kitFit('assets/hero.png')).toBeNull()
  })
})

describe('auto colliders on sprites', () => {
  const geometry = () => new BoxGeometry()
  const one = { x: 1, y: 1, z: 1 }
  // A 3.9 x 3 m frame with its pivot at the feet (as the kit adventurer's).
  const frame = { width: 3.9, height: 3, centerX: 0, centerY: 1.5 }
  const auto = ColliderComponentSchema.parse({})

  it('fit the declared body (a capsule) instead of the frame', () => {
    const plan = planCollider(auto, undefined, one, 'kinematic', geometry, { ...frame, fit: kitFit('builtin:kit/classic/side/adventurer') })
    expect(plan.label).toBe('capsule')
    expect(plan.shape).toEqual({ kind: 'capsule', halfHeight: 0.5, radius: 0.25 })
    expect(plan.offset).toEqual([0, 0.75, 0])
  })

  it('fit the drawn box of other sprites, scaled and offset like the frame was', () => {
    const plan = planCollider(ColliderComponentSchema.parse({ offset: [0, 0.1, 0] }), undefined, { x: 2, y: 2, z: 1 }, 'dynamic', geometry, { ...frame, fit: { shape: 'box', width: 0.75, height: 1.75, centerX: 0, centerY: 0.875 } })
    expect(plan.shape).toEqual({ kind: 'cuboid', hx: 0.75, hy: 1.75, hz: 0.25 })
    expect(plan.offset).toEqual([0, 0.1 * 2 + 0.875 * 2, 0])
  })

  it('without a fit (nothing drawn, not loaded yet) fit the frame as before', () => {
    const plan = planCollider(auto, undefined, one, 'static', geometry, { ...frame, fit: null })
    expect(plan.shape).toEqual({ kind: 'cuboid', hx: 1.95, hy: 1.5, hz: 0.25 })
    expect(plan.offset).toEqual([0, 1.5, 0])
  })

  it('never change a collider given a shape and size', () => {
    const box = ColliderComponentSchema.parse({ shape: 'box', size: [3, 2, 1], offset: [0, 1, 0] })
    const plan = planCollider(box, undefined, one, 'static', geometry, { ...frame, fit: kitFit('builtin:kit/classic/side/adventurer') })
    expect(plan.shape).toEqual({ kind: 'cuboid', hx: 1.5, hy: 1, hz: 0.5 })
    expect(plan.offset).toEqual([0, 1, 0])
  })
})
