/**
 * AngleCamera (2.5D, isometric-style and top-down 3D): a fixed view from above that follows the
 * player, eases after it and shows the same world height on any camera.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { OrthographicCamera, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { createTestGame, type TestGame } from './testing'
import { angleOffset, distanceForHeight } from './builtin/AngleCamera'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

function scene(camera: Record<string, unknown>, params: Record<string, unknown> = {}) {
  return {
    format: 'foliage.scene',
    name: 'Angle',
    mode: '3d',
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 5, 10] }, components: { camera, behaviors: { AngleCamera: params } } },
      { id: 'hero', name: 'Hero', transform: { position: [0, 0, 0] }, components: { mesh: { shape: 'capsule' }, tags: ['player'] } },
    ],
  }
}

describe('AngleCamera', () => {
  it('places the camera at the angle and heading asked, around the point it looks at', () => {
    const o = angleOffset(45, 0, 10)
    expect(o.y).toBeCloseTo(10 * Math.SQRT1_2, 5)
    expect(o.z).toBeCloseTo(10 * Math.SQRT1_2, 5)
    expect(o.x).toBeCloseTo(0, 5)
    // Turned 90: from the east (+X).
    const e = angleOffset(30, 90, 10)
    expect(e.x).toBeCloseTo(10 * Math.cos(Math.PI / 6), 5)
    expect(e.y).toBeCloseTo(5, 5)
    // Straight down is clamped just short of 90 so lookAt keeps a direction.
    expect(angleOffset(90, 0, 10).y).toBeLessThan(10)
    expect(distanceForHeight(60, 10)).toBeCloseTo(5 / Math.tan(Math.PI / 6), 5)
  })

  it('follows the player from a fixed angle (orthographic: zoomed to the view height) and eases after it', async () => {
    t = await createTestGame(scene({ projection: 'orthographic', orthoSize: 5 }, { pitch: 50, heading: 45, height: 12, lookHeight: 1, lookAhead: 0, smoothing: 10 }))
    t.step(2)
    const camera = t.game.camera as OrthographicCamera
    expect(camera).toBeInstanceOf(OrthographicCamera)
    // 12 m tall view from an orthoSize of 5 (10 m): zoomed out to 10/12.
    expect(camera.zoom).toBeCloseTo(10 / 12, 3)
    const cam = t.world.getEntity('cam')!
    const look = new Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new Quaternion()))
    // Looking down at 50 degrees.
    expect(Math.asin(-look.y) * 180 / Math.PI).toBeCloseTo(50, 0)
    // Its direction never changes while the hero runs; it catches up.
    const hero = t.world.getEntity('hero')!
    hero.position.set(8, 0, -3)
    t.step(5)
    const mid = cam.position.clone()
    t.step(120)
    const end = cam.position.clone()
    const offset = end.clone().sub(new Vector3(8, 1, -3))
    expect(offset.clone().normalize().dot(angleOffset(50, 45, 1))).toBeCloseTo(1, 4)
    expect(mid.distanceTo(end)).toBeGreaterThan(0.5)
    const after = new Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new Quaternion()))
    expect(after.dot(look)).toBeCloseTo(1, 4)
    expect(t.errors).toEqual([])
  })

  it('moves a perspective camera to the distance that shows the view height', async () => {
    t = await createTestGame(scene({ projection: 'perspective', fov: 40 }, { pitch: 60, height: 10, lookHeight: 0, lookAhead: 0 }))
    t.step(2)
    expect(t.game.camera).toBeInstanceOf(PerspectiveCamera)
    expect(t.world.getEntity('cam')!.position.length()).toBeCloseTo(distanceForHeight(40, 10), 1)
    expect(t.errors).toEqual([])
  })
})

describe('AngleCamera sees through what is in the way', () => {
  it('draws a model with collision between the camera and the hero see-through, and solid again once it no longer hides the hero', async () => {
    const { buildStocky } = await import('../../scripts/test-models.mjs')
    const bytes = buildStocky() as Uint8Array
    const modelIO = {
      async fetchBinary(url: string): Promise<ArrayBuffer> {
        if (!url.split('?')[0]!.endsWith('house.glb')) throw new Error('file not found')
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      },
    }
    const doc = scene({ projection: 'orthographic', orthoSize: 5 }, { pitch: 45, heading: 0, height: 10, lookHeight: 1, lookAhead: 0, smoothing: 40, fadedOpacity: 0.3 })
    // A "house" (a model with a big collider) on the line from the hero toward the camera (+Z, up).
    doc.entities.push({ id: 'house', name: 'House', transform: { position: [0, 0, 3] }, components: { model: { file: 'assets/house.glb' }, collider: { shape: 'box', size: [4, 6, 2] }, body: { kind: 'static' } } } as never)
    t = await createTestGame(doc, [], { modelIO })
    for (let i = 0; i < 60 && !t.world.getEntity('house')!.model?.ready; i++) {
      await new Promise((r) => setTimeout(r, 10))
      t.step(1)
    }
    t.step(60)
    const house = t.world.getEntity('house')!
    expect(house.model!.opacity).toBeLessThan(0.4)
    // The hero walks far to the side: the house no longer hides it and comes back.
    t.world.getEntity('hero')!.position.set(12, 0, 0)
    t.step(90)
    expect(house.model!.opacity).toBe(1)
    expect(t.errors).toEqual([])
  })
})
