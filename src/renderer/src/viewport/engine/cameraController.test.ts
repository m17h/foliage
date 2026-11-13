import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { CameraController, FLAT_MAX_DISTANCE, FLAT_MIN_DISTANCE } from './cameraController'

const W = 648
const H = 686

function flatController(): CameraController {
  const c = new CameraController()
  c.setBufferSize(W, H)
  c.setAspect(W, H)
  c.setFlat(true)
  c.frameFlat(0, 1, 18, 9, false)
  c.apply()
  return c
}

/** CSS-pixel position of a world point in the rendered view. */
function screen(c: CameraController, x: number, y: number): [number, number] {
  const v = new Vector3(x, y, 0).project(c.camera)
  return [(v.x * 0.5 + 0.5) * W, (-v.y * 0.5 + 0.5) * H]
}

function settle(c: CameraController, frames = 240): void {
  for (let i = 0; i < frames; i++) c.update(1 / 60)
}

describe('flat 2D camera', () => {
  it('looks along -Z with no rotation and ignores orbit', () => {
    const c = flatController()
    c.orbit(200, 100)
    settle(c)
    const forward = new Vector3()
    c.camera.getWorldDirection(forward)
    expect(forward.z).toBeCloseTo(-1, 9)
    expect(c.camera.up.y).toBe(1)
    expect(c.projection).toBe('orthographic')
  })

  it('keeps the point under the cursor fixed while wheel zooms ease, across several events', () => {
    const c = flatController()
    const world = new Vector3(-2.5, 0.5, 0)
    const [sx, sy] = screen(c, world.x, world.y)
    const ndcX = (sx / W) * 2 - 1
    const ndcY = -(sy / H) * 2 + 1
    let worst = 0
    for (let event = 0; event < 6; event++) {
      const anchor = c.focalPointAt(ndcX, ndcY, new Vector3())
      c.zoom(Math.exp(-120 * 0.0015), anchor)
      for (let f = 0; f < 2; f++) {
        c.update(1 / 60)
        const [x, y] = screen(c, world.x, world.y)
        worst = Math.max(worst, Math.hypot(x - sx, y - sy))
      }
    }
    settle(c)
    const [x, y] = screen(c, world.x, world.y)
    worst = Math.max(worst, Math.hypot(x - sx, y - sy))
    // Within the sub-pixel alignment of the view to device pixels.
    expect(worst).toBeLessThan(1)
  })

  it('uses exactly square device pixels', () => {
    const c = flatController()
    const o = c.orthographic
    expect((o.right - o.left) / W).toBeCloseTo((o.top - o.bottom) / H, 12)
  })

  it('clamps zoom to sensible limits', () => {
    const c = flatController()
    c.zoom(1e-9, null)
    expect(c.goal.distance).toBe(FLAT_MIN_DISTANCE)
    c.zoom(1e12, null)
    expect(c.goal.distance).toBe(FLAT_MAX_DISTANCE)
  })

  it('limits panning to the content plus a margin', () => {
    const c = flatController()
    c.contentBounds2D = { minX: -5, minY: -5, maxX: 5, maxY: 5 }
    c.pan(-1e7, 0, H)
    const halfH = Math.tan((25 * Math.PI) / 180) * c.goal.distance
    expect(c.goal.target.x).toBeCloseTo(5 + 3 * halfH * (W / H), 6)
  })

  it('frames a box so it fits with padding', () => {
    const c = new CameraController()
    c.setBufferSize(W, H)
    c.setAspect(W, H)
    c.setFlat(true)
    c.frameFlat(10, 20, 4, 2, false)
    c.apply()
    const [left] = screen(c, 8, 20)
    const [right] = screen(c, 12, 20)
    expect(left).toBeGreaterThan(0)
    expect(right).toBeLessThan(W)
    expect((left + right) / 2).toBeCloseTo(W / 2, 0)
  })
})

describe('flat 2D camera, pixel alignment and zoom anchor', () => {
  it('a wheel zoom from rest keeps the world point under the cursor within a fraction of a pixel, even after many steps', () => {
    const c = flatController()
    c.pan(0.37, 0.21, H)
    settle(c)
    // A point exactly under a cursor position in the rendered (pixel-aligned) view.
    const cursor = [401.25, 514.5] as const
    const ndcX = (cursor[0] / W) * 2 - 1
    const ndcY = -(cursor[1] / H) * 2 + 1
    const world = c.focalPointAt(ndcX, ndcY, new Vector3()).clone()
    for (let i = 0; i < 12; i++) {
      c.zoom(0.85, c.focalPointAt(ndcX, ndcY, new Vector3()))
      settle(c)
    }
    const [x, y] = screen(c, world.x, world.y)
    expect(Math.hypot(x - cursor[0], y - cursor[1])).toBeLessThan(1e-6)
  })
})
