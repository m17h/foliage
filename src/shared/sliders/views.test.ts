import { describe, expect, it } from 'vitest'
import { createEmptyScene, type Entity, type SceneDoc } from '../scene'
import { canNarrow, drivesAny, narrowTargets, sliderPlace, widenChoices, widenTargets } from './views'
import type { Slider } from './format'

const MAIN = 'scenes/main.scene.json'

function entity(id: string, name: string, components: Record<string, unknown>): Entity {
  return { id, name, parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: components as Entity['components'] }
}

const doc: SceneDoc = {
  ...createEmptyScene('T'),
  entities: [
    entity('crate', 'Crate', { copyOf: { file: 'assets/objects/crate.object.json' }, mesh: { shape: 'box', color: '#aa7744' }, tags: ['loot'] }),
    entity('crate2', 'Crate 2', { copyOf: { file: 'assets/objects/crate.object.json' }, mesh: { shape: 'box', color: '#aa7744' } }),
    entity('gem', 'Gem', { mesh: { shape: 'sphere', color: '#22ffcc' }, behaviors: { Gem: {} } }),
  ],
}
const ctx = { scenePath: MAIN, doc }
const slider = (targets: Slider['targets']): Slider => ({ id: 's', label: 'S', kind: 'number', value: 1, targets })

describe('Game and Here', () => {
  it('sorts controls by their targets; mixed counts as Game; old pinned files are Here in their scene', () => {
    expect(sliderPlace(slider([]), ctx).view).toBe('game')
    expect(sliderPlace(slider([{ on: 'filter:crt', field: 'amount', map: 'set' }]), ctx).view).toBe('game')
    expect(sliderPlace(slider([{ on: 'tag:loot', field: 'enabled', map: 'set', scene: '*' }]), ctx).view).toBe('game')
    expect(sliderPlace(slider([{ on: 'object:crate', field: 'mesh.color', map: 'hue', scene: MAIN }]), ctx).view).toBe('here')
    expect(sliderPlace(slider([{ on: 'environment', field: 'fog.amount', map: 'set' }]), ctx).view).toBe('here')
    expect(sliderPlace(slider([{ on: 'object:x', field: 'enabled', map: 'set', scene: 'scenes/b.scene.json' }]), ctx)).toEqual({ view: 'other', scenes: ['scenes/b.scene.json'] })
    expect(sliderPlace(slider([{ on: 'object:crate', field: 'enabled', map: 'set', scene: MAIN }, { on: 'environment', field: 'fog.amount', map: 'set', scene: '*' }]), ctx).view).toBe('game')
  })

  it('offers only what makes sense: every copy of the reusable object, its tag, every shape; the scene look: every scene', () => {
    const crate = slider([{ on: 'object:crate', field: 'mesh.color', map: 'hue', scene: MAIN }])
    expect(widenChoices(crate, ctx)).toEqual([
      { kind: 'copies', file: 'assets/objects/crate.object.json', count: 2 },
      { kind: 'tag', tag: 'loot', count: 1 },
      { kind: 'all', component: 'mesh', count: 3 },
    ])
    expect(widenChoices(slider([{ on: 'environment', field: 'fog.amount', map: 'set', scene: MAIN }]), ctx)).toEqual([{ kind: 'scenes' }])
    const gem = slider([{ on: 'object:gem', field: 'mesh.color', map: 'set', scene: MAIN }])
    expect(widenChoices(gem, ctx).map((c) => c.kind)).toEqual(['behavior', 'all'])
  })

  it('widening rewrites targets for every scene without old bases; narrowing pins them to the selection', () => {
    const crate = slider([{ on: 'object:crate', field: 'mesh.color', map: 'hue', scene: MAIN, base: '#aa7744' }, { on: 'environment', field: 'fog.amount', map: 'set', scene: MAIN }])
    const wide = widenTargets(crate, { kind: 'copies', file: 'assets/objects/crate.object.json', count: 2 }, ctx)!
    expect(wide).toEqual([
      { on: 'copies:assets/objects/crate.object.json', field: 'mesh.color', map: 'hue', scene: '*' },
      { on: 'environment', field: 'fog.amount', map: 'set', scene: '*' },
    ])
    const back = narrowTargets({ targets: wide }, ['crate2'], ctx)!
    expect(back).toEqual([
      { on: 'object:crate2', field: 'mesh.color', map: 'hue', scene: MAIN },
      { on: 'environment', field: 'fog.amount', map: 'set', scene: MAIN },
    ])
    expect(drivesAny({ targets: wide }, ['crate2'], ctx)).toBe(true)
    expect(drivesAny({ targets: wide }, ['gem'], ctx)).toBe(false)
    expect(canNarrow(slider([{ on: 'material:m.material.json', field: 'color', map: 'set' }]), ctx)).toBe(false)
  })
})
