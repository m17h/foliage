import { describe, expect, it } from 'vitest'
import { createEmptyScene, type Entity, type SceneDoc } from '../scene'
import type { FilterDoc } from '../filters/format'
import { baseKeyFor, baseOf, environmentValue, parseOn, withBase } from './address'
import { applyToFilter, applyToScene, planSlider, resolveTarget, withCaptures, type SliderContext } from './apply'
import { coerceSliderValue, drivenValue, parseSliders, serializeSliders, type Slider } from './format'
import { mapTargetValue } from './mapping'
import { SLIDERS_REFERENCE } from './reference'

function entity(id: string, components: Entity['components']): Entity {
  return { id, name: id, parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components }
}

const scene = (hero: string, speed: number): SceneDoc => ({ ...createEmptyScene('S'), entities: [entity(hero, { tags: ['player'], behaviors: { Runner: { speed } } })] })

const crt: FilterDoc = { format: 'foliage.filter', version: 1, label: 'CRT', enabled: true, order: 0, fragment: 'vec4 effect(vec2 uv) { return vec4(amount); }', uniforms: { amount: { type: 'number', value: 0.5, min: 0, max: 1, label: 'Strength' }, tint: { type: 'color', value: '#ffffff' } } }

const ctx = (path: string, doc: SceneDoc, extra: Partial<SliderContext> = {}): SliderContext => ({
  scenePath: path,
  doc,
  terrain: () => null,
  material: () => null,
  paramSpec: (behavior, param) => (behavior === 'Runner' && param === 'speed' ? { type: 'number', default: 6, min: 0, max: 30 } : behavior === 'Runner' ? null : undefined),
  behaviorParams: (behavior) => (behavior === 'Runner' ? { speed: { type: 'number', default: 6, min: 0, max: 30, label: 'Run speed', unit: 'm/s' }, grip: { type: 'boolean', default: true } } : undefined),
  filter: (id) => (id === 'crt' ? crt : null),
  filterIds: () => ['crt'],
  ...extra,
})

const runSpeed = (target: Partial<Slider['targets'][number]> = {}): Slider => ({ id: 'run', label: 'Run', kind: 'number', min: 0, max: 20, value: 9, targets: [{ on: 'tag:player', field: 'behaviors.Runner.speed', map: 'set', scene: '*', ...target }] })

describe('every-scene targets', () => {
  it('resolve in whichever scene is open, keeping one base per scene and object', () => {
    const slider = runSpeed({ map: 'multiply' })
    const a = planSlider({ ...slider, value: 2 }, 2, ctx('scenes/a.scene.json', scene('hero', 5)))
    expect(a.writes).toEqual([{ kind: 'entity', key: 'hero', segs: ['behaviors', 'Runner', 'speed'], value: 10 }])
    expect(a.captures).toEqual([{ target: 0, key: 'scenes/a.scene.json#hero', value: 5 }])
    const after = withCaptures(slider, a.captures)
    const b = planSlider({ ...after, value: 2 }, 2, ctx('scenes/b.scene.json', scene('hero', 7)))
    expect(b.captures).toEqual([{ target: 0, key: 'scenes/b.scene.json#hero', value: 7 }])
    expect(b.writes[0]!.value).toBe(14)
    // The first scene's base is still its own.
    const again = planSlider({ ...withCaptures(after, b.captures), value: 3 }, 3, ctx('scenes/a.scene.json', scene('hero', 10)))
    expect(again.writes[0]!.value).toBe(15)
    expect(resolveTarget(after.targets[0]!, 0, ctx('scenes/b.scene.json', scene('hero', 7)))).toMatchObject({ everyScene: true, inOpenScene: true, scene: 'scenes/b.scene.json' })
  })

  it('an every-scene environment target keeps a base per scene too', () => {
    const on = parseOn('environment')
    if (!on.ok) throw new Error('parse')
    const t: Slider['targets'][number] = { on: 'environment', field: 'fog.amount', map: 'set', scene: '*' }
    expect(baseKeyFor(t, on.on, 'scenes/a.scene.json', '')).toBe('scenes/a.scene.json#')
    const withA = withBase(t, on.on, 'scenes/a.scene.json#', 0.2)
    expect(withA.base).toEqual({ 'scenes/a.scene.json#': 0.2 })
    expect(baseOf(withA, on.on, 'scenes/b.scene.json#').has).toBe(false)
    // Pinned targets keep their single base, as files always had.
    const pinned = withBase<Slider['targets'][number]>({ on: 'environment', field: 'fog.amount', map: 'set', scene: 'scenes/a.scene.json' }, on.on, '', 0.2)
    expect(pinned.base).toBe(0.2)
  })
})

describe('toggle + strength', () => {
  it('off gives the off value (default the min) to targets and game code, on gives the value', () => {
    const bloom: Slider = { id: 'bloom', label: 'Bloom', kind: 'number', min: 0.1, max: 1, value: 0.7, toggle: { on: false }, targets: [{ on: 'environment', field: 'look.bloom', map: 'set' }] }
    expect(drivenValue(bloom)).toBe(0.1)
    expect(drivenValue({ ...bloom, toggle: { on: false, offValue: 0 } })).toBe(0)
    expect(drivenValue({ ...bloom, toggle: { on: true } })).toBe(0.7)
    expect(mapTargetValue({ ...bloom, toggle: { on: false, offValue: 0 } }, 0.7, bloom.targets[0]!, 0.4)).toBe(0)
    const doc = createEmptyScene('S')
    const plan = planSlider({ ...bloom, toggle: { on: false, offValue: 0 } }, 0.7, ctx('s', doc))
    expect(plan.writes[0]!.value).toBe(0)
    expect(parseSliders(JSON.stringify({ sliders: [{ ...bloom, kind: 'switch', value: true }] })).ok).toBe(false)
  })
})

describe('buttons', () => {
  it('have no value in the file and drive nothing', () => {
    const parsed = parseSliders(JSON.stringify({ sliders: [{ id: 'respawn', label: 'Respawn player', kind: 'button' }] }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.doc.sliders[0]!.value).toBe(false)
    expect(serializeSliders(parsed.doc)).not.toContain('"value"')
    expect(coerceSliderValue(parsed.doc.sliders[0]!, 42)).toBe(false)
    const withTarget = parseSliders(JSON.stringify({ sliders: [{ id: 'b', label: 'B', kind: 'button', targets: [{ on: 'environment', field: 'fog.amount' }] }] }))
    expect(withTarget.ok).toBe(false)
  })

  it('old files read exactly as before (no new fields appear)', () => {
    const old = { format: 'foliage.sliders', version: 1, sliders: [{ id: 'grass', label: 'Grass', kind: 'number', min: 0, max: 2, value: 1.4, targets: [{ on: 'tag:tree', field: 'enabled', map: 'set', scene: 'scenes/main.scene.json', base: { t1: true } }] }] }
    const parsed = parseSliders(JSON.stringify(old))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(JSON.parse(serializeSliders(parsed.doc))).toEqual(old)
  })
})

describe('environment parts a scene leaves out', () => {
  it('read as their defaults and are written when driven (scene sound starts silent)', () => {
    const doc = createEmptyScene('S')
    expect(environmentValue(doc.environment, ['screen', 'scanlines'])).toEqual({ value: 0, present: false })
    expect(environmentValue(doc.environment, ['weather', 'amount']).value).toBe(0.6)
    const slider: Slider = { id: 'm', label: 'Music', kind: 'number', min: 0, max: 1, value: 0.3, targets: [{ on: 'environment', field: 'sound.musicVolume', map: 'set' }, { on: 'environment', field: 'screen.scanlines', map: 'set' }, { on: 'environment', field: 'indoor.bounce', map: 'set' }, { on: 'environment', field: 'light2d.bands', map: 'set', to: [0, 4] }] }
    const plan = planSlider(slider, 0.3, ctx('s', doc))
    expect(plan.problems).toEqual([])
    const next = applyToScene(doc, plan.writes)
    expect(next.environment.sound).toMatchObject({ musicVolume: 0.3, automatic: false, ambience: 'none' })
    expect(next.environment.screen?.scanlines).toBe(0.3)
    expect(next.environment.indoor?.bounce).toBe(0.3)
    expect(next.environment.light2d?.bands).toBe(1)
  })
})

describe('screen filter targets', () => {
  it('drive a uniform (or a bare name) and enabled; a wrong field lists what is there', () => {
    const doc = createEmptyScene('S')
    const r = resolveTarget({ on: 'filter:crt', field: 'amount', map: 'set' }, 0, ctx('s', doc))
    expect(r).toMatchObject({ kind: 'filter', segs: ['uniforms', 'amount'], file: 'filters/crt.filter.json', info: { type: 'number', min: 0, max: 1 } })
    expect(r.matches[0]).toMatchObject({ key: 'crt', value: 0.5, label: 'CRT strength' })
    expect(resolveTarget({ on: 'filter:crt', field: 'wobble', map: 'set' }, 0, ctx('s', doc)).error).toContain('Fields: enabled, uniforms.amount, uniforms.tint')
    expect(resolveTarget({ on: 'filter:nope', field: 'amount', map: 'set' }, 0, ctx('s', doc)).error).toContain('Filters: crt')
    const slider: Slider = { id: 'c', label: 'CRT', kind: 'number', min: 0, max: 1, value: 0.9, targets: [{ on: 'filter:crt', field: 'uniforms.amount', map: 'set' }, { on: 'filter:crt', field: 'enabled', map: 'set', to: [false, true] }] }
    const plan = planSlider(slider, 0.9, ctx('s', doc))
    const next = applyToFilter(crt, 'crt', plan.writes)
    expect(next.uniforms.amount!.value).toBe(0.9)
    expect(next.enabled).toBe(true)
    expect(applyToFilter(crt, 'crt', planSlider({ ...slider, value: 0.1 }, 0.1, ctx('s', doc)).writes).enabled).toBe(false)
    // Out of range is kept inside the uniform's own range.
    expect(applyToFilter(crt, 'crt', planSlider({ ...slider, max: 4, value: 3 }, 3, ctx('s', doc)).writes).uniforms.amount!.value).toBe(1)
  })
})

describe('answers for the AI', () => {
  it('a parameter that does not exist is answered with the real ones', () => {
    const r = resolveTarget({ on: 'tag:player', field: 'behaviors.Runner.sped', map: 'set' }, 0, ctx('s', scene('hero', 5)))
    expect(r.error).toBe('The behavior "Runner" has no parameter "sped". Its parameters: speed (Run speed, number 0–30 m/s, default 6); grip (on/off).')
  })

  it('the reference covers the kinds, every scene, filters, the verify loop and what fights a slider', () => {
    for (const words of ['kind: number (default) | switch | color | choice | text | button', 'Two views', 'copies:<file.object.json>', 'every scene', 'filter:<id>', 'Check it works', 'Things that fight a slider', 'onPress', 'TopDownCharacter walkSpeed', 'toggle']) expect(SLIDERS_REFERENCE).toContain(words)
  })
})
