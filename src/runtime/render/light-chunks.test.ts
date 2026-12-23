import { expect, it } from 'vitest'
import { ShaderChunk } from 'three'
import './light-chunks'

// Another version of three may write its light loop otherwise: these say so.
it('every light of the shader is skipped where it does not reach', () => {
  const chunk = ShaderChunk.lights_fragment_begin
  const calls = chunk.match(/RE_Direct\( directLight,/g)!.length
  expect(calls).toBeGreaterThanOrEqual(4)
  expect(chunk.match(/if \( directLight\.visible \) \{\s*RE_Direct\( directLight,/g)).toHaveLength(calls)
})

it('lamps without shadows are gone through in a loop, those with shadows one by one', () => {
  const chunk = ShaderChunk.lights_fragment_begin
  expect(chunk).toMatch(/#pragma unroll_loop_start\s+for \( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i \+\+ \) \{[^#]*#if defined\( USE_SHADOWMAP \)/)
  const loop = chunk.match(/#pragma unroll_loop_end\s+for \( int i = NUM_POINT_LIGHT_SHADOWS; i < NUM_POINT_LIGHTS; i \+\+ \) \{([\s\S]*?)\n\t\}\s/)
  expect(loop?.[1]).toContain('RE_Direct( directLight,')
  expect(loop![1]).not.toContain('getPointShadow')
  // Nothing goes through all of them the old way too.
  expect(chunk).not.toMatch(/i = 0; i < NUM_POINT_LIGHTS;/)
  const spots = chunk.match(/for \( int i = NUM_SPOT_LIGHT_COORDS; i < NUM_SPOT_LIGHTS; i \+\+ \) \{([\s\S]*?)\n\t\}\s/)
  expect(spots?.[1]).toContain('RE_Direct( directLight,')
  expect(spots![1]).not.toMatch(/SHADOW|MAP_INDEX|spotLightCoord/)
  expect(chunk).toMatch(/#pragma unroll_loop_start\s+for \( int i = 0; i < NUM_SPOT_LIGHT_COORDS;/)
  expect(chunk).not.toMatch(/i = 0; i < NUM_SPOT_LIGHTS;/)
})

it('dark suns reach nothing', () => {
  const chunk = ShaderChunk.lights_pars_begin
  expect(chunk.match(/light\.visible = \( light\.color != vec3\( 0\.0 \) \);/g)!.length).toBeGreaterThanOrEqual(3)
  expect(chunk).not.toContain('light.visible = true;')
})
