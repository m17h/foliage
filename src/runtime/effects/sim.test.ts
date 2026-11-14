import { describe, expect, it } from 'vitest'
import { validateEffect, type EffectDoc } from '@shared/effects/format'
import { BUILTIN_EFFECT_IDS, builtinEffect } from '@shared/effects/library'
import { EffectSim, PARTICLE, PARTICLE_STRIDE, type SimFrame } from './sim'

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const frame = (over: Partial<SimFrame> = {}): SimFrame => ({ matrix: IDENTITY, windX: 0, windZ: 0, ground: () => 0, ...over })

function effect(input: unknown): EffectDoc {
  const r = validateEffect(input)
  if (!r.ok) throw new Error(r.error)
  return r.doc
}

function run(sim: EffectSim, seconds: number, f = frame(), dt = 1 / 60) {
  for (let t = 0; t < seconds - 1e-9; t += dt) sim.step(dt, f)
}

describe('effect simulation', () => {
  it('emits at its rate and caps at max', () => {
    const sim = new EffectSim(effect({ emitters: [{ rate: 100, lifetime: 10, max: 50 }] }))
    run(sim, 0.25)
    expect(sim.alive).toBeGreaterThanOrEqual(24)
    expect(sim.alive).toBeLessThanOrEqual(26)
    run(sim, 1)
    expect(sim.alive).toBe(50)
  })

  it('is deterministic for a seed', () => {
    const doc = builtinEffect('campfire')!
    const a = new EffectSim(doc, { seed: 7 })
    const b = new EffectSim(doc, { seed: 7 })
    const c = new EffectSim(doc, { seed: 8 })
    run(a, 1.5)
    run(b, 1.5)
    run(c, 1.5)
    expect(Array.from(a.emitters[0]!.data.slice(0, a.emitters[0]!.count * PARTICLE_STRIDE))).toEqual(Array.from(b.emitters[0]!.data.slice(0, b.emitters[0]!.count * PARTICLE_STRIDE)))
    expect(Array.from(a.emitters[0]!.data.slice(0, 20))).not.toEqual(Array.from(c.emitters[0]!.data.slice(0, 20)))
  })

  it('fires bursts once per cycle and one-shots finish', () => {
    const sim = new EffectSim(effect({ duration: 1, loop: false, emitters: [{ rate: 0, bursts: [{ time: 0, count: 12 }], lifetime: 0.5 }] }))
    run(sim, 0.1)
    expect(sim.alive).toBe(12)
    run(sim, 1)
    expect(sim.alive).toBe(0)
    expect(sim.finished).toBe(true)
    const looping = new EffectSim(effect({ duration: 0.5, emitters: [{ rate: 0, bursts: [{ time: 0, count: 5 }], lifetime: 10, max: 100 }] }))
    run(looping, 1.6)
    expect(looping.alive).toBe(20)
  })

  it('gravity pulls down and the ground stops particles', () => {
    const sim = new EffectSim(effect({ emitters: [{ rate: 0, bursts: [{ count: 1 }], speed: 0, lifetime: 5, shape: { type: 'point', offset: [0, 2, 0] }, forces: { gravity: 9.8 }, collide: { bounce: 0, friction: 0 } }] }))
    run(sim, 0.2)
    const d = sim.emitters[0]!.data
    expect(d[PARTICLE.Y]!).toBeLessThan(2)
    expect(d[PARTICLE.VY]!).toBeLessThan(0)
    run(sim, 2)
    expect(d[PARTICLE.Y]!).toBeCloseTo(0, 3)
  })

  it('particles that die on the ground fire their collide sub-emitter', () => {
    const doc = effect({
      emitters: [
        { name: 'drop', rate: 0, bursts: [{ count: 3 }], speed: 0, lifetime: 5, shape: { type: 'point', offset: [0, 1, 0] }, forces: { gravity: 9.8 }, collide: { die: true }, subEmitters: [{ on: 'collide', emitter: 'splash', count: 4 }] },
        { name: 'splash', rate: 0, lifetime: 1, speed: 1, spread: 60, max: 100 },
      ],
    })
    const sim = new EffectSim(doc)
    run(sim, 1)
    expect(sim.emitters[0]!.count).toBe(0)
    expect(sim.emitters[1]!.count).toBe(12)
    // Splashes start where the drops hit.
    expect(Math.abs(sim.emitters[1]!.data[PARTICLE.Y]!)).toBeLessThan(1)
  })

  it('the firework chains rocket -> burst -> glitter', () => {
    const sim = new EffectSim(builtinEffect('firework')!, { seed: 3 })
    run(sim, 1.4, frame({ ground: null }))
    expect(sim.emitters[0]!.count).toBe(0)
    expect(sim.emitters[1]!.count).toBeGreaterThan(100)
    run(sim, 1.8, frame({ ground: null }))
    expect(sim.emitters[2]!.count).toBeGreaterThan(5)
  })

  it('wind carries particles', () => {
    const sim = new EffectSim(effect({ emitters: [{ rate: 0, bursts: [{ count: 1 }], speed: 0, lifetime: 5, forces: { wind: 1 } }] }))
    run(sim, 2, frame({ windX: 3 }))
    expect(sim.emitters[0]!.data[PARTICLE.X]!).toBeGreaterThan(2)
  })

  it('follows the object in world space and moves with it in local space', () => {
    const moved = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1]
    const world = new EffectSim(effect({ emitters: [{ rate: 0, bursts: [{ count: 1 }], speed: 0, lifetime: 5 }] }))
    world.step(1 / 60, frame({ matrix: moved }))
    expect(world.emitters[0]!.data[PARTICLE.X]!).toBeCloseTo(10)
    const local = new EffectSim(effect({ emitters: [{ rate: 0, bursts: [{ count: 1 }], speed: 0, lifetime: 5, space: 'local' }] }))
    local.step(1 / 60, frame({ matrix: moved }))
    expect(local.emitters[0]!.data[PARTICLE.X]!).toBeCloseTo(0)
  })

  it('amount and size scale the effect', () => {
    const doc = effect({ emitters: [{ rate: 100, lifetime: 10, max: 1000, size: 1, speed: 1 }] })
    const double = new EffectSim(doc, { amount: 2, size: 3 })
    run(double, 0.5)
    expect(double.alive).toBeGreaterThanOrEqual(99)
    expect(double.emitters[0]!.data[PARTICLE.SIZE]!).toBeCloseTo(3)
  })

  it('stop lets particles finish', () => {
    const sim = new EffectSim(effect({ emitters: [{ rate: 50, lifetime: 0.5 }] }))
    run(sim, 0.5)
    sim.stop()
    run(sim, 0.6)
    expect(sim.alive).toBe(0)
    expect(sim.finished).toBe(true)
  })

  it('runs every built-in without blowing up', () => {
    for (const id of BUILTIN_EFFECT_IDS) {
      const sim = new EffectSim(builtinEffect(id)!, { seed: 2 })
      run(sim, 3, frame(), 1 / 30)
      for (const e of sim.emitters) {
        for (let i = 0; i < e.count * PARTICLE_STRIDE; i++) expect(Number.isFinite(e.data[i]!), `${id}.${e.name}`).toBe(true)
      }
    }
  })

  it('costs little per particle (benchmark)', () => {
    const doc = effect({ emitters: [{ rate: 20_000, max: 20_000, lifetime: 4, speed: [1, 3], spread: 60, forces: { gravity: 2, drag: 0.5, wind: 0.5, turbulence: 1 }, collide: { bounce: 0.3 } }] })
    const sim = new EffectSim(doc)
    run(sim, 1.2)
    expect(sim.alive).toBe(20_000)
    const f = frame({ windX: 1 })
    const start = performance.now()
    const frames = 60
    for (let i = 0; i < frames; i++) sim.step(1 / 60, f)
    const ms = (performance.now() - start) / frames
    // Reported for the record; generous bound so slow CI machines pass.
    console.log(`[effects] 20,000 particles: ${ms.toFixed(2)} ms per step (${((ms * 1e6) / 20_000).toFixed(0)} ns per particle)`)
    expect(ms).toBeLessThan(30)
  })
})
