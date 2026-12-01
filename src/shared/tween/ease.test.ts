import { describe, expect, it } from 'vitest'
import { ease, EASE_NAMES, easeFunction, easeNameOf } from './ease'
import { ease as fadeCurve } from '../../runtime/render/models/anim/stack'
import { amountAt, playheadAt, progressAt, totalTime, valueAt } from './timing'

const samples = (fn: (t: number) => number, n = 200) => Array.from({ length: n + 1 }, (_, i) => fn(i / n))

describe('easing curves', () => {
  it('start at exactly 0 and end at exactly 1', () => {
    for (const name of EASE_NAMES) {
      const fn = easeFunction(name)!
      expect(fn(0), name).toBe(0)
      expect(fn(1), name).toBe(1)
      // Clamped outside 0..1.
      expect(fn(-1), name).toBe(0)
      expect(fn(2), name).toBe(1)
    }
  })

  it('rise steadily and stay within 0..1, except back and elastic, which overshoot', () => {
    for (const name of EASE_NAMES) {
      const values = samples(easeFunction(name)!)
      const overshoots = /^(back|elastic)/.test(name)
      const min = Math.min(...values)
      const max = Math.max(...values)
      if (overshoots) expect(min < -0.01 || max > 1.01, name).toBe(true)
      else {
        expect(min, name).toBeGreaterThanOrEqual(-1e-9)
        expect(max, name).toBeLessThanOrEqual(1 + 1e-9)
      }
      if (!overshoots && !name.startsWith('bounce')) {
        for (let i = 1; i < values.length; i++) expect(values[i]!, `${name} at ${i}`).toBeGreaterThanOrEqual(values[i - 1]! - 1e-12)
      }
    }
  })

  it('have the right shapes: in starts slow, out ends slow, inOut is symmetric', () => {
    expect(ease('quadIn', 0.5)).toBeCloseTo(0.25)
    expect(ease('quadOut', 0.5)).toBeCloseTo(0.75)
    for (const family of ['sine', 'quad', 'cubic', 'quart', 'quint', 'expo', 'circ']) {
      expect(ease(`${family}In`, 0.3), family).toBeLessThan(0.3)
      expect(ease(`${family}Out`, 0.3), family).toBeGreaterThan(0.3)
      expect(ease(`${family}InOut`, 0.5), family).toBeCloseTo(0.5)
      expect(ease(`${family}InOut`, 0.2) + ease(`${family}InOut`, 0.8), family).toBeCloseTo(1)
    }
    // Back dips before going (in) and goes past before settling (out).
    expect(Math.min(...samples(easeFunction('backIn')!))).toBeLessThan(-0.05)
    expect(Math.max(...samples(easeFunction('backOut')!))).toBeGreaterThan(1.05)
    // Elastic wobbles past the end; bounce touches the floor (1) several times.
    expect(Math.max(...samples(easeFunction('elasticOut')!))).toBeGreaterThan(1.1)
    const bounce = easeFunction('bounceOut')!
    expect(bounce(1 / 2.75)).toBeCloseTo(1)
    expect(bounce(2 / 2.75)).toBeCloseTo(1)
  })

  it('match the engine’s animation fade curves for the names they share', () => {
    for (const name of ['linear', 'smooth', 'easeIn', 'easeOut'] as const) {
      for (const t of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) expect(ease(name, t), `${name} ${t}`).toBeCloseTo(fadeCurve(name, t), 12)
    }
  })

  it('understand the spellings people know from GSAP, CSS and easings.net', () => {
    expect(easeNameOf('backOut')).toBe('backOut')
    expect(easeNameOf('back.out')).toBe('backOut')
    expect(easeNameOf('easeOutBack')).toBe('backOut')
    expect(easeNameOf('easeInOutSine')).toBe('sineInOut')
    expect(easeNameOf('power2.inOut')).toBe('cubicInOut')
    expect(easeNameOf('power1.in')).toBe('quadIn')
    expect(easeNameOf('ease-in-out')).toBe('easeInOut')
    expect(easeNameOf('ease-out')).toBe('easeOut')
    expect(easeNameOf('Bounce')).toBe('bounceOut')
    expect(easeNameOf('elastic')).toBe('elasticOut')
    expect(easeNameOf('none')).toBe('linear')
    expect(easeNameOf('ease')).toBe('smooth')
    expect(easeNameOf('wobbly')).toBeNull()
    expect(easeFunction('wobbly')).toBeNull()
    expect(easeFunction(undefined)!(0.5)).toBeCloseTo(0.5)
    expect(easeFunction((t) => t * t)!(0.5)).toBe(0.25)
  })
})

describe('tween timing (value at time t)', () => {
  it('adds delay and repeats; forever is Infinity', () => {
    expect(totalTime({ duration: 2 })).toBe(2)
    expect(totalTime({ duration: 2, delay: 1, repeat: 2 })).toBe(7)
    expect(totalTime({ duration: 2, repeat: Infinity })).toBe(Infinity)
    expect(totalTime({ duration: 0, delay: 0.5, repeat: Infinity })).toBe(0.5)
  })

  it('places the playhead in each play, backward on yoyo returns, ends inclusive', () => {
    const spec = { duration: 1, delay: 0.5, repeat: 2, yoyo: true }
    expect(playheadAt(spec, 0)).toEqual({ time: -0.5, iteration: 0, reversed: false })
    expect(playheadAt(spec, 1)).toEqual({ time: 0.5, iteration: 0, reversed: false })
    // Exactly at the end of the first play: its end, not the next one's start.
    expect(playheadAt(spec, 1.5)).toEqual({ time: 1, iteration: 0, reversed: false })
    expect(playheadAt(spec, 1.75)).toMatchObject({ iteration: 1, reversed: true })
    expect(playheadAt(spec, 1.75).time).toBeCloseTo(0.75)
    expect(playheadAt(spec, 3.25)).toMatchObject({ iteration: 2, reversed: false })
    expect(playheadAt(spec, 99)).toEqual({ time: 1, iteration: 2, reversed: false })
    // Two plays of a yoyo end back at the start.
    expect(progressAt({ duration: 1, repeat: 1, yoyo: true }, 5)).toBe(0)
    expect(progressAt({ duration: 1, repeat: 1 }, 5)).toBe(1)
  })

  it('gives eased values at any time', () => {
    expect(valueAt({ duration: 2, ease: 'linear' }, 10, 20, 1)).toBeCloseTo(15)
    expect(valueAt({ duration: 2, ease: 'quadIn' }, 0, 1, 1)).toBeCloseTo(0.25)
    expect(amountAt({ duration: 1, ease: 'backOut' }, 1)).toBe(1)
    expect(valueAt({ duration: 1, delay: 1 }, 3, 4, 0.5)).toBe(3)
    // No length: at its end as soon as it starts.
    expect(valueAt({ duration: 0 }, 3, 4, 0)).toBe(4)
    expect(valueAt({ duration: 0, delay: 1 }, 3, 4, 0.5)).toBe(3)
    expect(valueAt({ duration: 0 }, 3, 4, 0.01)).toBe(4)
  })
})
