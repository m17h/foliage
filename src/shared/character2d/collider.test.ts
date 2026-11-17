import { describe, expect, it } from 'vitest'
import { builtinCharacterCollider } from './collider'
import { PLACEHOLDER_COLLIDER } from './placeholder'
import { kitFacts, parseKitSprite } from '../kit2d/catalog'

describe('collision for built-in 2D characters (set_up_character, new playable characters)', () => {
  it('a 2D kit character gets the size its kit item declares, not the sprout placeholder', () => {
    for (const image of ['builtin:kit/rich/side/knight', 'builtin:kit/classic/side/knight']) {
      const c = builtinCharacterCollider(image)
      const declared = kitFacts(parseKitSprite(image)!).collider!
      expect(c.from).toBe('kit')
      expect(c.shape).toBe(declared.shape === 'circle' ? 'sphere' : declared.shape)
      expect(c.size.slice(0, 2)).toEqual(declared.size)
      expect(c.offset.slice(0, 2)).toEqual(declared.offset)
      // The kit's humanoids are drawn about 1.5 m tall: the collider is too (the placeholder was 0.92 m).
      expect(c.size[1]).toBeGreaterThan(1.3)
    }
    // Seen from above, its feet.
    const top = builtinCharacterCollider('builtin:kit/rich/top/knight')
    expect(top.from).toBe('kit')
    expect(top.size[1]).toBeLessThan(0.6)
  })

  it('the sprout and other built-in art keep the placeholder capsule', () => {
    const c = builtinCharacterCollider('builtin:sprout')
    expect(c.from).toBe('placeholder')
    expect(c.size).toEqual(PLACEHOLDER_COLLIDER.size)
    expect(c.offset).toEqual(PLACEHOLDER_COLLIDER.offset)
  })
})
