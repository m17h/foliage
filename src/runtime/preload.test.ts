import { expect, it } from 'vitest'
import { preloadPlan } from './preload'

it('sorts names by what they are and reads the parts of objects', () => {
  const crab = { id: 'a', name: 'Crab', parent: null, enabled: true, components: { sprite: { image: 'art/crab.png' } } } as never
  const asked: string[] = []
  const plan = preloadPlan(['effects/zap.effect.json', 'builtin:explosion', 'assets/objects/crab', 'art/bell.sprite.json', 'models/ship.glb', 'sounds/hit.sound.json', 'coin'], (path) => { asked.push(path); return [crab] })
  expect(asked).toEqual(['assets/objects/crab.object.json'])
  expect(plan.effects).toEqual(['effects/zap.effect.json', 'builtin:explosion'])
  expect(plan.sounds).toEqual(['sounds/hit.sound.json', 'coin'])
  expect(plan.entities.map((e) => e.components)).toEqual([{ sprite: { image: 'art/crab.png' } }, { sprite: { image: 'art/bell.sprite.json' } }, { model: { file: 'models/ship.glb' } }])
  expect(() => preloadPlan([3], () => [])).toThrow(/names are files/)
})
