import { describe, expect, it } from 'vitest'
import { castShadows, lightAt, lightHeight, pickShadowLights, type ShadowLight } from './shadow-math'
import { lightFalloff } from './math'

function point(x: number, y: number, strength = 1, range = 6): ShadowLight {
  return { kind: 0, x, y, r: strength, g: strength, b: strength, range, softness: 0.5, dirX: 0, dirY: -1, cosOuter: 0, cosInner: 0, dir3: [0, 0, 1], casts: true }
}

describe('2D light strength', () => {
  it('falls off like the light shader and is nothing past the range', () => {
    const l = point(0, 0, 2, 10)
    expect(lightAt(l, 0, 0)).toBeCloseTo(2, 5)
    expect(lightAt(l, 5, 0)).toBeCloseTo(2 * lightFalloff(0.5, 0.5), 5)
    expect(lightAt(l, 10.5, 0)).toBe(0)
  })

  it('cones light only inside their angle', () => {
    const spot: ShadowLight = { ...point(0, 0, 1, 10), kind: 1, dirX: 0, dirY: -1, cosOuter: Math.cos(0.4), cosInner: Math.cos(0.2) }
    expect(lightAt(spot, 0, -3)).toBeGreaterThan(0)
    expect(lightAt(spot, 0, 3)).toBe(0)
  })
})

describe('shadows that follow light', () => {
  const base = { x: 0, y: 0, height: 2, ambient: 0.1, opacity: 0.6 }

  it('in daylight without lights there is only a contact shadow at full opacity', () => {
    const out = castShadows({ ...base, ambient: 1, ground: 'top' }, [])
    expect(out).toHaveLength(1)
    expect(out[0]!.alpha).toBeCloseTo(0.6, 5)
    expect(out[0]!.uy).toBeLessThan(0)
  })

  it('seen from above, falls away from the light, longer the farther it is', () => {
    const near = castShadows({ ...base, ground: 'top' }, [point(0, -1.5)])
    const far = castShadows({ ...base, ground: 'top' }, [point(0, -4)])
    // Light to the south: the shadow points north (+y).
    const n = near[1]!
    const f = far[1]!
    expect(n.uy).toBeGreaterThan(0)
    expect(Math.abs(n.ux)).toBeLessThan(1e-6)
    expect(f.uy).toBeGreaterThan(n.uy)
    // Light to the east: the shadow points west, its across axis turns with it.
    const east = castShadows({ ...base, ground: 'top' }, [point(3, 0)])[1]!
    expect(east.ux).toBeLessThan(0)
    expect(Math.abs(east.ax)).toBeLessThan(1e-6)
    // Lengths stay sane however far the light.
    const len = Math.hypot(f.ux, f.uy)
    expect(len).toBeLessThanOrEqual(1.8 + 1e-6)
    expect(len).toBeCloseTo(Math.min(1.8, 4 / lightHeight(6)), 5)
  })

  it('the strongest light casts the darkest shadow; at most three, plus the contact shadow', () => {
    const lights = [point(-2, 0, 2), point(2, 0, 1), point(0, 2, 0.8), point(0, -2, 0.7), point(1, 1, 0.6)]
    const out = castShadows({ ...base, ground: 'top' }, lights)
    expect(out).toHaveLength(4)
    const alphas = out.slice(1).map((s) => s.alpha)
    expect(alphas[0]).toBeGreaterThan(alphas[1]!)
    expect(alphas[0]).toBeLessThanOrEqual(0.6)
    // Strong lights over a dim fill light: the strongest shadow is nearly the full opacity.
    expect(alphas[0]).toBeGreaterThan(0.5)
  })

  it('side view: a flat shadow on the ground leaning away; none from a light below the ground', () => {
    const left = castShadows({ ...base, ground: 'side' }, [point(-3, 1.5)])[1]!
    expect(left.uy).toBeLessThan(0)
    expect(left.ux).toBeGreaterThan(0)
    const right = castShadows({ ...base, ground: 'side' }, [point(3, 1.5)])[1]!
    expect(right.ux).toBeLessThan(0)
    const below = castShadows({ ...base, ground: 'side' }, [point(0, -3)])
    expect(below).toHaveLength(1)
  })

  it('a light that walls hide casts nothing and adds no light', () => {
    const lights = [point(-2, 0), point(2, 0, 0.5)]
    const all = castShadows({ ...base, ground: 'top' }, lights)
    const hidden = castShadows({ ...base, ground: 'top', reaches: (l) => l.x > 0 }, lights)
    expect(all).toHaveLength(3)
    expect(hidden).toHaveLength(2)
    expect(hidden[1]!.ux).toBeLessThan(0)
  })

  it('the sun gives a fixed direction from its lean', () => {
    const sun: ShadowLight = { ...point(0, 0), kind: 2, dir3: [0.6, 0, 0.8] }
    const out = castShadows({ ...base, ground: 'top' }, [sun])[1]!
    expect(out.ux).toBeCloseTo(-0.75, 5)
    expect(out.uy).toBeCloseTo(0, 5)
  })
})

describe('the shadow budget', () => {
  it('keeps the strongest, and fades the last one as the next catches up', () => {
    const items = [{ score: 5 }, { score: 1 }, { score: 4 }, { score: 0.9 }, { score: 0 }]
    const kept = pickShadowLights(items, 2)
    expect(kept.map((k) => k.item.score)).toEqual([5, 4])
    expect(kept[0]!.strength).toBe(1)
    expect(kept[1]!.strength).toBe(1)
    const close = pickShadowLights([{ score: 5 }, { score: 4 }, { score: 3.9 }], 2)
    expect(close[1]!.strength).toBeLessThan(0.2)
    expect(pickShadowLights(items, 0)).toEqual([])
  })
})
