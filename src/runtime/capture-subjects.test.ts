import { Box3, Group, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { CAPTURE_SUBJECT_LIMIT } from '@shared/play'
import { projectSubjects } from './capture-subjects'
import type { EntityImpl } from './world'

function actor(name: string, x = 0, z = -10, model = false): EntityImpl {
  const object3D = new Group()
  object3D.position.set(x, 0, z)
  const object = new Group()
  object.position.set(0, 1, 0)
  object.scale.set(1, 2, 1)
  object3D.add(object)
  object3D.updateMatrixWorld()
  const localBounds = (b: Box3) => b.set(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 2, 0.5))
  return {
    object3D, active: true, hasTag: () => false, instances: [{ name, live: true }],
    ...(model ? { model: { object, opacity: 1, view: { localBounds } } } : { sprite: { object, opacity: 1 } }),
  } as unknown as EntityImpl
}

describe('Play picture subjects', () => {
  it('recognizes custom characters by tags and built-in enemy models by their behavior', () => {
    const camera = new OrthographicCamera(-8, 8, 4, -4, 0.1, 100)
    const tagged = ['enemy', 'hazard', 'player'].map((tag) => {
      const e = actor('Custom')
      e.hasTag = (name) => name === tag
      return e
    })
    const points = projectSubjects([...tagged, actor('Enemy', 1, -10, true)], camera)
    expect(points.map((p) => p.kind)).toEqual(['player', 'enemy', 'hazard', 'enemy'])
  })

  it('uses the center of the art, including a raised pivot, and skips inactive, invisible and off-screen objects', () => {
    const camera = new OrthographicCamera(-8, 8, 4, -4, 0.1, 100)
    const hidden = actor('Enemy')
    hidden.object3D.visible = false
    const inactive = actor('Hazard')
    Object.defineProperty(inactive, 'active', { value: false })
    expect(projectSubjects([
      actor('Enemy', 4), actor('PlatformerCharacter', -4), actor('Hazard', 0, -10, true),
      hidden, inactive, actor('Pickup'), actor('Enemy', -10), actor('Enemy', 0, 10),
    ], camera)).toEqual([
      { kind: 'player', x: 0.25, y: 0.375, height: 0.25 },
      { kind: 'enemy', x: 0.75, y: 0.375, height: 0.25 },
      { kind: 'hazard', x: 0.5, y: 0.375, height: 0.25 },
    ])
  })

  it('reserves a slot for the player in a crowd and scales distant actors to the lens', () => {
    const camera = new PerspectiveCamera(90, 1, 0.1, 100)
    const actors = Array.from({ length: 20 }, () => actor('Enemy'))
    const points = projectSubjects([...actors, actor('ThirdPersonCharacter', 0, -20)], camera)
    expect(points).toHaveLength(CAPTURE_SUBJECT_LIMIT)
    expect(points[0]?.kind).toBe('player')
    expect(points[0]?.height).toBeCloseTo(0.05)
    expect(points[1]?.height).toBeCloseTo(0.1)
  })
})
