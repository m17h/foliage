import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { closest, COMPONENT_WORDS, hexColor, parseLenient } from './repair-input'
import { ComponentsSchema } from './scene'

const Vec = z.tuple([z.number(), z.number(), z.number()])
const Thing = z.strictObject({
  id: z.string().optional(), name: z.string().optional(), color: z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/).optional(),
  size: z.number().min(0.1).max(5).optional(), count: z.number().int().min(1).max(100).optional(), solid: z.boolean().optional(), tags: z.array(z.string()).optional(),
  kind: z.enum(['soft', 'glow', 'spark', 'snow-flake']).optional(), position: Vec.optional(), rotation: Vec.optional(), scale: Vec.optional(),
  parts: z.array(z.strictObject({ x: z.number().min(0).max(1), label: z.string().optional() })).optional(),
  fill: z.union([z.boolean(), z.strictObject({ color: z.string(), amount: z.number().max(1).optional() })]).optional(),
})
const read = (input: unknown) => parseLenient(Thing, input)
const data = (input: unknown) => { const r = read(input); if (!r.success) throw new Error(JSON.stringify(r.error.issues)); return r.data }

describe('reading a call as it was meant', () => {
  it('leaves a right call alone, without a note', () => {
    expect(read({ id: 'a', size: 2 })).toEqual({ success: true, data: { id: 'a', size: 2 }, input: { id: 'a', size: 2 }, notes: [] })
  })

  it('finds the field that was meant and leaves out one nobody knows, saying both', () => {
    const r = read({ Name: 'Tree', posision: [1, 2, 3], glitter: true })
    expect(r).toMatchObject({ success: true, data: { name: 'Tree', position: [1, 2, 3] } })
    expect(r.notes.join(' ')).toContain('read "posision" as "position"')
    expect(r.notes.join(' ')).toContain('ignored "glitter"')
  })

  it('takes numbers, lists, vectors and JSON however they are written', () => {
    expect(data({ size: '2.5', solid: 'true', tags: 'enemy', count: 3.2, id: 7 })).toEqual({ size: 2.5, solid: true, tags: ['enemy'], count: 3, id: '7' })
    expect(data({ position: { x: 1, y: 2, z: 3 }, scale: 2, rotation: 90 })).toEqual({ position: [1, 2, 3], scale: [2, 2, 2], rotation: [0, 0, 90] })
    expect(data({ position: [4, 5], scale: [2, 2] })).toEqual({ position: [4, 5, 0], scale: [2, 2, 1] })
    expect(data({ parts: '[{"x": 0.5}]', name: null })).toEqual({ parts: [{ x: 0.5 }] })
    expect(data({ parts: { x: 0.5 } })).toEqual({ parts: [{ x: 0.5 }] })
  })

  it('reads words and colors', () => {
    expect(data({ kind: 'Snow Flake', color: 'tomato' })).toEqual({ kind: 'snow-flake', color: '#ff6347' })
    expect(data({ color: 'rgb(255, 0, 16)' })).toEqual({ color: '#ff0010' })
    expect(data({ kind: 'sprak' })).toEqual({ kind: 'spark' })
    expect(hexColor('0b0814aa')).toBe('#0b0814aa')
  })

  it('brings a near miss in, says so, and refuses what could mean something else', () => {
    const near = read({ size: 8 })
    expect(near).toMatchObject({ success: true, data: { size: 5 } })
    expect(near.notes[0]).toContain('used 5')
    // Pixels where a share of the picture belongs: not the right edge.
    expect(read({ parts: [{ x: 640 }] }).success).toBe(false)
    expect(read({ size: 4000 }).success).toBe(false)
    expect(read({ kind: 'lightning' }).success).toBe(false)
    expect(closest('dog', ['dot', 'dig'])).toBeNull()
  })

  it('puts right the form of a union that was meant', () => {
    expect(data({ fill: { colour: 'red', amount: '0.5' } })).toEqual({ fill: { color: 'red', amount: 0.5 } })
    expect(data({ fill: 'true' })).toEqual({ fill: true })
  })

  it('puts a field that stands one step too high where it belongs, and never does nothing in silence', () => {
    const Patch = z.strictObject({ name: z.string().optional(), transform: z.strictObject({ position: Vec.optional() }).optional(), sky: z.strictObject({ clouds: z.number().optional() }).optional() })
    const r = parseLenient(Patch, { name: 'Tree', position: [1, 2, 3] })
    expect(r).toMatchObject({ success: true, data: { name: 'Tree', transform: { position: [1, 2, 3] } }, notes: ['put "position" in "transform"'] })
    expect(parseLenient(Patch, { sky: { sparkle: 1 } }).success).toBe(false)
    expect(parseLenient(Patch, { anything: 1 }).success).toBe(false)
  })

  it('puts a part of an object given beside components into them', () => {
    const parts = z.record(z.string(), z.unknown()).optional()
    const Create = z.strictObject({ name: z.string().optional(), components: parts })
    expect(parseLenient(Create, { name: 'A', mesh: { shape: 'box' }, components: { light: {} } })).toMatchObject({ success: true, data: { name: 'A', components: { light: {}, mesh: { shape: 'box' } } } })
    const Update = z.strictObject({ id: z.string(), patch: z.strictObject({ name: z.string().optional(), components: parts }).optional() })
    // "path" is one letter from "patch", and still a path.
    expect(parseLenient(Update, { id: 'a', path: { points: [] } })).toMatchObject({ success: true, data: { patch: { components: { path: { points: [] } } } } })
    // Given twice: not ours to choose.
    expect(parseLenient(Create, { mesh: { shape: 'box' }, components: { mesh: { shape: 'cone' } } })).toMatchObject({ success: false })
    expect([...COMPONENT_WORDS].sort()).toEqual(Object.keys(ComponentsSchema.shape).sort())
  })

  it('never changes what it was given', () => {
    const input = { Name: 'x', parts: [{ x: 0.1, lable: 'a' }] }
    const before = JSON.stringify(input)
    expect(data(input)).toEqual({ name: 'x', parts: [{ x: 0.1, label: 'a' }] })
    expect(JSON.stringify(input)).toBe(before)
  })
})
