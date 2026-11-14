import { describe, expect, it } from 'vitest'
import { SceneDocSchema, serializeScene } from '@shared/scene'
import template from '../../../templates/2d/scenes/main.scene.json'
import { addPlayableCharacter2D, kindForGravity, switchCharacterKind, switchSceneKind } from './playable'

const fresh = (gravity?: [number, number, number]) => SceneDocSchema.parse({ ...template, ...(gravity ? { gravity } : {}) })

describe('playable character in 2D', () => {
  it('in a new 2D project: a platformer on grassy ground, the camera follows it', () => {
    const r = addPlayableCharacter2D(fresh())
    expect(r.kind).toBe('platformer')
    const player = r.doc.entities.find((e) => e.id === r.player)!
    expect(player.components.sprite?.image).toBe('builtin:sprout')
    expect(player.components.behaviors).toEqual({ PlatformerCharacter: {} })
    expect(player.components.body?.kind).toBe('kinematic')
    expect(player.components.collider?.shape).toBe('capsule')
    expect(player.components.tags).toEqual(['player'])
    expect((player as { layer?: string }).layer).toBe('world')
    const ground = r.doc.entities.find((e) => e.id === r.ground)!
    expect(ground.components.sprite?.image).toBe('builtin:ground')
    expect(ground.components.collider?.size).toEqual([24, 1.8, 1])
    expect(r.cameraAdded).toBe(false)
    expect(r.doc.entities.find((e) => e.id === r.camera)!.components.behaviors).toEqual({ FollowCamera2D: {} })
    expect(SceneDocSchema.safeParse(r.doc).success).toBe(true)
  })

  it('with gravity off: top-down, facing down, on a meadow that is not solid', () => {
    const r = addPlayableCharacter2D(fresh([0, 0, 0]))
    expect(r.kind).toBe('top-down')
    const player = r.doc.entities.find((e) => e.id === r.player)!
    expect(player.components.behaviors).toEqual({ TopDownCharacter: {} })
    expect(player.components.sprite?.direction).toBe('down')
    const meadow = r.doc.entities.find((e) => e.id === r.ground)!
    expect(meadow.components.sprite?.image).toBe('builtin:meadow')
    expect(meadow.components.collider).toBeUndefined()
  })

  it('adds no ground where something solid is, and a pixel-perfect camera where there is none', () => {
    const base = fresh()
    const doc = { ...base, entities: [{ ...base.entities[1]!, components: { collider: { shape: 'box', size: [5, 1, 1], offset: [0, 0, 0], friction: 0.5, bounciness: 0, trigger: false } } } as never] }
    const r = addPlayableCharacter2D(doc)
    expect(r.ground).toBeNull()
    expect(r.cameraAdded).toBe(true)
    const camera = r.doc.entities.find((e) => e.id === r.camera)!.components.camera!
    expect(camera.projection).toBe('orthographic')
    expect(camera.pixelPerfect).toBe(true)
  })

  it('picks the kind from gravity and switches, keeping every setting for the way back', () => {
    expect(kindForGravity([0, -9.81, 0])).toBe('platformer')
    expect(kindForGravity([0, 0, 0])).toBe('top-down')
    const r = addPlayableCharacter2D(fresh())
    const player = r.doc.entities.find((e) => e.id === r.player)!
    const withChoice = { ...player, components: { ...player.components, behaviors: { PlatformerCharacter: { playRun: 'sprint', jumpHeight: 5 } } } }
    const topDown = switchCharacterKind(withChoice, 'top-down')
    expect(topDown.components.behaviors).toEqual({ TopDownCharacter: { playRun: 'sprint', jumpHeight: 5 } })
    expect(topDown.components.sprite?.direction).toBe('down')
    const back = switchCharacterKind(topDown, 'platformer')
    expect(back.components.behaviors).toEqual({ PlatformerCharacter: { playRun: 'sprint', jumpHeight: 5 } })
    expect(back.components.sprite?.direction).toBeUndefined()
    expect('direction' in back.components.sprite!).toBe(false)
    // Scenes with the switched character still save.
    expect(() => serializeScene({ ...r.doc, entities: r.doc.entities.map((e) => (e.id === back.id ? back : e)) })).not.toThrow()
  })

  it('switching the scene: gravity and the built-in ground follow, and back again', () => {
    const r = addPlayableCharacter2D(fresh())
    const ids = new Set([r.player])
    const top = switchSceneKind(r.doc, ids, 'top-down')
    expect(top.gravity).toEqual([0, 0, 0])
    const meadow = top.entities.find((e) => e.id === r.ground)!
    expect(meadow.components.sprite?.image).toBe('builtin:meadow')
    expect(meadow.components.collider).toBeUndefined()
    expect(top.entities.find((e) => e.id === r.player)!.components.behaviors).toEqual({ TopDownCharacter: {} })
    expect(() => serializeScene(top)).not.toThrow()
    const side = switchSceneKind(top, ids, 'platformer')
    expect(side.gravity).toEqual([0, -9.81, 0])
    expect(side.entities.find((e) => e.id === r.ground)!.components.collider?.size).toEqual([24, 1.8, 1])
    expect(() => serializeScene(side)).not.toThrow()
    // Custom gravity is left alone.
    expect(switchSceneKind({ ...r.doc, gravity: [0, -3, 0] }, ids, 'top-down').gravity).toEqual([0, -3, 0])
  })
})
