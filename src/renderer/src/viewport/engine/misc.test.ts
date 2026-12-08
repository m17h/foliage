import { describe, expect, it } from 'vitest'
import { Object3D, Quaternion, Vector3 } from 'three'
import { CameraComponentSchema } from '@shared/scene'
import { sampleMask } from '@runtime/render/sprites/alpha-mask'
import { editorTransparentSort } from './backend'
import { RENDER_ORDER_GRID_3D, RENDER_ORDER_GRID_FLAT, RENDER_ORDER_HELPERS, THEME } from './constants'
import { OUTLINE_COLORS } from '@runtime/render/selection-outline'
import { cameraViewArea, twistAroundZ } from './helpers'
import { compareHits } from '@runtime/edit/pick-math'

describe('alpha sampling for picking', () => {
  // 2 x 2 image, top row opaque, bottom row transparent (top-down array).
  const alpha = [255, 255, 0, 0]
  it('maps flipped texture coordinates (v = 0 at the bottom) to image rows', () => {
    expect(sampleMask(alpha, 2, 2, 0.25, 0.9, true)).toBe(255)
    expect(sampleMask(alpha, 2, 2, 0.25, 0.1, true)).toBe(0)
    expect(sampleMask(alpha, 2, 2, 0.25, 0.1, false)).toBe(255)
  })
  it('clamps to the edges', () => {
    expect(sampleMask(alpha, 2, 2, 1, 1, true)).toBe(255)
    expect(sampleMask(alpha, 2, 2, -0.5, -0.5, true)).toBe(0)
  })
})

describe('editor draw order of see-through things', () => {
  const item = (id: number, renderOrder: number, z: number) => ({ id, groupOrder: 0, renderOrder, z })
  it('sorts sprites by depth first, then order (the game rule)', () => {
    const far = item(1, 5, 0.9)
    const near = item(2, 0, 0.1)
    expect([near, far].sort(editorTransparentSort)).toEqual([far, near])
    const a = item(3, 2, 0.5)
    const b = item(4, 1, 0.5)
    expect([a, b].sort(editorTransparentSort)).toEqual([b, a])
  })
  it('keeps editor overlays out of the depth sort: 3D grid first, helpers last, flat grid just below helpers', () => {
    const sprite = item(1, 10000, 0.0)
    const grid3d = item(2, RENDER_ORDER_GRID_3D, 0.99)
    const icon = item(3, RENDER_ORDER_HELPERS + 10, 0.99)
    const flatGrid = item(4, RENDER_ORDER_GRID_FLAT, 0)
    expect([icon, sprite, flatGrid, grid3d].sort(editorTransparentSort)).toEqual([grid3d, sprite, flatGrid, icon])
  })
})

describe('camera frames', () => {
  it('orthographic cameras show 2 × orthoSize in height, width from the aspect', () => {
    const camera = CameraComponentSchema.parse({ projection: 'orthographic', orthoSize: 4.5 })
    expect(cameraViewArea(camera, 10, 16 / 9)).toEqual({ halfWidth: 8, halfHeight: 4.5 })
  })
  it('perspective cameras show the frustum on the z = 0 plane', () => {
    const camera = CameraComponentSchema.parse({ projection: 'perspective', fov: 90, near: 0.1 })
    const area = cameraViewArea(camera, 5, 2)!
    expect(area.halfHeight).toBeCloseTo(5)
    expect(area.halfWidth).toBeCloseTo(10)
    expect(cameraViewArea(camera, -1, 2)).toBeNull()
  })
  it('flat placement keeps only the rotation around Z', () => {
    const q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.4).premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.7))
    const twist = twistAroundZ(q, new Quaternion())
    const x = new Vector3(1, 0, 0).applyQuaternion(twist)
    expect(x.z).toBeCloseTo(0)
    expect(Math.abs(twist.x) + Math.abs(twist.y)).toBe(0)
  })
})

describe('picking order', () => {
  const hit = (distance: number, renderOrder: number) => {
    const object = new Object3D()
    object.renderOrder = renderOrder
    return { distance, object }
  }
  it('nearest first; at equal depth the sprite drawn on top wins', () => {
    const back = hit(10, 0)
    const front = hit(10, 3)
    const nearer = hit(5, -2)
    expect([back, front, nearer].sort(compareHits)).toEqual([nearer, front, back])
    const first = hit(10, 0)
    const later = hit(10, 0)
    expect([first, later].sort(compareHits)[0]).toBe(later)
  })
})

describe('selection outline', () => {
  it('uses the editor accent (the paused game draws the same outline)', () => {
    expect(OUTLINE_COLORS.select).toBe(THEME.accent)
  })
})
