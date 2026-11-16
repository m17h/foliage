import { describe, expect, it } from 'vitest'
import { didYouMean, editDistance, nearestNames } from './nearest'

describe('nearest names', () => {
  it('ranks close and containing names first', () => {
    expect(editDistance('kitten', 'sitting')).toBe(3)
    expect(nearestNames('TopDownMotor', ['TopDownCharacter', 'PlatformerMotor', 'SpriteAnimator2D', 'defineBehavior', 'TopDownMotor2D'])).toEqual(['TopDownMotor2D', 'TopDownCharacter', 'PlatformerMotor'])
    expect(nearestNames('dirt', ['skin', 'red', 'gold', 'leaf', 'sky', 'violet', 'wood', 'stone'])).toEqual([])
    expect(nearestNames('stone', ['stone', 'skin', 'red'])[0]).toBe('stone')
    expect(nearestNames('grass', ['skin', 'red', 'gold', 'leaf', 'sky', 'violet', 'wood', 'stone'])).not.toContain('violet')
    expect(didYouMean('xyzzy', ['skin', 'red'])).toBe('')
    expect(didYouMean('Stone', ['stone', 'red'])).toBe(' Did you mean "stone"?')
  })
})

describe('a missing ramp says how to add it', () => {
  it('lists the ramps, the closest names and the exact pixel_edit call with a fitting base color', async () => {
    const { missingRampMessage } = await import('./pixel/palettes')
    const text = missingRampMessage('dirt', ['skin', 'red', 'gold', 'leaf', 'sky', 'violet', 'wood', 'stone'], didYouMean)
    expect(text).toContain('Ramps: skin, red, gold, leaf, sky, violet, wood, stone.')
    expect(text).toContain('{op: "addRamp", name: "dirt", base: "#7a5232"}')
    expect(missingRampMessage('Stone', ['stone'], didYouMean)).toContain('Did you mean "stone"?')
  })
})
