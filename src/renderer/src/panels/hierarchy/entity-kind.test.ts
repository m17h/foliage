import { describe, expect, it } from 'vitest'
import type { Components } from '@shared/scene'
import { componentsVisual } from './entity-kind'

const kind = (components: Record<string, unknown>) => componentsVisual(components as Components).label

describe('what the inspector header and the Objects panel call an object', () => {
  it('names every kind in plain words', () => {
    expect(kind({ mesh: { shape: 'box' } })).toBe('Cube shape')
    expect(kind({ mesh: { shape: 'capsule' } })).toBe('Capsule shape')
    expect(kind({ effect: { effect: 'builtin:campfire' } })).toBe('Effect')
    expect(kind({ decal: { image: 'builtin:puddle' } })).toBe('Decal')
    expect(kind({ terrain: { file: 'terrains/hills.terrain.json' } })).toBe('Terrain')
    expect(kind({ paintedGroup: true })).toBe('Painted with the brush')
  })

  it('says what any other part is, and ignores bookkeeping', () => {
    expect(kind({ playerStats: { hp: 3 } })).toBe('Player stats')
    expect(kind({ sound_emitter: {} })).toBe('Sound emitter')
    expect(kind({ tags: ['a'], locked: true })).toBe('Empty object')
    expect(kind({ copyOf: { file: 'assets/objects/crate.object.json' } })).toBe('Empty object')
    expect(kind({ health: {}, score: {} })).toBe('Object')
  })
})
