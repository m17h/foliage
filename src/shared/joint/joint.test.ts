import { describe, expect, it } from 'vitest'
import { parseScene, serializeScene, validateScene } from '../scene'
import { defaultDamping, jointOf, jointSettings, looksLikeJoint, resolveJointTarget, type JointComponent } from './format'
import { makeChain } from './chain'
import { duplicateEntities } from '../scene-ops'

const doc = (components: Record<string, unknown>, mode: '2d' | '3d' = '3d') => ({ format: 'foliage.scene', mode, entities: [{ id: 'door', components }, { id: 'frame' }] })

describe('joint component', () => {
  it('round-trips through the scene format, 2D shorthand points stored as [x, y, z]', () => {
    const parsed = validateScene(doc({ body: {}, collider: {}, joint: { kind: 'hinge', to: 'frame', anchor: [-0.5, 0], axis: { x: 0, y: 1 }, limits: [-90, 0], motorSpeed: 30, motorStrength: 50 } }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const joint = parsed.doc.entities[0]!.components.joint as JointComponent
    expect(joint.anchor).toEqual([-0.5, 0, 0])
    expect(joint.axis).toEqual([0, 1, 0])
    // Optional settings stay out of the file.
    expect(Object.keys(joint).sort()).toEqual(['anchor', 'axis', 'kind', 'limits', 'motorSpeed', 'motorStrength', 'to'])
    const again = parseScene(serializeScene(parsed.doc))
    expect(again.ok && again.doc.entities[0]!.components.joint).toEqual(joint)
  })

  it('old scenes load unchanged: no joint, or custom data under "joint"', () => {
    const none = validateScene(doc({ mesh: {} }))
    expect(none.ok && none.doc.entities[0]!.components.joint).toBeUndefined()
    for (const custom of [{ strength: 3 }, 'elbow', [1, 2], { kind: 7 }, { kind: 'knee-of-the-robot' }]) {
      const parsed = validateScene(doc({ joint: custom }))
      expect(parsed.ok).toBe(true)
      if (parsed.ok) expect(parsed.doc.entities[0]!.components.joint).toEqual(custom)
      expect(jointOf({ joint: custom })).toBe(null)
    }
  })

  it('reads other names for the kinds and reports mistakes clearly', () => {
    expect(jointOf({ joint: { kind: 'Revolute' } })?.kind).toBe('hinge')
    expect(jointOf({ joint: { kind: 'prismatic' } })?.kind).toBe('slider')
    expect(jointOf({ joint: { kind: 'weld' } })?.kind).toBe('fixed')
    expect(looksLikeJoint({ kind: 'wobble', to: 'x' })).toBe(true)
    const bad = validateScene(doc({ joint: { kind: 'wobble', to: 'frame' } }))
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error).toMatch(/Unknown joint kind "wobble"/)
    const limits = validateScene(doc({ joint: { kind: 'hinge', limits: [10, -10] } }))
    expect(!limits.ok && limits.error).toMatch(/min <= max/)
    const length = validateScene(doc({ joint: { kind: 'rope', length: -1 } }))
    expect(length.ok).toBe(false)
  })

  it('fills in defaults; 2D hinges turn around Z and sliders stay in the plane', () => {
    const hinge = jointSettings({ kind: 'hinge' } as JointComponent)
    expect(hinge).toMatchObject({ to: null, anchor: [0, 0, 0], targetAnchor: null, axis: [0, 1, 0], limits: null, motorStrength: 0, spring: 0, collide: false })
    expect(jointSettings({ kind: 'hinge', axis: [1, 0, 0], anchor: [1, 2, 3] } as JointComponent, '2d')).toMatchObject({ axis: [0, 0, 1], anchor: [1, 2, 0] })
    const slider = jointSettings({ kind: 'slider', axis: [3, 0, 4] } as JointComponent, '2d')
    expect(slider.axis).toEqual([1, 0, 0])
    expect(jointSettings({ kind: 'slider', axis: [0, 0, 2] } as JointComponent).axis).toEqual([0, 0, 1])
    expect(jointSettings({ kind: 'hinge', limits: [-400, 400] } as JointComponent).limits).toEqual([-180, 180])
    expect(jointSettings({ kind: 'spring' } as JointComponent).spring).toBeGreaterThan(0)
    expect(jointSettings({ kind: 'hinge', spring: 25 } as JointComponent).damping).toBe(defaultDamping(25))
  })

  it('finds a target inside the same copy of a reusable object first', () => {
    const ids = new Set(['hook', 'lamp', 'lamp/hook', 'lamp/shade', 'a/b/c', 'a/b/d', 'a/d'])
    const has = (id: string) => ids.has(id)
    expect(resolveJointTarget('lamp/shade', 'hook', has)).toBe('lamp/hook')
    expect(resolveJointTarget('a/b/c', 'd', has)).toBe('a/b/d')
    expect(resolveJointTarget('door', 'hook', has)).toBe('hook')
    expect(resolveJointTarget('door', 'nothing', has)).toBe(null)
  })
})

describe('duplicating jointed objects', () => {
  it('a duplicated chain is joined to its own links; a duplicated single piece keeps its partner', () => {
    let n = 0
    const entities = makeChain({ style: 'chain', count: 3, newId: () => `c${n++}` })
    const parsed = validateScene({ format: 'foliage.scene', entities })
    if (!parsed.ok) throw new Error(parsed.error)
    const { doc, newIds } = duplicateEntities(parsed.doc, ['c0'])
    const copy = doc.entities.filter((e) => e.parent === newIds[0])
    expect(copy.length).toBe(3)
    expect(jointOf(copy[1]!.components)?.to).toBe(copy[0]!.id)
    expect(jointOf(copy[2]!.components)?.to).toBe(copy[1]!.id)
    // The original still holds its own.
    expect(jointOf(doc.entities.find((e) => e.id === 'c3')!.components)?.to).toBe('c2')
    const single = duplicateEntities(parsed.doc, ['c3'])
    expect(jointOf(single.doc.entities.find((e) => e.id === single.newIds[0])!.components)?.to).toBe('c2')
  })
})

describe('chains and rope bridges', () => {
  const ids = () => {
    let n = 0
    return () => `id${n++}`
  }

  it('makes a valid bridge: end blocks, planks hinged one to the next, the right block holding the last', () => {
    for (const mode of ['3d', '2d'] as const) {
      const entities = makeChain({ style: 'bridge', mode, count: 6, length: 6, newId: ids() })
      const parsed = validateScene({ format: 'foliage.scene', mode, entities })
      expect(parsed.ok).toBe(true)
      const planks = entities.filter((e) => e.name.startsWith('Plank'))
      expect(planks.length).toBe(6)
      const left = entities.find((e) => e.name === 'Left end')!
      const right = entities.find((e) => e.name === 'Right end')!
      expect(jointOf(planks[0]!.components)?.to).toBe(left.id)
      for (let k = 1; k < planks.length; k++) expect(jointOf(planks[k]!.components)?.to).toBe(planks[k - 1]!.id)
      expect(jointOf(right.components)?.to).toBe(planks[5]!.id)
      expect(entities.every((e) => e.parent === null || e.parent === entities[0]!.id)).toBe(true)
      // It sags: the middle planks hang lower than the ends.
      expect(planks[3]!.transform.position[1]).toBeLessThan(planks[0]!.transform.position[1])
      if (mode === '2d') expect(jointOf(planks[0]!.components)?.axis).toBeUndefined()
    }
  })

  it('makes a hanging chain of ball joints, the top link held by the world', () => {
    const entities = makeChain({ style: 'chain', count: 5, length: 3, at: [1, 4, 0], newId: ids() })
    expect(validateScene({ format: 'foliage.scene', entities }).ok).toBe(true)
    const links = entities.slice(1)
    expect(links.length).toBe(5)
    expect(jointOf(links[0]!.components)).toMatchObject({ kind: 'ball' })
    expect(jointOf(links[0]!.components)?.to).toBeUndefined()
    expect(jointOf(links[4]!.components)?.to).toBe(links[3]!.id)
    expect(entities[0]!.transform.position).toEqual([1, 4, 0])
  })
})

describe('the AI reference', () => {
  it('has examples that are valid joints and a valid scene object', async () => {
    const { JOINTS_REFERENCE } = await import('./reference')
    const inline = [...JOINTS_REFERENCE.matchAll(/`(\{ "kind": [^`]+\})`/g)].map((m) => JSON.parse(m[1]!))
    expect(inline.length).toBeGreaterThanOrEqual(5)
    for (const example of inline) expect(jointOf({ joint: example }), JSON.stringify(example)).not.toBe(null)
    const block = JOINTS_REFERENCE.match(/```json\n([\s\S]+?)```/)![1]!
    const entity = JSON.parse(block)
    expect(validateScene({ format: 'foliage.scene', entities: [entity, { id: 'door-frame' }] }).ok).toBe(true)
  })
})
