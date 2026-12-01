/**
 * Joints in the editor: where the view draws a joint's points (the same
 * rules as the running game), the hinge limit arc, dragging a point into an
 * object's own space, the inspector's patches, and Find answering how
 * people ask for joints.
 */
import { describe, expect, it } from 'vitest'
import { Matrix4, Quaternion, Ray, Vector3 } from 'three'
import { validateScene, type SceneDoc } from '@shared/scene'
import { allHowTos } from '@/learn/howto'
import { searchHowTos } from '@/learn/search'
import '@/learn/entries'
import { docWorldMatrix, jointPlaceInDoc, limitArc, toLocal } from './geometry'
import { beginJointDrag, updateJointDrag } from '@/viewport/engine/joint-handles'

const doc = (entities: unknown[], mode: '2d' | '3d' = '3d'): SceneDoc => {
  const parsed = validateScene({ format: 'foliage.scene', mode, entities })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}
const near = (v: Vector3, x: number, y: number, z: number) => {
  expect(v.x).toBeCloseTo(x, 4)
  expect(v.y).toBeCloseTo(y, 4)
  expect(v.z).toBeCloseTo(z, 4)
}

describe('joint places', () => {
  it('reads world matrices through parents', () => {
    const d = doc([
      { id: 'a', transform: { position: [1, 0, 0], rotation: [0, 90, 0], scale: [2, 2, 2] } },
      { id: 'b', parent: 'a', transform: { position: [1, 0, 0] } },
    ])
    near(new Vector3().setFromMatrixPosition(docWorldMatrix(d, 'b')!), 1, 0, -2)
    expect(docWorldMatrix(d, 'nope')).toBe(null)
  })

  it('a hinge meets where its point is; a rope to an object ties to its center; a missing target says so', () => {
    const d = doc([
      { id: 'frame', transform: { position: [0, 1, 0] } },
      { id: 'door', transform: { position: [0.6, 1, 0], scale: [1, 2, 0.1] }, components: { joint: { kind: 'hinge', to: 'frame', anchor: [-0.5, 0, 0], limits: [0, 90] } } },
      { id: 'lamp', transform: { position: [5, 2, 0] }, components: { joint: { kind: 'rope', to: 'frame' } } },
      { id: 'lost', components: { joint: { kind: 'ball', to: 'gone' } } },
    ])
    const door = jointPlaceInDoc(d, 'door')!
    near(door.anchor, 0.1, 1, 0)
    near(door.other, 0.1, 1, 0)
    expect(door.otherAuto).toBe(true)
    near(door.axis!, 0, 1, 0)
    const lamp = jointPlaceInDoc(d, 'lamp')!
    near(lamp.other, 0, 1, 0)
    expect(lamp.startLength).toBeCloseTo(Math.hypot(5, 1))
    expect(jointPlaceInDoc(d, 'lost')!.missing).toBe(true)
    expect(jointPlaceInDoc(d, 'frame')).toBe(null)
  })

  it('2D: hinges turn around Z, world points keep the object’s depth', () => {
    const d = doc([{ id: 'arm', transform: { position: [1, 3, 4], rotation: [0, 0, 30] }, components: { joint: { kind: 'rope', targetAnchor: [0, 6, 9] } } }, { id: 'pin', transform: { position: [0, 0, 2] }, components: { joint: { kind: 'hinge', axis: [1, 0, 0] } } }], '2d')
    const rope = jointPlaceInDoc(d, 'arm')!
    near(rope.other, 0, 6, 4)
    expect(rope.startLength).toBeCloseTo(Math.hypot(1, 3))
    near(jointPlaceInDoc(d, 'pin')!.axis!, 0, 0, 1)
  })

  it('draws a hinge’s limit arc from the way the object lies', () => {
    const arc = limitArc(new Vector3(0, 0, 0), new Vector3(0, 1, 0), new Vector3(1, 0, 0), [0, 90], 1, 4)
    near(arc[1]!, 1, 0, 0)
    // +90° around +Y turns +X toward -Z.
    near(arc[arc.length - 2]!, 0, 0, -1)
  })
})

describe('dragging joint points', () => {
  it('moves the object’s point in its own space, and the hold point in the other object’s', () => {
    const owner = new Matrix4().compose(new Vector3(2, 0, 0), new Quaternion(), new Vector3(2, 2, 2))
    const target = new Matrix4().makeTranslation(0, 5, 0)
    const ray = (x: number, y: number) => new Ray(new Vector3(x, y, 10), new Vector3(0, 0, -1))
    const drag = beginJointDrag({ id: 'a', kind: 'anchor', world: new Vector3(2, 0, 0), handle: 0 }, { owner, target }, ray(2, 0), true, false, new Vector3(0, 0, -1))
    expect(updateJointDrag(drag, ray(3, 1), 0)).toEqual({ anchor: [0.5, 0.5, 0] })
    const hold = beginJointDrag({ id: 'a', kind: 'other', world: new Vector3(0, 5, 0), handle: 1 }, { owner, target }, ray(0, 5), true, false, new Vector3(0, 0, -1))
    expect(updateJointDrag(hold, ray(1, 6), 0.5)).toEqual({ targetAnchor: [1, 1, 0] })
    expect(toLocal(new Vector3(1, 2, 3), null, false)).toEqual([1, 2, 3])
  })
})

describe('Find', () => {
  it('answers how people ask for joints, chains and rope bridges', () => {
    const entries = allHowTos()
    const first = (q: string, mode: '2d' | '3d' = '3d') => searchHowTos(entries, q, { mode })[0]?.entry.id
    expect(first('swinging door')).toBe('physics.joint')
    expect(first('hinge')).toBe('physics.joint')
    expect(first('pendulum')).toBe('physics.joint')
    expect(first('rope bridge')).toBe('world.rope-bridge')
    expect(first('hanging chain')).toBe('world.chain')
  })
})
