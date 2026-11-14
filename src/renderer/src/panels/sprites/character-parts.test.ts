import { describe, expect, it } from 'vitest'
import { characterParts } from './character-parts'

describe('characterParts', () => {
  it('finds the part images the editor wrote for a layered character', () => {
    const parts = characterParts([
      'assets/hero.rig.json',
      'assets/hero-parts/head.png',
      'assets/hero-parts/torso.png',
      'assets/hero.png',
      'characters/warden.rig.json',
      'characters/warden/arm.png',
      'characters/warden/sub/deep.png',
      'art/tree.png',
    ])
    expect([...parts.entries()]).toEqual([
      ['assets/hero-parts/head.png', 'assets/hero.rig.json'],
      ['assets/hero-parts/torso.png', 'assets/hero.rig.json'],
      ['characters/warden/arm.png', 'characters/warden.rig.json'],
    ])
  })

  it('folds nothing without layered characters', () => {
    expect(characterParts(['a/b.png', 'b-parts/c.png']).size).toBe(0)
  })
})
