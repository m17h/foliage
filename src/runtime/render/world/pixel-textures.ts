/**
 * Clean textures for the 3D pixel look. The pixel look draws the world at a
 * low resolution, so a ground or wall texture is usually much finer than the
 * art pixels it falls on. Read without mipmaps (a `NearestFilter` or plain
 * `LinearFilter` minification, which pixel-minded code often sets to keep
 * textures crisp), each art pixel picks one texel at random from the many
 * under it: cobbles, planks and grass turn into salt-and-pepper noise that
 * crawls as the camera moves. Here every texture a visible mesh uses while the
 * look is on gets mipmaps: an art pixel then shows the average of what lies
 * under it (clean clusters, the way a pixel artist would paint it), and
 * textures drawn at one texel per art pixel or larger stay exactly as crisp
 * (that is the magnification filter, untouched). Nearest-sampled textures get
 * nearest mip levels (no blur between levels), smooth ones the usual smooth
 * filter. Each texture is changed once; the files are not touched.
 */
import {
  LinearFilter,
  LinearMipmapLinearFilter,
  NearestFilter,
  NearestMipmapNearestFilter,
  type Material,
  type Mesh,
  type Texture,
} from 'three'

/** Texture slots of three's materials that show as color or light. */
const SLOTS = ['map', 'emissiveMap', 'aoMap', 'roughnessMap', 'metalnessMap', 'normalMap', 'bumpMap', 'alphaMap', 'specularMap', 'lightMap'] as const

const done = new WeakSet<Texture>()

/** Gives `texture` mipmaps when it has none (returns whether it changed). */
export function mipmapForPixels(texture: Texture): boolean {
  if (done.has(texture)) return false
  done.add(texture)
  const t = texture as Texture & { isVideoTexture?: boolean; isDataArrayTexture?: boolean; isCompressedTexture?: boolean; isRenderTargetTexture?: boolean; isDepthTexture?: boolean }
  if (t.isVideoTexture || t.isCompressedTexture || t.isRenderTargetTexture || t.isDepthTexture || t.isDataArrayTexture) return false
  if (texture.userData?.keepFilters) return false
  if (texture.minFilter !== NearestFilter && texture.minFilter !== LinearFilter) return false
  const image = texture.image as { width?: number; height?: number } | undefined
  if (!image || !(image.width! > 1) || !(image.height! > 1)) return false
  texture.minFilter = texture.magFilter === NearestFilter ? NearestMipmapNearestFilter : LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return true
}

/** Every texture of these meshes' materials gets mipmaps (see the file comment). Cheap after the first time. */
export function mipmapMeshesForPixels(meshes: readonly Mesh[]): void {
  for (const mesh of meshes) {
    const material = mesh.material as Material | Material[]
    if (Array.isArray(material)) for (const m of material) materialTextures(m)
    else if (material) materialTextures(material)
  }
}

const seen = new WeakSet<Material>()

function materialTextures(material: Material): void {
  // A material is looked at once; a texture set on it later (rare) is caught when the material changes version.
  const versioned = material as Material & { version: number; __pixelMipVersion?: number }
  if (seen.has(material) && versioned.__pixelMipVersion === versioned.version) return
  seen.add(material)
  versioned.__pixelMipVersion = versioned.version
  const slots = material as unknown as Record<string, unknown>
  for (const slot of SLOTS) {
    const texture = slots[slot] as Texture | null | undefined
    if (texture && (texture as { isTexture?: boolean }).isTexture) mipmapForPixels(texture)
  }
}
