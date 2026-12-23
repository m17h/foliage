import { afterEach, describe, expect, it } from 'vitest'
import { MeshBasicMaterial, MeshStandardMaterial, ShaderMaterial, type WebGLProgramParametersWithUniforms } from 'three'
import { setWetnessSink } from '../effects/wetness'
import { applyExtras, neededExtras, needExtra, resetExtras, shaderHas } from './extras'
import { injectSurfaceFeatures } from './surfaces/features'
import { setSurfaceWetness } from './surfaces/wetness'
import { injectWorldFog } from './world/fog'
import { setPixelLight } from './world/pixel-light'

const shader = (defines?: Record<string, unknown>) =>
  ({ uniforms: {}, defines, vertexShader: '#include <common>\nvoid main() {\n#include <project_vertex>\n}', fragmentShader: '#include <common>\nvoid main() {\n#include <lights_physical_fragment>\n#include <lights_fragment_end>\n}' }) as unknown as WebGLProgramParametersWithUniforms

afterEach(() => {
  setPixelLight(null)
  setSurfaceWetness(0)
  resetExtras()
})

describe('extras of lit shaders', () => {
  it('are left out until something uses them', () => {
    const material = new MeshStandardMaterial()
    const version = material.version
    applyExtras(material)
    expect(material.version).toBe(version)
    const plain = shader(material.defines)
    injectWorldFog(plain)
    injectSurfaceFeatures(plain, { decals: false, ground: null, wet: true })
    expect(plain.fragmentShader).toBe(shader().fragmentShader)
    // Their values are there all the same: a material may be drawn with a shader that has them.
    expect(plain.uniforms).toHaveProperty('worldIndoor')
  })

  it('come to every lit material once used, once, and stay', () => {
    setPixelLight({ tones: 4, texture: 0, pixelSize: 0.05, ortho: true })
    const material = new MeshStandardMaterial()
    applyExtras(material)
    const version = material.version
    applyExtras(material)
    expect(material.version).toBe(version)
    expect(shaderHas({ defines: material.defines }, 'pixels')).toBe(true)
    expect(shaderHas({ defines: material.defines }, 'wet')).toBe(false)
    const s = shader(material.defines)
    injectWorldFog(s)
    expect(s.fragmentShader).toContain('#define WORLD_PIXEL_LIGHT')
    expect(s.fragmentShader).not.toContain('#define WORLD_INDOOR')
    setPixelLight(null)
    expect(neededExtras()).not.toBe(0)
  })

  it('wet weather comes with the first rain', () => {
    setWetnessSink(null)
    setSurfaceWetness(0)
    expect(neededExtras()).toBe(0)
    setSurfaceWetness(0.4)
    const material = new MeshStandardMaterial()
    applyExtras(material)
    const s = shader(material.defines)
    injectSurfaceFeatures(s, { decals: false, ground: null, wet: true })
    expect(s.fragmentShader).toContain('uSurfWeather')
  })

  it('leave unlit materials alone, and defines that several materials share', () => {
    needExtra('indoor')
    const basic = new MeshBasicMaterial()
    applyExtras(basic)
    expect(basic.version).toBe(0)
    const defines = { MINE: 1 }
    const [a, b] = [0, 1].map(() => Object.assign(new ShaderMaterial({ lights: true }), { defines }))
    applyExtras(a!)
    applyExtras(b!)
    expect(defines).toEqual({ MINE: 1 })
    expect(b!.version).toBe(1)
    // A game that sets its own defines later keeps the extras.
    a!.defines = { MINE: 2 }
    applyExtras(a!)
    expect(a!.defines).toMatchObject({ MINE: 2 })
    expect(shaderHas(a!, 'indoor')).toBe(true)
  })
})
