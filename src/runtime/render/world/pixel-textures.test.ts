import { BoxGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, NearestFilter, NearestMipmapNearestFilter, Texture } from 'three'
import { describe, expect, it } from 'vitest'
import { mipmapForPixels, mipmapMeshesForPixels, restoreCrispTextures } from './pixel-textures'

const texture = (min: Texture['minFilter'], mag: Texture['magFilter']) => {
  const t = new Texture({ width: 64, height: 64 } as unknown as HTMLImageElement)
  t.minFilter = min
  t.magFilter = mag
  t.generateMipmaps = false
  return t
}

describe('textures in the 3D pixel look', () => {
  it('gives crisp textures nearest mip levels and smooth ones smooth ones, once', () => {
    const crisp = texture(NearestFilter, NearestFilter)
    const smooth = texture(LinearFilter, LinearFilter)
    expect(mipmapForPixels(crisp)).toBe(true)
    expect(crisp.minFilter).toBe(NearestMipmapNearestFilter)
    expect(crisp.magFilter).toBe(NearestFilter)
    expect(crisp.generateMipmaps).toBe(true)
    expect(mipmapForPixels(smooth)).toBe(true)
    expect(smooth.minFilter).toBe(LinearMipmapLinearFilter)
    expect(mipmapForPixels(crisp)).toBe(false)
  })

  it('leaves textures that have mipmaps, or ask to keep their filters, alone', () => {
    const mipped = texture(LinearMipmapLinearFilter, LinearFilter)
    expect(mipmapForPixels(mipped)).toBe(false)
    const kept = texture(NearestFilter, NearestFilter)
    kept.userData.keepFilters = true
    expect(mipmapForPixels(kept)).toBe(false)
    expect(kept.minFilter).toBe(NearestFilter)
  })

  it('finds the textures of every mesh material', () => {
    const map = texture(NearestFilter, NearestFilter)
    const emissive = texture(LinearFilter, LinearFilter)
    const mesh = new Mesh(new BoxGeometry(), [new MeshStandardMaterial({ map }), new MeshStandardMaterial({ emissiveMap: emissive })])
    mipmapMeshesForPixels([mesh])
    expect(map.minFilter).toBe(NearestMipmapNearestFilter)
    // Color textures are read crisply (nearest texel of the art-pixel mip level) while the look is on...
    expect(emissive.minFilter).toBe(NearestMipmapNearestFilter)
    // ...and get their own filter back when it goes off; light-shaping maps stay smooth throughout.
    const rough = texture(LinearMipmapLinearFilter, LinearFilter)
    rough.generateMipmaps = true
    mipmapMeshesForPixels([new Mesh(new BoxGeometry(), new MeshStandardMaterial({ roughnessMap: rough }))])
    expect(rough.minFilter).toBe(LinearMipmapLinearFilter)
    restoreCrispTextures()
    expect(emissive.minFilter).toBe(LinearMipmapLinearFilter)
    expect(map.minFilter).toBe(NearestMipmapNearestFilter)
    // A saved look without crispness leaves color textures as they were.
    const plain = texture(LinearMipmapLinearFilter, LinearFilter)
    plain.generateMipmaps = true
    mipmapMeshesForPixels([new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map: plain }))], false)
    expect(plain.minFilter).toBe(LinearMipmapLinearFilter)
  })
})
