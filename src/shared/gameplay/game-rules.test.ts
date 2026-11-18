import { describe, expect, it } from 'vitest'
import { SceneDocSchema, type Entity, type SceneDoc } from '../scene'
import { addEntity, createEntity } from '../scene-ops'
import { gameRulesEntity, gameRulesLine, withGameRules } from './game-rules'

const doc = (mode: '2d' | '3d' = '2d'): SceneDoc => SceneDocSchema.parse({ format: 'foliage.scene', version: 1, name: 'Main', mode, entities: [] })
const withBehaviors = (preset: Parameters<typeof createEntity>[0], behaviors: Record<string, unknown>): Entity => {
  const e = createEntity(preset)
  return { ...e, components: { ...e.components, behaviors } as Entity['components'] }
}

describe('Game rules by default (Q5)', () => {
  it('go beside the HUD (the camera), with only the settings that differ', () => {
    let d = addEntity(doc(), withBehaviors('camera', { FollowCamera2D: {}, Hud: { counters: '' } }))
    const r = withGameRules(d, { goal: 'exit' })
    d = r.doc
    const host = gameRulesEntity(d)!
    expect(r.on).toBe(host.name)
    expect(host.components.behaviors).toEqual({ FollowCamera2D: {}, Hud: { counters: '' }, GameRules: { goal: 'exit' } })
    expect(SceneDocSchema.safeParse(d).success).toBe(true)
  })

  it('"Automatic" writes nothing (the default); a camera without a HUD takes them; without a camera they get an object', () => {
    const cam = addEntity(doc('3d'), createEntity('camera'))
    expect(gameRulesEntity(withGameRules(cam).doc)!.components.behaviors).toEqual({ GameRules: {} })
    const bare = withGameRules(doc())
    expect(bare.on).toBe('Game rules')
    expect(bare.doc.entities).toHaveLength(1)
    expect(SceneDocSchema.safeParse(bare.doc).success).toBe(true)
  })

  it('a scene with game rules keeps them as they are', () => {
    const d = addEntity(doc(), withBehaviors('empty', { GameRules: { lives: 5, goal: 'survive' } }))
    const r = withGameRules(addEntity(d, withBehaviors('camera', { Hud: {} })), { goal: 'exit' })
    expect(r.on).toBeNull()
    expect(r.doc.entities.filter((e) => (e.components.behaviors as Record<string, unknown> | undefined)?.GameRules)).toHaveLength(1)
    expect(gameRulesEntity(r.doc)!.components.behaviors).toEqual({ GameRules: { lives: 5, goal: 'survive' } })
  })

  it('says what they do in plain words', () => {
    expect(gameRulesLine('exit')).toMatch(/reach the exit.*3 lives.*Level complete!.*Game over.*Space or Enter/)
    expect(gameRulesLine()).toMatch(/goal follows the level/)
  })
})
