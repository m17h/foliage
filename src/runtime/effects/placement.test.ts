import { expect, it } from 'vitest'
import { createTestGame } from '../testing'
import { EffectAssets } from './assets'
import { EffectsHost } from './host'
import { PARTICLE, PARTICLE_STRIDE } from './sim'

it('starts world-space particles at their parent after spawn overrides, even before the first frame', async () => {
  const game = await createTestGame({ entities: [] })
  try {
    const host = new EffectsHost(game.world.root)
    game.world.services.effects = {
      assets: new EffectAssets({ url: (p) => p, read: async () => null }),
      host, pixelsPerUnit: () => 0, warn: () => {},
    }
    game.world.spawn({
      name: 'Brazier',
      children: [{
        name: 'Fire', transform: { position: [1, 1.3, 0] },
        components: { effect: { effect: 'builtin:torch', seed: 42 } },
      }],
    }, { position: [30, 0, 0] })
    const positions: number[] = []
    for (const view of host.views()) {
      for (const sim of view.sim.emitters) {
        if (sim.local) continue
        for (let i = 0; i < sim.count; i++) positions.push(sim.data[i * PARTICLE_STRIDE + PARTICLE.X]!)
      }
    }
    expect(positions.length).toBeGreaterThan(0)
    expect(Math.min(...positions)).toBeGreaterThan(28)
    expect(Math.max(...positions)).toBeLessThan(34)
  } finally {
    game.dispose()
  }
})
