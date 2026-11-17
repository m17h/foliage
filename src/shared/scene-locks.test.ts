import { describe, expect, it } from 'vitest'
import { createEmptyScene, type SceneDoc } from './scene'
import { addEntity, createEntity, removeEntities, reparentEntity, updateEntity } from './scene-ops'
import { defaultLayer } from './layers2d/format'
import { entityProtection, hasLocks, layerLockedBy, lockedEntities, lockProblems, lockRefusal } from './scene-locks'
import { layerSummary } from './layers2d/summary'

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
    expect(lockProblems(doc, { ...doc, layers: doc.layers!.map((l) => ({ ...l, locked: false })) })).toEqual(['unlock the layer "Background" (locked by the user)'])
    // Its other settings, and objects on unlocked layers, may change.
    expect(lockProblems(doc, { ...doc, layers: doc.layers!.map((l) => ({ ...l, opacity: 0.5 })) })).toEqual([])
    expect(lockProblems(doc, updateEntity(doc, 'hero', { name: 'Heroine' }))).toEqual([])
  })

  it('tells the engine backdrop locks from the user locks: only the user locks protect, and messages say who', () => {
    // A tilemap_create backdrop (lockedBy engine), one from a project saved before lockedBy (recognised by id and name),
    // a user's lock on a layer that happens to be called "sky", and the user relocking the engine's layer.
    let doc: SceneDoc = { ...createEmptyScene('2D'), mode: '2d' }
    doc = { ...doc, layers: [
      defaultLayer({ id: 'sky', name: 'Sky', locked: true, lockedBy: 'engine' }),
      defaultLayer({ id: 'far', name: 'Far away', locked: true }),
      defaultLayer({ id: 'middle', name: 'My hills', locked: true }),
      defaultLayer({ id: 'near', name: 'Near background', locked: true, lockedBy: 'user' }),
      defaultLayer({ id: 'world', name: 'World' }),
    ] }
    doc = addEntity(doc, { ...createEntity('sprite', { id: 'sun', name: 'Backdrop: sky' }), layer: 'sky' })
    doc = addEntity(doc, { ...createEntity('sprite', { id: 'peaks', name: 'Backdrop: far' }), layer: 'far' })
    doc = addEntity(doc, { ...createEntity('sprite', { id: 'hills', name: 'Hills' }), layer: 'middle' })
    expect(doc.layers!.map((l) => layerLockedBy(l))).toEqual(['engine', 'engine', 'user', 'user', null])
    // The pilot: hiding the sky backdrop was refused as "locked by the user". Engine locks don't protect.
    expect(entityProtection(doc, 'sun')).toBeNull()
    expect(entityProtection(doc, 'peaks')).toBeNull()
    expect(lockProblems(doc, updateEntity(doc, 'sun', { components: { sprite: { visible: false } } as never }))).toEqual([])
    expect(lockProblems(doc, { ...doc, layers: doc.layers!.map((l) => (l.id === 'sky' || l.id === 'far' ? { ...l, locked: false } : l)) })).toEqual([])
    // The user's locks still protect and say so.
    expect(lockProblems(doc, updateEntity(doc, 'hills', { name: 'Big hills' }))).toEqual(['change "Hills", which is on the layer "My hills" (locked by the user)'])
    expect(lockProblems(doc, { ...doc, layers: doc.layers!.map((l) => ({ ...l, locked: false })) })).toEqual(['unlock the layer "My hills" (locked by the user)', 'unlock the layer "Near background" (locked by the user)'])
    expect(hasLocks(doc)).toBe(true)
    expect(hasLocks({ ...doc, layers: doc.layers!.filter((l) => layerLockedBy(l) !== 'user') })).toBe(false)
    // describe_scene's layer lines say who locked each.
    expect(layerSummary(doc)).toEqual([
      'sky "Sky": 1 object; locked by the engine (not pickable; yours to change)',
      'far "Far away": 1 object; locked by the engine (not pickable; yours to change)',
      'middle "My hills": 1 object; locked by the user',
      'near "Near background": 0 objects; locked by the user',
      'world "World": 0 objects',
    ])
  })

  it('describe_scene lists 2D layers compactly, and nothing for 3D or unlayered 2D scenes', () => {
    let doc: SceneDoc = { ...createEmptyScene('2D'), mode: '2d' }
    expect(layerSummary(doc)).toEqual([])
    expect(layerSummary(scene())).toEqual([])
    doc = { ...doc, layers: [
      defaultLayer({ id: 'sky', name: 'Sky', parallax: [0, 0], fill: { kind: 'gradient' } as never }),
      defaultLayer({ id: 'mist', name: 'Mist', visible: false, opacity: 0.5, mix: 'screen', drift: [0.3, 0], repeat: 'x', light: true, tint: '#88aaff' }),
      defaultLayer({ id: 'world', name: 'World' }),
    ] }
    doc = addEntity(doc, createEntity('box', { id: 'hero', name: 'Hero' }))
    doc = addEntity(doc, createEntity('box', { id: 'sword', name: 'Sword', parent: 'hero' }))
    expect(layerSummary(doc)).toEqual([
      'sky "Sky": parallax 0,0; fill gradient; 0 objects',
      'mist "Mist": hidden; opacity 0.5; mix screen; tint #88aaff; drift 0.3,0; repeat x; lit; 0 objects',
      'world "World": 2 objects',
    ])
  })

  it('says plainly what to do', () => {
    const message = lockRefusal(lockProblems(scene(), removeEntities(scene(), ['house'])))
    expect(message).toMatch(/^Not done: this would delete "House" \(locked by the user\)/)
    expect(message).toContain('nothing was changed')
    expect(message).toContain('Ask the user to unlock them, or leave them alone')
  })
})
