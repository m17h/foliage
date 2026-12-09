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
      // A beam never outlives its effect (it fades as the effect stops); a trail lasts its length.
      const lives = doc.emitters.map((e) => (e.ribbon ? e.ribbon.length : e.beam ? 0.15 : typeof e.lifetime === 'number' ? e.lifetime : Math.max(...e.lifetime)))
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

describe('beams from game code', () => {
  it('spawn(id, { from, to }) follows `from` and aims at `to`; target changes where they go', () => {
    const { root, effects, run, context } = setup()
    const wizard = new Group()
    wizard.position.set(1, 0, 0)
    const enemy = new Group()
    enemy.position.set(6, 2, 0)
    root.add(wizard, enemy)
    const zap = effects.spawn('lightning', { from: { object3D: wizard }, to: { object3D: enemy }, loop: true })
    run(0.1)
    const view = [...context.host.views()][0]!
    expect(view.target).toBe(enemy)
    const end = [0, 0, 0]
    view.sim.beamEnd(0, end)
    expect(end).toEqual([6, 2, 0])
    // The beam's start follows the wizard (it is attached).
    wizard.position.set(2, 0, 0)
    enemy.position.set(8, 1, 0)
    run(0.1)
    view.sim.beamEnd(0, end)
    expect(end).toEqual([8, 1, 0])
    expect(view.object.getWorldPosition(new Vector3()).x).toBeCloseTo(2)
    // A point, then back to the beam's own point.
    zap.target = [0, 5, 0]
    run(0.05)
    view.sim.beamEnd(0, end)
    expect(end).toEqual([0, 5, 0])
    zap.target = null
    run(0.05)
    view.sim.beamEnd(0, end)
    expect(end[0]).toBeCloseTo(2 + 3)
    expect(() => (zap.target = [1, 2] as unknown as [number, number, number])).toThrow(/point/)
    zap.destroy()
  })
})

describe('unknown effect names', () => {
  it('game.effects.spawn and entity.breakApart report a name that is no built-in once, with the closest names', () => {
    const { effects, context, run } = setup()
    const warnings: string[] = []
    context.warn = (message) => void warnings.push(message)
    effects.spawn('explosoin', [0, 0, 0])
    effects.spawn('explosoin', [0, 0, 0])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/game\.effects\.spawn\("explosoin"\): there is no built-in effect "explosoin"/)
    expect(warnings[0]).toMatch(/Did you mean "explosion"/)

    let done = false
    effects.breakApart('portal-suck', new Group(), {}, () => {}, () => void (done = true))
    expect(warnings).toHaveLength(2)
    expect(warnings[1]).toMatch(/entity\.breakApart\("portal-suck"\)/)
    expect(warnings[1]).toContain('"pixel-vortex"')
    expect(warnings[1]).toContain('"pixel-burst"')
    // The object still goes (nothing breaks).
    run(0.1)
    expect(done).toBe(true)
    // Real names and project files say nothing here (a missing file is reported when it loads).
    effects.spawn('explosion', [0, 0, 0])
    effects.breakApart('pixel-vortex', new Group(), {}, () => {}, () => {})
    effects.spawn('effects/mine.effect.json', [0, 0, 0])
    expect(warnings).toHaveLength(2)
  })
})
