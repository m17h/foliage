import { describe, expect, it } from 'vitest'
import { Group, Vector3 } from 'three'
import { BUILTIN_EFFECT_IDS, builtinEffect } from '@shared/effects/library'
import { EffectAssets } from './assets'
import { EffectsHost } from './host'
import { EffectsManager, type EffectContext } from './runtime'

function setup() {
  const root = new Group()
  const context: EffectContext = {
    assets: new EffectAssets({ url: (p) => p, read: async () => null }),
    host: new EffectsHost(root),
    pixelsPerUnit: () => 32,
    warn: () => {},
  }
  const effects = new EffectsManager(context, () => root)
  const run = (seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 30) {
      root.updateMatrixWorld(true)
      context.host.step(1 / 30)
      effects.update(1 / 30)
    }
  }
  return { root, context, effects, run }
}

describe('game.effects.spawn lifetimes', () => {
  it('plays every built-in once and removes it when spawned with no duration, loop or attach (pickup sparkles, portals)', () => {
    const { effects, run } = setup()
    const lingering: string[] = []
    for (const id of BUILTIN_EFFECT_IDS) {
      const spawned = effects.spawn(id, new Vector3(0, 1, 0), { size: 0.6, light: false })
      const doc = builtinEffect(id)!
      // One cycle plus the longest particle life (and a frame of slack).
      const lives = doc.emitters.map((e) => (typeof e.lifetime === 'number' ? e.lifetime : Math.max(...e.lifetime)))
      run(doc.duration + Math.max(...lives) + 0.2)
      if (!spawned.destroyed) lingering.push(id)
    }
    expect(lingering).toEqual([])
    expect(effects.count).toBe(0)
  })

  it('a looping effect spawned as a one-shot starts at its beginning (no prewarm), so it shows its whole cycle', () => {
    const { effects, context } = setup()
    const spawned = effects.spawn('magic-sparkle', [0, 0, 0])
    expect(spawned.particles).toBe(0)
    expect(spawned.playing).toBe(true)
    expect(context.host.size).toBe(1)
  })

  it('keeps going with loop: true, a duration or attach, as before', () => {
    const { root, effects, run } = setup()
    const looping = effects.spawn('magic-sparkle', [0, 0, 0], { loop: true })
    const timed = effects.spawn('campfire', [2, 0, 0], { duration: 2 })
    const holder = new Group()
    root.add(holder)
    const attached = effects.spawn('torch', { attach: { object3D: holder } })
    run(1.5)
    expect(looping.destroyed).toBe(false)
    expect(looping.playing).toBe(true)
    expect(timed.playing).toBe(true)
    expect(attached.playing).toBe(true)
    run(10)
    // The timed one stopped at 2 s and its particles have died.
    expect(timed.destroyed).toBe(true)
    expect(looping.destroyed).toBe(false)
    expect(attached.destroyed).toBe(false)
    looping.destroy()
    attached.destroy()
    run(0.1)
    expect(effects.count).toBe(0)
  })
})
