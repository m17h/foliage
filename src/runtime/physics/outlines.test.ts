/**
 * Collider outlines for the "colliders" pictures: planned shapes drawn as
 * lines (the editor's picture) and the running game's colliders from Rapier
 * sorted into solid, trigger and one-way (the play picture), tiles included
 * unless left out.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { validateScene } from '@shared/scene'
import { shapeSegments } from './shape-outline'
import { colliderLines } from './debug-lines'
import { createTestGame, type TestGame } from '../testing'

/** The extent of a list of segments (x, y, z per point). */
function extent(seg: readonly number[]) {
  const xs = seg.filter((_, i) => i % 3 === 0)
  const ys = seg.filter((_, i) => i % 3 === 1)
  const zs = seg.filter((_, i) => i % 3 === 2)
  const r = (v: number) => Math.round(v * 1000) / 1000
  return { x: [r(Math.min(...xs)), r(Math.max(...xs))], y: [r(Math.min(...ys)), r(Math.max(...ys))], z: [r(Math.min(...zs)), r(Math.max(...zs))] }
}

describe('shape outlines (the editor picture)', () => {
  it('2D: a box is its rectangle, a capsule its rounded outline, all flat at z 0', () => {
    const box = shapeSegments({ kind: 'cuboid', hx: 1, hy: 0.5, hz: 0.25 }, true)
    expect(box.length).toBe(4 * 6)
    expect(extent(box)).toEqual({ x: [-1, 1], y: [-0.5, 0.5], z: [0, 0] })
    const capsule = shapeSegments({ kind: 'capsule', halfHeight: 0.5, radius: 0.3 }, true)
    expect(extent(capsule)).toEqual({ x: [-0.3, 0.3], y: [-0.8, 0.8], z: [0, 0] })
    const rounded = shapeSegments({ kind: 'roundCuboid', hx: 0.3, hy: 0.4, hz: 0.25, radius: 0.04 }, true)
    expect(extent(rounded)).toEqual({ x: [-0.34, 0.34], y: [-0.44, 0.44], z: [0, 0] })
  })

  it('2D: a ramp (convex hull) is its triangle; a ball its circle', () => {
    const ramp = shapeSegments({ kind: 'hull', points: new Float32Array([0, 0, -0.5, 1, 0, -0.5, 1, 1, -0.5, 0, 0, 0.5, 1, 0, 0.5, 1, 1, 0.5]) }, true)
    expect(ramp.length).toBe(3 * 6)
    expect(extent(shapeSegments({ kind: 'ball', radius: 0.5 }, true))).toEqual({ x: [-0.5, 0.5], y: [-0.5, 0.5], z: [0, 0] })
  })

  it('3D: a box has its twelve edges; a ball three rings; a big mesh only its bounds', () => {
    expect(shapeSegments({ kind: 'cuboid', hx: 1, hy: 1, hz: 1 }, false).length).toBe(12 * 6)
    expect(extent(shapeSegments({ kind: 'ball', radius: 2 }, false))).toEqual({ x: [-2, 2], y: [-2, 2], z: [-2, 2] })
    const n = 5000
    const vertices = new Float32Array(n * 9).map((_, i) => (i % 3 === 1 ? 0 : (i % 7) - 3))
    const indices = new Uint32Array(n * 3).map((_, i) => i)
    expect(shapeSegments({ kind: 'trimesh', vertices, indices }, false).length).toBe(12 * 6)
  })
})

let current: TestGame | null = null
afterEach(() => {
  current?.dispose()
  current = null
})

describe('the running game\'s colliders (the play picture)', () => {
  it('sorts colliders into solid, trigger and one-way, straight from physics', async () => {
    const parsed = validateScene({
      format: 'foliage.scene', version: 1, name: 't', mode: '2d',
      entities: [
        { id: 'floor', name: 'Floor', transform: { position: [0, -0.5, 0] }, components: { mesh: { shape: 'box' }, collider: { shape: 'box', size: [10, 1, 1] }, body: { kind: 'static' } } },
        { id: 'coin', name: 'Coin', transform: { position: [2, 2, 0] }, components: { mesh: { shape: 'sphere' }, collider: { shape: 'sphere', size: [0.5, 0.5, 0.5], trigger: true } } },
        { id: 'ledge', name: 'Ledge', transform: { position: [-2, 2, 0] }, components: { mesh: { shape: 'box' }, collider: { shape: 'box', size: [2, 0.3, 1] }, body: { kind: 'static' }, behaviors: { OneWayPlatform: {} } } },
        { id: 'off', name: 'Off', enabled: false, transform: { position: [4, 2, 0] }, components: { mesh: { shape: 'box' }, collider: { shape: 'box' }, body: { kind: 'static' } } },
      ],
    })
    if (!parsed.ok) throw new Error(parsed.error)
    current = await createTestGame(parsed.doc)
    current.step(1)
    const lines = colliderLines(current.physics)
    expect(extent(Array.from(lines.solid)).x).toEqual([-5, 5])
    expect(extent(Array.from(lines.solid)).y).toEqual([-1, 0])
    expect(extent(Array.from(lines.trigger)).x).toEqual([1.75, 2.25])
    expect(extent(Array.from(lines.oneWay)).x).toEqual([-3, -1])
  })
})
