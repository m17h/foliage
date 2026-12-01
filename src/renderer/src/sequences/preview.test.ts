import { describe, expect, it } from 'vitest'
import { createEmptyScene, type Entity, type SceneDoc } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import type { SequenceComponent } from '@shared/sequence/format'
import { cameraView, pendingChanges, showSequence, worldMatrix } from './preview'
import { Vector3 } from 'three'

function scene(seq: SequenceComponent, mode: '2d' | '3d' = '3d'): SceneDoc {
  let doc = createEmptyScene('S')
  if (mode === '2d') doc = { ...doc, mode: '2d' }
  doc = addEntity(doc, { ...createEntity('box', { id: 'door' }), name: 'Door', transform: { position: [2, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } })
  doc = addEntity(doc, { ...createEntity('point-light', { id: 'lamp' }), name: 'Lamp' })
  doc = addEntity(doc, { ...createEntity('camera', { id: 'cam' }), name: 'Cam', transform: { position: [0, 2, 10], rotation: [0, 0, 0], scale: [1, 1, 1] } })
  doc = addEntity(doc, { ...createEntity('empty', { id: 'route' }), name: 'Route', transform: { position: [0, 3, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { path: { points: [[0, 0, 0], [10, 0, 0]], closed: false, curve: 'straight' } } as Entity['components'] })
  doc = addEntity(doc, { ...createEntity('empty', { id: 'seq' }), name: 'Seq', components: { sequence: seq } as Entity['components'] })
  return doc
}
const bases = (doc: SceneDoc) => new Map(doc.entities.map((e) => [e.id, e]))
const ent = (doc: SceneDoc, id: string) => doc.entities.find((e) => e.id === id)!

const door: SequenceComponent = {
  length: 2,
  tracks: [
    { target: 'door', property: 'rotation', keys: [{ time: 1, value: [0, 90, 0], ease: 'linear' }] },
    { target: 'lamp', property: 'light.intensity', keys: [{ time: 0, value: 0 }, { time: 2, value: 4, ease: 'linear' }] },
    { property: 'fade', keys: [{ time: 1, value: 1, ease: 'linear' }] },
  ],
}

describe('the sequence preview', () => {
  it('shows each track at the playhead in a copy; the document is untouched and unchanged objects keep their identity', () => {
    const doc = scene(door)
    const frame = showSequence(doc, 'seq', 0.5, bases(doc))
    expect(frame.doc).not.toBe(doc)
    expect(ent(frame.doc, 'door').transform.rotation).toEqual([0, 45, 0])
    expect((ent(frame.doc, 'lamp').components.light as { intensity: number }).intensity).toBeCloseTo(1)
    expect(frame.fade?.amount).toBeCloseTo(0.5)
    expect(ent(frame.doc, 'cam')).toBe(ent(doc, 'cam'))
    expect(ent(doc, 'door').transform.rotation).toEqual([0, 0, 0])
    // At 0 every track shows its start: the scene looks as it is.
    const start = showSequence(doc, 'seq', 0, bases(doc))
    expect(ent(start.doc, 'door').transform).toEqual(ent(doc, 'door').transform)
  })

  it('an object moved by hand since the preview began shows where it was put and is pending', () => {
    const doc = scene(door)
    const b = bases(doc)
    const moved = { ...doc, entities: doc.entities.map((e) => (e.id === 'door' ? { ...e, transform: { ...e.transform, rotation: [0, 30, 0] as [number, number, number] } } : e)) }
    const frame = showSequence(moved, 'seq', 0.5, b)
    expect(ent(frame.doc, 'door').transform.rotation).toEqual([0, 30, 0])
    expect(frame.pending).toEqual([{ id: 'door', name: 'Door', property: 'rotation', value: [0, 30, 0], base: [0, 0, 0] }])
    // A selected object without tracks is watched too (keying it makes its first track).
    const lampMoved = { ...doc, entities: doc.entities.map((e) => (e.id === 'cam' ? { ...e, transform: { ...e.transform, position: [1, 2, 10] as [number, number, number] } } : e)) }
    expect(pendingChanges(lampMoved, 'seq', door, b, ['cam']).map((p) => `${p.id}:${p.property}`)).toEqual(['cam:position'])
    expect(pendingChanges(lampMoved, 'seq', door, b, [])).toEqual([])
  })

  it('works out where the camera looks: a camera object, a path it travels, what it looks at, in 2D on the plane', () => {
    const seq: SequenceComponent = { length: 4, tracks: [{ property: 'camera', keys: [{ time: 0, follow: 'route', seconds: 2, ease: 'linear', lookAt: 'door' }] }] }
    const doc = scene(seq)
    const view = cameraView(doc, seq, 1)!
    expect(view.from[0]).toBeCloseTo(5)
    expect(view.from[1]).toBeCloseTo(3)
    expect(view.at).toEqual([2, 1, 0])
    const doc2 = scene(seq, '2d')
    const flat = cameraView(doc2, seq, 1)!
    expect(flat.flat).toBe(true)
    expect(flat.from[2]).toBe(10)
    // No camera track: nothing to look through.
    expect(cameraView(doc, door, 1)).toBeNull()
  })

  it('composes world matrices through parents', () => {
    let doc = createEmptyScene('S')
    doc = addEntity(doc, { ...createEntity('empty', { id: 'a' }), transform: { position: [1, 0, 0], rotation: [0, 90, 0], scale: [2, 2, 2] } })
    doc = addEntity(doc, { ...createEntity('empty', { id: 'b', parent: 'a' }), transform: { position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } })
    const p = new Vector3().setFromMatrixPosition(worldMatrix(doc, 'b')!)
    expect(p.x).toBeCloseTo(1)
    expect(p.z).toBeCloseTo(-2)
  })

  it('without a sequence it shows the document itself', () => {
    const doc = scene(door)
    expect(showSequence(doc, 'door', 1, bases(doc)).doc).toBe(doc)
  })
})
