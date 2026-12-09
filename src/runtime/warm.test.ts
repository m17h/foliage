import { describe, expect, it } from 'vitest'
import { Group } from 'three'
import { createEmptyScene, type SceneDoc } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import { buildRegistry } from './behaviors'
import { BUILTIN_MODULES } from './builtin'
import { EffectAssets } from './effects/assets'
import { EffectsHost } from './effects/host'
import { EffectsManager, type EffectContext } from './effects/runtime'
import { namesEffect, sceneWarmList } from './warm'

const registry = buildRegistry(BUILTIN_MODULES)
const info = (name: string) => registry.byName.get(name)?.info

function withBehaviors(doc: SceneDoc, id: string, behaviors: Record<string, Record<string, unknown>>, extra: Record<string, unknown> = {}): SceneDoc {
  const entity = createEntity('sprite', { id, name: id })
  return addEntity(doc, { ...entity, components: { ...entity.components, ...extra, behaviors } as never })
}

describe('pre-warming what a scene uses', () => {
  it('finds the effects and sounds of behavior parameters (defaults too), effect components and what built-in behaviors play by themselves', () => {
    let doc: SceneDoc = { ...createEmptyScene('Level'), mode: '2d' }
    // The pilot: coins with Pickup's defaults (coin-pickup, builtin:coin), a hero, a slime.
    for (let i = 0; i < 6; i++) doc = withBehaviors(doc, `coin${i}`, { Pickup: {} })
    doc = withBehaviors(doc, 'hero', { PlatformerCharacter: {}, Health: {} })
    doc = withBehaviors(doc, 'slime', { Patroller: {}, Health: { defeatEffect: 'effects/poof.effect.json', hurtSound: '' } })
    doc = withBehaviors(doc, 'fire', {}, { effect: { effect: 'builtin:campfire' } })
    const list = sceneWarmList(doc, info)
    expect(list.effects[0]).toBe('coin-pickup')
    expect(list.effects).toEqual(expect.arrayContaining(['jump-dust', 'land-dust', 'hurt', 'defeat-puff', 'effects/poof.effect.json', 'builtin:campfire']))
    expect(list.sounds[0]).toBe('builtin:coin')
    expect(list.sounds).toEqual(expect.arrayContaining(['jump', 'land', 'builtin:hurt', 'builtin:defeat', 'hit']))
    // An emptied sound parameter warms nothing; unknown behaviors (user code not loaded) are skipped.
    expect(list.sounds.filter((s) => s === '')).toEqual([])
    expect(sceneWarmList(withBehaviors(doc, 'x', { NotARealBehavior: { effect: 'explosion' } }), info).effects).not.toContain('explosion')
  })

  it('skips disabled objects, ignores strings that are not effects, and stays under the cap, most used first', () => {
    let doc: SceneDoc = createEmptyScene('Big')
    doc = addEntity(doc, { ...createEntity('box', { id: 'off', name: 'Off' }), enabled: false, components: { ...createEntity('box').components, effect: { effect: 'builtin:explosion' } } as never })
    expect(sceneWarmList(doc, info).effects).toEqual([])
    expect(namesEffect('magic-sparkle')).toBe(true)
    expect(namesEffect('builtin:explosion')).toBe(true)
    expect(namesEffect('effects/zap.effect.json')).toBe(true)
    expect(namesEffect('builtin:coin')).toBe(false)
    expect(namesEffect('Hello there')).toBe(false)
    expect(namesEffect('coins')).toBe(false)
    for (let i = 0; i < 400; i++) doc = withBehaviors(doc, `c${i}`, { Pickup: { effect: `effects/e${i % 40}.effect.json` } })
    for (let i = 0; i < 30; i++) doc = withBehaviors(doc, `s${i}`, { Pickup: { effect: 'explosion' } })
    const list = sceneWarmList(doc, info, { effects: 5, sounds: 3 })
    expect(list.effects).toHaveLength(5)
    expect(list.effects[0]).toBe('explosion')
    expect(list.sounds.length).toBeLessThanOrEqual(3)
  })

  it('builds each effect once in the scene for the shader compile, then keeps it out of the scene until the scene ends', async () => {
    const root = new Group()
    const warnings: string[] = []
    const context: EffectContext = {
      assets: new EffectAssets({ url: (p) => p, read: async () => null, warn: (m) => warnings.push(m) }),
      host: new EffectsHost(root),
      pixelsPerUnit: () => 32,
      warn: (m) => warnings.push(m),
    }
    const effects = new EffectsManager(context, () => root)
    await effects.warm(['magic-sparkle', 'builtin:magic-sparkle', 'footstep-dust', 'effects/missing.effect.json'])
    expect(effects.warmedCount).toBe(2)
    const group = root.children.find((c) => c.name === 'Effects warming up')!
    expect(group.children).toHaveLength(2)
    // Nothing draws: no particles alive, no lights of their own.
    let lights = 0
    group.traverse((o) => { if ((o as { isLight?: boolean }).isLight) lights++ })
    expect(lights).toBe(0)
    const materials: { dispose(): void; disposed?: boolean }[] = []
    group.traverse((o) => {
      const m = (o as { material?: { dispose(): void; addEventListener(t: string, f: () => void): void } }).material
      if (m) {
        const entry: { dispose(): void; disposed?: boolean } = m
        m.addEventListener('dispose', () => (entry.disposed = true))
        materials.push(entry)
      }
    })
    effects.endWarm()
    expect(root.children).not.toContain(group)
    // Kept alive (their compiled shaders stay) until the scene ends.
    expect(materials.some((m) => m.disposed)).toBe(false)
    effects.clear()
    expect(effects.warmedCount).toBe(0)
    expect(materials.every((m) => m.disposed)).toBe(true)
  })
})
