/**
 * Builds what a rich (layered) material draws with: its base and layers
 * as slices of two texture arrays, and the uniforms its shader reads.
 *
 * Slices come from the built-in texture set (surface-textures.ts) or from
 * project images, drawn at the array's size: a color image (`map`), its
 * normal map, roughness (green) and height (red; else the color's
 * brightness). Layers refer to materials by reference; a material file
 * used as a layer gives its own base, not its own layers.
 */
import {
  ClampToEdgeWrapping,
  Color,
  DataArrayTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  Vector4,
  type Texture,
} from 'three'
import { builtinMaterial, builtinName, imageMaterial, isTextureImagePath, plainMaterial, resolveMaterialRef, type MaterialDesc } from '@shared/material'
import { drawnLayers, type ResolvedLayer } from '@shared/surface/layers'
import { PRESET_INFO, presetName } from '@shared/surface/presets'
import { resolveMaterialFields } from '@shared/material'
import { detailPixels, surfacePixels } from './surface-textures'
import { MAX_SLICES, ruleUniform, signatureKey, signatureOf, type RichSignature } from './shader'
import { surfaceSettings } from './settings'

export interface RichUniforms {
  tSurfAlbedo: { value: DataArrayTexture }
  tSurfData: { value: DataArrayTexture }
  tSurfDetail: { value: Texture }
  tSurfPaint: { value: Texture }
  uSurfSlice: { value: Vector4[] }
  uSurfMat: { value: Vector4[] }
  uSurfMat2: { value: Vector4[] }
  uSurfLayer: { value: Vector4[] }
  uSurfRule: { value: Vector4[] }
  uSurfLook: { value: Vector4 }
}

/** A slice: the description it shows and where its pixels come from. */
interface Slice {
  desc: MaterialDesc
  /** Color multiplied in (layer tint times the material's color). */
  color: string
  tileSize: [number, number]
}

const _c = new Color()

function placeholderArray(colorSpace: typeof SRGBColorSpace | typeof NoColorSpace, slices: number): DataArrayTexture {
  const data = new Uint8Array(4 * slices)
  for (let i = 0; i < slices; i++) data.set(colorSpace === SRGBColorSpace ? [204, 204, 204, 128] : [128, 128, 128, 0], i * 4)
  const t = new DataArrayTexture(data, 1, 1, slices)
  t.colorSpace = colorSpace
  t.needsUpdate = true
  return t
}

let detailTexture: DataTexture | null = null
function detail(): DataTexture {
  if (!detailTexture) {
    detailTexture = new DataTexture(detailPixels(256), 256, 256, RGBAFormat, UnsignedByteType)
    detailTexture.wrapS = detailTexture.wrapT = RepeatWrapping
    detailTexture.minFilter = LinearMipmapLinearFilter
    detailTexture.magFilter = LinearFilter
    detailTexture.generateMipmaps = true
    detailTexture.anisotropy = 4
    detailTexture.needsUpdate = true
  }
  return detailTexture
}

let blankPaint: DataTexture | null = null
/** No paint: every channel 0. */
export function emptyPaintTexture(): DataTexture {
  if (!blankPaint) {
    blankPaint = new DataTexture(new Uint8Array(4), 1, 1, RGBAFormat, UnsignedByteType)
    blankPaint.wrapS = blankPaint.wrapT = ClampToEdgeWrapping
    blankPaint.needsUpdate = true
  }
  return blankPaint
}

export function createRichUniforms(): RichUniforms {
  return {
    tSurfAlbedo: { value: placeholderArray(SRGBColorSpace, MAX_SLICES) },
    tSurfData: { value: placeholderArray(NoColorSpace, MAX_SLICES) },
    tSurfDetail: { value: detail() },
    tSurfPaint: { value: emptyPaintTexture() },
    uSurfSlice: { value: Array.from({ length: MAX_SLICES }, () => new Vector4(1, 1, 1, 0)) },
    uSurfMat: { value: Array.from({ length: MAX_SLICES }, () => new Vector4(1, 1, 1, 1)) },
    uSurfMat2: { value: Array.from({ length: MAX_SLICES }, () => new Vector4()) },
    uSurfLayer: { value: Array.from({ length: MAX_SLICES - 1 }, () => new Vector4(0.5, 0.3, 0.6, 0.3)) },
    uSurfRule: { value: Array.from({ length: (MAX_SLICES - 1) * 4 }, () => new Vector4()) },
    uSurfLook: { value: new Vector4() },
  }
}

/** The description a layer's material reference gives (its base only for layered ones). */
async function layerDesc(ref: string, read: (path: string) => Promise<string>): Promise<{ desc: MaterialDesc; error: string | null }> {
  const builtin = builtinName(ref)
  if (builtin) return { desc: builtinMaterial(builtin), error: null }
  const preset = presetName(ref)
  if (preset) {
    const { layers: _layers, ...base } = PRESET_INFO[preset].fields
    return { desc: resolveMaterialFields(base), error: null }
  }
  if (isTextureImagePath(ref)) return { desc: imageMaterial(ref), error: null }
  return resolveMaterialRef(ref, read, plainMaterial('#808080', 0, 0.8))
}

/** Everything a rich material needs decided before drawing (sync: no files read). */
export function richSignature(desc: MaterialDesc, paint: RichSignature['paint']): { layers: ResolvedLayer[]; signature: RichSignature; key: string } {
  const layers = drawnLayers(desc.layers)
  const mapping = desc.mapping === 'uv' ? 'uv' : desc.mapping === 'object' ? 'object' : 'world'
  const signature = signatureOf(layers, {
    mapping,
    noRepeat: desc.noRepeat && surfaceSettings.quality !== 'low',
    detail: desc.detail > 0 && surfaceSettings.quality !== 'low',
    variation: desc.variation > 0,
    paint,
    axes: surfaceSettings.quality === 'low' ? 1 : 3,
  })
  return { layers, signature, key: signatureKey(signature) }
}

/** Writes the per-slice and per-layer values (cheap; no textures). */
export function writeRichValues(u: RichUniforms, desc: MaterialDesc, layers: ResolvedLayer[], slices: Slice[]): void {
  const uvMapping = desc.mapping === 'uv'
  slices.forEach((slice, i) => {
    const [w, h] = slice.tileSize
    u.uSurfSlice.value[i]!.set(uvMapping ? w : 1 / w, uvMapping ? h : 1 / h, slice.desc.normalScale, 0)
    _c.set(slice.color)
    u.uSurfMat.value[i]!.set(_c.r, _c.g, _c.b, slice.desc.roughness)
    u.uSurfMat2.value[i]!.set(slice.desc.metalness, i > 0 ? (layers[i - 1]?.wetness ?? 0) : 0, 0, 0)
  })
  layers.forEach((layer, k) => {
    u.uSurfLayer.value[k]!.set(layer.amount, layer.blend, layer.depth, layer.breakup)
    layer.where.forEach((rule, j) => ruleUniform(rule, u.uSurfRule.value[k * 4 + j]!))
  })
  u.uSurfLook.value.set(desc.detail, desc.variation, 0, 0)
}

function multiply(a: string, b: string): string {
  _c.set(a)
  const o = new Color(b)
  return `#${_c.multiply(o).getHexString()}`
}

/** The slices of a rich material (base first), reading layer material files with `read`. */
export async function richSlices(desc: MaterialDesc, layers: ResolvedLayer[], read: (path: string) => Promise<string>, report: (message: string) => void): Promise<Slice[]> {
  const out: Slice[] = [{ desc, color: desc.color, tileSize: desc.tileSize }]
  for (const layer of layers) {
    if (!layer.material) {
      out.push({ desc: plainMaterial('#ffffff', 0, 0.06), color: '#ffffff', tileSize: [1, 1] })
      continue
    }
    const { desc: ld, error } = await layerDesc(layer.material, read)
    if (error) report(error)
    out.push({ desc: ld, color: multiply(ld.color, layer.color), tileSize: layer.tileSize ?? ld.tileSize })
  }
  return out
}

/** Pixels of one slice at `size`: built-in textures, the material's images, or flat. */
async function slicePixels(slice: Slice, size: number, image: (path: string, size: number) => Promise<Uint8ClampedArray | null>): Promise<{ albedo: Uint8Array; data: Uint8Array }> {
  const d = slice.desc
  const built = d.builtin ? surfacePixels(d.builtin, size) : null
  const albedo = built ? built.albedo.slice() : new Uint8Array(size * size * 4).fill(204)
  const data = built ? built.data.slice() : new Uint8Array(size * size * 4)
  if (!built) for (let i = 0; i < size * size; i++) data.set([128, 128, 128, 0], i * 4)
  if (!built) for (let i = 0; i < size * size; i++) albedo[i * 4 + 3] = 128
  const [map, normal, rough, height] = await Promise.all([
    d.map ? image(d.map, size) : null,
    d.normalMap ? image(d.normalMap, size) : null,
    d.roughnessMap ? image(d.roughnessMap, size) : null,
    d.heightMap ? image(d.heightMap, size) : null,
  ])
  const n = size * size
  if (map) {
    for (let i = 0; i < n; i++) {
      const o = i * 4
      albedo[o] = map[o]!
      albedo[o + 1] = map[o + 1]!
      albedo[o + 2] = map[o + 2]!
      // Brightness stands in for height until a height image says otherwise.
      if (!height) albedo[o + 3] = Math.round(map[o]! * 0.3 + map[o + 1]! * 0.59 + map[o + 2]! * 0.11)
    }
  }
  if (height) for (let i = 0; i < n; i++) albedo[i * 4 + 3] = height[i * 4]!
  if (normal) {
    for (let i = 0; i < n; i++) {
      data[i * 4] = normal[i * 4]!
      data[i * 4 + 1] = normal[i * 4 + 1]!
    }
  } else if (map && !built) {
    // An image without a normal map still gets relief, from its brightness.
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x
        const h = (xx: number, yy: number) => albedo[((((yy + size) % size) * size + ((xx + size) % size)) * 4) + 3]! / 255
        const dx = (h(x + 1, y) - h(x - 1, y)) * 2
        const dy = (h(x, y + 1) - h(x, y - 1)) * 2
        const len = Math.hypot(dx, dy, 1)
        data[i * 4] = Math.round((-dx / len * 0.5 + 0.5) * 255)
        data[i * 4 + 1] = Math.round((dy / len * 0.5 + 0.5) * 255)
      }
    }
  }
  if (rough) for (let i = 0; i < n; i++) data[i * 4 + 2] = Math.round(rough[i * 4 + 1]! / 2)
  if ((map || height) && !built) {
    // Crevices from the height: low against the surroundings.
    for (let i = 0; i < n; i++) data[i * 4 + 3] = Math.max(0, Math.min(255, Math.round((128 - albedo[i * 4 + 3]!) * 1.2)))
  }
  return { albedo, data }
}

function arrayTexture(data: Uint8Array, size: number, slices: number, colorSpace: typeof SRGBColorSpace | typeof NoColorSpace, anisotropy: number): DataArrayTexture {
  const t = new DataArrayTexture(data, size, size, slices)
  t.format = RGBAFormat
  t.type = UnsignedByteType
  t.colorSpace = colorSpace
  t.wrapS = t.wrapT = RepeatWrapping
  t.minFilter = LinearMipmapLinearFilter
  t.magFilter = LinearFilter
  t.generateMipmaps = true
  t.anisotropy = anisotropy
  t.needsUpdate = true
  return t
}

/** Builds the two texture arrays for the slices. */
export async function buildRichTextures(
  slices: Slice[],
  size: number,
  image: (path: string, size: number) => Promise<Uint8ClampedArray | null>,
  anisotropy = 8,
): Promise<{ albedo: DataArrayTexture; data: DataArrayTexture }> {
  const albedo = new Uint8Array(size * size * 4 * slices.length)
  const data = new Uint8Array(size * size * 4 * slices.length)
  const parts = await Promise.all(slices.map((s) => slicePixels(s, size, image)))
  parts.forEach((p, i) => {
    albedo.set(p.albedo, i * size * size * 4)
    data.set(p.data, i * size * size * 4)
  })
  return { albedo: arrayTexture(albedo, size, slices.length, SRGBColorSpace, anisotropy), data: arrayTexture(data, size, slices.length, NoColorSpace, anisotropy) }
}

/** Reads an image from a URL as RGBA pixels at `size` x `size` (browser pages only). */
export async function imagePixelsAt(url: string, size: number): Promise<Uint8ClampedArray | null> {
  if (typeof createImageBitmap === 'undefined') return null
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  const canvas: OffscreenCanvas | HTMLCanvasElement = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(size, size) : Object.assign(document.createElement('canvas'), { width: size, height: size })
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null
  if (!ctx) return null
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, size, size)
  bitmap.close()
  return ctx.getImageData(0, 0, size, size).data
}
