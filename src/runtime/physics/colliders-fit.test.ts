/**
 * `auto` colliders of models (BUILD-PLAN 4d Q11): a character's capsule stands on its own axis (the one
 * it turns about), not on the middle of its bounds (a cape, a sword, an idle pose that leans); a static
 * prop's box is as wide as what stands within a walker's reach (eaves and tree crowns overhead don't
 * make invisible walls). Explicit shapes and offsets stay as they are.
 */
import { describe, expect, it } from 'vitest'
import { ColliderComponentSchema } from '@shared/scene'
import { planCollider, WALK_REACH, type ModelShape } from './colliders'

const col = (c: object = {}) => ColliderComponentSchema.parse(c)
const one = { x: 1, y: 1, z: 1 }
const geometry = () => {
  throw new Error('no mesh shapes here')
}

/** A model from boxes (min, max) as triangles: two per box face is enough for its vertices. */
function model(boxes: [[number, number, number], [number, number, number]][], extra: Partial<ModelShape> = {}): ModelShape {
  const vertices: number[] = []
  for (const [a, b] of boxes) for (const x of [a[0], b[0]]) for (const y of [a[1], b[1]]) for (const z of [a[2], b[2]]) vertices.push(x, y, z)
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < vertices.length; i += 3) for (let k = 0; k < 3; k++) {
    min[k] = Math.min(min[k]!, vertices[i + k]!)
    max[k] = Math.max(max[k]!, vertices[i + k]!)
  }
  const v = new Float32Array(vertices)
  const indices = new Uint32Array(Array.from({ length: (v.length / 3 / 3) * 3 }, (_, i) => i))
  return { min, max, skinned: false, triangles: () => ({ vertices: v, indices }), ...extra }
}

describe('auto colliders of models', () => {
  // A hero whose bounds reach back for its cape (z +0.56) and whose idle pose leans back (standing z 0.05..0.56).
  const hero = model([[[-0.87, 0, -0.54], [0.87, 1.85, 0.54]]], { skinned: true, standing: { min: [-0.35, 0, 0.05], max: [0.33, 1.84, 0.56] } })

  it("stands a character's capsule on its own axis, at its standing height", () => {
    const plan = planCollider(col(), undefined, one, 'kinematic', geometry, null, hero)
    expect(plan.label).toBe('capsule')
    expect(plan.offset[0]).toBe(0)
    expect(plan.offset[2]).toBe(0)
    expect(plan.offset[1]).toBeCloseTo(0.92, 2)
  })

  it('keeps an offset set by hand, on top of the axis', () => {
    const plan = planCollider(col({ offset: [0.1, 0, -0.2] }), undefined, one, 'kinematic', geometry, null, hero)
    expect(plan.offset[0]).toBeCloseTo(0.1)
    expect(plan.offset[2]).toBeCloseTo(-0.2)
  })

  it('uses the middle of a character posed away from its origin altogether', () => {
    const away = model([[[2, 0, 2], [3, 1.8, 3]]], { skinned: true, standing: { min: [2.2, 0, 2.2], max: [2.8, 1.8, 2.8] } })
    const plan = planCollider(col(), undefined, one, 'kinematic', geometry, null, away)
    expect(plan.offset[0]).toBeCloseTo(2.5)
    expect(plan.offset[2]).toBeCloseTo(2.5)
  })

  // A house: walls 6 x 5 m up to 3 m, a roof overhanging them by 0.5 m all round above.
  const house = model([[[-3, 0, -2.5], [3, 3, 2.5]], [[-3.5, 3, -3], [3.5, 6, 3]]])

  it('fits a static building to its walls, not its eaves', () => {
    expect(WALK_REACH).toBeGreaterThan(1.9)
    const plan = planCollider(col(), undefined, one, 'static', geometry, null, house)
    expect(plan.shape).toMatchObject({ kind: 'cuboid' })
    const s = plan.shape as { hx: number; hy: number; hz: number }
    expect(s.hx).toBeCloseTo(3)
    expect(s.hz).toBeCloseTo(2.5)
    // As tall as the house.
    expect(s.hy).toBeCloseTo(3)
    expect(plan.offset[1]).toBeCloseTo(3)
  })

  it('scales the reach with the entity (a house built at half size reaches a walker at its roof)', () => {
    const plan = planCollider(col(), undefined, { x: 0.5, y: 0.5, z: 0.5 }, 'static', geometry, null, house)
    const s = plan.shape as { hx: number; hz: number }
    // 2.2 m of world height is 4.4 m of the model: the eaves at 3 m count.
    expect(s.hx).toBeCloseTo(3.5 * 0.5)
    expect(s.hz).toBeCloseTo(3 * 0.5)
  })

  it('keeps the whole bounds for dynamic bodies and for props that are all within reach', () => {
    const dyn = planCollider(col(), undefined, one, 'dynamic', geometry, null, house).shape as { hx: number }
    expect(dyn.hx).toBeCloseTo(3.5)
    const crate = model([[[-0.4, 0, -0.4], [0.4, 0.8, 0.4]]])
    expect(planCollider(col(), undefined, one, 'static', geometry, null, crate).shape).toEqual({ kind: 'cuboid', hx: 0.4, hy: 0.4, hz: 0.4 })
  })

  it("fits a tree to its trunk, not its crown", () => {
    const tree = model([[[-0.2, 0, -0.2], [0.2, 2.5, 0.2]], [[-1.6, 2.5, -1.6], [1.6, 5, 1.6]]])
    const s = planCollider(col(), undefined, one, 'static', geometry, null, tree).shape as { hx: number; hz: number }
    expect(s.hx).toBeCloseTo(0.2)
    expect(s.hz).toBeCloseTo(0.2)
  })

  it('leaves explicit shapes alone', () => {
    expect(planCollider(col({ shape: 'box', size: [7, 6, 6] }), undefined, one, 'static', geometry, null, house).shape).toEqual({ kind: 'cuboid', hx: 3.5, hy: 3, hz: 3 })
  })
})
