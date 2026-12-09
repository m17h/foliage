/**
 * Impact feel, the pure part (impact.ts): the format stays optional (old
 * effects have none), strengths follow the player's setting, hit-stops are
 * capped and never stack into a stall, and hand changes write only what does
 * something.
 */
import { describe, expect, it } from 'vitest'
import { BUILTIN_EFFECTS, builtinEffect, builtinEffectSource } from './library'
import { ImpactSchema, MAX_HIT_STOP_MS, validateEffect } from './format'
import { HIT_STOP_BUDGET_MS, HIT_STOP_REST_MS, HitStopClock, impactAmounts, MAX_FLASH, nextImpact, SHAKE_METERS, shakingLevel, shakingScale } from './impact'

describe('impact in effect files', () => {
  it('is optional: old files and ambient built-ins have none and parse as before; only big one-shot moments carry one', () => {
    for (const e of BUILTIN_EFFECTS) {
      const doc = builtinEffect(e.id)!
      if (doc.loop) expect(doc.impact, e.id).toBeUndefined()
    }
    for (const id of ['campfire', 'explosion', 'hit-spark', 'dust-puff', 'coin-pickup', 'jump-dust', 'land-dust', 'menu-sparkle']) expect(builtinEffect(id)!.impact, id).toBeUndefined()
    // Gentle defaults: a small shake and a short freeze at most.
    for (const id of ['hit', 'hurt', 'defeat-puff']) {
      const impact = builtinEffect(id)!.impact!
      expect(impact.shake, id).toBeLessThanOrEqual(0.25)
      expect(impact.hitStop, id).toBeGreaterThanOrEqual(40)
      expect(impact.hitStop, id).toBeLessThanOrEqual(100)
    }
    const raw = builtinEffectSource('explosion')!
    const checked = validateEffect(raw)
    expect(checked.ok && checked.doc.impact).toBe(undefined)
  })

  it('takes shake, flash, hit-stop and when, with limits', () => {
    const raw = { ...builtinEffectSource('hit-spark')!, impact: { shake: 0.3, flash: { color: '#ffeecc', strength: 0.5 }, hitStop: 60, when: 'bursts' } }
    const checked = validateEffect(raw)
    expect(checked.ok).toBe(true)
    if (checked.ok) expect(checked.doc.impact).toMatchObject({ shake: 0.3, shakeTime: 0.25, flash: { color: '#ffeecc', strength: 0.5 }, hitStop: 60, when: 'bursts' })
    expect(validateEffect({ ...raw, impact: { hitStop: MAX_HIT_STOP_MS + 1 } }).ok).toBe(false)
    expect(validateEffect({ ...raw, impact: { shake: 2 } }).ok).toBe(false)
    expect(validateEffect({ ...raw, impact: { wobble: 1 } }).ok).toBe(false)
  })
})

describe('amounts and the player setting', () => {
  const impact = ImpactSchema.parse({ shake: 0.5, flash: { strength: 1 }, hitStop: 80 })

  it('full shows all of it, less a third, off none; hit-stop is not shaking and stays', () => {
    expect(shakingScale('full')).toBe(1)
    expect(shakingScale('less')).toBeCloseTo(0.3)
    expect(shakingScale('off')).toBe(0)
    expect(shakingScale(undefined)).toBe(1)
    expect(shakingLevel('nonsense')).toBe('full')
    const full = impactAmounts(impact, 1)
    expect(full.shake).toBeCloseTo(0.5 * SHAKE_METERS)
    expect(full.flash).toBeCloseTo(MAX_FLASH)
    expect(full.hitStop).toBe(80)
    const off = impactAmounts(impact, 0)
    expect(off.shake).toBe(0)
    expect(off.flash).toBe(0)
    expect(off.hitStop).toBe(80)
  })
})

describe('hit-stop clock', () => {
  it('freezes for the time asked, then lets go', () => {
    const clock = new HitStopClock()
    expect(clock.request(60, 1000)).toBe(60)
    expect(clock.frozen(1030)).toBe(true)
    expect(clock.frozen(1061)).toBe(false)
    // The game runs a moment before the next freeze can start.
    expect(clock.request(60, 1070)).toBe(0)
    expect(clock.request(60, 1060 + HIT_STOP_REST_MS)).toBe(60)
  })

  it('overlapping freezes extend, never past one continuous maximum', () => {
    const clock = new HitStopClock()
    clock.request(200, 0)
    // A second hit at 150 ms asks for 200 more: the freeze may last MAX_HIT_STOP_MS from its start at most.
    const added = clock.request(200, 150)
    expect(added).toBe(MAX_HIT_STOP_MS - 200)
    expect(clock.frozen(MAX_HIT_STOP_MS - 1)).toBe(true)
    expect(clock.frozen(MAX_HIT_STOP_MS + 1)).toBe(false)
  })

  it('a burst every frame cannot stall the game: frozen time comes out of a budget that refills', () => {
    const clock = new HitStopClock()
    let frozen = 0
    // Ten seconds of a hit-stop asked for every 16 ms.
    for (let t = 0; t < 10_000; t += 16) {
      clock.request(100, t)
      if (clock.frozen(t)) frozen += 16
    }
    expect(frozen / 10_000).toBeLessThan(0.45)
    // Fresh again after a quiet second.
    const later = new HitStopClock()
    for (let t = 0; t < 2000; t += 16) later.request(100, t)
    expect(later.request(100, 5000)).toBe(100)
    expect(HIT_STOP_BUDGET_MS).toBeGreaterThan(MAX_HIT_STOP_MS)
  })
})

describe('hand changes', () => {
  it('writes only what does something, and nothing when it no longer does anything', () => {
    expect(nextImpact(undefined, { shake: 0.4 })).toEqual({ shake: 0.4 })
    expect(nextImpact({ shake: 0.4 }, { flash: { strength: 0.3 } })).toEqual({ shake: 0.4, flash: { color: '#ffffff', strength: 0.3 } })
    expect(nextImpact({ shake: 0.4, flash: { strength: 0.3 } }, { flash: { color: '#ff0000' } })).toEqual({ shake: 0.4, flash: { color: '#ff0000', strength: 0.3 } })
    expect(nextImpact({ shake: 0.4 }, { shake: 0 })).toBeUndefined()
    expect(nextImpact({ hitStop: 60, when: 'bursts' }, { hitStop: 80 })).toEqual({ hitStop: 80, when: 'bursts' })
    // A value out of range changes nothing.
    expect(nextImpact({ shake: 0.4 }, { hitStop: 9999 })).toEqual({ shake: 0.4 })
  })
})
