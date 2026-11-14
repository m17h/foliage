import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { BAKE_GUIDE, buildEngineGuideFile } from '../../shared/agent-guide'
import { bakeToolLabels, bakeToolSchemas } from './bake-tools'

describe('bake tools', () => {
  it('accept a minimal call and typed settings, reject unknown settings', () => {
    const create = z.object(bakeToolSchemas.model_to_pixel_art)
    expect(create.safeParse({ model: 'assets/hero.glb' }).success).toBe(true)
    expect(create.safeParse({ model: 'assets/hero.glb', settings: { view: 'topdown', directions: 8, height: 32 } }).success).toBe(true)
    expect(create.safeParse({ model: 'assets/hero.glb', settings: { directions: 3 } }).success).toBe(false)
    expect(create.safeParse({ model: 'assets/hero.glb', settings: { colour: 'red' } }).success).toBe(false)
  })

  it('adjust takes null to restore a default', () => {
    const adjust = z.object(bakeToolSchemas.adjust_pixel_art)
    expect(adjust.safeParse({ recipe: 'a.bake.json', settings: { height: null, shading: 'soft' } }).success).toBe(true)
  })

  it('touch-ups are pixel triples', () => {
    const touch = z.object(bakeToolSchemas.touch_up_pixel_art)
    expect(touch.safeParse({ recipe: 'a.bake.json', animation: 'Walk', frame: 2, pixels: [[3, 4, '#ff0000'], [5, 5, '']] }).success).toBe(true)
  })

  it('labels name the file, and the guide is short and part of the reference', () => {
    expect(bakeToolLabels({ model: 'assets/models/hero.glb' }).model_to_pixel_art).toBe('Pixel art from "hero.glb"')
    expect(BAKE_GUIDE).toContain('model_to_pixel_art')
    expect(BAKE_GUIDE.length).toBeLessThan(1800)
    expect(buildEngineGuideFile()).toContain(BAKE_GUIDE)
  })
})
