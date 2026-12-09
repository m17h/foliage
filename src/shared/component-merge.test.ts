/**
 * Claude's update_entity merges components field by field, and the settings objects inside
 * them too (a sprite's sway, shadow, glow...), so a small change never wipes hand-set values.
 */
import { describe, expect, it } from 'vitest'
import { mergeComponentPatch, updateEntity } from './scene-ops'
import { SpriteComponentSchema, type Components, type SceneDoc } from './scene'

const sprite = {
  image: 'art/bush.sprite.json',
  sway: { amount: 0.4, anchor: 'top', touch: 0.9, stiffness: 0.3, speed: 1.5, rustle: 'leaves' },
  dissolve: { amount: 0.2, edgeColor: '#ff00ff', edgeWidth: 0.2, pattern: 'dither' },
  occluder: { shape: 'box', size: [0.5, 0.2] },
  shadow: { color: '#112233', opacity: 0.6, offset: [1, -1], blur: 0, mode: 'lights' },
  glow: { light: 2, radius: 5, color: '#ffcc00', halo: 2 },
  outline: { color: '#000000', width: 2, opacity: 0.5 },
  equip: { hat: 'red', boots: 'tall' },
}
const current = { sprite, behaviors: { Bob: { height: 1, speed: 2 } } } as unknown as Components

const merged = (patch: Record<string, unknown>) => mergeComponentPatch(current, patch) as Record<string, Record<string, unknown>>

describe('mergeComponentPatch: settings objects', () => {
  it('changes one sway setting and keeps the hand-set anchor, touch and rustle', () => {
    const out = merged({ sprite: { sway: { amount: 1 } } })
    expect(out.sprite!.sway).toEqual({ ...sprite.sway, amount: 1 })
    // The rest of the sprite is untouched.
    expect(out.sprite!.glow).toBe(sprite.glow)
    expect(out.sprite!.image).toBe(sprite.image)
  })

  it('merges dissolve, occluder, shadow (with its mode), glow and outline the same way', () => {
    const out = merged({ sprite: { dissolve: { amount: 1 }, occluder: { shape: 'art' }, shadow: { mode: 'drop' }, glow: { halo: 0 }, outline: { width: 1 } } })
    const s = out.sprite!
    expect(s.dissolve).toEqual({ ...sprite.dissolve, amount: 1 })
    expect(s.occluder).toEqual({ shape: 'art', size: [0.5, 0.2] })
    expect(s.shadow).toEqual({ ...sprite.shadow, mode: 'drop' })
    expect(s.glow).toEqual({ ...sprite.glow, halo: 0 })
    expect(s.outline).toEqual({ ...sprite.outline, width: 1 })
    // Still valid as a whole.
    expect(SpriteComponentSchema.safeParse(s).success).toBe(true)
  })

  it('null removes one setting, or the whole settings object', () => {
    const one = merged({ sprite: { sway: { rustle: null } } })
    expect(one.sprite!.sway).toEqual({ amount: 0.4, anchor: 'top', touch: 0.9, stiffness: 0.3, speed: 1.5 })
    const all = merged({ sprite: { sway: null } })
    expect('sway' in all.sprite!).toBe(false)
    expect(all.sprite!.shadow).toBe(sprite.shadow)
  })

  it('adds a settings object that was not there', () => {
    const out = mergeComponentPatch({ sprite: { image: 'a.png' } } as unknown as Components, { sprite: { sway: { amount: 1 } } }) as Record<string, Record<string, unknown>>
    expect(out.sprite).toEqual({ image: 'a.png', sway: { amount: 1 } })
  })

  it('arrays and records (name -> value) are still replaced whole; custom components merge one level as before', () => {
    const out = merged({ sprite: { shadow: { offset: [3, 3] }, equip: { hat: 'blue' } }, health: { max: 3 } })
    expect((out.sprite!.shadow as { offset: number[] }).offset).toEqual([3, 3])
    expect(out.sprite!.equip).toEqual({ hat: 'blue' })
    const custom = mergeComponentPatch({ health: { max: 5, regen: { rate: 1, delay: 2 } } } as unknown as Components, { health: { regen: { rate: 3 } } }) as Record<string, Record<string, unknown>>
    expect(custom.health).toEqual({ max: 5, regen: { rate: 3 } })
  })

  it('applied with updateEntity, a sway change keeps the rest of the document', () => {
    const doc = { format: 'foliage.scene', version: 1, name: 's', entities: [{ id: 'b', name: 'b', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: current }] } as unknown as SceneDoc
    const next = updateEntity(doc, 'b', { components: mergeComponentPatch(current, { sprite: { sway: { amount: 2 } } }) as never })
    const s = next.entities[0]!.components.sprite as unknown as typeof sprite
    expect(s.sway).toEqual({ ...sprite.sway, amount: 2 })
    expect(s.shadow).toEqual(sprite.shadow)
    expect(next.entities[0]!.components.behaviors).toEqual(current.behaviors)
  })
})
