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

  it('fits flat ground as the orthographic window resizes and the view turns', async () => {
    t = await createTestGame(scene({ projection: 'orthographic', orthoSize: 5 }, {
      pitch: 30, height: 10, lookHeight: 1, lookAhead: 0, turnAction: 'primary',
      useBounds: true, minX: -12, maxX: 12, minZ: -14, maxZ: 14,
    }))
    const camera = t.game.camera as OrthographicCamera
    const cam = t.world.getEntity('cam')!
    const aim = (heading: number) => cam.position.clone().sub(angleOffset(30, heading, 40))
    camera.left = -10
    camera.right = 10
    t.world.getEntity('hero')!.position.set(7, 0, 8)
    t.step(120)
    // Twenty meters wide, twenty deep at this pitch. Looking one meter
    // above the ground moves the center of its footprint north by cot(30).
    expect(aim(0).x).toBeCloseTo(2)
    expect(aim(0).z).toBeCloseTo(4 + Math.sqrt(3))
    camera.left = -5
    camera.right = 5
    t.step()
    expect(aim(0).x).toBeCloseTo(7)
    t.input.applySynthetic([{ kind: 'action', id: 'primary', value: true }])
    t.step(90)
    expect(aim(90).x).toBeCloseTo(2 + Math.sqrt(3))
    expect(aim(90).z).toBeCloseTo(8)
    expect(t.errors).toEqual([])
  })

  it('centers a small level, even with its edges entered in reverse order', async () => {
    t = await createTestGame(scene({ projection: 'orthographic', orthoSize: 5 }, {
      pitch: 45, height: 10, lookHeight: 1, useBounds: true, minX: 3, maxX: -1, minZ: 1, maxZ: -2,
    }))
    t.step()
    const aim = t.world.getEntity('cam')!.position.clone().sub(angleOffset(45, 0, 40))
    expect(aim.x).toBeCloseTo(1)
    expect(aim.z).toBeCloseTo(0.5)
  })

  it.each(['perspective', 'orthographic'])('keeps the target on screen at diagonal corners and after jumps in %s', async projection => {
    t = await createTestGame(scene({ projection, orthoSize: 5, fov: 45 }, {
      pitch: 45, heading: 45, height: 8, lookHeight: 1, lookAhead: 6, smoothing: 1,
      useBounds: true, minX: -12, maxX: 12, minZ: -12, maxZ: 12,
    }))
    const camera = t.game.camera as PerspectiveCamera | OrthographicCamera
    const hero = t.world.getEntity('hero')!
    for (const [x, z] of [[12, 12], [12, -12], [-12, -12], [-12, 12]] as const) {
      hero.position.set(x, 0, z)
      for (const steps of [1, 10, 120]) {
        t.step(steps)
        camera.updateWorldMatrix(true, false)
        const projected = new Vector3(x, 1, z).project(camera)
        expect(Math.max(Math.abs(projected.x), Math.abs(projected.y))).toBeLessThanOrEqual(0.75001)
        expect(Math.abs(projected.z)).toBeLessThan(1)
      }
    }
    expect(t.errors).toEqual([])
  })
})

describe('AngleCamera shakes', () => {
  it('across the view from any heading, without turning, and comes back to rest', async () => {
    t = await createTestGame(scene({ projection: 'orthographic', orthoSize: 5 }, { pitch: 50, heading: 45, height: 12, lookAhead: 0, smoothing: 40 }))
    t.step(120)
    const cam = t.world.getEntity('cam')!
    const rest = cam.position.clone()
    const turned = cam.quaternion.clone()
    const depth = new Vector3(0, 0, -1).applyQuaternion(turned)
    t.game.events.emit('camera-shake', { strength: 0.3, seconds: 0.3 })
    let most = 0
    for (let i = 0; i < 17; i++) {
      t.step(1)
      const moved = cam.position.clone().sub(rest)
      most = Math.max(most, moved.length())
      expect(Math.abs(moved.dot(depth))).toBeLessThan(1e-3)
      expect(cam.quaternion.angleTo(turned)).toBeLessThan(1e-4)
    }
    expect(most).toBeGreaterThan(0.15)
    t.step(10)
    expect(cam.position.distanceTo(rest)).toBeLessThan(1e-3)
    expect(t.errors).toEqual([])
  })
})

describe('AngleCamera sees through what is in the way', () => {
  it.each([false, true])('fades only models blocking the hero with bounds %s', async useBounds => {
    const { buildStocky } = await import('../../scripts/test-models.mjs')
    const bytes = buildStocky() as Uint8Array
    const modelIO = {
      async fetchBinary(url: string): Promise<ArrayBuffer> {
        if (!url.split('?')[0]!.endsWith('house.glb')) throw new Error('file not found')
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      },
    }
    const doc = scene({ projection: 'orthographic', orthoSize: 5 }, { pitch: 45, heading: 0, height: 10, lookHeight: 1, lookAhead: 0, smoothing: 40, fadedOpacity: 0.3, useBounds, minX: 0 })
    // A narrow blocker directly in front of the hero. At the west edge,
    // a ray to the camera's center would miss it.
    doc.entities.push({ id: 'house', name: 'House', transform: { position: [0, 0, 3] }, components: { model: { file: 'assets/house.glb' }, collider: { shape: 'box', size: [0.4, 6, 2] }, body: { kind: 'static' } } } as never)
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
