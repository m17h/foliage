/** The stage's time: scrubbing shows the same moment as playing to it; "Move it" paths; contact sheet moments. */
import { describe, expect, it } from 'vitest'
import { validateEffect, type EffectDoc } from '@shared/effects/format'
import { builtinEffect } from '@shared/effects/library'
import { EffectSim } from '@runtime/effects/sim'
import { burstTimes, defaultTimes, motionAt, sheetTimes, STAGE_STEP, Timeline } from './stage-time'

const doc = (raw: unknown): EffectDoc => {
  const r = validateEffect(raw)
  if (!r.ok) throw new Error(r.error)
  return r.doc
}

function timeline(effect: EffectDoc, moving = false) {
  return new Timeline(
    () => new EffectSim(effect, { seed: 7 }),
    (sim, dt, time) => {
      const [x, y, z] = motionAt(moving ? { path: 'line', speed: 3, span: 4 } : null, time, true)
      sim.step(dt, { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1], windX: 0, windZ: 0, ground: () => 0 })
    },
  )
}

const snapshot = (sim: EffectSim) => sim.emitters.map((e) => Array.from(e.data.subarray(0, e.count * 14)))

describe('the effect stage', () => {
  it('a moment scrubbed to is the moment played to (fixed steps, fixed seed), also going back', () => {
    for (const id of ['campfire', 'explosion', 'firework', 'sparks']) {
      const effect = builtinEffect(id)!
      const played = timeline(effect, true)
      // Played in uneven frames at half speed.
      while (played.time < 1.2 - 1e-9) played.advance(0.013 + (played.time % 0.02), 0.5)
      const scrubbed = timeline(effect, true)
      scrubbed.seek(2)
      scrubbed.seek(played.time)
      expect(scrubbed.time).toBeCloseTo(played.time, 9)
      expect(snapshot(scrubbed.sim), id).toEqual(snapshot(played.sim))
      expect(played.sim.alive, id).toBeGreaterThan(0)
    }
  })

  it('plays at most a few steps at once (a long pause does not freeze the editor)', () => {
    const t = timeline(builtinEffect('campfire')!)
    expect(t.advance(5, 1, 12)).toBe(12)
    expect(t.time).toBeCloseTo(12 * STAGE_STEP, 9)
    expect(t.advance(STAGE_STEP * 2.5, 1)).toBe(2)
  })

  it('moves along a line back and forth, or round a circle', () => {
    const line = { path: 'line' as const, speed: 2, span: 4 }
    expect(motionAt(line, 0, true)).toEqual([-2, 0, 0])
    expect(motionAt(line, 1, true)[0]).toBeCloseTo(0)
    expect(motionAt(line, 2, true)[0]).toBeCloseTo(2)
    expect(motionAt(line, 3, true)[0]).toBeCloseTo(0)
    const circle = { path: 'circle' as const, speed: Math.PI, span: 2 }
    // Half way round after half its length.
    expect(motionAt(circle, 1, true).map((v) => Math.round(v * 1000) / 1000)).toEqual([0, 0, -1])
    // Standing up in 2D, starting on the ground.
    expect(motionAt(circle, 0, false)).toEqual([0, 0, 0])
    expect(motionAt(circle, 1, false)[1]).toBeCloseTo(2)
    expect(motionAt(null, 3, true)).toEqual([0, 0, 0])
  })

  it('a contact sheet shows more moments just after bursts', () => {
    const burst = doc({ format: 'foliage.effect', loop: false, duration: 2, emitters: [{ name: 'a', rate: 0, bursts: [{ time: 0.5, count: 20 }], lifetime: 1 }] })
    expect(burstTimes(burst)).toEqual([0.5])
    const times = sheetTimes(burst)
    for (const t of [0.53, 0.62, 0.8]) expect(times).toContain(t)
    expect(times.length).toBeLessThanOrEqual(10)
    expect(times).toEqual([...times].sort((a, b) => a - b))
    // Without bursts: the moments across the effect.
    const stream = builtinEffect('campfire')!
    expect(sheetTimes(stream)).toEqual(defaultTimes(stream))
  })
})
