import { describe, expect, it } from 'vitest'
import { createEmptyScene, validateScene, type Entity, type SceneDoc } from '../scene'
import { defaultScatter, TerrainDocSchema, type TerrainDoc } from '../terrain/format'
import type { MaterialFields } from '../material'
import { parseOn, getPath, setPath, entityFieldSegments } from './address'
import { anchorTarget, applyToMaterial, applyToScene, applyToTerrain, planSlider, resolveTarget, unmixedTarget, withCaptures, type SliderContext } from './apply'
import { coerceSliderValue, groupSliders, parseSliders, serializeSliders, sliderIdFor, type Slider, type SlidersDoc } from './format'
import { hexToRgb, mapTargetValue, mixColors, rgbToHsv, setHue, shiftHue } from './mapping'

function entity(id: string, name: string, components: Entity['components']): Entity {
  return { id, name, parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components }
}

function scene(): SceneDoc {
  const doc = createEmptyScene('Main')
  return {
    ...doc,
    entities: [
      entity('sun', 'Sun', { light: { kind: 'directional', color: '#ffffff', intensity: 2, range: 10, angle: 45, castShadow: true } }),
      entity('lamp', 'Lamp', { light: { kind: 'point', color: '#ff8040', intensity: 1, range: 8, angle: 45, castShadow: false } }),
      entity('ground', 'Ground', { terrain: { file: 'terrains/meadow.terrain.json', collider: true, castShadow: true, receiveShadow: true } }),
      entity('hero', 'Hero', { tags: ['player'], behaviors: { Jumper: { height: 3 } } }),
      entity('twin', 'Twin', { tags: ['player'], behaviors: { Jumper: {} } }),
    ],
  }
}

const terrain = (): TerrainDoc => TerrainDocSchema.parse({ scatter: defaultScatter() })

function context(doc: SceneDoc, extra: Partial<SliderContext> = {}): SliderContext {
  const t = terrain()
  return {
    scenePath: 'scenes/main.scene.json',
    doc,
    terrain: (path) => (path === 'terrains/meadow.terrain.json' ? t : null),
    material: (path) => (path === 'assets/stone.material.json' ? ({ base: 'stone', roughness: 0.8 } as MaterialFields) : null),
    paramSpec: (behavior, param) => (behavior === 'Jumper' && param === 'height' ? { type: 'number', default: 2, min: 0, max: 10 } : null),
    ...extra,
  }
}

function slider(partial: Partial<Slider> & Pick<Slider, 'targets'>): Slider {
  return { id: 's', label: 'S', kind: 'number', min: 0, max: 2, value: 1, ...partial }
}

describe('sliders file', () => {
  it('round-trips and fills in defaults', () => {
    const parsed = parseSliders(JSON.stringify({ format: 'foliage.sliders', sliders: [{ id: 'grass', label: 'Grass density', value: 1, min: 0, max: 2, targets: [{ on: 'terrain', field: 'scatter.grass.density', map: 'multiply' }] }] }))
    expect(parsed.ok).toBe(true)
    const doc = (parsed as { doc: SlidersDoc }).doc
    expect(doc.sliders[0]!.kind).toBe('number')
    expect(parseSliders(serializeSliders(doc))).toEqual(parsed)
  })

  it('explains what is wrong', () => {
    const dup = parseSliders(JSON.stringify({ sliders: [{ id: 'a', label: 'A', value: 0 }, { id: 'a', label: 'B', value: 0 }] }))
    expect(dup).toEqual({ ok: false, error: expect.stringContaining('Two sliders have the id "a"') })
    const choice = parseSliders(JSON.stringify({ sliders: [{ id: 'q', label: 'Q', kind: 'choice', options: ['Low', 'High'], value: 'Mid' }] }))
    expect(choice).toEqual({ ok: false, error: expect.stringContaining('options: Low, High') })
    const badId = parseSliders(JSON.stringify({ sliders: [{ id: 'Grass Density', label: 'G', value: 0 }] }))
    expect(badId.ok).toBe(false)
    const blend = parseSliders(JSON.stringify({ sliders: [{ id: 'b', label: 'B', value: 0, targets: [{ on: 'environment', field: 'fog.amount', map: 'blend' }] }] }))
    expect(blend).toEqual({ ok: false, error: expect.stringContaining('"blend" needs "to"') })
  })

  it('coerces values to the range, step and options', () => {
    expect(coerceSliderValue({ kind: 'number', min: 0, max: 2, step: 0.1 }, 1.234)).toBe(1.2)
    expect(coerceSliderValue({ kind: 'number', min: 0, max: 2 }, 5)).toBe(2)
    expect(coerceSliderValue({ kind: 'number', min: 0, max: 1, step: 0.1 }, 0.30000000000000004)).toBe(0.3)
    expect(coerceSliderValue({ kind: 'choice', options: ['a', 'b'] }, 'c')).toBeNull()
    expect(coerceSliderValue({ kind: 'color' }, '#ABC')).toBe('#aabbcc')
    expect(coerceSliderValue({ kind: 'switch' }, 'true')).toBe(true)
  })

  it('makes ids and groups', () => {
    expect(sliderIdFor('Grass density', [])).toBe('grass-density')
    expect(sliderIdFor('Grass density', ['grass-density'])).toBe('grass-density-2')
    expect(sliderIdFor('3D look', [])).toBe('slider-3d-look')
    const groups = groupSliders([{ group: 'World' }, { group: undefined }, { group: 'World' }, { group: 'Player' }])
    expect(groups.map((g) => [g.group, g.sliders.length])).toEqual([[null, 1], ['World', 2], ['Player', 1]])
  })
})

describe('addresses', () => {
  it('parses every kind of target and rejects others with help', () => {
    expect(parseOn('environment')).toEqual({ ok: true, on: { type: 'environment' } })
    expect(parseOn('object:sun')).toEqual({ ok: true, on: { type: 'object', id: 'sun' } })
    expect(parseOn('all:light')).toEqual({ ok: true, on: { type: 'all', component: 'light' } })
    expect(parseOn('terrain')).toEqual({ ok: true, on: { type: 'terrain', path: null } })
    expect(parseOn('material:assets\\a.material.json')).toEqual({ ok: true, on: { type: 'material', path: 'assets/a.material.json' } })
    const bad = parseOn('lights')
    expect(bad.ok).toBe(false)
    expect((bad as { error: string }).error).toContain('object:<id>')
  })

  it('reads and writes paths with ids, axes and missing parts', () => {
    const doc = { scatter: [{ id: 'grass', n: 1 }], v: [1, 2, 3] }
    expect(getPath(doc, ['scatter', 'grass', 'n'])).toBe(1)
    expect(getPath(doc, ['v', 'y'])).toBe(2)
    expect(setPath(doc, ['scatter', 'grass', 'n'], 5)).toEqual({ scatter: [{ id: 'grass', n: 5 }], v: [1, 2, 3] })
    expect(setPath(doc, ['v', 'z'], 9)).toEqual({ scatter: [{ id: 'grass', n: 1 }], v: [1, 2, 9] })
    expect(setPath({}, ['fog', 'amount'], 0.5)).toEqual({ fog: { amount: 0.5 } })
    expect(setPath({ a: 1, b: 2 }, ['a'], undefined)).toEqual({ b: 2 })
    expect(entityFieldSegments({ type: 'behavior', name: 'Jumper' }, 'height')).toEqual(['behaviors', 'Jumper', 'height'])
  })

  it('resolves targets and answers a wrong address with what exists', () => {
    const doc = scene()
    const ctx = context(doc)
    const lights = resolveTarget({ on: 'all:light', field: 'light.intensity', map: 'multiply' }, 0, ctx)
    expect(lights.matches.map((m) => [m.key, m.value])).toEqual([['sun', 2], ['lamp', 1]])
    expect(lights.info).toEqual({ type: 'number', min: 0 })

    expect(resolveTarget({ on: 'object:moon', field: 'light.intensity', map: 'set' }, 0, ctx).error).toMatch(/No object has the id "moon".*Sun \(sun\)/)
    expect(resolveTarget({ on: 'object:sun', field: 'light.intensty', map: 'set' }, 0, ctx).error).toMatch(/"intensty" is not in light\. There: .*intensity/)
    expect(resolveTarget({ on: 'tag:enemy', field: 'enabled', map: 'set' }, 0, ctx).error).toMatch(/Tags in use: player/)
    expect(resolveTarget({ on: 'environment', field: 'fog.amout', map: 'set' }, 0, ctx).error).toMatch(/"amout" is not in fog\. There: amount/)
    expect(resolveTarget({ on: 'terrain', field: 'scatter.grasss.density', map: 'set' }, 0, ctx).error).toMatch(/"grasss" is not in scatter\. There: pine, oak/)
    expect(resolveTarget({ on: 'behavior:Jumper', field: 'speed', map: 'set' }, 0, ctx).error).toMatch(/has no parameter "speed"/)

    const fog = resolveTarget({ on: 'environment', field: 'fog.amount', map: 'set' }, 0, ctx)
    expect(fog.matches).toEqual([{ key: '', baseKey: '', label: 'Scene look', value: 0.15, present: false }])
    const jump = resolveTarget({ on: 'tag:player', field: 'behaviors.Jumper.height', map: 'set' }, 0, ctx)
    expect(jump.matches.map((m) => [m.key, m.value, m.present])).toEqual([['hero', 3, true], ['twin', 2, false]])
    const elsewhere = resolveTarget({ on: 'environment', field: 'fog.amount', map: 'set', scene: 'scenes/level2.scene.json' }, 0, ctx)
    expect(elsewhere.inOpenScene).toBe(false)
    expect(elsewhere.error).toBeNull()
  })
})

describe('mappings', () => {
  const num = { kind: 'number' as const, min: 0, max: 2 }
  it('sets, multiplies, adds and blends numbers with curves', () => {
    expect(mapTargetValue(num, 1.5, { map: 'set' }, 7)).toBe(1.5)
    expect(mapTargetValue(num, 1.5, { map: 'multiply' }, 4)).toBe(6)
    expect(mapTargetValue(num, 1.5, { map: 'add' }, 4)).toBe(5.5)
    expect(mapTargetValue(num, 1, { map: 'blend', to: [10, 20] }, 0)).toBe(15)
    expect(mapTargetValue(num, 1, { map: 'blend', to: [10, 20], curve: 'easeIn' }, 0)).toBe(12.5)
    expect(mapTargetValue(num, 2, { map: 'multiply' }, [1, 2, 3])).toEqual([2, 4, 6])
    expect(mapTargetValue({ kind: 'choice', options: ['Low', 'High'] }, 'High', { map: 'set', to: { Low: 0.2, High: 1 } }, 0)).toBe(1)
    expect(mapTargetValue({ kind: 'switch' }, true, { map: 'set', to: [0, 5] }, 0)).toBe(5)
  })

  it('shifts and sets hues, blends colors and refuses misfits', () => {
    expect(rgbToHsv(hexToRgb(shiftHue('#ff0000', 120)))[0]).toBeCloseTo(120, 0)
    const tinted = setHue('#ffffff', 30, 0.5)
    const [h, s, v] = rgbToHsv(hexToRgb(tinted))
    expect([Math.round(h), Number(s.toFixed(2)), v]).toEqual([30, 0.5, 1])
    // Saturated colors keep their saturation and brightness.
    expect(rgbToHsv(hexToRgb(setHue('#ff8040', 200)))[1]).toBeCloseTo(rgbToHsv(hexToRgb('#ff8040'))[1], 2)
    expect(mapTargetValue({ kind: 'number', min: 0, max: 360 }, 30, { map: 'hue', amount: 0.5 }, '#ffffff')).toBe(tinted)
    expect(mixColors('#000000', '#ffffff', 0)).toBe('#000000')
    expect(mixColors('#000000', '#ffffff', 1)).toBe('#ffffff')
    expect(mapTargetValue(num, 1, { map: 'blend', to: ['#ff0000', '#0000ff'] }, '#000000')).toMatch(/^#[0-9a-f]{6}$/)
    expect(mapTargetValue(num, 0.5, { map: 'brightness' }, '#804020')).toBe('#402010')
    expect(mapTargetValue(num, 1, { map: 'hue' }, 4)).toBeNull()
    expect(mapTargetValue(num, 1, { map: 'set' }, '#ffffff')).toBeNull()
  })
})

describe('applying sliders', () => {
  it('drives several things at once and records bases first', () => {
    const doc = scene()
    const ctx = context(doc)
    const mood = slider({
      id: 'mood', min: 0, max: 1, value: 1,
      targets: [
        { on: 'environment', field: 'fog.amount', map: 'blend', to: [0, 0.6] },
        { on: 'environment', field: 'timeOfDay', map: 'blend', to: [12, 19] },
        { on: 'all:light', field: 'light.intensity', map: 'multiply', to: [1, 0.5] },
      ],
    })
    const plan = planSlider(mood, 1, ctx)
    expect(plan.problems).toEqual([])
    expect(plan.captures).toEqual([
      { target: 0, key: '', value: null },
      { target: 1, key: '', value: null },
      { target: 2, key: 'sun', value: 2 },
      { target: 2, key: 'lamp', value: 1 },
    ])
    const next = applyToScene(doc, plan.writes)
    expect(next.environment.fog?.amount).toBe(0.6)
    // The rest of the fog comes with it (it had none).
    expect(next.environment.fog?.height).toBe(8)
    expect(next.environment.sky?.timeOfDay).toBe(19)
    // The sun turned with the time of day.
    expect(next.entities[0]!.transform.rotation).not.toEqual([0, 0, 0])
    expect(next.entities.map((e) => e.components.light?.intensity)).toEqual([1, 0.5, undefined, undefined, undefined])

    // Put back: what was not set is removed again, the rest gets its base.
    const stored = withCaptures(mood, plan.captures)
    const back = planSlider(stored, 1, context(next), 'putBack')
    const restored = applyToScene(next, back.writes)
    expect(restored.environment.fog).toBeUndefined()
    expect(restored.entities.map((e) => e.components.light?.intensity)).toEqual([2, 1, undefined, undefined, undefined])
  })

  it('multiplies from the base, never from the last result', () => {
    const doc = scene()
    let s = slider({ value: 1, targets: [{ on: 'object:sun', field: 'light.intensity', map: 'multiply' }] })
    let current = doc
    for (const v of [2, 0.5, 2]) {
      const plan = planSlider(s, v, context(current))
      s = withCaptures(s, plan.captures)
      current = applyToScene(current, plan.writes)
    }
    expect(current.entities[0]!.components.light?.intensity).toBe(4)
    expect(s.targets[0]!.base).toBe(2)
  })

  it('shifts the hue of every light (the light hue example)', () => {
    const doc = scene()
    const hue = slider({ min: 0, max: 360, value: 200, targets: [{ on: 'all:light', field: 'light.color', map: 'hue', amount: 0.45 }, { on: 'environment', field: 'ambientColor', map: 'hue', amount: 0.3 }] })
    const plan = planSlider(hue, 200, context(doc))
    expect(plan.problems).toEqual([])
    const next = applyToScene(doc, plan.writes)
    for (const color of [next.entities[0]!.components.light!.color, next.entities[1]!.components.light!.color, next.environment.ambientColor]) {
      expect(Math.round(rgbToHsv(hexToRgb(color))[0])).toBeGreaterThanOrEqual(199)
      expect(Math.round(rgbToHsv(hexToRgb(color))[0])).toBeLessThanOrEqual(201)
    }
  })

  it('drives terrain density and materials (the grass density example)', () => {
    const doc = scene()
    const ctx = context(doc)
    const grass = slider({ min: 0, max: 3, value: 2.5, targets: [{ on: 'terrain', field: 'scatter.grass.density', map: 'multiply' }] })
    const plan = planSlider(grass, 2.5, ctx)
    expect(plan.problems).toEqual([])
    expect(plan.captures).toEqual([{ target: 0, key: 'terrains/meadow.terrain.json', value: null }])
    const t = applyToTerrain(ctx.terrain('terrains/meadow.terrain.json')!, 'terrains/meadow.terrain.json', plan.writes)
    expect(t.scatter.find((s) => s.id === 'grass')!.density).toBe(2.5)
    expect(TerrainDocSchema.safeParse(t).success).toBe(true)

    const rough = slider({ min: 0, max: 1, value: 0.2, targets: [{ on: 'material:assets/stone.material.json', field: 'roughness', map: 'set' }] })
    const m = planSlider(rough, 0.2, ctx)
    expect(applyToMaterial({ base: 'stone', roughness: 0.8 }, 'assets/stone.material.json', m.writes)).toEqual({ base: 'stone', roughness: 0.2 })

    // A layer field the file leaves out starts from the layer default (wetness 0).
    const mossy = { base: 'stone', layers: [{ id: 'moss', material: 'builtin:moss' }] } as unknown as MaterialFields
    const wet = slider({ min: 0, max: 1, value: 0.7, targets: [{ on: 'material:assets/stone.material.json', field: 'layers.moss.wetness', map: 'set' }] })
    const w = planSlider(wet, 0.7, context(doc, { material: () => mossy }))
    expect(w.problems).toEqual([])
    expect((applyToMaterial(mossy, 'assets/stone.material.json', w.writes) as { layers: { wetness?: number }[] }).layers[0]!.wetness).toBe(0.7)
  })

  it('sets behavior parameters on every object with a tag (2D jump height)', () => {
    const doc = scene()
    const jump = slider({ min: 0, max: 20, value: 6, targets: [{ on: 'tag:player', field: 'behaviors.Jumper.height', map: 'set' }] })
    const plan = planSlider(jump, 6, context(doc))
    const next = applyToScene(doc, plan.writes)
    expect(next.entities[3]!.components.behaviors).toEqual({ Jumper: { height: 6 } })
    expect(next.entities[4]!.components.behaviors).toEqual({ Jumper: { height: 6 } })
    // Clamped to the parameter's range.
    const high = applyToScene(doc, planSlider(jump, 20, context(doc)).writes)
    expect(high.entities[3]!.components.behaviors).toEqual({ Jumper: { height: 10 } })
    // Put back removes the override the twin never had.
    const back = applyToScene(next, planSlider(withCaptures(jump, plan.captures), 6, context(next), 'putBack').writes)
    expect(back.entities[3]!.components.behaviors).toEqual({ Jumper: { height: 3 } })
    expect(back.entities[4]!.components.behaviors).toEqual({ Jumper: {} })
  })

  it('leaves the document alone when nothing changes', () => {
    const doc = scene()
    const s = slider({ value: 2, targets: [{ on: 'object:sun', field: 'light.intensity', map: 'set' }] })
    expect(applyToScene(doc, planSlider(s, 2, context(doc)).writes)).toBe(doc)
  })
})

describe('2D layers (layer:<id>)', () => {
  const twoD = (): SceneDoc => ({
    ...createEmptyScene('Cave', '2d'),
    layers: [
      { id: 'mist', name: 'Mist', visible: true, locked: false, opacity: 0.4, tint: '#ffffff', mix: 'normal', parallax: [0.6, 0.6], drift: [0.2, 0], offset: [0, 0], repeat: 'none', light: false },
      { id: 'world', name: 'World', visible: true, locked: false, opacity: 1, tint: '#ffffff', mix: 'normal', parallax: [1, 1], drift: [0, 0], offset: [0, 0], repeat: 'none', light: false },
    ],
  }) as SceneDoc

  it('drives opacity, fills and parallax axes, validated by the scene schema', () => {
    const doc = twoD()
    const ctx = context(doc)
    const mist = slider({ min: 0, max: 1, value: 0.9, targets: [{ on: 'layer:mist', field: 'opacity', map: 'set' }, { on: 'layer:mist', field: 'fill.amount', map: 'set' }, { on: 'layer:mist', field: 'parallax.x', map: 'blend', to: [0.2, 0.8] }] })
    const plan = planSlider(mist, 0.9, ctx)
    expect(plan.problems).toEqual([])
    const next = applyToScene(doc, plan.writes)
    const layer = next.layers!.find((l) => l.id === 'mist')!
    expect(layer.opacity).toBe(0.9)
    expect(layer.fill?.amount).toBe(0.9)
    expect(layer.parallax).toEqual([0.74, 0.6])
    expect(validateScene(next).ok).toBe(true)
    // Put back: the fill it did not have goes away again.
    const back = applyToScene(next, planSlider(withCaptures(mist, plan.captures), 0.9, context(next), 'putBack').writes)
    expect(back.layers![0]!.fill).toBeUndefined()
    expect(back.layers![0]!.opacity).toBe(0.4)
  })

  it('answers wrong layer addresses with what exists', () => {
    const ctx = context(twoD())
    expect(resolveTarget({ on: 'layer:fog', field: 'opacity', map: 'set' }, 0, ctx).error).toMatch(/Layers: Mist \(mist\), World \(world\)/)
    expect(resolveTarget({ on: 'layer:mist', field: 'opacty', map: 'set' }, 0, ctx).error).toMatch(/"opacty" is not in .*opacity/)
    expect(resolveTarget({ on: 'layer:mist', field: 'opacity', map: 'set' }, 0, context(scene())).error).toMatch(/2D scenes/)
  })
})

describe('hand edits of driven settings', () => {
  const setIntensity = (doc: SceneDoc, id: string, v: number): SceneDoc => ({ ...doc, entities: doc.entities.map((e) => (e.id === id ? { ...e, components: { ...e.components, light: { ...e.components.light!, intensity: v } } } : e)) })
  const drive = (s: Slider, value: number, doc: SceneDoc) => {
    const plan = planSlider(s, value, context(doc))
    return { slider: withCaptures({ ...s, value }, plan.captures), doc: applyToScene(doc, plan.writes) }
  }
  const anchor = (s: Slider, doc: SceneDoc) => {
    const r = resolveTarget(s.targets[0]!, 0, context(doc))
    return anchorTarget(s, s.value, s.targets[0]!, r, context(doc))
  }

  it('leaves untouched settings alone', () => {
    const { slider, doc } = drive(slider0(), 1.5, scene())
    expect(anchor(slider, doc)).toBeNull()
  })

  it('re-bases a multiply so the slider keeps working from the hand-set value', () => {
    let { slider, doc } = drive(slider0(), 1.5, scene()) // sun 2 -> 3
    doc = setIntensity(doc, 'sun', 6) // by hand
    const a = anchor(slider, doc)!
    expect(a.exact).toBe(true)
    slider = { ...slider, targets: [a.target] }
    expect(a.target.base).toEqual({ sun: 4, lamp: 1 })
    expect(a.target.origin).toEqual({ sun: 2, lamp: 1 })
    // No jump where it is; moving it scales from the new value.
    expect(applyToScene(doc, planSlider(slider, 1.5, context(doc)).writes)).toBe(doc)
    expect(applyToScene(doc, planSlider(slider, 2, context(doc)).writes).entities[0]!.components.light!.intensity).toBe(8)
    // Put back restores what it was before the slider, not the new base.
    const back = applyToScene(doc, planSlider(slider, 2, context(doc), 'putBack').writes)
    expect(back.entities[0]!.components.light!.intensity).toBe(2)
  })

  it('a set whose matches all got the same hand value moves the slider there (widening it) and stays set', () => {
    // The reviewer: Run speed at 14, typed 9 by hand. The slider shows 9 and keeps "set" (it used to become "add" from -5).
    const s = slider({ min: 2, max: 20, value: 14, unit: 'm/s', targets: [{ on: 'object:sun', field: 'light.intensity', map: 'set' }] })
    const { slider: driven, doc } = drive(s, 14, scene())
    const a = anchor(driven, setIntensity(doc, 'sun', 9))!
    expect(a).toMatchObject({ exact: true, value: 9 })
    expect(a.range).toBeUndefined()
    expect(a.target.map).toBe('set')
    expect(a.target.from).toBeUndefined()
    // Outside the range: the range widens to take it.
    const wide = anchor(driven, setIntensity(doc, 'sun', 25))!
    expect(wide).toMatchObject({ value: 25, range: [2, 25] })
    // Every match the same (two lights given 3 by hand): the slider moves too.
    const all = slider({ min: 0, max: 10, value: 5, targets: [{ on: 'all:light', field: 'light.intensity', map: 'set' }] })
    const both = drive(all, 5, scene())
    expect(anchor(both.slider, setIntensity(setIntensity(both.doc, 'sun', 3), 'lamp', 3))).toMatchObject({ value: 3, target: { map: 'set' } })
  })

  it('a set whose matches now differ becomes a marked offset (the panel says mixed), and goes back to set when they agree again', () => {
    const s = slider({ min: 0, max: 10, value: 5, targets: [{ on: 'all:light', field: 'light.intensity', map: 'set' }] })
    const { slider: driven, doc } = drive(s, 5, scene())
    const edited = setIntensity(doc, 'lamp', 7)
    const a = anchor(driven, edited)!
    expect(a.target).toMatchObject({ map: 'add', from: 'set', base: { sun: 0, lamp: 2 } })
    expect(a.value).toBeUndefined()
    // The other one typed to 7 as well: they agree, so the slider moves to 7 and the target is "set" again,
    // with "Put back" still restoring what was there before the slider.
    const mixed = { ...driven, targets: [a.target] }
    const agreed = anchor(mixed, setIntensity(edited, 'sun', 7))!
    expect(agreed).toMatchObject({ value: 7, target: { map: 'set' } })
    expect(agreed.target.from).toBeUndefined()
    expect(agreed.target.origin).toBeUndefined()
    expect(agreed.target.base).toEqual(driven.targets[0]!.base)
    // A typed value (or Reset) sets them all: the target is "set" again, "Put back" still restores the original.
    expect(unmixedTarget(a.target)).toEqual({ on: 'all:light', field: 'light.intensity', map: 'set', scene: a.target.scene, base: driven.targets[0]!.base })
    expect(unmixedTarget(driven.targets[0]!)).toBe(driven.targets[0])
    // A slider driving two things keeps the offset (moving it would change the other one).
    const two = slider({ min: 0, max: 10, value: 5, targets: [{ on: 'object:sun', field: 'light.intensity', map: 'set' }, { on: 'object:lamp', field: 'light.range', map: 'set' }] })
    const d2 = drive(two, 5, scene())
    expect(anchor(d2.slider, setIntensity(d2.doc, 'sun', 9))!.target).toMatchObject({ map: 'add', from: 'set' })
  })

  it('turns a set into an offset from each value, and a hue into a hue turn', () => {
    const s = slider({ min: 0, max: 10, value: 5, targets: [{ on: 'all:light', field: 'light.intensity', map: 'set' }] })
    let { slider: driven, doc } = drive(s, 5, scene())
    doc = setIntensity(doc, 'lamp', 7)
    const a = anchor(driven, doc)!
    expect(a.target.map).toBe('add')
    expect(a.target.base).toEqual({ sun: 0, lamp: 2 })
    driven = { ...driven, targets: [a.target] }
    const moved = applyToScene(doc, planSlider(driven, 6, context(doc)).writes)
    expect(moved.entities.slice(0, 2).map((e) => e.components.light!.intensity)).toEqual([6, 8])

    const hue = slider({ min: 0, max: 360, value: 30, targets: [{ on: 'object:lamp', field: 'light.color', map: 'hue' }] })
    const h = drive(hue, 30, scene())
    const edited = { ...h.doc, entities: h.doc.entities.map((e) => (e.id === 'lamp' ? { ...e, components: { ...e.components, light: { ...e.components.light!, color: '#40a0ff' } } } : e)) }
    const ha = anchor(h.slider, edited)!
    expect(ha.target.map).toBe('hueShift')
    const kept = applyToScene(edited, planSlider({ ...h.slider, targets: [ha.target] }, 30, context(edited)).writes)
    expect(kept.entities[1]!.components.light!.color).toBe('#40a0ff')
  })
})

function slider0(): Slider {
  return { id: 's', label: 'S', kind: 'number', min: 0, max: 2, value: 1, targets: [{ on: 'all:light', field: 'light.intensity', map: 'multiply' }] }
}

describe('ends around a value (Add to slider)', () => {
  it('keeps the value where the slider is and both ends sane', async () => {
    const { endsAround } = await import('./mapping')
    const at = (ends: [number, number], t: number) => ends[0] + (ends[1] - ends[0]) * t
    for (const [now, t] of [[5.4, 0.03], [5.4, 0.97], [5.4, 0.5], [0, 0.2], [-3, 0.6]] as const) {
      const ends = endsAround(now, t, { min: -100, max: 100 })
      expect(at(ends, t)).toBeCloseTo(now, 4)
      expect(Math.abs(ends[1] - ends[0])).toBeLessThanOrEqual(Math.max(Math.abs(now), 100) + 1e-6)
    }
    // Near the minimum: about the value to twice it, not x9.7.
    expect(endsAround(5.4, 0.03, { min: 0 })).toEqual([5.238, 10.638])
    // Inside the setting's limits.
    const clamped = endsAround(0.9, 0.2, { min: 0, max: 1 })
    expect(clamped[0]).toBeGreaterThanOrEqual(0)
    expect(clamped[1]).toBeLessThanOrEqual(1)
    expect(at(clamped, 0.2)).toBeCloseTo(0.9, 4)
  })
})
