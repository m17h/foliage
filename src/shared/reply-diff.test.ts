import { describe, expect, it } from 'vitest'
import { replyParts } from './reply-diff'

const path = 'scenes/main.scene.json'
const scene = (entities: unknown[], extra = {}) => JSON.stringify({ entities, ...extra })
const hero = (x: number, speed: number, color = 'red') => ({
  id: 'player', name: 'Hero', transform: { position: [x, 0, 0] },
  components: { behaviors: { PlayerController: { moveSpeed: speed } }, mesh: { color } },
})
const tree = { id: 'tree', name: 'Apple tree' }
const lamp = { id: 'lamp', name: 'Light' }

describe('reply review', () => {
  it('distinguishes the reply from later edits, even a parameter put back by hand', () => {
    const before = scene([hero(0, 3), tree])
    const after = scene([hero(1, 5), lamp])
    const now = scene([hero(1, 3), lamp, { id: 'other' }])
    const { parts } = replyParts(path, before, after, now)
    expect(parts.map((p) => [p.title, p.change, p.later])).toEqual([
      ['Hero', 'changed', true], ['Light', 'added', false], ['Apple tree', 'removed', false],
    ])
    expect(parts[0]?.fields).toEqual([
      { label: 'Position', before: '0, 0, 0', after: '1, 0, 0' },
      { label: 'Player Controller · Move Speed', before: '3', after: '5', current: '3' },
    ])
    expect(replyParts(path, before, after, after).parts.every((p) => !p.later)).toBe(true)
    expect(replyParts(path, before, after, before).parts.every((p) => p.later)).toBe(true)
    expect(replyParts(path, before, before, now).parts).toEqual([])
  })

  it('marks later changes on the same object without attributing an unrelated field to the reply', () => {
    const p = replyParts(path, scene([hero(0, 3)]), scene([hero(1, 3)]), scene([hero(1, 3, 'blue')])).parts[0]!
    expect(p.later).toBe(true)
    expect(p.fields).toEqual([{ label: 'Position', before: '0, 0, 0', after: '1, 0, 0' }])
  })

  it('handles grouped settings, root settings, layers and deleted or added scenes', () => {
    const config = (power: number, color: string, name: string) => scene([], {
      mode: power ? '3d' : '2d', layers: [{ id: 'sky', name }], environment: { ambientColor: color, ambientIntensity: power },
    })
    const { parts } = replyParts(path, config(0, 'red', 'Fog'), config(1, 'blue', 'Clouds'), config(2, 'blue', 'Sky'))
    expect(parts.find((p) => p.title === 'Fill light')?.fields).toEqual([
      { label: 'Ambient Color', before: 'red', after: 'blue' }, { label: 'Ambient Intensity', before: '0', after: '1', current: '2' },
    ])
    expect(parts.find((p) => p.key === '@mode')).toMatchObject({ kind: 'setting', later: false })
    expect(parts.find((p) => p.key === 'sky')).toMatchObject({ kind: 'layer', later: true, fields: [{ before: 'Fog', after: 'Clouds', current: 'Sky' }] })
    expect(replyParts(path, null, scene([lamp]), null).parts[0]).toMatchObject({ kind: 'object', key: 'lamp', change: 'added', later: true })
    expect(replyParts(path, scene([lamp]), null, null).parts[0]).toMatchObject({ kind: 'object', key: 'lamp', change: 'removed', later: false })
    const removed = replyParts(path, scene([lamp], { gravity: [0, -10, 0] }), scene([]), scene([], { gravity: [0, -1, 0] }))
    expect(removed.parts.find((p) => p.key === '@gravity')).toMatchObject({
      change: 'removed', later: true, fields: [{ label: 'Gravity', before: '0, -10, 0', after: '—', current: '0, -1, 0' }],
    })
  })

  it('compares keyed entries by name or id, independent of order', () => {
    const controls = (key: string, reverse = false) => {
      const actions = [{ name: 'Jump', keys: [key] }, { name: 'Run' }]
      return JSON.stringify({ actions: reverse ? actions.reverse() : actions, rows: [{ id: 'gem', name: 'Gem', price: key.length }] })
    }
    const parts = replyParts('controls.json', controls('Space'), controls('KeyA'), controls('KeyB', true)).parts
    expect(parts[0]).toMatchObject({ kind: 'entry', title: 'Jump', later: true, fields: [{ after: '["KeyA"]', current: '["KeyB"]' }] })
    expect(parts[1]).toMatchObject({ key: 'rows/gem', later: false, fields: [{ label: 'Price', before: '5', after: '4' }] })
  })

  it('shows bounded code changes without unchanged context', () => {
    const file = 'behaviors/Walk.ts'
    const code = (speed: number) => 'unchanged\nconst speed = ' + speed + '\nunchanged'
    expect(replyParts(file, code(1), code(2), code(3)).parts[0]).toMatchObject({
      kind: 'file', later: true, fields: [{ label: 'Line 2', before: 'const speed = 1', after: 'const speed = 2', current: 'const speed = 3' }],
    })
    expect(replyParts(file, 'a\nc', 'a\nb\nc', 'a\nb\nc').parts[0]?.fields).toEqual([{ label: 'Line 2', before: '—', after: 'b' }])
    expect(replyParts(file, 'a\nb\nc', 'a\nc', null).parts[0]?.fields).toEqual([{ label: 'Line 2', before: 'b', after: '—' }])
    expect(replyParts(file, null, '\n'.repeat(30000), null).parts[0]?.fields).toEqual([])
  })

  it('falls back on unsafe keys, malformed scenes, duplicate ids and excessive depth', () => {
    for (const bad of ['{broken', '[]', scene([tree, tree]), '{"environment":{"__proto__":{"attack":1}}}',
      '{"constructor":123}', '{"children":' + '['.repeat(6000) + '0' + ']'.repeat(6000) + '}']) {
      expect(replyParts(path, scene([tree]), bad, bad).parts).toMatchObject([{ kind: 'file', later: false, fields: [] }])
    }
    expect(replyParts(path, scene([]), scene([{ id: '__proto__', name: 'Tree' }]), null).parts[0]?.title).toBe('Tree')
    expect(Object.hasOwn(Object.prototype, 'attack')).toBe(false)
  })

  it('bounds the number of parts, fields and strings', () => {
    const long = 'x'.repeat(500)
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [long + i, long]))
    const big = scene([{ id: long, name: long, ...many }, ...Array.from({ length: 210 }, (_, i) => ({ id: String(i) }))])
    const result = replyParts(path, scene([]), big, big)
    expect(result.parts).toHaveLength(200)
    expect(result.omitted).toBe(11)
    const part = result.parts[0]!
    expect(part.key).toBeNull()
    expect(part.fields).toHaveLength(20)
    expect(part.omitted).toBe(22)
    for (const s of [part.title, ...part.fields.flatMap((field) => [field.label, field.after])]) expect(s.length).toBeLessThanOrEqual(160)
  })
})
