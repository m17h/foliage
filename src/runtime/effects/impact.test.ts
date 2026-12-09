/**
 * Impact feel while the game runs (impact.ts): an effect with an `impact`
 * shakes, flashes and freezes when it starts or bursts, through the host's
 * report from the simulation; hit-stop holds the clock on its own channel
 * and never touches `time.scale`; off-screen effects do
 * nothing; the player's setting turns shake and flash down; prewarming and
 * effects without an impact never trigger anything.
 */
import { describe, expect, it } from 'vitest'
import { Group, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three'
import { EffectDocSchema, ImpactSchema, type EffectDocInput } from '@shared/effects/format'
import { SHAKE_METERS, shakingScale } from '@shared/effects/impact'
import { EffectAssets } from './assets'
import { EffectsHost } from './host'
import { EffectsManager, type EffectContext } from './runtime'
import { EffectSim, IMPACT_BURST, IMPACT_START } from './sim'
import { ImpactDriver, type ImpactGame } from './impact'
import { GameClock, HIT_STOP_RATE } from '../clock'

const STILL = { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], windX: 0, windZ: 0, ground: null }

const hitDoc = (impact: unknown, extra: Partial<EffectDocInput> = {}): EffectDocInput => ({
  format: 'foliage.effect',
  version: 1,
  name: 'Hit',
  loop: false,
  duration: 0.6,
  emitters: [{ name: 'burst', rate: 0, bursts: [{ time: 0, count: 10 }, { time: 0.3, count: 10 }], lifetime: 0.2 }],
  impact: impact as EffectDocInput['impact'],
  ...extra,
})

function fakeGame(settings: Record<string, unknown> = {}) {
  const emitted: { name: string; payload: unknown }[] = []
  let listeners = 0
  const game: ImpactGame & { time: { scale: number; hitStop: boolean }; listen(n: number): void; emitted: typeof emitted } = {
    time: { scale: 1, hitStop: false },
    events: {
      emit: (name, payload) => void emitted.push({ name, payload }),
      listenerCount: () => listeners,
    },
    settings: { get: <T,>(key: string, fallback?: T) => (key in settings ? (settings[key] as T) : (fallback as T)) },
    listen: (n) => void (listeners = n),
    emitted,
  }
  return game
}

describe('the simulation reports starts and bursts', () => {
  it('start once per play, a burst for each burst that fires', () => {
    const sim = new EffectSim(EffectDocSchema.parse(hitDoc(undefined)), { seed: 1 })
    sim.step(1 / 30, STILL)
    expect(sim.impacts & IMPACT_START).toBeTruthy()
    expect(sim.impacts & IMPACT_BURST).toBeTruthy()
    sim.impacts = 0
    sim.step(0.1, STILL)
    expect(sim.impacts).toBe(0)
    sim.step(0.25, STILL)
    expect(sim.impacts).toBe(IMPACT_BURST)
    sim.impacts = 0
    sim.restart()
    sim.step(1 / 30, STILL)
    expect(sim.impacts & IMPACT_START).toBeTruthy()
  })

  it('a stopped effect (plays when code says) reports nothing until it plays', () => {
    const sim = new EffectSim(EffectDocSchema.parse(hitDoc(undefined, { emitters: [{ name: 'a', rate: 10 }] })), { seed: 1 })
    sim.stop()
    sim.step(0.5, STILL)
    expect(sim.impacts).toBe(0)
  })
})

describe('the host hands impacts to the game', () => {
  function setup(doc: EffectDocInput) {
    const root = new Group()
    const text = JSON.stringify(doc)
    const context: EffectContext = { assets: new EffectAssets({ url: (p) => p, read: async () => text }), host: new EffectsHost(root), pixelsPerUnit: () => 0, warn: () => {} }
    const effects = new EffectsManager(context, () => root)
    const seen: number[] = []
    context.host.onImpact = (_view, impacts) => void seen.push(impacts)
    const run = (seconds: number) => {
      for (let t = 0; t < seconds; t += 1 / 30) {
        root.updateMatrixWorld(true)
        context.host.step(1 / 30)
        effects.update(1 / 30)
      }
    }
    return { context, effects, seen, run }
  }

  it('reports an effect with an impact as it starts and bursts', async () => {
    const { context, effects, seen, run } = setup(hitDoc({ shake: 0.4 }))
    await context.assets.load('effects/hit.effect.json')
    effects.spawn('effects/hit.effect.json', [0, 0, 0])
    run(0.5)
    expect(seen[0]! & IMPACT_START).toBeTruthy()
    expect(seen.filter((s) => s & IMPACT_BURST).length).toBe(2)
  })

  it('says nothing for effects without an impact (every old effect)', async () => {
    const { context, effects, seen, run } = setup(hitDoc(undefined))
    await context.assets.load('effects/hit.effect.json')
    effects.spawn('effects/hit.effect.json', [0, 0, 0])
    run(0.5)
    expect(seen).toEqual([])
  })

  it('prewarming a looping effect is not playing it: no impact as the scene starts', async () => {
    const { context, effects, seen, run } = setup(hitDoc({ shake: 0.4, when: 'bursts' }, { loop: true, prewarm: true }))
    await context.assets.load('effects/hit.effect.json')
    effects.spawn('effects/hit.effect.json', [0, 0, 0], { loop: true })
    const views = [...context.host.views()]
    expect(views).toHaveLength(1)
    context.host.warm(views[0]!, 2)
    expect(views[0]!.sim.impacts).toBe(0)
    seen.length = 0
    run(0.05)
    // The next real step plays on; a burst may come, a start never does.
    expect(seen.every((s) => (s & IMPACT_START) === 0)).toBe(true)
  })
})

describe('impact driver', () => {
  const where = new Group()

  it('shakes through camera-shake when something listens, with the strength after the player setting (marked scaled)', () => {
    const game = fakeGame({ shaking: 'less' })
    game.listen(1)
    const driver = new ImpactDriver(game)
    driver.play(ImpactSchema.parse({ shake: 0.5, shakeTime: 0.3 }), IMPACT_START, where, 0)
    expect(game.emitted).toEqual([{ name: 'camera-shake', payload: { strength: 0.5 * SHAKE_METERS * shakingScale('less'), seconds: 0.3, scaled: true } }])
    // Shaking off: nothing to send.
    const off = fakeGame({ shaking: 'off' })
    off.listen(1)
    new ImpactDriver(off).play(ImpactSchema.parse({ shake: 0.5 }), IMPACT_START, where, 0)
    expect(off.emitted).toEqual([])
  })

  it('shakes the view itself when nothing listens (3D), only while drawing, and fades', () => {
    const game = fakeGame()
    const driver = new ImpactDriver(game)
    const camera = new PerspectiveCamera()
    camera.position.set(0, 2, 5)
    driver.play(ImpactSchema.parse({ shake: 1, shakeTime: 0.5 }), IMPACT_START, where, 0)
    expect(game.emitted).toEqual([])
    driver.frame(0.05, 50)
    driver.beforeDraw(camera)
    const moved = camera.position.distanceTo(new Vector3(0, 2, 5))
    expect(moved).toBeGreaterThan(0)
    expect(moved).toBeLessThanOrEqual(SHAKE_METERS * Math.SQRT2 + 1e-6)
    driver.afterDraw()
    expect(camera.position.distanceTo(new Vector3(0, 2, 5))).toBeLessThan(1e-9)
    // After its time, nothing moves.
    driver.frame(0.1, 150)
    driver.frame(0.1, 250)
    driver.frame(0.1, 350)
    driver.frame(0.1, 450)
    driver.frame(0.1, 550)
    driver.beforeDraw(camera)
    expect(camera.position.distanceTo(new Vector3(0, 2, 5))).toBe(0)
    driver.afterDraw()
  })

  it('the player setting off: no shake at all, no flash; the freeze stays', () => {
    const game = fakeGame({ shaking: 'off' })
    const driver = new ImpactDriver(game)
    const camera = new OrthographicCamera()
    driver.play(ImpactSchema.parse({ shake: 1, flash: { strength: 1 }, hitStop: 50 }), IMPACT_START, where, 0)
    driver.frame(0.016, 16)
    driver.beforeDraw(camera)
    expect(camera.position.length()).toBe(0)
    driver.afterDraw()
    expect(game.time.hitStop).toBe(true)
  })

  it('hit-stop holds game time on its own channel and never touches time.scale (slow motion stays slow)', () => {
    const game = fakeGame()
    game.time.scale = 0.5
    const driver = new ImpactDriver(game)
    driver.play(ImpactSchema.parse({ hitStop: 80 }), IMPACT_START, where, 1000)
    expect(game.time.hitStop).toBe(true)
    expect(game.time.scale).toBe(0.5)
    expect(driver.frozen).toBe(true)
    driver.frame(0.05, 1050)
    expect(game.time.hitStop).toBe(true)
    driver.frame(0.05, 1100)
    expect(game.time.hitStop).toBe(false)
    expect(game.time.scale).toBe(0.5)
    expect(driver.frozen).toBe(false)
  })

  it('game code that saves and restores time.scale around a freeze never leaves the game frozen', () => {
    const game = fakeGame()
    const driver = new ImpactDriver(game)
    driver.play(ImpactSchema.parse({ hitStop: 80 }), IMPACT_START, where, 0)
    // Slow motion starting during the freeze: it saves what it reads and puts it back later.
    const saved = game.time.scale
    game.time.scale = 0.2
    driver.frame(0.1, 100)
    game.time.scale = saved
    expect(game.time.scale).toBe(1)
    expect(game.time.hitStop).toBe(false)
    // A menu freezing the game (scale 0) keeps it.
    driver.play(ImpactSchema.parse({ hitStop: 80 }), IMPACT_START, where, 2000)
    game.time.scale = 0
    driver.frame(0.1, 2100)
    expect(game.time.scale).toBe(0)
  })

  it('the game clock crawls during a hit-stop and runs at its own scale after', () => {
    const clock = new GameClock()
    clock.scale = 0.5
    clock.advance(0)
    clock.hitStop = true
    expect(clock.advance(100).delta).toBeCloseTo(0.1 * 0.5 * HIT_STOP_RATE, 9)
    expect(clock.scale).toBe(0.5)
    clock.hitStop = false
    expect(clock.advance(200).delta).toBeCloseTo(0.05, 9)
  })

  it('plays on start or on bursts as the effect says', () => {
    const game = fakeGame()
    game.listen(1)
    const driver = new ImpactDriver(game)
    const onBursts = ImpactSchema.parse({ shake: 0.2, when: 'bursts' })
    driver.play(onBursts, IMPACT_START, where, 0)
    expect(game.emitted).toHaveLength(0)
    driver.play(onBursts, IMPACT_BURST, where, 0)
    expect(game.emitted).toHaveLength(1)
    driver.play(ImpactSchema.parse({ shake: 0.2 }), IMPACT_BURST, where, 0)
    expect(game.emitted).toHaveLength(1)
  })

  it('effects off screen play nothing', () => {
    const game = fakeGame()
    game.listen(1)
    const driver = new ImpactDriver(game)
    const camera = new PerspectiveCamera(50, 1, 0.1, 100)
    camera.position.set(0, 0, 10)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    driver.camera = () => camera
    const far = new Group()
    far.position.set(80, 0, 0)
    far.updateMatrixWorld()
    driver.play(ImpactSchema.parse({ shake: 0.5, hitStop: 60 }), IMPACT_START, far, 0)
    expect(game.emitted).toHaveLength(0)
    expect(game.time.hitStop).toBe(false)
    const near = new Group()
    near.updateMatrixWorld()
    driver.play(ImpactSchema.parse({ shake: 0.5 }), IMPACT_START, near, 0)
    expect(game.emitted).toHaveLength(1)
  })

  it('a burst every frame never stalls the game: most frames run', () => {
    const game = fakeGame()
    const driver = new ImpactDriver(game)
    const hit = ImpactSchema.parse({ hitStop: 120, when: 'bursts' })
    let running = 0
    for (let now = 0; now < 5000; now += 16) {
      // A frame: the game runs with the scale it has, then the effect bursts again.
      driver.frame(0.016, now)
      if (!game.time.hitStop) running++
      driver.play(hit, IMPACT_BURST, where, now)
    }
    expect(running / (5000 / 16)).toBeGreaterThan(0.55)
  })

  it('a new scene ends any freeze at once', () => {
    const game = fakeGame()
    const driver = new ImpactDriver(game)
    driver.play(ImpactSchema.parse({ hitStop: 200 }), IMPACT_START, where, 0)
    driver.reset()
    expect(game.time.hitStop).toBe(false)
    expect(driver.frozen).toBe(false)
  })
})
