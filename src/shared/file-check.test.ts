import { describe, expect, it } from 'vitest'
import { checkProjectFile, droppedFields, projectFileKind } from './file-check'

describe('checking project files as the editor reads them', () => {
  it('knows the kinds by name and leaves other files alone', () => {
    expect(projectFileKind('scenes/main.scene.json')).toBe('scene')
    expect(projectFileKind('sliders.json')).toBe('sliders file')
    expect(projectFileKind('assets/sliders.json')).toBeNull()
    expect(projectFileKind('assets/objects/crate.object.json')).toBe('reusable object')
    expect(projectFileKind('behaviors/Player.ts')).toBeNull()
    expect(checkProjectFile('README.md', 'anything')).toBeNull()
  })

  it('names the file, the field and what is allowed, and where to read more', () => {
    const scene = checkProjectFile('scenes/main.scene.json', JSON.stringify({ format: 'foliage.scene', version: 1, name: 'Main', entities: [{ id: 'a', components: { light: { kind: 'sun' } } }] }))
    expect(scene).toContain('scenes/main.scene.json is not a valid scene')
    expect(scene).toContain('entities.0.components.light.kind')
    expect(scene).toContain('"directional"')
    const material = checkProjectFile('assets/stone.material.json', JSON.stringify({ base: 'stonee' }))
    expect(material).toContain('base')
    expect(material).toContain('engine_reference("materials")')
    expect(checkProjectFile('scenes/main.scene.json', '{"entities": [}')).toContain('Invalid JSON')
  })

  it('says which fields were ignored when the file is read anyway', () => {
    const doc = { format: 'foliage.scene', version: 1, name: 'Main', mode: '2d', layers: [{ id: 'bg', depth: 'far' }], entities: [] }
    expect(checkProjectFile('scenes/main.scene.json', JSON.stringify(doc))).toContain('ignored: layers.0.depth')
    expect(checkProjectFile('scenes/main.scene.json', JSON.stringify({ ...doc, layers: [{ id: 'bg' }] }))).toBeNull()
    expect(droppedFields({ a: 1, b: { c: 2, d: 3 }, e: [{ f: 1 }] }, { a: 1, b: { c: 2 }, e: [{}] })).toEqual(['b.d', 'e.0.f'])
  })
})
