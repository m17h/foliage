import { describe, expect, it } from 'vitest'
import { parseScene, serializeScene, validateScene, type SceneDoc } from '../scene'
import { PathCurve, pathPolyline } from './geometry'
import { defaultPath, pathOf, type PathComponent } from './format'
import { extendPoint, insertPathPoint, movePathPoint, removePathPoint, spanCount, spanMiddle } from './edit'

const near = (a: readonly number[], b: readonly number[], eps = 1e-6) => {
  expect(a.length).toBe(b.length)
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, -Math.log10(eps)))
}

describe('path geometry', () => {
  it('measures and samples a straight open path', () => {
    const c = new PathCurve({ points: [[0, 0, 0], [3, 0, 0], [3, 4, 0]] })
    expect(c.length).toBeCloseTo(7)
    expect(c.stops).toEqual([0, 3, 7])
    near(c.pointAt(1.5), [1.5, 0, 0])
    near(c.pointAt(5), [3, 2, 0])
    near(c.directionAt(1), [1, 0, 0])
    near(c.directionAt(4), [0, 1, 0])
    // Open paths clamp.
    near(c.pointAt(-5), [0, 0, 0])
    near(c.pointAt(99), [3, 4, 0])
    near(c.directionAt(99), [0, 1, 0])
    near(c.pointAtFraction(0.5), [3, 0.5, 0])
  })

  it('wraps a closed loop and counts its closing line', () => {
    const c = new PathCurve({ points: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]], closed: true })
    expect(c.length).toBeCloseTo(8)
    expect(c.closed).toBe(true)
    near(c.pointAt(7), [0, 1, 0])
    near(c.pointAt(9), [1, 0, 0])
    near(c.pointAt(-1), [0, 1, 0])
    near(c.directionAt(7.5), [0, -1, 0])
    expect(c.stops).toEqual([0, 2, 4, 6])
  })

  it('a loop of two points is just a line', () => {
    const c = new PathCurve({ points: [[0, 0, 0], [2, 0, 0]], closed: true })
    expect(c.closed).toBe(false)
    expect(c.length).toBeCloseTo(2)
  })

  it('smooth paths pass through every point and are a little longer than straight ones', () => {
    const points: [number, number, number][] = [[0, 0, 0], [2, 2, 0], [4, 0, 0], [6, 2, 0]]
    const straight = new PathCurve({ points })
    const smooth = new PathCurve({ points, curve: 'smooth' })
    expect(smooth.length).toBeGreaterThan(straight.length)
    expect(smooth.length).toBeLessThan(straight.length * 1.25)
    smooth.stops.forEach((d, i) => near(smooth.pointAt(d), points[i]!, 1e-6))
    // No overshoot: stays inside the points' bounds (centripetal Catmull-Rom).
    for (const p of smooth.line) {
      expect(p[1]).toBeGreaterThan(-0.35)
      expect(p[1]).toBeLessThan(2.35)
    }
    // The direction turns gradually (no corner at a point).
    const d1 = smooth.directionAt(smooth.stops[1]! - 0.05)
    const d2 = smooth.directionAt(smooth.stops[1]! + 0.05)
    expect(d1[0] * d2[0] + d1[1] * d2[1]).toBeGreaterThan(0.95)
  })

  it('a smooth closed loop is round: four points on a circle make a near circle', () => {
    const c = new PathCurve({ points: [[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0]], closed: true, curve: 'smooth' })
    expect(c.length).toBeGreaterThan(4 * Math.SQRT2 * 1.03) // rounder than the square through them
    expect(c.length).toBeLessThan(2 * Math.PI * 1.05)
    // Ends back where it started, with the same heading.
    near(c.pointAt(c.length), c.pointAt(0))
    const a = c.directionAt(0.01)
    const b = c.directionAt(c.length - 0.01)
    expect(a[0] * b[0] + a[1] * b[1]).toBeGreaterThan(0.95) // as smooth as at any other point (sampled every ~7°)
  })

  it('finds the closest point and how far along it is', () => {
    const c = new PathCurve({ points: [[0, 0, 0], [4, 0, 0], [4, 4, 0]] })
    const hit = c.closest([2, 1, 0])
    near(hit.point, [2, 0, 0])
    expect(hit.distance).toBeCloseTo(2)
    expect(hit.offset).toBeCloseTo(1)
    expect(c.closest([5, 3, 0]).distance).toBeCloseTo(7)
    expect(c.closest([-3, 0, 0]).distance).toBe(0)
  })

  it('works in 3D and with a transform (world space)', () => {
    const c = new PathCurve({ points: [[0, 0, 0], [0, 0, -2], [0, 3, -2]] }, (p) => [p[0] * 2 + 10, p[1], p[2] * 2])
    expect(c.length).toBeCloseTo(4 + 3)
    near(c.pointAt(0), [10, 0, 0])
    near(c.pointAt(2), [10, 0, -2])
    near(c.corners[2]!, [10, 3, -4])
  })

  it('survives repeated and too few points', () => {
    expect(new PathCurve({ points: [] }).length).toBe(0)
    near(new PathCurve({ points: [] }).pointAt(3), [0, 0, 0])
    const one = new PathCurve({ points: [[1, 2, 3]] })
    expect(one.length).toBe(0)
    near(one.pointAt(5), [1, 2, 3])
    near(one.directionAt(0), [1, 0, 0])
    const dup = new PathCurve({ points: [[0, 0, 0], [0, 0, 0], [1, 0, 0], [1, 0, 0]], curve: 'smooth' })
    expect(dup.length).toBeCloseTo(1)
    expect(dup.line.every((p) => p.every(Number.isFinite))).toBe(true)
  })

  it('waypoints: corners for straight paths, even steps for smooth ones, there and back for open paths', () => {
    const straight = new PathCurve({ points: [[0, 0, 0], [2, 0, 0], [2, 2, 0]] })
    expect(straight.waypoints()).toEqual([[0, 0, 0], [2, 0, 0], [2, 2, 0]])
    expect(straight.waypoints(1, true)).toEqual([[0, 0, 0], [2, 0, 0], [2, 2, 0], [2, 0, 0]])
    const smooth = new PathCurve({ points: [[0, 0, 0], [2, 2, 0], [4, 0, 0]], curve: 'smooth' })
    const w = smooth.waypoints(0.5)
    expect(w.length).toBeGreaterThan(8)
    for (let i = 1; i < w.length; i++) expect(Math.hypot(w[i]![0] - w[i - 1]![0], w[i]![1] - w[i - 1]![1])).toBeLessThan(0.6)
    const loop = new PathCurve({ points: [[0, 0, 0], [2, 0, 0], [2, 2, 0]], closed: true })
    expect(loop.waypoints(1, true)).toHaveLength(3)
  })

  it('polyline stops index the path points', () => {
    const { line, stops } = pathPolyline({ points: [[0, 0, 0], [1, 1, 0], [2, 0, 0]], curve: 'smooth' })
    expect(stops).toHaveLength(3)
    stops.forEach((s, i) => near(line[s]!, [[0, 0, 0], [1, 1, 0], [2, 0, 0]][i]!))
  })
})

describe('path editing', () => {
  const base: PathComponent = { points: [[0, 0, 0], [2, 0, 0], [4, 0, 0]], closed: false, curve: 'straight' }

  it('moves, inserts and removes points, keeping at least two', () => {
    expect(movePathPoint(base, 1, [2, 3, 0]).points[1]).toEqual([2, 3, 0])
    expect(base.points[1]).toEqual([2, 0, 0])
    expect(insertPathPoint(base, 1, [1, 1, 0]).points).toEqual([[0, 0, 0], [1, 1, 0], [2, 0, 0], [4, 0, 0]])
    expect(insertPathPoint(base, 3, [5, 0, 0]).points).toHaveLength(4)
    const two = removePathPoint(base, 0)
    expect(two.points).toEqual([[2, 0, 0], [4, 0, 0]])
    expect(removePathPoint(two, 0)).toBe(two)
  })

  it('span middles follow the drawn line (curved when smooth) and loops have a closing span', () => {
    expect(spanMiddle(base, 0)).toEqual([1, 0, 0])
    expect(spanCount(base)).toBe(2)
    expect(spanCount({ ...base, closed: true })).toBe(3)
    expect(spanMiddle({ ...base, closed: true }, 2)).toEqual([2, 0, 0])
    const bent: PathComponent = { points: [[0, 0, 0], [2, 2, 0], [4, 0, 0]], closed: false, curve: 'smooth' }
    const mid = spanMiddle(bent, 0)
    const curve = new PathCurve(bent)
    expect(curve.closest(mid).offset).toBeLessThan(0.02)
  })

  it('extends an open path past either end', () => {
    expect(extendPoint(base, 'end', 1)).toEqual([6, 0, 0])
    expect(extendPoint(base, 'start', 1)).toEqual([-2, 0, 0])
    expect(extendPoint({ ...base, closed: true }, 'end')).toBeNull()
  })
})

describe('path component in scenes', () => {
  const scene = (components: Record<string, unknown>): unknown => ({ format: 'foliage.scene', entities: [{ id: 'p', components }] })

  it('round-trips a path, filling defaults and accepting 2D and {x,y} points', () => {
    const r = validateScene(scene({ path: { points: [[0, 0], { x: 1, y: 2 }, [3, 4, 5]] } }))
    expect(r.ok).toBe(true)
    const doc = (r as { doc: SceneDoc }).doc
    expect(doc.entities[0]!.components.path).toEqual({ points: [[0, 0, 0], [1, 2, 0], [3, 4, 5]], closed: false, curve: 'straight' })
    const again = parseScene(serializeScene(doc))
    expect(again.ok && again.doc.entities[0]!.components.path).toEqual(doc.entities[0]!.components.path)
    expect(pathOf(doc.entities[0]!.components)).toMatchObject({ curve: 'straight' })
  })

  it('reports a broken path', () => {
    const r = validateScene(scene({ path: { points: [[0, 'a', 0]] } }))
    expect(r.ok).toBe(false)
    const bad = validateScene(scene({ path: { points: [[0, 0, 0]], curve: 'wiggly' } }))
    expect(bad.ok).toBe(false)
    expect(!bad.ok && bad.error).toContain('path')
  })

  it('keeps old custom data stored under "path" untouched', () => {
    for (const custom of ['assets/route.json', [[0, 0], [1, 1]], { from: 'a', to: 'b' }, 3]) {
      const r = validateScene(scene({ path: custom }))
      expect(r.ok).toBe(true)
      expect((r as { doc: SceneDoc }).doc.entities[0]!.components.path).toEqual(custom)
      expect(pathOf((r as { doc: SceneDoc }).doc.entities[0]!.components)).toBeNull()
    }
    // Extra keys of a path are kept.
    const r = validateScene(scene({ path: { points: [[0, 0, 0], [1, 0, 0]], speed: 3 } }))
    expect((r as { doc: SceneDoc }).doc.entities[0]!.components.path).toMatchObject({ speed: 3 })
  })

  it('scenes without paths are unchanged', () => {
    const r = validateScene(scene({ mesh: { shape: 'box' } }))
    expect(r.ok && 'path' in r.doc.entities[0]!.components).toBe(false)
  })

  it('a new path has a few points in the plane of the scene', () => {
    expect(defaultPath('2d').points.every((p) => p[2] === 0)).toBe(true)
    expect(defaultPath('3d').points.every((p) => p[1] === 0)).toBe(true)
  })
})
