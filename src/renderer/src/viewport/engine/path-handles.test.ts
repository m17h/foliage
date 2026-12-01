import { describe, expect, it } from 'vitest'
import { Matrix4, Quaternion, Ray, Vector3 } from 'three'
import type { PathComponent } from '@shared/path/format'
import { beginPathDrag, dragPlane, dragTarget, pathHandleSpots, pickHandleSpot, segmentDistance, toPathSpace, updatePathDrag } from './path-handles'

const line: PathComponent = { points: [[0, 0, 0], [2, 0, 0], [4, 0, 0]], closed: false, curve: 'straight' }
const down = (x: number, z: number, y = 10) => new Ray(new Vector3(x, y, z), new Vector3(0, -1, 0))
const into = (x: number, y: number) => new Ray(new Vector3(x, y, 10), new Vector3(0, 0, -1))

describe('path handles', () => {
  it('has a handle per point, a "+" per line and one past each end of an open path', () => {
    const spots = pathHandleSpots(line)
    expect(spots.filter((s) => s.kind === 'point')).toHaveLength(3)
    expect(spots.filter((s) => s.kind === 'insert').map((s) => [s.index, s.local])).toEqual([[1, [1, 0, 0]], [2, [3, 0, 0]]])
    expect(spots.filter((s) => s.kind === 'extend').map((s) => s.index)).toEqual([0, 3])
    const loop = pathHandleSpots({ ...line, closed: true })
    expect(loop.filter((s) => s.kind === 'insert')).toHaveLength(3)
    expect(loop.filter((s) => s.kind === 'extend')).toHaveLength(0)
  })

  it('picks the nearest handle in reach, points before "+" handles', () => {
    const screen = [
      { kind: 'insert' as const, x: 100, y: 100 },
      { kind: 'point' as const, x: 104, y: 100 },
      { kind: 'point' as const, x: 300, y: 300 },
    ]
    expect(pickHandleSpot(screen, 101, 100)).toBe(1)
    expect(pickHandleSpot(screen, 93, 100)).toBe(0)
    expect(pickHandleSpot(screen, 200, 200)).toBe(-1)
  })

  it('drags on the ground in 3D, up and down with Shift, and on the plane in 2D, snapping to the grid', () => {
    const at = new Vector3(2, 1, 0)
    const ground = dragPlane(at, false, false, new Vector3(0, -1, -1))
    expect(dragTarget(down(3.2, 1.9), ground, new Vector3(), false, false, 0, at)!.toArray()).toEqual([3.2, 1, 1.9])
    expect(dragTarget(down(3.2, 1.9), ground, new Vector3(), false, false, 0.5, at)!.toArray()).toEqual([3, 1, 2])
    const upright = dragPlane(at, false, true, new Vector3(0, 0, -1))
    const sideways = new Ray(new Vector3(5, 3.3, 10), new Vector3(0, 0, -1))
    expect(dragTarget(sideways, upright, new Vector3(), false, true, 0.5, at)!.toArray()).toEqual([2, 3.5, 0])
    const plane2d = dragPlane(new Vector3(1, 1, 0), true, false, new Vector3(0, 0, -1))
    expect(dragTarget(into(2.26, -0.74), plane2d, new Vector3(), true, false, 0.5, new Vector3(1, 1, 0))!.toArray()).toEqual([2.5, -0.5, 0])
  })

  it('brings world points into the path object\'s own space (moved, turned, scaled)', () => {
    const m = new Matrix4().compose(new Vector3(10, 0, 0), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2), new Vector3(2, 2, 2))
    expect(toPathSpace(new Vector3(10, 0, -4), m)).toEqual([2, 0, 0])
  })

  it('a drag on a "+" adds the point there and moves it; a drag on a point moves it', () => {
    const matrix = new Matrix4()
    const spots = pathHandleSpots(line)
    const plus = spots.find((s) => s.kind === 'insert' && s.index === 1)!
    const drag = beginPathDrag({ id: 'p', spot: plus, world: new Vector3(1, 0, 0), path: line, matrix }, down(1, 0), false, false, new Vector3(0, -1, 0))
    expect(drag.added).toBe(true)
    expect(drag.base.points).toHaveLength(4)
    const moved = updatePathDrag(drag, down(1, -2), 0)!
    expect(moved.points[1]).toEqual([1, 0, -2])
    expect(moved.points).toHaveLength(4)
    const end = spots.find((s) => s.kind === 'point' && s.index === 2)!
    const move = beginPathDrag({ id: 'p', spot: end, world: new Vector3(4, 0, 0), path: line, matrix }, down(4.1, 0), false, false, new Vector3(0, -1, 0))
    expect(move.added).toBe(false)
    // The grab offset keeps the point where it was under the pointer.
    expect(updatePathDrag(move, down(5.1, 0), 0)!.points[2]).toEqual([5, 0, 0])
  })

  it('measures pointer distance to a line on screen', () => {
    expect(segmentDistance(5, 3, 0, 0, 10, 0)).toBe(3)
    expect(segmentDistance(-4, 3, 0, 0, 10, 0)).toBe(5)
  })
})
