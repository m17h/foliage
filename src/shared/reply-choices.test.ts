import { describe, expect, it } from 'vitest'
import { createEmptyScene, EntitySchema } from './scene'
import { choiceFor, previewChoices } from './reply-choices'
import { replyParts } from './reply-diff'
import type { ReplyFile } from './reply-review'

const path = 'scenes/main.scene.json'
const scene = (n: number, name: string) => ({
  ...createEmptyScene(), entities: [
    EntitySchema.parse({ id: 'hero', name, transform: { position: [n, 1, 2] }, components: { mesh: { roughness: n / 10 } } }),
    EntitySchema.parse({ id: 'tree' }),
  ],
})
const current = scene(2, 'Hand edit')
function review(): ReplyFile {
  const diff = replyParts(path, JSON.stringify(scene(1, 'Before')), JSON.stringify(scene(2, 'After')), JSON.stringify(current), true)
  return { path, group: 'objects', later: true, change: 'changed', revision: 'saved', ...diff }
}

describe('selective reply review', () => {
  it('changes only the chosen fields in one document and never mutates history', () => {
    const file = review()
    const fields = file.parts[0]!.fields
    expect(fields.find(f => f.label === 'Name')?.choice).toBeUndefined()
    const selected = fields.filter(f => f.choice)
    expect(selected).toHaveLength(2)
    const next = previewChoices(current, file, new Set(selected))!
    expect(next).toEqual(scene(1, 'Hand edit'))
    expect(next.entities[1]).toBe(current.entities[1])
    expect(current).toEqual(scene(2, 'Hand edit'))
    const one = previewChoices(current, file, new Set(selected.filter(f => f.label === 'Position')))!
    expect(one.entities[0]?.components.mesh?.roughness).toBe(0.2)
    expect(one.entities[0]?.transform.position).toEqual([1, 1, 2])
  })
  it('rejects the entire selection on conflicts, unknown fields or stale input', () => {
    const file = review()
    const fields = new Set(file.parts[0]!.fields.filter(f => f.choice))
    expect(previewChoices(scene(3, 'Changed again'), file, fields)).toBeNull()
    expect(previewChoices(current, { ...file, conflict: 'unsure' }, fields)).toBeNull()
    expect(previewChoices(current, file, new Set([...fields, { ...[...fields][0]! }]))).toBeNull()
    expect(previewChoices(current, file, new Set(file.parts[0]!.fields))).toBeNull()
    expect(previewChoices(current, file, new Set())).toBeNull()
  })
  it('keeps references, hierarchy, untrusted keys and incompatible values out of choices', () => {
    for (const keys of [['parent'], ['id'], ['layer'], ['components', 'sprite', 'image'], ['transform', 'scale']]) {
      expect(choiceFor('hero', keys, 'a', 'b')).toBeUndefined()
    }
    for (const name of ['__proto__', 'constructor', 'toString']) {
      expect(choiceFor('hero', ['components', 'behaviors', name, 'speed'], 1, 2)).toBeUndefined()
    }
    expect(choiceFor('hero', ['components', 'behaviors', 'Walk', 'speed'], 1, 2)).toBeDefined()
    const reparented = scene(2, 'After')
    reparented.entities[0]!.parent = 'tree'
    const parts = replyParts(path, JSON.stringify(scene(1, 'Before')), JSON.stringify(scene(2, 'After')), JSON.stringify(reparented), true)
    expect(parts.parts.flatMap(p => p.fields).some(f => f.choice)).toBe(false)
  })
})
