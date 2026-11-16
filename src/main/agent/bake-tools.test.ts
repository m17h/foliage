import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { BAKE_GUIDE, buildEngineGuideFile } from '../../shared/agent-guide'
import { bakeMany, bakeToolLabels, bakeToolSchemas, bakeTools } from './bake-tools'

describe('bake tools', () => {
  it('accept a minimal call and typed settings, reject unknown settings', () => {
    const create = z.object(bakeToolSchemas.model_to_pixel_art)
    expect(create.safeParse({ model: 'assets/hero.glb' }).success).toBe(true)
    expect(create.safeParse({ model: 'assets/hero.glb', settings: { view: 'topdown', directions: 8, height: 32 } }).success).toBe(true)
    expect(create.safeParse({ model: 'assets/hero.glb', settings: { directions: 3 } }).success).toBe(false)
    expect(create.safeParse({ model: 'assets/hero.glb', settings: { colour: 'red' } }).success).toBe(false)
  })

  it('bakes many models in one call with shared settings under their own', async () => {
    const calls: unknown[] = []
    const invoke = (async (_m: string, p: { model: string }) => {
      calls.push(p)
      if (p.model.includes('broken')) throw new Error('no such model')
      return { text: `baked ${p.model}`, images: [{ base64: 'AA', mimeType: 'image/png' }, { base64: 'BB', mimeType: 'image/png' }] }
    }) as never
    const r = await bakeMany(invoke, [{ model: 'a.glb', settings: { height: 40 } }, { model: 'broken.glb' }, { model: 'c.glb', name: 'sprites/c' }], { view: 'topdown', directions: 1, height: 20 })
    expect(calls).toEqual([
      { model: 'a.glb', name: undefined, settings: { view: 'topdown', directions: 1, height: 40 } },
      { model: 'broken.glb', name: undefined, settings: { view: 'topdown', directions: 1, height: 20 } },
      { model: 'c.glb', name: 'sprites/c', settings: { view: 'topdown', directions: 1, height: 20 } },
    ])
    expect(r.isError).toBeUndefined()
    expect(r.content.filter((c) => c.type === 'image')).toHaveLength(2) // one picture per baked model
    expect((r.content[0] as { text: string }).text).toContain('Baked 2 of 3')
    expect(bakeToolLabels({ models: [{}, {}] }).model_to_pixel_art).toBe('Pixel art from 2 models')
  })

  it('changing a recipe takes null to restore a default', () => {
    const adjust = z.object(bakeToolSchemas.model_to_pixel_art)
    expect(adjust.safeParse({ recipe: 'a.bake.json', settings: { height: null, shading: 'soft' } }).success).toBe(true)
  })

  it('touch-ups are pixel triples', () => {
    const touch = z.object(bakeToolSchemas.baked_pixel_art)
    expect(touch.safeParse({ recipe: 'a.bake.json', animation: 'Walk', frame: 2, pixels: [[3, 4, '#ff0000'], [5, 5, '']] }).success).toBe(true)
  })

  it('one tool bakes or changes a recipe; the other looks or touches up, each to its editor method', async () => {
    const calls: [string, unknown][] = []
    const invoke = (async (m: string, params: unknown) => { calls.push([m, params]); return { text: 'ok', images: [] } }) as never
    const tools = Object.fromEntries(bakeTools(invoke).map((t) => [t.name, t.handler as (a: unknown, e: unknown) => Promise<{ isError?: boolean }>]))
    await tools.model_to_pixel_art!({ model: 'a.glb', settings: { height: null, view: 'side' } }, {})
    await tools.model_to_pixel_art!({ recipe: 'a.bake.json', settings: { height: null } }, {})
    await tools.baked_pixel_art!({ recipe: 'a.bake.json', animation: 'walk', stability: true }, {})
    await tools.baked_pixel_art!({ recipe: 'a.bake.json', animation: 'walk', frame: 1, clear: true }, {})
    expect(calls.map(([m]) => m)).toEqual(['bake.create', 'bake.update', 'bake.preview', 'bake.touchUp'])
    expect(calls[0]![1]).toMatchObject({ settings: { view: 'side' } })
    expect((calls[0]![1] as { settings: object }).settings).not.toHaveProperty('height')
    expect(calls[1]![1]).toEqual({ recipe: 'a.bake.json', settings: { height: null } })
    expect((await tools.baked_pixel_art!({ recipe: 'a.bake.json', frame: 1, pixels: [] }, {})).isError).toBe(true)
    expect((await tools.model_to_pixel_art!({ recipe: 'a.bake.json', model: 'a.glb', settings: {} }, {})).isError).toBe(true)
    expect(calls).toHaveLength(4)
    expect(bakeToolLabels({ recipe: 'a/b.bake.json' }).model_to_pixel_art).toBe('Adjust pixel art "b.bake.json"')
  })

  it('labels name the file, and the guide is short and part of the reference', () => {
    expect(bakeToolLabels({ model: 'assets/models/hero.glb' }).model_to_pixel_art).toBe('Pixel art from "hero.glb"')
    expect(BAKE_GUIDE).toContain('model_to_pixel_art')
    expect(BAKE_GUIDE.length).toBeLessThan(1800)
    expect(buildEngineGuideFile()).toContain(BAKE_GUIDE)
  })
})
