import { describe, expect, it } from 'vitest'
import { OrthographicCamera, PerspectiveCamera, Vector2, Vector3 } from 'three'
import { pixelGrid, pixelSnap, PostStack, POST_SHADERS } from './post'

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

describe('3D pixel art (environment.pixels)', () => {
  it('enlarges by whole screen pixels so art pixels stay square, with a spare art pixel on every side', () => {
    const grid = pixelGrid(1920, 1080, 270)
    expect(grid.scale).toBe(4)
    expect(grid.width).toBe(480 + 2)
    expect(grid.height).toBe(270 + 2)
    // The window starts one art pixel above the top: what is left reaches past the bottom.
    expect(grid.bottom).toBe(grid.height * grid.scale - grid.scale - 1080)
    // An odd window: rounded to the nearest whole scale, never below 1.
    expect(pixelGrid(1000, 700, 270).scale).toBe(3)
    expect(pixelGrid(300, 200, 270).scale).toBe(1)
    const odd = pixelGrid(1001, 701, 270)
    expect(odd.width * odd.scale).toBeGreaterThanOrEqual(1001 + 2 * odd.scale)
    expect(odd.bottom).toBeGreaterThanOrEqual(odd.scale)
  })

  it('snaps orthographic cameras to the art-pixel grid (the leftover is under half a pixel), never perspective ones', () => {
    const grid = pixelGrid(1920, 1080, 270)
    const ortho = new OrthographicCamera(-8, 8, 4.5, -4.5, 0.1, 100)
    // 9 m tall shown in 270 art pixels: 1/30 m per art pixel.
    ortho.position.set(1 / 30 * 10.25, 1 / 30 * -3.6, 10)
    ortho.updateMatrixWorld()
    const snap = pixelSnap(ortho, grid, 1080, new Vector2())
    expect(snap.x).toBeCloseTo(0.25, 5)
    expect(snap.y).toBeCloseTo(0.4, 5)
    // Turned cameras snap along their own right and up.
    ortho.position.set(0, 0, 0)
    ortho.rotation.set(-Math.PI / 4, Math.PI / 4, 0, 'YXZ')
    ortho.updateMatrixWorld()
    const right = new Vector3().setFromMatrixColumn(ortho.matrixWorld, 0)
    const back = new Vector3().setFromMatrixColumn(ortho.matrixWorld, 2)
    ortho.position.copy(back.multiplyScalar(12)).addScaledVector(right, (1 / 30) * 5.1)
    ortho.updateMatrixWorld()
    const turned = pixelSnap(ortho, grid, 1080, new Vector2())
    expect(turned.x).toBeCloseTo(0.1, 5)
    expect(turned.y).toBeCloseTo(0, 5)
    const persp = new PerspectiveCamera(50, 16 / 9, 0.1, 100)
    persp.position.set(0.123, 4.56, 7.89)
    persp.updateMatrixWorld()
    expect(pixelSnap(persp, grid, 1080, new Vector2()).toArray()).toEqual([0, 0])
  })

  it('draws outlines, inner edges and stepped shading only when the pixel look is on', () => {
    expect(POST_SHADERS.final).toMatch(/#ifdef PIXEL_LOOK[\s\S]*pixelLook\( clamp\( s, 0\.0, 1\.0 \) \)[\s\S]*#endif/)
    expect(POST_SHADERS.pixelUp).toMatch(/floor\( gl_FragCoord\.xy \/ uScale \+ uShift \)/)
  })
})

describe('post stack materials', () => {
  it('give every pass every uniform its shader declares (a missing one throws when the frame sets it)', () => {
    const stack = new PostStack() as unknown as Record<string, { uniforms: Record<string, unknown> }>
    const pairs: [string, string][] = [['final', POST_SHADERS.final], ['pixelUp', POST_SHADERS.pixelUp], ['ao', POST_SHADERS.ao], ['blur', POST_SHADERS.blur]]
    for (const [name, source] of pairs) {
      for (const [, uniform] of source.matchAll(/uniform\s+\w+\s+(\w+)\s*;/g)) expect(stack[name]!.uniforms, `${name}.${uniform}`).toHaveProperty(uniform!)
    }
    ;(stack as unknown as PostStack).dispose()
  })
})
