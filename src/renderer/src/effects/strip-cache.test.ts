import { describe, expect, it } from 'vitest'
import { validateEffect } from '@shared/effects/format'
import { BUILTIN_EFFECT_IDS, builtinEffect, builtinEffectSource } from '@shared/effects/library'
import { contentHash, stripCacheable, stripCacheKey, type StripLook } from './strip-cache'

const look: StripLook = { pixel: false, pixelsPerUnit: 16, width: 264, height: 184, frames: 14, app: '0.9.0' }

describe('effect thumbnail cache keys', () => {
  it('are the same for the same effect drawn the same way, and safe as file names', () => {
    const text = JSON.stringify(builtinEffectSource('campfire'))
    expect(stripCacheKey(text, look)).toBe(stripCacheKey(text, { ...look }))
    for (const id of BUILTIN_EFFECT_IDS) expect(stripCacheKey(JSON.stringify(builtinEffectSource(id)), look)).toMatch(/^[a-f0-9]{16}-[a-f0-9]{16}$/)
  })

  it('change with the effect and with how it is drawn', () => {
    const text = JSON.stringify(builtinEffectSource('campfire'))
    const key = stripCacheKey(text, look)
    const changed = [
      stripCacheKey(text.replace('"Campfire"', '"Camp fire"'), look),
      stripCacheKey(`${text} `, look),
      stripCacheKey(text, { ...look, pixel: true }),
      stripCacheKey(text, { ...look, pixelsPerUnit: 32 }),
      stripCacheKey(text, { ...look, width: 132 }),
      stripCacheKey(text, { ...look, frames: 12 }),
      stripCacheKey(text, { ...look, app: '0.9.1' }),
    ]
    for (const other of changed) expect(other).not.toBe(key)
    expect(new Set(changed).size).toBe(changed.length)
  })

  it('every built-in gets its own key', () => {
    const keys = BUILTIN_EFFECT_IDS.map((id) => stripCacheKey(JSON.stringify(builtinEffectSource(id)), look))
    expect(new Set(keys).size).toBe(keys.length)
    expect(contentHash('a')).not.toBe(contentHash('b'))
    expect(contentHash('')).toMatch(/^[a-f0-9]{16}$/)
  })

  it('effects that use the project’s own pictures or palette files are not kept on disk', () => {
    expect(stripCacheable(builtinEffect('campfire')!)).toBe(true)
    const withPicture = validateEffect({ format: 'foliage.effect', emitters: [{ name: 'coins', render: { picture: { file: 'art/coin.pixel.json' } } }] })
    const withPalette = validateEffect({ format: 'foliage.effect', pixel: { palette: 'art/game.pixelstyle.json' }, emitters: [{ name: 'a' }] })
    const builtinPalette = validateEffect({ format: 'foliage.effect', pixel: { palette: 'meadow' }, emitters: [{ name: 'a' }] })
    expect(withPicture.ok && stripCacheable(withPicture.doc)).toBe(false)
    expect(withPalette.ok && stripCacheable(withPalette.doc)).toBe(false)
    expect(builtinPalette.ok && stripCacheable(builtinPalette.doc)).toBe(true)
  })
})
