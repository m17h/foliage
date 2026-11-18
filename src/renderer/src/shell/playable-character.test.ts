import { describe, expect, it } from 'vitest'
import { SceneDocSchema } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import { addPlayableCharacter } from './playable-character'

const empty = () => {
  let doc = SceneDocSchema.parse({ format: 'foliage.scene', version: 1, name: 'Main', mode: '3d', entities: [] })
  doc = addEntity(doc, createEntity('camera'))
  doc = addEntity(doc, createEntity('directional-light'))
  return doc
}

describe('playable character', () => {
  it('in an empty world: a player that runs, ground under it, and the camera follows it', () => {
    const r = addPlayableCharacter(empty())
    const player = r.doc.entities.find((e) => e.id === r.player)!
    expect(player.name).toBe('Player')
    expect(player.components.behaviors).toEqual({ ThirdPersonCharacter: {}, Health: { max: 5 } })
    expect(player.components.body?.kind).toBe('kinematic')
    expect(player.components.collider).toBeTruthy()
    expect(player.components.tags).toEqual(['player'])
    // The built-in hero, standing on the ground (no capsule mesh).
    expect(player.components.model?.file).toBe('builtin:hero')
    expect(player.components.model?.anchor).toBe('bottom')
    expect(player.components.mesh).toBeUndefined()
    expect(r.ground).not.toBeNull()
    expect(r.doc.entities.find((e) => e.id === r.ground)!.components.collider).toBeTruthy()
    expect(r.cameraAdded).toBe(false)
    // The health bar, and the game's loop (lives, a goal, win and game-over screens) beside it.
    expect(r.doc.entities.find((e) => e.id === r.camera)!.components.behaviors).toEqual({ ThirdPersonCamera: {}, Hud: { health: 'bar', counters: '' }, GameRules: {} })
    expect(r.rules).toBe(r.doc.entities.find((e) => e.id === r.camera)!.name)
    // Valid scene: survives a round trip through the schema.
    expect(SceneDocSchema.safeParse(r.doc).success).toBe(true)
  })

  it('adds no ground when something solid is there, and a camera when there is none', () => {
    let doc = SceneDocSchema.parse({ format: 'foliage.scene', version: 1, name: 'Main', mode: '3d', entities: [] })
    const floor = createEntity('box')
    doc = addEntity(doc, { ...floor, components: { ...floor.components, collider: {} as never } })
    const r = addPlayableCharacter(doc)
    expect(r.ground).toBeNull()
    expect(r.cameraAdded).toBe(true)
    expect(r.doc.entities).toHaveLength(3)
  })

  it('stands on a terrain instead of adding a ground under it', () => {
    let doc = empty()
    const land = createEntity('empty')
    doc = addEntity(doc, { ...land, name: 'Hills', components: { ...land.components, terrain: { file: 'terrains/hills.terrain.json', collider: true, castShadow: true, receiveShadow: true } } })
    const r = addPlayableCharacter(doc, { standAt: [12, 30, -6] })
    expect(r.ground).toBeNull()
    expect(r.doc.entities.find((e) => e.id === r.player)!.transform.position).toEqual([12, 30, -6])
    // The camera is lifted out of the hill, behind and above the character.
    expect(r.doc.entities.find((e) => e.id === r.camera)!.transform.position).toEqual([12, 33, 2])
    expect(SceneDocSchema.safeParse(r.doc).success).toBe(true)
  })

  it('still adds a ground when the terrain has no collision', () => {
    let doc = empty()
    const land = createEntity('empty')
    doc = addEntity(doc, { ...land, components: { ...land.components, terrain: { file: 'terrains/hills.terrain.json', collider: false, castShadow: true, receiveShadow: true } } })
    expect(addPlayableCharacter(doc).ground).not.toBeNull()
  })

  it('names a second one Player 2', () => {
    const once = addPlayableCharacter(empty()).doc
    const twice = addPlayableCharacter(once)
    expect(twice.doc.entities.find((e) => e.id === twice.player)!.name).toBe('Player 2')
    expect(twice.ground).toBeNull()
  })
})
