import { describe, expect, it } from 'vitest'
import { parseScene, serializeScene, type SceneDoc } from '../scene'
import { layerSceneInfo } from './ops'
import { applyMood2d } from './moods'
import { groundOf, sceneShadows, shadowBudget, SpriteOccluderSchema } from './shadows'
import { defaultOccluder, sceneBlocksLight, setSceneShadows, shadowsCanShow } from './shadow-ops'
import { LAYERS_GUIDE } from './guide'
import { SHADOWS_2D_GUIDE } from './shadows-guide'

const scene = (fields: Record<string, unknown>): SceneDoc => {
  const parsed = parseScene(JSON.stringify({ format: 'foliage.scene', mode: '2d', ...fields }))
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}

describe('2D shadows: format', () => {
  it('scenes made before them have none and save none', () => {
    const old = scene({
      environment: { ambientColor: '#334455', ambientIntensity: 0.3, light2d: {} },
      layers: [{ id: 'world', light: true }],
      entities: [
        { id: 'lamp', components: { light: { kind: 'point', intensity: 1, range: 6 } } },
        { id: 'hero', components: { sprite: { image: 'hero.png', shadow: {} } } },
      ],
    })
    expect(sceneShadows(old.environment)).toBeNull()
    const text = serializeScene(old)
    expect(text).not.toMatch(/"shadows"|"occluder"|"mode": "(?:drop|lights)"|"blocksLight"/)
  })

  it('reads every field a file can hold', () => {
    const doc = scene({
      environment: { light2d: { shadows: { softness: 0.2, darkness: 0.4, quality: 'low' } } },
      layers: [{ id: 'world', light: true }],
      entities: [
        { id: 'lamp', components: { light: { kind: 'point', shadows: false } } },
        { id: 'tree', components: { sprite: { image: 't.png', occluder: { shape: 'box' }, shadow: { mode: 'lights' } } } },
      ],
    })
    expect(sceneShadows(doc.environment)).toEqual({ on: true, softness: 0.2, darkness: 0.4, quality: 'low' })
    expect(doc.entities[0]!.components.light!.shadows).toBe(false)
    expect(doc.entities[1]!.components.sprite!.occluder).toEqual({ shape: 'box', size: [0.6, 0.3] })
    expect(doc.entities[1]!.components.sprite!.shadow!.mode).toBe('lights')
    expect(SpriteOccluderSchema.safeParse({ shape: 'circle' }).success).toBe(false)
    expect(SpriteOccluderSchema.safeParse({ size: [2, 0.5] }).success).toBe(true)
  })

  it('budgets: 3 lights at Low, 6 above; auto follows the scene', () => {
    expect(shadowBudget('auto', 'low').lights).toBe(3)
    expect(shadowBudget('auto', 'high').lights).toBe(6)
    expect(shadowBudget('medium', 'low').lights).toBe(6)
    expect(shadowBudget(undefined, 'medium').lights).toBe(6)
  })

  it('knows which way shadows fall on the ground', () => {
    expect(groundOf({ gravity: [0, -9.81, 0] })).toBe('side')
    expect(groundOf({ gravity: [0, 0, 0] })).toBe('top')
    expect(groundOf({ gravity: [0, -9.81, 0], sort2d: 'feet' })).toBe('top')
    expect(layerSceneInfo(scene({ gravity: [0, 0, 0] })).ground).toBe('top')
    expect(defaultOccluder('top').shape).toBe('box')
    expect(defaultOccluder('side').shape).toBe('art')
  })
})

describe('2D shadows: edits', () => {
  it('turning them on moves an old scene to 2D light units without changing its look', () => {
    const old = scene({ environment: { ambientIntensity: Math.PI }, entities: [{ id: 'lamp', components: { light: { kind: 'point', intensity: Math.PI * 2 } } }] })
    const on = setSceneShadows(old, { on: true })
    expect(on.layers).toBeDefined()
    expect(on.environment.ambientIntensity).toBeCloseTo(1, 3)
    expect(on.entities[0]!.components.light!.intensity).toBeCloseTo(2, 3)
    expect(sceneShadows(on.environment)).toMatchObject({ on: true, softness: 0.5, darkness: 0.75, quality: 'auto' })
    const softer = setSceneShadows(on, { softness: 0.9 })
    expect(softer.environment.light2d!.shadows).toMatchObject({ on: true, softness: 0.9 })
    const off = setSceneShadows(softer, { on: false })
    expect(sceneShadows(off.environment)).toBeNull()
    expect(off.environment.light2d!.shadows!.softness).toBe(0.9)
  })

  it('shadows show only where a layer that moves with the world is lit', () => {
    expect(shadowsCanShow(scene({ layers: [{ id: 'world' }] }))).toBe(false)
    expect(shadowsCanShow(scene({ layers: [{ id: 'world', light: true }] }))).toBe(true)
    expect(shadowsCanShow(scene({ layers: [{ id: 'far', light: true, parallax: [0.5, 0.5] }] }))).toBe(false)
  })

  it('Night and Cave turn them on; other moods leave them as they are', () => {
    const base = scene({ entities: [] })
    expect(sceneShadows(applyMood2d(base, '2d-night').environment)?.on).toBe(true)
    expect(sceneShadows(applyMood2d(base, '2d-cave').environment)?.on).toBe(true)
    expect(sceneShadows(applyMood2d(base, '2d-dusk').environment)).toBeNull()
    const off = setSceneShadows(base, { on: false, softness: 0.8 })
    expect(applyMood2d(off, '2d-cave').environment.light2d!.shadows).toMatchObject({ on: true, softness: 0.8 })
    expect(applyMood2d(off, '2d-day').environment.light2d!.shadows!.on).toBe(false)
  })

  it('the guide tells the AI every field, game code and a worked example', () => {
    for (const word of ['"shadows"', 'occluder', '"mode": "lights"', 'blocksLight', 'entity.light.shadows', 'entity.sprite.occluder', 'torch-lit dungeon']) expect(SHADOWS_2D_GUIDE).toContain(word)
    // The layers topic points to it (and to wind and water) instead of holding it.
    for (const topic of ['engine_reference("light2d-shadows")', 'engine_reference("wind")', 'engine_reference("water")']) expect(LAYERS_GUIDE).toContain(topic)
    expect(LAYERS_GUIDE).not.toContain('torch-lit dungeon.**')
  })
})

describe('2D shadows: what blocks light', () => {
  const blank = (entities: unknown[]) => scene({ layers: [{ id: 'world', light: true }], entities })
  it('a marked sprite or a tile map whose walls block light counts; plain sprites do not', () => {
    expect(sceneBlocksLight(blank([{ id: 'a', components: { sprite: { image: 'a.png' } } }]), () => true)).toBe(false)
    expect(sceneBlocksLight(blank([{ id: 'a', components: { sprite: { image: 'a.png', occluder: {} } } }]), () => false)).toBe(true)
    const map = blank([{ id: 'm', components: { tilemap: { file: 'tilemaps/a.tilemap.json' } } }])
    expect(sceneBlocksLight(map, () => true)).toBe(true)
    expect(sceneBlocksLight(map, () => false)).toBe(false)
    // A map not loaded yet counts as blocking (no note that might be wrong).
    expect(sceneBlocksLight(map, () => null)).toBe(true)
  })
})
