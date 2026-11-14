import { describe, expect, it } from 'vitest'
import { parseScene, serializeScene, type SceneDoc } from '../scene'
import { defaultLayers, depthToParallax, implicitLayers, Layer2DSchema, parallaxToDepth } from './format'
import { addLayer, checkLayers, defaultLayerId, entityLayers, isLayered, layerSceneInfo, moveLayer, removeLayer, setEntitiesLayer, uniqueLayerId, updateLayer, use2dLightUnits, uses2dLightUnits, weatherLayerId, withLayers } from './ops'
import { applyMood2d, MOOD_WASH_ID, MOODS_2D } from './moods'
import { LAYERS_GUIDE } from './guide'

const entity = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, ...extra })
const scene = (fields: Record<string, unknown>): SceneDoc => {
  const parsed = parseScene(JSON.stringify({ format: 'foliage.scene', mode: '2d', ...fields }))
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}

describe('layer format', () => {
  it('fills in defaults and keeps old scenes without layers', () => {
    const layer = Layer2DSchema.parse({ id: 'far-hills' })
    expect(layer).toMatchObject({ visible: true, locked: false, opacity: 1, tint: '#ffffff', mix: 'normal', parallax: [1, 1], drift: [0, 0], repeat: 'none', light: false })
    const old = scene({ entities: [entity('a')] })
    expect(old.layers).toBeUndefined()
    expect(isLayered(old)).toBe(false)
    expect(serializeScene(old)).not.toContain('"layers"')
  })

  it('opens a scene made before layers unchanged: no layers written, the old drawing path', () => {
    const before = {
      format: 'foliage.scene',
      mode: '2d',
      environment: { background: '#15203a', ambientColor: '#9aa5dc', ambientIntensity: 1.5 },
      entities: [entity('ground', { components: { sprite: { image: 'g.sprite.json', lit: true } } }), entity('lamp', { components: { light: { kind: 'point', intensity: 6, range: 8 } } })],
    }
    const parsed = parseScene(JSON.stringify(before))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(sceneHasNoLayerFields(parsed.doc)).toBe(true)
    expect(layerSceneInfo(parsed.doc).layers).toBeUndefined()
    // Saving writes no layer fields at all.
    const text = serializeScene(parsed.doc)
    expect(text).not.toMatch(/"layers?"|"softness"|"flicker"|"mix"|"glow"|"screen"|"light2d"/)
  })

  it('rejects bad layer ids, duplicates and unknown layers with a clear message', () => {
    expect(parseScene(JSON.stringify({ format: 'foliage.scene', mode: '2d', layers: [{ id: 'Far Hills' }] })).ok).toBe(false)
    const dup = parseScene(JSON.stringify({ format: 'foliage.scene', mode: '2d', layers: [{ id: 'a' }, { id: 'a' }] }))
    expect(dup.ok ? '' : dup.error).toMatch(/unique/)
    const unknown = parseScene(JSON.stringify({ format: 'foliage.scene', mode: '2d', layers: [{ id: 'world' }], entities: [entity('x', { layer: 'sky' })] }))
    expect(unknown.ok ? '' : unknown.error).toMatch(/layer "sky", which the scene does not have \(its layers: world\)/)
    const noList = parseScene(JSON.stringify({ format: 'foliage.scene', mode: '2d', entities: [entity('x', { layer: 'sky' })] }))
    expect(noList.ok ? '' : noList.error).toMatch(/no "layers" list/)
  })

  it('round-trips layers, fills, per-sprite layering, 2D light fields and the screen', () => {
    const doc = scene({
      layers: [{ id: 'sky', parallax: [0, 0], fill: { kind: 'gradient', colors: ['#000000', '#ffffff'] } }, { id: 'world', light: true }],
      environment: { screen: { scanlines: 0.3 }, light2d: { bands: 3 } },
      entities: [
        entity('lamp', { components: { light: { kind: 'point', softness: 0.7, flicker: 0.2 } } }),
        entity('gem', { layer: 'world', components: { sprite: { image: 'a.png', mix: 'add', glow: { light: 2 }, shadow: {}, stack: [{ image: 'b.png' }] } } }),
      ],
    })
    const again = parseScene(serializeScene(doc))
    expect(again.ok && again.doc).toEqual(doc)
    expect(doc.layers![0]!.fill).toMatchObject({ kind: 'gradient', pixelate: true })
    expect(doc.entities[1]!.components.sprite).toMatchObject({ mix: 'add', glow: { light: 2, radius: 3, color: 'auto', halo: 1 }, shadow: { offset: [2, -2] } })
    expect(doc.environment.screen?.scanlines).toBe(0.3)
  })
})

function sceneHasNoLayerFields(doc: SceneDoc): boolean {
  return !doc.layers && doc.entities.every((e) => !e.layer)
}

describe('layer operations', () => {
  const base = () =>
    scene({
      layers: defaultLayers(),
      entities: [entity('hill', { layer: 'background' }), entity('player'), entity('lantern', { parent: 'player' }), entity('bush', { layer: 'foreground' }), entity('leaf', { parent: 'bush' })],
    })

  it('finds every object\'s layer: its own, its parent\'s, else "world"', () => {
    const map = entityLayers(base())
    expect(Object.fromEntries(map)).toEqual({ hill: 'background', player: 'world', lantern: 'world', bush: 'foreground', leaf: 'foreground' })
    expect(defaultLayerId([{ id: 'a' }, { id: 'b' }])).toBe('a')
    expect(entityLayers(scene({ entities: [entity('x')] })).get('x')).toBe('world')
  })

  it('writes out an old scene\'s implicit layer on the first change', () => {
    const old = scene({ entities: [entity('a')] })
    expect(withLayers(old).layers).toEqual(implicitLayers())
    const changed = updateLayer(old, 'world', { opacity: 0.5 })
    expect(changed.layers).toHaveLength(1)
    expect(changed.layers[0]!.opacity).toBe(0.5)
    expect(changed.entities).toBe(old.entities)
  })

  it('adds layers in front of the active one, orders and removes them', () => {
    const { doc, id } = addLayer(base(), { name: 'Mist' }, 'world')
    expect(id).toBe('mist')
    expect(doc.layers.map((l) => l.id)).toEqual(['background', 'world', 'mist', 'foreground'])
    expect(moveLayer(doc, 'mist', 0).layers.map((l) => l.id)).toEqual(['mist', 'background', 'world', 'foreground'])
    expect(moveLayer(doc, 'background', 99).layers.map((l) => l.id)).toEqual(['world', 'mist', 'foreground', 'background'])
    expect(uniqueLayerId(doc.layers, 'Mist')).toBe('mist-2')
    // Removing a layer moves its own objects to the one below.
    const removed = removeLayer(base(), 'foreground')
    expect(removed.layers.map((l) => l.id)).toEqual(['background', 'world'])
    expect(Object.fromEntries(entityLayers(removed))).toMatchObject({ bush: 'world', leaf: 'world' })
    expect(checkLayers(removed)).toBeNull()
    // Removing the default layer keeps its objects where they were drawn.
    const noWorld = removeLayer(base(), 'world', 'foreground')
    expect(Object.fromEntries(entityLayers(noWorld))).toMatchObject({ player: 'foreground', lantern: 'foreground', hill: 'background' })
    // The last layer stays.
    const one = scene({ layers: [{ id: 'only' }] })
    expect(removeLayer(one, 'only').layers).toHaveLength(1)
  })

  it('moves objects between layers, children following', () => {
    const doc = setEntitiesLayer(base(), ['player'], 'foreground')
    expect(doc.entities.find((e) => e.id === 'player')!.layer).toBe('foreground')
    expect(entityLayers(doc).get('lantern')).toBe('foreground')
    // Back to the default: the field goes away (diff-friendly).
    const back = setEntitiesLayer(doc, ['player'], 'world')
    expect(back.entities.find((e) => e.id === 'player')!.layer).toBeUndefined()
    // Unknown layer: unchanged.
    expect(setEntitiesLayer(doc, ['player'], 'nope').entities).toBe(doc.entities)
  })

  it('gives the compositor the layers, the parallax origin and the pixel scale', () => {
    const doc = scene({
      layers: defaultLayers(),
      entities: [entity('cam', { transform: { position: [3, 4, 50] }, components: { camera: { projection: 'orthographic', pixelPerfect: true, pixelsPerUnit: 32 } } })],
    })
    expect(layerSceneInfo(doc)).toMatchObject({ origin: [3, 4], pixelsPerUnit: 32 })
    expect(layerSceneInfo({ ...doc, mode: '3d' }).layers).toBeUndefined()
  })

  it('maps depth by feel to parallax and back', () => {
    expect(depthToParallax(-1)).toBe(0)
    expect(depthToParallax(0)).toBe(1)
    expect(depthToParallax(1)).toBe(2)
    expect(parallaxToDepth(0.5)).toBeCloseTo(-0.5)
  })
})

describe('2D moods', () => {
  it('applies fill light, look, lit layers and one wash layer, replacing an earlier mood', () => {
    const doc = scene({ layers: defaultLayers(), entities: [] })
    const night = applyMood2d(doc, '2d-night')
    expect(night.environment).toMatchObject({ ambientIntensity: 0.35, mood: '2d-night' })
    expect(night.environment.light2d).toBeDefined()
    expect(night.environment.look?.ao).toBe(0)
    expect(night.layers!.find((l) => l.id === 'world')!.light).toBe(true)
    expect(night.layers!.find((l) => l.id === 'background')!.light).toBe(false)
    expect(night.layers!.filter((l) => l.id === MOOD_WASH_ID)).toHaveLength(1)
    const day = applyMood2d(night, '2d-day')
    expect(day.layers!.some((l) => l.id === MOOD_WASH_ID)).toBe(false)
    expect(day.layers!.find((l) => l.id === 'world')!.light).toBe(false)
    expect(applyMood2d(applyMood2d(doc, '2d-dusk'), '2d-dusk')).toEqual(applyMood2d(doc, '2d-dusk'))
    // Every mood makes a valid scene.
    for (const mood of MOODS_2D) expect(parseScene(serializeScene(applyMood2d(doc, mood.id))).ok).toBe(true)
  })

  it('keeps a lit mood at its level when the scene has an even light, as every new 2D scene does', () => {
    const sun = entity('sun', { components: { light: { kind: 'directional', intensity: 2.6 } } })
    const lamp = entity('lamp', { components: { light: { kind: 'point', intensity: 4 } } })
    const doc = scene({ layers: defaultLayers(), entities: [sun, lamp] })
    const level = (d: SceneDoc) => d.environment.ambientIntensity + d.entities.find((e) => e.id === 'sun')!.components.light!.intensity
    for (const id of ['2d-dusk', '2d-night', '2d-cave']) {
      const mood = MOODS_2D.find((m) => m.id === id)!
      const lit = applyMood2d(doc, id)
      // Open ground gets the mood's level, not the level plus the old sun.
      expect(level(lit)).toBeCloseTo(mood.ambientIntensity, 2)
      expect(lit.entities.find((e) => e.id === 'sun')!.components.light!.intensity).toBeLessThanOrEqual(mood.ambientIntensity * 0.3 + 0.001)
      // Applying it again, or after another mood, lands on the same level.
      expect(level(applyMood2d(lit, id))).toBeCloseTo(mood.ambientIntensity, 2)
      expect(level(applyMood2d(applyMood2d(lit, '2d-cave'), id))).toBeCloseTo(mood.ambientIntensity, 2)
      expect(parseScene(serializeScene(lit)).ok).toBe(true)
    }
    // Lamps are what a mood is lit by: only moved to 2D units (4 / pi), never turned down.
    const cave = applyMood2d(doc, '2d-cave')
    expect(cave.entities.find((e) => e.id === 'lamp')!.components.light!.intensity).toBeCloseTo(4 / Math.PI, 2)
    // An unlit mood shows the art as drawn and leaves lights alone.
    const day = applyMood2d(doc, '2d-day')
    expect(day.environment.ambientIntensity).toBe(1)
    expect(day.entities.find((e) => e.id === 'sun')!.components.light!.intensity).toBeCloseTo(2.6 / Math.PI, 2)
  })

  it('is documented in the reference topic with a worked example that parses', () => {
    expect(LAYERS_GUIDE).toContain('"layers"')
    const json = /```json\n([\s\S]*?)```/.exec(LAYERS_GUIDE)![1]!
    const parsed = parseScene(JSON.stringify({ format: 'foliage.scene', mode: '2d', ...JSON.parse(`{${json}}`) }))
    expect(parsed.ok ? '' : parsed.error).toBe('')
  })
})

describe('2D light units', () => {
  it('moves a scene to 1 = as drawn once, when light first comes on', () => {
    const doc = scene({
      layers: defaultLayers(),
      environment: { background: '#000000', ambientColor: '#ffffff', ambientIntensity: Math.PI },
      entities: [{ id: 'lamp', name: 'Lamp', transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { light: { kind: 'point', intensity: 2 * Math.PI } } }],
    })
    expect(uses2dLightUnits(doc)).toBe(false)
    // Changing other fields leaves the units alone.
    expect(uses2dLightUnits(updateLayer(doc, 'world', { opacity: 0.5 }))).toBe(false)
    const lit = updateLayer(doc, 'world', { light: true })
    expect(uses2dLightUnits(lit)).toBe(true)
    expect(lit.environment.ambientIntensity).toBeCloseTo(1, 3)
    expect(lit.entities[0]!.components.light!.intensity).toBeCloseTo(2, 3)
    // Once in 2D units nothing is converted again.
    expect(use2dLightUnits(lit)).toBe(lit)
    expect(updateLayer(updateLayer(lit, 'world', { light: false }), 'world', { light: true }).environment.ambientIntensity).toBeCloseTo(1, 3)
    expect(parseScene(serializeScene(lit)).ok).toBe(true)
  })
})

describe('weather layer', () => {
  it('is the front-most layer that draws objects as they are', () => {
    const layers = [...defaultLayers(), { ...defaultLayers()[0]!, id: 'mist', mix: 'screen' as const, opacity: 0.4 }, { ...defaultLayers()[0]!, id: 'dusk', fill: { kind: 'color' } as never }]
    expect(weatherLayerId(layers)).toBe('foreground')
    expect(weatherLayerId([{ ...defaultLayers()[0]!, id: 'only', mix: 'multiply' as const }])).toBe('only')
  })
})
