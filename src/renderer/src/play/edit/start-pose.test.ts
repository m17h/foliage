import { describe, expect, it } from 'vitest'
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import type { EntityPose } from '@shared/play'
import { movedDuringPlay, roundedStart, scenePoseOf, startFromGame, tidyDragged, withChannels } from './start-pose'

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

  it('"moved during play" past 3 cm or 1°, never for the same turn written another way', () => {
    const saved = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }
    expect(movedDuringPlay(saved, { ...saved, position: [0.0005, 0, 0] })).toBe(false)
    // A character resting a little above its start (its physics gap), or the ground's 4 cm lift: not a move.
    expect(movedDuringPlay(saved, { ...saved, position: [0, 0.02, 0] })).toBe(false)
    expect(movedDuringPlay(saved, { ...saved, position: [0.05, 0, 0] })).toBe(true)
    expect(movedDuringPlay(saved, { ...saved, rotation: [0, 0.5, 0] })).toBe(false)
    expect(movedDuringPlay(saved, { ...saved, rotation: [0, 5, 0] })).toBe(true)
    expect(movedDuringPlay(saved, { ...saved, rotation: [0, 360, 0] })).toBe(false)
    expect(movedDuringPlay({ ...saved, rotation: [0, 0, 0] }, { ...saved, rotation: [180, 180, 180] })).toBe(false)
  })

  it('things that bob and spin in place by their own behaviors are not "moved"; carried away they are', () => {
    const saved = { position: [0, 1, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }
    // A pickup bobbing 15 cm and spinning.
    expect(movedDuringPlay(saved, { ...saved, position: [0, 1.15, 0], rotation: [0, 137, 0] }, { animated: true })).toBe(false)
    expect(movedDuringPlay(saved, { ...saved, position: [2, 1, 0] }, { animated: true })).toBe(true)
    expect(movedDuringPlay(saved, { ...saved, position: [1, 1, 0] }, { animated: true, animatedReach: 1.5 })).toBe(false)
  })

  it('starts made by hand keep tidy numbers', () => {
    const t = roundedStart({ position: [5.4414, -0.0306, 0.3999], rotation: [0, 12.3456, -0.0027], scale: [1.0001, 0.8, 1] })
    expect(t).toEqual({ position: [5.44, -0.03, 0.4], rotation: [0, 12.3, 0], scale: [1, 0.8, 1] })
    // 2D pixel art: whole pixels (16 per unit).
    expect(roundedStart({ position: [3.03, 1.97, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, 1 / 16).position).toEqual([3, 2, 0])
  })

  it('a drag writes tidy values, and only the axes the handle moved', () => {
    const saved = { position: [1, 0.4, -2] as [number, number, number], rotation: [0, 30, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }
    // In the game the crate rests 0.1 mm lower than saved; the handle moved X only.
    const start = { ...saved, position: [1, 0.3999, -2] as [number, number, number] }
    expect(tidyDragged({ position: [2.34567, 0.3999, -2] }, start, saved, { position: 0.01, snapped: false })).toEqual({ position: [2.35, 0.4, -2] })
    // Snapped values stay exactly on the grid (1/16 in 2D pixel art).
    expect(tidyDragged({ position: [2.0625, 0.3999, -2] }, start, saved, { position: 0.01, snapped: true })).toEqual({ position: [2.0625, 0.4, -2] })
    // A turn around Y: the float noise on X and Z goes.
    expect(tidyDragged({ rotation: [0.00001, 47.123, -0.0027] }, saved, saved, { position: 0.01, snapped: false })).toEqual({ rotation: [0, 47.1, 0] })
    // It fell 2 m while playing: an X drag makes where it is the start of the whole position.
    const fallen = { ...saved, position: [1, -1.6, -2] as [number, number, number] }
    expect(tidyDragged({ position: [3, -1.6, -2] }, fallen, saved, { position: 0.01, snapped: false })).toEqual({ position: [3, -1.6, -2] })
  })
})
