import { describe, expect, it } from 'vitest'
import { BehaviorInfoSchema, resolveParam, resolveParams } from '../behavior'
import { resolveList } from '../param-list'
import { effectDisplayName, effectRefOf, sameEffect } from './refs'

describe('naming effects in settings', () => {
  it('reads every way a setting names an effect, as spawn() does', () => {
    expect(effectRefOf('dust-puff')).toBe('builtin:dust-puff')
    expect(effectRefOf('builtin:dust-puff')).toBe('builtin:dust-puff')
    expect(effectRefOf('effects/poof.effect.json')).toBe('effects/poof.effect.json')
    expect(effectRefOf('')).toBe('')
    expect(sameEffect('dust-puff', 'builtin:dust-puff')).toBe(true)
    expect(sameEffect('dust-puff', 'effects/dust-puff.effect.json')).toBe(false)
    expect(effectDisplayName('dust-puff')).toBe('Dust puff')
    expect(effectDisplayName('effects/my-dust-puff.effect.json')).toBe('my-dust-puff')
    expect(effectDisplayName('')).toBe('None')
    // A built-in that does not exist still says what was written.
    expect(effectDisplayName('builtin:nope')).toBe('nope')
  })
})

describe('the effect setting type', () => {
  const info = BehaviorInfoSchema.parse({
    name: 'Coin',
    params: {
      effect: { type: 'effect', default: 'magic-sparkle', label: 'Effect' },
      hits: { type: 'list', item: { type: 'effect' }, default: ['impact'] },
    },
  })

  it('declares like the other types and keeps stored strings as they are (old scenes stored plain text)', () => {
    const spec = info.params.effect!
    expect(resolveParam(spec, undefined)).toBe('magic-sparkle')
    expect(resolveParam(spec, 'dust-puff')).toBe('dust-puff')
    expect(resolveParam(spec, 'builtin:confetti')).toBe('builtin:confetti')
    expect(resolveParam(spec, 'effects/zap.effect.json')).toBe('effects/zap.effect.json')
    expect(resolveParam(spec, '')).toBe('')
    expect(resolveParam(spec, 42)).toBe('magic-sparkle')
    expect(resolveParams(info, { effect: 'portal' }).effect).toBe('portal')
  })

  it('works as list items too', () => {
    const spec = info.params.hits!
    if (spec.type !== 'list') throw new Error('expected a list')
    expect(resolveList(spec, undefined)).toEqual(['impact'])
    expect(resolveList(spec, ['dust-puff', 'effects/a.effect.json'])).toEqual(['dust-puff', 'effects/a.effect.json'])
  })
})
