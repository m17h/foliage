import { Color, DirectionalLight, Object3D, PerspectiveCamera, Vector3 } from 'three'
import { SunLight } from 'three/addons/lights/SunLight.js'
import { describe, expect, it } from 'vitest'
import { QUALITY_LEVELS } from '@shared/look/schema'
import { builtinPixels } from '../materials/builtin-textures'
import { BUILTIN_MATERIALS } from '@shared/material'
import { fogDensityFor, groundFogFor } from './fog'
import { fbmTile, worleyTile } from './noise'
import { bloomStrength, gradeParams, QUALITY, whiteBalance } from './settings'
import { SkyDome, type SkyUniformInput } from './sky'
import { findSunLight } from './world-look'

describe('quality levels', () => {
  it('scale the expensive parts up from low to high', () => {
    const [low, medium, high] = QUALITY_LEVELS.map((q) => QUALITY[q])
    expect(low!.ao).toBe(false)
    expect(low!.msaa).toBe(0)
    expect(low!.fxaa).toBe(true)
    for (const key of ['shadowMapSize', 'cascadeDistance', 'bloomLevels', 'aoSamples', 'envSize'] as const) {
      expect(medium![key]).toBeGreaterThanOrEqual(low![key])
      expect(high![key]).toBeGreaterThanOrEqual(medium![key])
    }
  })
})

describe('color grading', () => {
  it('leaves the picture alone with no grade and centered sliders', () => {
    const g = gradeParams({ grade: 'none', temperature: 0, tint: 0, contrast: 0, saturation: 0 })
    expect(g.whiteBalance.map((v) => +v.toFixed(6))).toEqual([1, 1, 1])
    expect(g.lift).toEqual([0, 0, 0])
    expect(g.gamma).toEqual([1, 1, 1])
    expect(g.gain).toEqual([1, 1, 1])
    expect(g.contrast).toBe(0)
    expect(g.saturation).toBe(0)
  })

  it('keeps brightness when warming or cooling', () => {
    for (const [t, m] of [[1, 0], [-1, 0], [0.5, 0.5], [0, -1]] as const) {
      const [r, g, b] = whiteBalance(t, m)
      expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(1, 6)
    }
    expect(whiteBalance(1, 0)[0]).toBeGreaterThan(whiteBalance(1, 0)[2])
  })

  it('adds the sliders to the named grade', () => {
    const noir = gradeParams({ grade: 'noir', temperature: 0, tint: 0, contrast: 0.1, saturation: 0.5 })
    expect(noir.saturation).toBe(-0.5)
    expect(noir.contrast).toBeCloseTo(0.35)
    expect(bloomStrength(0)).toBe(0)
  })
})

describe('fog numbers', () => {
  it('maps the amount to visibility: none at 0, thicker as it grows', () => {
    expect(fogDensityFor(0)).toBe(0)
    const v = (a: number) => 3.9 / fogDensityFor(a)
    expect(v(0.05)).toBeGreaterThan(2000)
    expect(v(0.15)).toBeGreaterThan(800)
    expect(v(0.15)).toBeLessThan(1600)
    expect(v(0.4)).toBeLessThan(250)
    expect(v(1)).toBeLessThan(10)
    for (let a = 0.05; a < 1; a += 0.05) expect(fogDensityFor(a + 0.05)).toBeGreaterThan(fogDensityFor(a))
  })

  it('gathers ground fog below its height', () => {
    expect(groundFogFor(0, 8)[0]).toBe(0)
    const [density, falloff] = groundFogFor(0.6, 5)
    expect(density).toBeGreaterThan(0)
    // At the fog's height the density has fallen to a tenth.
    expect(Math.exp(-falloff * 5)).toBeCloseTo(0.1, 2)
  })
})

describe('noise and built-in textures', () => {
  it('builds the cloud texture only when a procedural sky needs it', () => {
    const dome = new SkyDome()
    const input: SkyUniformInput = {
      mode: 'color', stylized: false, table: null, coverage: 1, cloudShade: 0.25,
      sunColor: new Vector3(), sunDirection: new Vector3(), moonDirection: new Vector3(),
      stars: 1, brightness: 1, top: new Color(), horizon: new Color(), flat: new Color(),
      image: null, imageRotation: 0, ground: new Vector3(),
    }
    const noise = dome.uniforms.uNoise!
    expect(noise.value).toBeNull()
    dome.update(input)
    dome.update({ ...input, mode: 'procedural', coverage: 0 })
    expect(noise.value).toBeNull()
    dome.update({ ...input, mode: 'procedural' })
    const texture = noise.value
    expect(texture.isDataTexture).toBe(true)
    dome.update({ ...input, mode: 'procedural', coverage: 0.5 })
    expect(noise.value).toBe(texture)
    dome.dispose()
  })

  it('is deterministic and tiles seamlessly', () => {
    const a = fbmTile(64, { seed: 3 })
    expect(fbmTile(64, { seed: 3 })).toEqual(a)
    expect(fbmTile(64, { seed: 4 })).not.toEqual(a)
    // The first and last columns are neighbours across the wrap: no seam bigger than inside.
    let seam = 0
    let inside = 0
    for (let y = 0; y < 64; y++) {
      seam = Math.max(seam, Math.abs(a[y * 64]! - a[y * 64 + 63]!))
      inside = Math.max(inside, Math.abs(a[y * 64 + 31]! - a[y * 64 + 32]!))
    }
    expect(seam).toBeLessThan(inside * 2 + 0.02)
    const w = worleyTile(32, { seed: 1 })
    expect(Math.min(...w)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...w)).toBeLessThanOrEqual(1)
  })

  it('makes every built-in material, the same each time', () => {
    for (const name of BUILTIN_MATERIALS) {
      const p = builtinPixels(name)
      expect(p.color.length).toBe(p.size * p.size * 4)
      // Normals point out of the surface.
      for (let i = 0; i < p.normal.length; i += 4 * 97) expect(p.normal[i + 2]!).toBeGreaterThan(127)
    }
    expect(builtinPixels('stone').color).toEqual(builtinPixels('stone').color)
  })
})

describe('the sun light and cascaded shadows', () => {
  it('finds the sun: the preferred entity, else the first directional light', () => {
    const root = new Object3D()
    const a = new DirectionalLight()
    a.userData.entityId = 'a'
    const b = new DirectionalLight()
    b.userData.entityId = 'b'
    root.add(a, b)
    expect(findSunLight(root)).toBe(a)
    expect(findSunLight(root, 'b')).toBe(b)
    a.visible = false
    expect(findSunLight(root)).toBe(b)
  })

  it('keeps cascades on the shadow-map texel grid and the same size while the camera moves and turns', () => {
    const sun = new SunLight()
    sun.position.set(0.4, 1, 0.3)
    sun.updateMatrixWorld()
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.camera.far = 140
    const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 500)
    const cascades = () => {
      camera.updateMatrixWorld()
      sun.shadow.updateMatrices(sun, camera)
      return [0, 1].map((i) => {
        const c = sun.shadow.getCamera(i)
        return { radius: c.right, center: c.position.clone() }
      })
    }
    camera.position.set(0, 2, 0)
    const first = cascades()
    // Splits cover the view up to the shadow distance, near first.
    expect(first[0]!.radius).toBeLessThan(first[1]!.radius)
    const lightDir = new Vector3().copy(sun.position).negate().normalize()
    for (let step = 1; step < 8; step++) {
      camera.position.set(step * 0.37, 2, -step * 0.53)
      camera.rotation.set(0, step * 0.4, 0)
      const now = cascades()
      for (let i = 0; i < 2; i++) {
        // Rotation-stable size: a bounding sphere of the frustum slice.
        expect(now[i]!.radius).toBeCloseTo(first[i]!.radius, 6)
        // Moves across the light only in whole texels (no shimmering).
        const texel = (2 * now[i]!.radius) / (2048 * (1 - 2 * Math.min(0.25, (Math.ceil(sun.shadow.radius) + 1) / 2048)))
        const delta = now[i]!.center.clone().sub(first[i]!.center)
        const across = delta.sub(lightDir.clone().multiplyScalar(delta.dot(lightDir)))
        const right = new Vector3(1, 0, 0).applyQuaternion(sun.shadow.getCamera(i).quaternion)
        const up = new Vector3(0, 1, 0).applyQuaternion(sun.shadow.getCamera(i).quaternion)
        for (const axis of [right, up]) {
          const texels = across.dot(axis) / texel
          expect(Math.abs(texels - Math.round(texels))).toBeLessThan(1e-3)
        }
      }
    }
  })
})

describe('shader sources', () => {
  it('use no GLSL ES 3.0 reserved words as names (a typo there fails the whole program)', async () => {
    const { skyFragment, skyVertex } = await import('./sky-shader')
    const reserved = ['flat', 'smooth', 'noperspective', 'centroid', 'sample', 'patch', 'input', 'output', 'filter', 'common', 'partition', 'active', 'superp', 'invariant', 'precise']
    for (const source of [skyFragment, skyVertex]) {
      // String.raw: in a plain template literal \b is a backspace and \s an "s", and the check matched nothing.
      for (const word of reserved) expect(source, word).not.toMatch(new RegExp(String.raw`\b(?:float|int|bool|void|[iu]?vec[234]|mat[234])\s+${word}\b`))
    }
  })
})
