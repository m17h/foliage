import { describe, expect, it } from 'vitest'
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import type { EntityPose } from '@shared/play'
import { movedDuringPlay, scenePoseOf, startFromGame, withChannels } from './start-pose'

const IDENTITY = new Matrix4().toArray()

function pose(local: { position: [number, number, number]; rotation?: [number, number, number]; scale?: [number, number, number] }, parentWorld = new Matrix4(), extra: Partial<EntityPose> = {}): EntityPose {
  const rotation = local.rotation ?? [0, 0, 0]
  const scale = local.scale ?? [1, 1, 1]
  const q = new Quaternion().setFromEuler(new Euler(...(rotation.map((d) => MathUtils.degToRad(d)) as [number, number, number]), 'XYZ'))
  const world = parentWorld.clone().multiply(new Matrix4().compose(new Vector3(...local.position), q, new Vector3(...scale)))
  const p = new Vector3()
  const wq = new Quaternion()
  const s = new Vector3()
  world.decompose(p, wq, s)
  return {
    local: { position: local.position, rotation, scale },
    world: { position: [p.x, p.y, p.z], quaternion: [wq.x, wq.y, wq.z, wq.w], scale: [s.x, s.y, s.z] },
    parent: null,
    parentWorld: parentWorld.toArray(),
    bounds: { min: [p.x - 0.5, p.y - 0.5, p.z - 0.5], max: [p.x + 0.5, p.y + 0.5, p.z + 0.5] },
    ...extra,
  }
}

describe('start pose from the paused game', () => {
  it('same parent as the scene file: the local pose as it is', () => {
    expect(startFromGame(pose({ position: [12.3, 0, 4.1], rotation: [0, 30, 0] }))).toEqual({ position: [12.3, 0, 4.1], rotation: [0, 30, 0], scale: [1, 1, 1] })
  })

  it('hung elsewhere by game code: relative to the scene file parent in the game', () => {
    // The game carries the crate in the player's hand at (5, 1, 0); the file keeps it at the top level.
    const hand = new Matrix4().makeTranslation(5, 1, 0)
    const p = pose({ position: [0, 0.5, 0] }, hand, { sceneParent: null, sceneParentWorld: IDENTITY })
    expect(startFromGame(p).position).toEqual([5, 1.5, 0])
  })

  it('the file parent is gone from the game: its saved world place is used', () => {
    const hand = new Matrix4().makeTranslation(5, 1, 0)
    const p = pose({ position: [0, 0, 0] }, hand, { sceneParent: 'shelf' })
    const shelfSaved = new Matrix4().makeTranslation(2, 0, 0)
    expect(startFromGame(p, shelfSaved).position).toEqual([3, 1, 0])
  })

  it('scene pose: local channels and the parent world the handles drag in', () => {
    const parent = new Matrix4().makeTranslation(0, 10, 0)
    const result = scenePoseOf(pose({ position: [1, 0, 0] }, parent))
    expect(result.local.position).toEqual([1, 0, 0])
    expect(new Vector3().setFromMatrixPosition(result.parentWorld).y).toBe(10)
  })

  it('withChannels moves the pose (and its bounds) like the game will', () => {
    const p = pose({ position: [0, 0, 0] })
    const next = withChannels(p, { position: [3, 0, 0] })
    expect(next.world.position).toEqual([3, 0, 0])
    expect(next.local.position).toEqual([3, 0, 0])
    expect(next.bounds?.min[0]).toBeCloseTo(2.5)
    const turned = withChannels(p, { rotation: [0, 90, 0] })
    expect(turned.local.rotation[1]).toBeCloseTo(90)
    expect(withChannels(p, {})).toBe(p)
  })

  it('"moved during play" past 1 mm or 0.1°, never for the same turn written another way', () => {
    const saved = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }
    expect(movedDuringPlay(saved, { ...saved, position: [0.0005, 0, 0] })).toBe(false)
    expect(movedDuringPlay(saved, { ...saved, position: [0.01, 0, 0] })).toBe(true)
    expect(movedDuringPlay(saved, { ...saved, rotation: [0, 0.5, 0] })).toBe(true)
    expect(movedDuringPlay(saved, { ...saved, rotation: [0, 360, 0] })).toBe(false)
    expect(movedDuringPlay({ ...saved, rotation: [0, 0, 0] }, { ...saved, rotation: [180, 180, 180] })).toBe(false)
  })
})
