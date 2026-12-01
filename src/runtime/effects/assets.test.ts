/**
 * Effect documents used at once while a Particles slider moves
 * (EffectAssets.put), and the editor's own saves landing later change
 * nothing; a real change on disk still reloads.
 */
import { describe, expect, it } from 'vitest'
import { validateEffect, type EffectDoc } from '@shared/effects/format'
import { EffectAssets } from './assets'

const text = (rate: number) => JSON.stringify({ format: 'foliage.effect', emitters: [{ name: 'main', rate }] })
const doc = (rate: number): EffectDoc => {
  const r = validateEffect(JSON.parse(text(rate)))
  if (!r.ok) throw new Error(r.error)
  return r.doc
}
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('EffectAssets.put', () => {
  it('shows a document at once and ignores the echoes of its saves', async () => {
    const disk = new Map([['effects/a.effect.json', text(10)]])
    const assets = new EffectAssets({ url: (p) => p, read: async (p) => disk.get(p) ?? null })
    const seen: number[] = []
    assets.subscribe('effects/a.effect.json', (d) => seen.push(d?.emitters[0]!.rate ?? -1))
    expect((await assets.load('effects/a.effect.json'))!.emitters[0]!.rate).toBe(10)

    // A drag: two live values, then their saves land in order.
    assets.put('effects/a.effect.json', doc(20), text(20))
    assets.put('effects/a.effect.json', doc(30), text(30))
    expect(seen).toEqual([20, 30])
    expect(assets.get('effects/a.effect.json')!.emitters[0]!.rate).toBe(30)
    disk.set('effects/a.effect.json', text(20))
    assets.invalidate('effects/a.effect.json')
    await tick()
    disk.set('effects/a.effect.json', text(30))
    assets.invalidate('effects/a.effect.json')
    await tick()
    expect(seen).toEqual([20, 30])
    expect(assets.get('effects/a.effect.json')!.emitters[0]!.rate).toBe(30)

    // Someone else changes the file: it reloads.
    disk.set('effects/a.effect.json', text(5))
    assets.invalidate('effects/a.effect.json')
    await tick()
    expect(seen).toEqual([20, 30, 5])
  })

  it('leaves built-ins alone', () => {
    const assets = new EffectAssets({ url: (p) => p, read: async () => null })
    assets.put('builtin:campfire', doc(1))
    expect(assets.get('builtin:campfire')!.name).toBe('Campfire')
  })
})
