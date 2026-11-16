import { describe, expect, it } from 'vitest'
import { createEmptyScene, type SceneDoc } from './scene'
import { addEntity, createEntity, removeEntities, reparentEntity, updateEntity } from './scene-ops'
import { defaultLayer } from './layers2d/format'
import { entityProtection, lockedEntities, lockProblems, lockRefusal } from './scene-locks'

function scene(): SceneDoc {
  let doc = createEmptyScene('Locks')
  doc = addEntity(doc, createEntity('box', { id: 'house', name: 'House' }))
  doc = addEntity(doc, createEntity('box', { id: 'door', name: 'Door', parent: 'house' }))
  doc = addEntity(doc, createEntity('box', { id: 'tree', name: 'Tree' }))
  return updateEntity(doc, 'house', { components: { locked: true } as never })
}

function layered(): SceneDoc {
  let doc: SceneDoc = { ...createEmptyScene('2D'), mode: '2d' }
  doc = { ...doc, layers: [defaultLayer({ id: 'background', name: 'Background', locked: true }), defaultLayer({ id: 'world', name: 'World' })] }
  doc = addEntity(doc, { ...createEntity('box', { id: 'hill', name: 'Hill' }), layer: 'background' })
  doc = addEntity(doc, createEntity('box', { id: 'hero', name: 'Hero' }))
  return doc
}

describe('scene locks', () => {
  it('protects locked objects, what is inside them and objects on locked layers', () => {
    expect([...lockedEntities(scene()).entries()]).toEqual([
      ['house', { kind: 'object', by: 'House' }],
      ['door', { kind: 'inside', by: 'House' }],
    ])
    expect(entityProtection(layered(), 'hill')).toEqual({ kind: 'layer', by: 'Background' })
    expect(entityProtection(layered(), 'hero')).toBeNull()
  })

  it('finds changes, deletions, moves and unlocking of protected objects', () => {
    const doc = scene()
    expect(lockProblems(doc, updateEntity(doc, 'tree', { name: 'Oak' }))).toEqual([])
    expect(lockProblems(doc, updateEntity(doc, 'house', { transform: { position: [1, 0, 0] } }))[0]).toContain('change "House" (locked by the user)')
    expect(lockProblems(doc, updateEntity(doc, 'door', { name: 'Gate' }))[0]).toContain('"Door", which is inside "House"')
    expect(lockProblems(doc, removeEntities(doc, ['house'])).join()).toContain('delete "House"')
    expect(lockProblems(doc, reparentEntity(doc, 'door', null)).join()).toContain('change "Door"')
    // Putting something into a locked object changes it too.
    expect(lockProblems(doc, reparentEntity(doc, 'tree', 'house'))).toEqual(['put "Tree" inside "House" (locked by the user)'])
    expect(lockProblems(doc, addEntity(doc, createEntity('box', { id: 'cat', name: 'Cat', parent: 'door' })))).toEqual(['put "Cat" inside "House" (locked by the user)'])
    // Unlocking is a change of a locked object.
    expect(lockProblems(doc, { ...doc, entities: doc.entities.map((e) => (e.id === 'house' ? { ...e, components: {} } : e)) }).join()).toContain('change "House"')
    // Locking something else is fine.
    expect(lockProblems(doc, updateEntity(doc, 'tree', { components: { locked: true } as never }))).toEqual([])
  })

  it('protects locked layers and their objects', () => {
    const doc = layered()
    expect(lockProblems(doc, updateEntity(doc, 'hill', { name: 'Big hill' }))[0]).toContain('"Hill", which is on the layer "Background"')
    expect(lockProblems(doc, { ...doc, entities: doc.entities.map((e) => (e.id === 'hero' ? { ...e, layer: 'background' } : e)) })).toEqual(['put "Hero" on the layer "Background" (locked by the user)'])
    expect(lockProblems(doc, addEntity(doc, { ...createEntity('box', { id: 'rock', name: 'Rock' }), layer: 'background' }))).toEqual(['put "Rock" on the layer "Background" (locked by the user)'])
    expect(lockProblems(doc, { ...doc, layers: doc.layers!.filter((l) => l.id !== 'background'), entities: doc.entities.filter((e) => e.id !== 'hill') }).join()).toContain('remove the layer "Background"')
    expect(lockProblems(doc, { ...doc, layers: doc.layers!.map((l) => ({ ...l, locked: false })) })).toEqual(['unlock the layer "Background"'])
    // Its other settings, and objects on unlocked layers, may change.
    expect(lockProblems(doc, { ...doc, layers: doc.layers!.map((l) => ({ ...l, opacity: 0.5 })) })).toEqual([])
    expect(lockProblems(doc, updateEntity(doc, 'hero', { name: 'Heroine' }))).toEqual([])
  })

  it('says plainly what to do', () => {
    const message = lockRefusal(lockProblems(scene(), removeEntities(scene(), ['house'])))
    expect(message).toMatch(/^Not done: this would delete "House" \(locked by the user\)/)
    expect(message).toContain('nothing was changed')
    expect(message).toContain('Ask the user to unlock them, or leave them alone')
  })
})
