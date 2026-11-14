import { describe, expect, it } from 'vitest'
import { isRichMaterial, materialFileText, parseMaterialFile, resolveMaterialFields, resolveMaterialRef, BUILTIN_MATERIALS } from '../material'
import { ComponentsSchema } from '../scene'
import { describeWhere, drawnLayers, layerCoverage, layersNeed, layerSuitability, normalizeRule, resolveLayer, ruleValue, type SurfacePoint } from './layers'
import { PRESET_INFO, PRESET_MATERIALS, presetName } from './presets'
import { BUILTIN_DECALS, DECAL_INFO, DecalComponentSchema, resolveDecal, sortDecals } from './decal'
import { isEmptySurface, overrideFor, SurfaceComponentSchema } from './component'

const point = (over: Partial<SurfacePoint> = {}): SurfacePoint => ({
  normalY: 1,
  y: 0,
  cavity: 0,
  edge: 0,
  patch: () => 0.5,
  paint: () => 0,
  ...over,
})

describe('layered material files', () => {
  it('reads and writes layers, with rule shorthands and defaults', () => {
    const text = materialFileText({
      base: 'stone',
      noRepeat: true,
      layers: [
        { name: 'Moss', material: 'builtin:moss', where: ['top', { on: 'patches', size: 3 }], amount: 0.6 },
        { name: 'Puddles', wetness: 1, where: ['crevices'] },
      ],
    })
    const parsed = parseMaterialFile(text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const desc = resolveMaterialFields(parsed.fields)
    expect(isRichMaterial(desc)).toBe(true)
    const layers = drawnLayers(desc.layers)
    expect(layers).toHaveLength(2)
    expect(layers[0]!.where).toEqual([{ on: 'top', not: false }, { on: 'patches', size: 3, seed: 1, not: false }])
    expect(layers[1]!.material).toBeNull()
    expect(layers[1]!.amount).toBe(0.5)
  })

  it('reports a wrong rule clearly', () => {
    const parsed = parseMaterialFile(JSON.stringify({ format: 'foliage.material', layers: [{ material: 'builtin:moss', where: ['sideways'] }] }))
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain('layers.0.where.0')
  })

  it('skips hidden layers and layers with nothing to draw, keeps at most four', () => {
    expect(resolveLayer({ material: 'builtin:moss', hidden: true })).toBeNull()
    expect(resolveLayer({ amount: 1 })).toBeNull()
    const many = Array.from({ length: 6 }, () => ({ material: 'builtin:dirt' }))
    expect(drawnLayers(many)).toHaveLength(4)
  })

  it('gives every built-in but water and glass the rich look, and keeps plain colors plain', () => {
    for (const name of ['stone', 'grass', 'brick', 'metal', 'moss'] as const) expect(isRichMaterial(resolveMaterialFields({ base: name }))).toBe(true)
    for (const name of ['water', 'glass'] as const) expect(isRichMaterial(resolveMaterialFields({ base: name }))).toBe(false)
    expect(isRichMaterial(resolveMaterialFields({ color: '#ff0000' }))).toBe(false)
  })

  it('says where a layer shows in plain words', () => {
    expect(describeWhere(undefined)).toBe('Everywhere')
    expect(describeWhere(['top', 'crevices'])).toBe('On top, in crevices')
    expect(describeWhere([{ on: 'slope', min: 30 }])).toBe('Steeper than 30°')
    expect(describeWhere([{ on: 'height', below: 0.5 }])).toBe('Below 0.5 m')
    expect(describeWhere([{ on: 'edges', not: true }])).toBe('Not on edges')
  })

  it('knows what a layer needs from the object', () => {
    expect(layersNeed([{ material: 'builtin:moss', where: ['edges'] }])).toEqual({ shape: true, paint: [] })
    expect(layersNeed([{ material: 'builtin:moss', where: [{ on: 'painted', channel: 2 }] }, { material: 'builtin:dirt', where: ['painted'] }])).toEqual({ shape: false, paint: [0, 2] })
  })
})

describe('where layers show', () => {
  it('evaluates each rule', () => {
    expect(ruleValue(normalizeRule('top'), point({ normalY: 1 }))).toBeCloseTo(1)
    expect(ruleValue(normalizeRule('top'), point({ normalY: 0 }))).toBeCloseTo(0)
    expect(ruleValue(normalizeRule('bottom'), point({ normalY: -1 }))).toBeCloseTo(1)
    const steep = normalizeRule({ on: 'slope', min: 40 })
    expect(ruleValue(steep, point({ normalY: Math.cos((60 * Math.PI) / 180) }))).toBeCloseTo(1)
    expect(ruleValue(steep, point({ normalY: 1 }))).toBeCloseTo(0)
    const low = normalizeRule({ on: 'height', below: 1, fade: 0.1 })
    expect(ruleValue(low, point({ y: 0 }))).toBeCloseTo(1)
    expect(ruleValue(low, point({ y: 2 }))).toBeCloseTo(0)
    expect(ruleValue(normalizeRule('crevices'), point({ cavity: 0.8 }))).toBeCloseTo(0.8)
    expect(ruleValue(normalizeRule({ on: 'painted', channel: 1 }), point({ paint: (c) => (c === 1 ? 0.7 : 0) }))).toBeCloseTo(0.7)
    expect(ruleValue(normalizeRule({ on: 'top', not: true }), point({ normalY: 1 }))).toBeCloseTo(0)
  })

  it('multiplies rules: all must agree', () => {
    const layer = resolveLayer({ material: 'builtin:snow', where: ['top', { on: 'height', above: 10, fade: 0.1 }] })!
    expect(layerSuitability(layer, point({ normalY: 1, y: 20 }))).toBeCloseTo(1)
    expect(layerSuitability(layer, point({ normalY: 1, y: 0 }))).toBeCloseTo(0)
    expect(layerSuitability(layer, point({ normalY: 0, y: 20 }))).toBeCloseTo(0)
  })

  it('covers nothing at no amount and everything allowed at full amount', () => {
    const none = resolveLayer({ material: 'builtin:moss', amount: 0 })!
    const full = resolveLayer({ material: 'builtin:moss', amount: 1 })!
    for (const [own, below] of [[0, 1], [1, 0], [0.5, 0.5]] as const) {
      expect(layerCoverage(none, 1, own, below)).toBe(0)
      expect(layerCoverage(full, 1, own, below)).toBeCloseTo(1)
    }
  })

  it('settles into the low parts of the surface below first', () => {
    const moss = resolveLayer({ material: 'builtin:moss', amount: 0.5, depth: 0.8, breakup: 0 })!
    const inCrack = layerCoverage(moss, 1, 0.5, 0.1)
    const onTop = layerCoverage(moss, 1, 0.5, 0.9)
    expect(inCrack).toBeGreaterThan(0.9)
    expect(onTop).toBeLessThan(0.1)
    // Water has no texture of its own: it pools where the surface is low.
    const water = resolveLayer({ wetness: 1, amount: 0.5, depth: 1, breakup: 0 })!
    expect(layerCoverage(water, 1, 0, 0.1)).toBeGreaterThan(layerCoverage(water, 1, 0, 0.9))
  })
})

describe('ready-made materials', () => {
  it('resolves every one as a layered material made of built-ins', async () => {
    for (const name of PRESET_MATERIALS) {
      expect(presetName(`builtin:${name}`)).toBe(name)
      const { desc, error } = await resolveMaterialRef(`builtin:${name}`, async () => '')
      expect(error).toBeNull()
      expect(isRichMaterial(desc)).toBe(true)
      expect(desc.layers.length).toBeGreaterThan(0)
      for (const layer of drawnLayers(desc.layers)) {
        if (layer.material) expect(BUILTIN_MATERIALS.map((b) => `builtin:${b}`)).toContain(layer.material)
      }
      expect(PRESET_INFO[name].label).toMatch(/^[A-Z][a-z]/)
      // Every layer has a stable id, unique in its material (sliders address layers by it).
      const ids = (PRESET_INFO[name].fields.layers ?? []).map((l) => l.id)
      expect(ids.every(Boolean)).toBe(true)
      expect(new Set(ids).size).toBe(ids.length)
    }
  })

  it('names the ready-made ones when a built-in is unknown', async () => {
    const { error } = await resolveMaterialRef('builtin:mossy-stones', async () => '')
    expect(error).toContain('mossy-stone')
  })
})

describe('decals', () => {
  it('fills defaults from the built-in decal', () => {
    const puddle = resolveDecal(DecalComponentSchema.parse({ image: 'builtin:puddle' }))
    expect(puddle.wetness).toBe(1)
    expect(puddle.roughness).toBeLessThan(0.1)
    const custom = resolveDecal(DecalComponentSchema.parse({ image: 'assets/logo.png', roughness: 0.4 }))
    expect(custom.roughness).toBe(0.4)
    const keep = resolveDecal(DecalComponentSchema.parse({ image: 'builtin:stain' }))
    expect(keep.roughness).toBe(-1)
    for (const name of BUILTIN_DECALS) expect(DECAL_INFO[name].label.length).toBeGreaterThan(2)
  })

  it('sorts by order, then by scene position', () => {
    const sorted = sortDecals([
      { id: 'a', order: 1, index: 0 },
      { id: 'b', order: 0, index: 5 },
      { id: 'c', order: 0, index: 2 },
    ])
    expect(sorted.map((d) => d.id)).toEqual(['c', 'b', 'a'])
  })

  it('is a scene component like any other', () => {
    const parsed = ComponentsSchema.parse({ decal: { image: 'builtin:scorch' }, surface: { ground: {} } })
    expect(parsed.decal?.opacity).toBe(1)
    expect(parsed.surface?.ground).toEqual({ blend: 0.8, darken: 0.6 })
  })
})

describe('surface component', () => {
  it('finds model material overrides by slot name, then "*"', () => {
    const surface = SurfaceComponentSchema.parse({ materials: { Body: 'builtin:rusty-metal', '*': 'builtin:mossy-stone' } })
    expect(overrideFor(surface.materials, 'Body')).toBe('builtin:rusty-metal')
    expect(overrideFor(surface.materials, 'Trim')).toBe('builtin:mossy-stone')
    expect(overrideFor(undefined, 'Body')).toBeNull()
    expect(isEmptySurface({})).toBe(true)
    expect(isEmptySurface(surface)).toBe(false)
  })
})
