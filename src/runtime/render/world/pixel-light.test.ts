import { ShaderChunk } from 'three'
import { describe, expect, it } from 'vitest'
import { bandLights, injectPixelLight, setPixelLightTones, worldPixelLightUniforms } from './pixel-light'

describe('stepped light for the 3D pixel look', () => {
  it('bands every kind of direct light with its own base color, before its light equation', () => {
    const chunk = ShaderChunk.lights_fragment_begin
    for (const light of ['pointLight', 'spotLight', 'directionalLight']) {
      expect(chunk).toContain(`worldPixelBand( directLight, ${light}.color, geometryNormal );`)
    }
    // Each RE_Direct call follows its band, inside the define.
    const calls = chunk.split('RE_Direct( directLight,').length - 1
    const bands = chunk.split('worldPixelBand( directLight,').length - 1
    expect(bands).toBe(calls)
    expect(ShaderChunk.lights_pars_begin).toContain('void worldPixelBand(')
  })

  it('leaves a chunk without direct lights as it is', () => {
    expect(bandLights('vec3 a = vec3( 1.0 );')).toBe('vec3 a = vec3( 1.0 );')
  })

  it('is on for a material only through the default compile hook, and off until a pixel-look scene draws', () => {
    const shader = { uniforms: {} as Record<string, { value: unknown }>, defines: { WORLD_EXTRAS: 2 }, fragmentShader: 'void main() {}' }
    injectPixelLight(shader)
    injectPixelLight(shader)
    expect(shader.fragmentShader.match(/#define WORLD_PIXEL_LIGHT/g)).toHaveLength(1)
    expect(shader.uniforms.worldPixelLight).toBe(worldPixelLightUniforms.worldPixelLight)
    expect(worldPixelLightUniforms.worldPixelLight.value.x).toBe(0)
    setPixelLightTones(4)
    expect(worldPixelLightUniforms.worldPixelLight.value.x).toBe(4)
    setPixelLightTones(0)
  })
})
