import { describe, expect, it } from 'vitest'
import { BoxGeometry, PlaneGeometry, SphereGeometry } from 'three'
import { BUILTIN_DECALS, DecalComponentSchema, resolveDecal } from '@shared/surface/decal'
import { BUILTIN_MATERIALS } from '@shared/material'
import { featuresKey } from './features'
import { setSurfaceWetness, surfaceWetness } from './wetness'
import { drawnLayers } from '@shared/surface/layers'
import { PRESET_INFO } from '@shared/surface/presets'
import { computeCurvature } from './mesh-shape'
import { decalPixels } from './decal-art'
import { surfacePixels } from './surface-textures'
import { richFragment, signatureKey, signatureOf } from './shader'

function curvatureOf(geometry: BoxGeometry | PlaneGeometry | SphereGeometry): Float32Array {
  const index = geometry.getIndex()
  return computeCurvature(geometry.getAttribute('position').array as Float32Array, geometry.getAttribute('normal').array as Float32Array, index ? (index.array as ArrayLike<number>) : null)
}

describe('shape data for edges and crevices', () => {
  it('finds hard edges of a box and none on a flat plane', () => {
    const box = curvatureOf(new BoxGeometry(1, 1, 1))
    for (let i = 0; i < box.length / 2; i++) expect(box[i * 2]!).toBeGreaterThan(0.5)
    const plane = curvatureOf(new PlaneGeometry(4, 4, 8, 8))
    // Inner vertices of a flat plane: no edge, no hollow.
    expect(Math.max(...Array.from(plane).filter((_, i) => i % 2 === 1))).toBeLessThan(0.05)
  })

  it('reads a sphere as convex, never hollow', () => {
    const sphere = curvatureOf(new SphereGeometry(0.5, 24, 12))
    const cavity = Array.from(sphere).filter((_, i) => i % 2 === 1)
    expect(Math.max(...cavity)).toBeLessThan(0.05)
  })
})

describe('generated textures', () => {
  it('makes every built-in decal deterministically, clear at its border', () => {
    for (const name of BUILTIN_DECALS) {
      const a = decalPixels(name, 64)
      expect(a.color.length).toBe(64 * 64 * 4)
      // Corners never show the decal's square.
      expect(a.color[3]).toBe(0)
      expect(a.color[(64 * 64 - 1) * 4 + 3]).toBe(0)
      const covered = a.color.filter((_, i) => i % 4 === 3 && a.color[i]! > 20).length
      expect(covered, name).toBeGreaterThan(30)
    }
  })

  it('gives layered textures full-range heights and stays the same run to run', () => {
    const a = surfacePixels('cobbles', 64)
    let lo = 255
    let hi = 0
    for (let i = 3; i < a.albedo.length; i += 4) {
      lo = Math.min(lo, a.albedo[i]!)
      hi = Math.max(hi, a.albedo[i]!)
    }
    expect(lo).toBe(0)
    expect(hi).toBe(255)
    expect(surfacePixels('cobbles', 64)).toBe(a)
  })
})

describe('layered shader', () => {
  it('builds one program per layer structure, not per value', () => {
    const layers = drawnLayers(PRESET_INFO['mossy-stone'].fields.layers)
    const options = { mapping: 'world' as const, noRepeat: true, detail: true, variation: true, paint: 'none' as const, axes: 3 as const }
    const a = signatureKey(signatureOf(layers, options))
    const b = signatureKey(signatureOf(layers.map((l) => ({ ...l, amount: 0.1 })), options))
    expect(a).toBe(b)
    const c = signatureKey(signatureOf(layers.slice(1), options))
    expect(c).not.toBe(a)
    const glsl = richFragment(signatureOf(layers, options))
    expect(glsl.pars).toContain('#define SURF_SLICES 4')
    expect(glsl.main).toContain('surfShapeCavity')
  })
})

describe('second pass: textures, decals, wetness', () => {
  it('makes every built-in texture with a full height range and normals that vary', () => {
    for (const name of BUILTIN_MATERIALS) {
      if (name === 'water' || name === 'glass') continue
      const p = surfacePixels(name, 64)
      let lo = 255
      let hi = 0
      const normals = new Set<number>()
      for (let i = 0; i < 64 * 64; i++) {
        lo = Math.min(lo, p.albedo[i * 4 + 3]!)
        hi = Math.max(hi, p.albedo[i * 4 + 3]!)
        normals.add(p.data[i * 4]! * 256 + p.data[i * 4 + 1]!)
      }
      expect(hi - lo, name).toBeGreaterThan(200)
      expect(normals.size, name).toBeGreaterThan(8)
    }
  })

  it('gives a puddle a wet rim beyond its color, and paths a repeat along their length', () => {
    const p = decalPixels('puddle', 64)
    const center = (32 * 64 + 32) * 4
    expect(p.data[center + 3]).toBeGreaterThan(200)
    expect(p.data[3]).toBe(0)
    expect(decalPixels('cracks', 64).data[center + 3]).toBe(0)
    expect(resolveDecal(DecalComponentSchema.parse({ image: 'builtin:path' })).tiles).toBe(true)
    expect(resolveDecal(DecalComponentSchema.parse({ image: 'builtin:puddle' })).tiles).toBe(false)
    // A repeating decal's art does not fade at its top and bottom rows (the box's ends fade instead).
    const path = decalPixels('path', 64)
    expect(path.color[(0 * 64 + 32) * 4 + 3]).toBeGreaterThan(100)
  })

  it('sets the weather wetness every material reads, clamped', () => {
    setSurfaceWetness(2, { rain: 0.5 })
    expect(surfaceWetness()).toEqual({ amount: 1, rain: 0.5 })
    setSurfaceWetness(-1)
    expect(surfaceWetness().amount).toBe(0)
    expect(featuresKey({ decals: false, ground: null, wet: true })).toBe('|wet')
  })
})
