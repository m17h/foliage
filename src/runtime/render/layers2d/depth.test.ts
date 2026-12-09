import { describe, expect, it } from 'vitest'
import { defaultLayer } from '@shared/layers2d/format'
import { blurPlan, blurSigma } from './depth'
import { needsOwnPass, planLayers, type LayerFacts } from './plan'
import { LayersImpl } from '../../layers-control'

describe('layer blur plan', () => {
  it('skips blur too small to see', () => {
    expect(blurPlan(0)).toBeNull()
    expect(blurPlan(0.2)).toBeNull()
    expect(blurPlan(Number.NaN)).toBeNull()
  })

  it('blurs small amounts at full size and large ones at a reduced size, at most a few pixels there', () => {
    expect(blurPlan(2)).toEqual({ down: 1, sigma: 2, taps: 6 })
    for (const sigma of [4, 10, 25, 47]) {
      const plan = blurPlan(sigma)!
      expect(plan.down).toBeGreaterThan(1)
      expect(plan.sigma).toBeLessThanOrEqual(3)
      expect(plan.taps).toBeLessThanOrEqual(12)
      // What the halving steps blur (about down / 2) plus the Gaussian makes the blur asked for.
      const total = Math.sqrt(0.25 * (plan.down ** 2 - 1) + (plan.sigma * plan.down) ** 2)
      expect(total).toBeCloseTo(sigma, 0)
    }
  })

  it('reduces at most 16 times', () => {
    expect(blurPlan(500)!.down).toBe(16)
  })

  it('measures blur in world units at the screen: the same look at any window size', () => {
    // A 10 unit tall view at 720 and 1440 device pixels.
    const small = blurSigma(0.1, 10 / 720)
    const large = blurSigma(0.1, 10 / 1440)
    expect(large / small).toBeCloseTo(2)
    expect(small / 720).toBeCloseTo(large / 1440)
    expect(blurSigma(0, 0.01)).toBe(0)
  })
})

describe('layers with painted depth', () => {
  const plain: LayerFacts = { drawn: true, seeThrough: true, tintable: true, tiled: false }

  it('get a pass of their own only when the depth is drawn', () => {
    const layer = defaultLayer({ id: 'far', blur: 0.2 })
    expect(needsOwnPass(layer, plain)).toBe(false)
    expect(needsOwnPass(layer, { ...plain, depth: true })).toBe(true)
    expect(planLayers([defaultLayer({ id: 'a' }), layer, defaultLayer({ id: 'b' })], [plain, { ...plain, depth: true }, plain]).map((s) => s.kind)).toEqual(['direct', 'pass', 'direct'])
  })
})

describe('game code: layer.blur and layer.haze', () => {
  const make = () => {
    const spec = defaultLayer({ id: 'far', name: 'Far' })
    const layers = new LayersImpl({ layers: [spec] } as never, () => 0)
    return { spec, layer: layers.get('far')! }
  }

  it('read as sharp and clear by default', () => {
    const { layer } = make()
    expect(layer.blur).toBe(0)
    expect(layer.haze).toBeNull()
    expect(layer.blurPixelArt).toBe(false)
  })

  it('change the live layer', () => {
    const { spec, layer } = make()
    layer.blur = 0.25
    layer.haze = { color: '#b8c8e0', amount: 0.5 }
    layer.haze!.amount = 0.7
    layer.blurPixelArt = true
    expect(spec.blur).toBe(0.25)
    expect(spec.haze).toEqual({ color: '#b8c8e0', amount: 0.7 })
    expect(spec.blurPixelArt).toBe(true)
    layer.haze = null
    expect(spec.haze).toBeUndefined()
  })

  it('explain wrong values', () => {
    const { layer } = make()
    expect(() => (layer.blur = -1)).toThrow(/world units/)
    expect(() => (layer.haze = { color: 'blue', amount: 0.5 })).toThrow(/hex color/)
    layer.haze = { color: '#ffffff', amount: 3 }
    expect(layer.haze!.amount).toBe(1)
  })
})
