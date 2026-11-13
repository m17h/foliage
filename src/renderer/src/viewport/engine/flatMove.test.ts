import { describe, expect, it } from 'vitest'
import { Matrix4, Quaternion, Vector3 } from 'three'
import { dragEntity } from './gizmoDrag'
import { FlatMove, offsetTransforms } from './flatMove'

const entity = (id: string, position: [number, number, number], parent: Matrix4 | null = null) =>
  dragEntity(id, { position, rotation: [0, 0, 0], scale: [1, 1, 1] }, parent, new Vector3(...position).applyMatrix4(parent ?? new Matrix4()))

describe('flat move', () => {
  it('never changes depth', () => {
    const t = offsetTransforms([entity('a', [1, 2, -5])], 3, -1)
    expect(t.get('a')!.position).toEqual([4, 1, -5])
    expect(t.get('a')!.rotation).toBeUndefined()
  })

  it('converts the world offset into the parent space', () => {
    // Parent rotated 90° around Z and moved: a world move along +X is local -Y.
    const parent = new Matrix4().compose(new Vector3(10, 0, 0), new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2), new Vector3(1, 1, 1))
    const t = offsetTransforms([entity('a', [0, 0, 0], parent)], 2, 0)
    const [x, y, z] = t.get('a')!.position!
    expect(x).toBeCloseTo(0)
    expect(y).toBeCloseTo(-2)
    expect(z).toBeCloseTo(0)
  })

  it('constrains to an axis and locks the dominant direction with Shift', () => {
    const e = entity('a', [0, 0, 0])
    const box = { minX: -0.5, minY: -0.5, maxX: 0.5, maxY: 0.5 }
    expect(new FlatMove([e], box, { x: 0, y: 0 }, [], 'x').update(1.2, 3, null).transforms.get('a')!.position).toEqual([1.2, 0, 0])
    expect(new FlatMove([e], box, { x: 0, y: 0 }, [], null).update(1.2, 3, null, true).transforms.get('a')!.position).toEqual([0, 3, 0])
  })

  it('snaps to objects and reports guides; moves every selected entity by the same offset', () => {
    const a = entity('a', [0, 0, 0])
    const b = entity('b', [5, 1, 2])
    const move = new FlatMove([a, b], { minX: -0.5, minY: -0.5, maxX: 0.5, maxY: 0.5 }, { x: 0, y: 0 }, [{ minX: 2, minY: 0, maxX: 3, maxY: 1 }], null)
    const result = move.update(2.47, 0.03, { grid: 0, objects: true, threshold: 0.1 })
    expect(result.dx).toBeCloseTo(2.5)
    expect(result.transforms.get('a')!.position).toEqual([2.5, 0.03, 0])
    expect(result.transforms.get('b')!.position).toEqual([7.5, 1.03, 2])
    expect(result.guides.length).toBeGreaterThan(0)
  })
})
