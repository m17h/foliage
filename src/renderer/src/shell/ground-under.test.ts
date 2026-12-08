import { describe, expect, it } from 'vitest'
import { ColliderComponentSchema, SceneDocSchema, SpriteComponentSchema } from '@shared/scene'
import type { Entity, SceneDoc } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import template2d from '../../../templates/2d/scenes/main.scene.json'
import { groundUnder } from './ground-under'
import { addPlayableCharacter } from './playable-character'
import { addPlayableCharacter2D } from '../characters2d/playable'

const fresh3d = (): SceneDoc => {
  let doc = SceneDocSchema.parse({ format: 'foliage.scene', version: 1, name: 'Main', mode: '3d', entities: [] })
  doc = addEntity(doc, createEntity('camera'))
  doc = addEntity(doc, createEntity('directional-light'))
  return doc
}
const fresh2d = (): SceneDoc => SceneDocSchema.parse(template2d)

/** A shape with Collision, as Add > Cube then Collision makes it. */
function solid(preset: 'box' | 'plane', position: [number, number, number], scale: [number, number, number] = [1, 1, 1], extra: Partial<Entity> = {}): Entity {
  const base = createEntity(preset)
  return { ...base, transform: { ...base.transform, position, scale }, components: { ...base.components, collider: ColliderComponentSchema.parse({}) }, ...extra }
}

describe('ground under a new character (3D)', () => {
  it('a cube off to the side is not ground: the character gets one (it used to fall forever)', () => {
    const doc = addEntity(fresh3d(), solid('box', [3, 0.5, -2]))
    expect(groundUnder(doc, [0, 0, 0])).toBeNull()
    const r = addPlayableCharacter(doc)
    expect(r.ground).not.toBeNull()
  })

  it('a floor under the spawn is ground: none added', () => {
    const doc = addEntity(fresh3d(), solid('plane', [0, 0, 0], [10, 1, 10]))
    expect(groundUnder(doc, [0, 0, 0])?.top).toBeCloseTo(0)
    expect(addPlayableCharacter(doc).ground).toBeNull()
  })

  it('a floor a little below counts, one far below or above the spawn does not', () => {
    expect(groundUnder(addEntity(fresh3d(), solid('box', [0, -3, 0], [8, 1, 8])), [0, 0, 0])?.top).toBeCloseTo(-2.5)
    expect(groundUnder(addEntity(fresh3d(), solid('box', [0, -60, 0], [8, 1, 8])), [0, 0, 0])).toBeNull()
    expect(groundUnder(addEntity(fresh3d(), solid('box', [0, 4, 0], [8, 1, 8])), [0, 0, 0])).toBeNull()
  })

  it('stands on a thick floor around its feet instead of inside it', () => {
    const doc = addEntity(fresh3d(), solid('box', [0, 0, 0], [20, 1, 20]))
    const r = addPlayableCharacter(doc)
    expect(r.ground).toBeNull()
    expect(r.doc.entities.find((e) => e.id === r.player)!.transform.position[1]).toBeCloseTo(0.5)
  })

  it('an existing Ground (from a first character) is ground for a second one', () => {
    const once = addPlayableCharacter(fresh3d())
    expect(once.ground).not.toBeNull()
    expect(addPlayableCharacter(once.doc).ground).toBeNull()
  })

  it('follows parents, ignores triggers, falling things and other players', () => {
    let doc = fresh3d()
    const holder = { ...createEntity('empty'), transform: { position: [0, -1, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [10, 1, 10] as [number, number, number] } }
    doc = addEntity(doc, holder)
    doc = addEntity(doc, { ...solid('box', [0, 0, 0]), parent: holder.id })
    expect(groundUnder(doc, [0, 0, 0])?.top).toBeCloseTo(-0.5)
    const trigger = solid('box', [0, -1, 0], [10, 1, 10])
    trigger.components.collider = ColliderComponentSchema.parse({ trigger: true })
    expect(groundUnder(addEntity(fresh3d(), trigger), [0, 0, 0])).toBeNull()
    const falling = solid('box', [0, -1, 0], [10, 1, 10])
    falling.components.body = { kind: 'dynamic' } as never
    expect(groundUnder(addEntity(fresh3d(), falling), [0, 0, 0])).toBeNull()
  })

  it('a model counts by its drawn bounds when the view knows them, else not', () => {
    const rock = { ...createEntity('model'), components: { model: { file: 'assets/rock.glb' }, collider: ColliderComponentSchema.parse({}) } } as Entity
    const doc = addEntity(fresh3d(), rock)
    expect(groundUnder(doc, [0, 0, 0])).toBeNull()
    expect(groundUnder(doc, [0, 0, 0], { boundsOf: (e) => (e.id === rock.id ? { min: [-5, -1, -5], max: [5, 0, 5] } : null) })?.on).toBe(rock.id)
  })

  it('a terrain with collision is ground, as before', () => {
    const land = createEntity('empty')
    const doc = addEntity(fresh3d(), { ...land, components: { terrain: { file: 'terrains/hills.terrain.json', collider: true, castShadow: true, receiveShadow: true } } as Entity['components'] })
    expect(groundUnder(doc, [0, 0, 0])?.on).toBe('terrain')
  })
})

describe('ground under a new character (2D platformer)', () => {
  it('a platform off to the side is not ground: the grassy strip comes with it', () => {
    const side = { ...createEntity('sprite'), transform: { position: [8, -1, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }, components: { sprite: SpriteComponentSchema.parse({}), collider: ColliderComponentSchema.parse({ shape: 'box', size: [3, 1, 1] }) } } as Entity
    const doc = addEntity(fresh2d(), side)
    expect(groundUnder(doc, [0, 0, 0])).toBeNull()
    const r = addPlayableCharacter2D(doc, { kind: 'platformer' })
    expect(r.ground).not.toBeNull()
  })

  it('a platform under it is ground (it stands on its top)', () => {
    const under = { ...createEntity('sprite'), transform: { position: [0, -2, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }, components: { sprite: SpriteComponentSchema.parse({}), collider: ColliderComponentSchema.parse({ shape: 'box', size: [6, 1, 1] }) } } as Entity
    const doc = addEntity(fresh2d(), under)
    expect(groundUnder(doc, [0, 0, 0])?.top).toBeCloseTo(-1.5)
    expect(addPlayableCharacter2D(doc, { kind: 'platformer' }).ground).toBeNull()
  })

  it('the built-in ground of a first character is ground for a second one', () => {
    const once = addPlayableCharacter2D(fresh2d(), { kind: 'platformer' })
    expect(once.ground).not.toBeNull()
    expect(addPlayableCharacter2D(once.doc, { kind: 'platformer' }).ground).toBeNull()
  })
})
