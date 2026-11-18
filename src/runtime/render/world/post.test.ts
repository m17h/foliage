import { describe, expect, it } from 'vitest'
import { POST_SHADERS } from './post'

const RESERVED = ['flat', 'smooth', 'noperspective', 'centroid', 'sample', 'patch', 'input', 'output', 'filter', 'common', 'partition', 'active', 'superp', 'invariant', 'precise']

describe('post stack shaders', () => {
  // The AO pass and its blur run at half resolution, so their pixel centres fall exactly on the
  // borders between full-resolution depth texels. A filtered lookup there (texture2D) picks either
  // side by rounding, which drew dark horizontal and vertical stripes at fixed screen rows across
  // flat ground and walls. Every depth read must name one texel.
  it('read the depth in the half-resolution AO passes one definite texel at a time', () => {
    for (const source of [POST_SHADERS.ao, POST_SHADERS.blur]) {
      expect(source).not.toMatch(/texture2D\(\s*tDepth/)
      expect(source).not.toMatch(/texture\(\s*tDepth/)
      expect(source).toMatch(/texelFetch\(\s*tDepth/)
    }
  })

  it('turn the AO samples by a 4x4 tile holding all 16 steps once (the 4x4 blur averages it out)', () => {
    const match = POST_SHADERS.ao.match(/int\[\s*16\s*\]\(([^)]*)\)/)
    expect(match).not.toBeNull()
    const steps = match![1]!.split(',').map((s) => Number(s.trim()))
    expect([...steps].sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i))
    // Each 2x2 quarter of the tile spreads its steps over the whole range (no clumps of similar turns).
    for (const [qx, qy] of [[0, 0], [2, 0], [0, 2], [2, 2]] as const) {
      const quarter = [0, 1].flatMap((y) => [0, 1].map((x) => steps[(qy + y) * 4 + qx + x]!))
      expect(Math.max(...quarter) - Math.min(...quarter)).toBeGreaterThanOrEqual(8)
    }
  })

  it('blur against the surface the centre lies on, not its depth alone (ground seen at a low angle)', () => {
    expect(POST_SHADERS.blur).toMatch(/expected/)
    expect(POST_SHADERS.blur).toMatch(/abs\(\s*z - expected\s*\)/)
  })

  it('keep the output dither in the final pass (smooth skies and fog in 8 bits)', () => {
    expect(POST_SHADERS.final).toMatch(/s \+= \( n - 0\.5 \) \/ 255\.0/)
  })

  it('use no GLSL ES 3.0 reserved words as names', () => {
    for (const [name, source] of Object.entries(POST_SHADERS)) {
      for (const word of RESERVED) {
        expect(source, `${name}: ${word}`).not.toMatch(new RegExp(String.raw`\b(?:float|int|bool|void|[iu]?vec[234]|mat[234])\s+${word}\b`))
      }
    }
  })
})
