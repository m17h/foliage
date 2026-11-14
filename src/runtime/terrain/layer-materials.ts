/**
 * What a terrain layer's `material` names, as pixels for the layer texture
 * array (sRGB color in RGB, a height in A for height blending and bumps):
 *
 *   grass, meadow, rock...     the terrain's own ground materials (textures.ts),
 *                              made for large painted areas
 *   builtin:<name>             the engine's shared built-in materials (3D look),
 *                              their detail texture times their color
 *   <file>.material.json       a project material: its color map, or its built-in base
 *   <image>.png / .jpg / .webp a seamless image
 *
 * Unknown or broken references fall back to grass with a warning.
 */
import { builtinName, isMaterialPath, isTextureImagePath, resolveMaterialRef, resolveMaterialFields, BUILTIN_INFO, builtinMaterial, type MaterialDesc } from '@shared/material'
import { PRESET_INFO, presetName } from '@shared/surface/presets'
import { flatMaterialPixels } from '../render/surfaces/flat-preview'
import { BUILTIN_GROUND_MATERIALS, type BuiltinGroundMaterial } from '@shared/terrain/format'
import { builtinPixels } from '../render/materials/builtin-textures'
import { surfacePixels } from '../render/surfaces/surface-textures'
import { GROUND_SURFACE, GROUND_TEXTURE_SIZE, groundMaterialColor as groundMaterialColorOf, groundMaterialPixels } from './textures'

export interface LayerLook {
  /** RGBA, GROUND_TEXTURE_SIZE square. */
  pixels: Uint8Array
  roughness: number
  bump: number
}

export function isGroundMaterial(ref: string): ref is BuiltinGroundMaterial {
  return (BUILTIN_GROUND_MATERIALS as readonly string[]).includes(ref)
}

function hexRgb(hex: string): [number, number, number] {
  const c = /^#([0-9a-f]{3})$/i.test(hex) ? hex.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3') : hex
  const v = parseInt(c.slice(1, 7), 16)
  return Number.isFinite(v) ? [(v >> 16) & 255, (v >> 8) & 255, v & 255] : [255, 255, 255]
}

/** A shared material's look from its built-in detail texture and color. */
function fromDesc(desc: MaterialDesc): LayerLook {
  const size = GROUND_TEXTURE_SIZE
  const out = new Uint8Array(size * size * 4)
  const [r, g, b] = hexRgb(desc.color)
  const built = desc.builtin ? builtinPixels(desc.builtin) : null
  const detail = built ? built.color : null
  // The built-in's own heights (stones stand up, gaps sit low), so layers meet along them.
  const heights = desc.builtin && desc.builtin !== 'water' && desc.builtin !== 'glass' ? surfacePixels(desc.builtin, size).albedo : null
  for (let i = 0; i < size * size; i++) {
    // The detail texture may be smaller than the layer: sampled with wrapping.
    const ds = built?.size ?? size
    const j = (Math.floor(((i / size) | 0) * ds / size) % ds) * ds + (Math.floor((i % size) * ds / size) % ds)
    const d = detail ? [detail[j * 4]! / 0.8 / 255, detail[j * 4 + 1]! / 0.8 / 255, detail[j * 4 + 2]! / 0.8 / 255] : [1, 1, 1]
    out[i * 4] = Math.min(255, Math.round(r * d[0]!))
    out[i * 4 + 1] = Math.min(255, Math.round(g * d[1]!))
    out[i * 4 + 2] = Math.min(255, Math.round(b * d[2]!))
    // Brighter detail stands higher.
    out[i * 4 + 3] = heights ? Math.round(heights[i * 4 + 3]! * 0.75) : Math.min(255, Math.round(((d[0]! + d[1]! + d[2]!) / 3) * 150))
  }
  return { pixels: out, roughness: desc.roughness, bump: heights ? 1.4 : 1 }
}

/** Looks known without reading files (the terrain's own and `builtin:` materials), or null. */
export function layerLookNow(ref: string): LayerLook | null {
  if (isGroundMaterial(ref)) return { pixels: groundMaterialPixels(ref), ...GROUND_SURFACE[ref] }
  const builtin = builtinName(ref)
  if (builtin && BUILTIN_INFO[builtin]) return fromDesc(builtinMaterial(builtin))
  // Ready-made layered materials: baked flat (the terrain paints by slope and height itself).
  const preset = presetName(ref)
  if (preset) return fromLayered(resolveMaterialFields(PRESET_INFO[preset].fields))
  return null
}

/** A layered material baked into one seamless ground texture (heights in alpha). */
function fromLayered(desc: MaterialDesc): LayerLook {
  const size = GROUND_TEXTURE_SIZE
  const meters = Math.max(2, desc.tileSize[0] * 2)
  const px = flatMaterialPixels(desc, { size, meters, tileable: true, textureSize: 256 })
  const out = new Uint8Array(px.length)
  for (let i = 0; i < size * size; i++) {
    out[i * 4] = px[i * 4]!
    out[i * 4 + 1] = px[i * 4 + 1]!
    out[i * 4 + 2] = px[i * 4 + 2]!
    out[i * 4 + 3] = Math.round(px[i * 4 + 3]! * 0.6)
  }
  return { pixels: out, roughness: desc.roughness, bump: 1.2 }
}

/** Resolves a project material or image: pixels (drawn through a canvas for images), or an error. */
export async function loadLayerLook(ref: string, options: { url(path: string): string; readText(path: string): Promise<string> }): Promise<{ look: LayerLook | null; error: string | null }> {
  if (typeof document === 'undefined') return { look: null, error: null }
  let desc: MaterialDesc | null = null
  let image = ''
  if (isTextureImagePath(ref)) image = ref
  else if (isMaterialPath(ref)) {
    const resolved = await resolveMaterialRef(ref, options.readText)
    if (resolved.error) return { look: null, error: resolved.error }
    desc = resolved.desc
    if (desc.layers.length && !desc.map) return { look: fromLayered(desc), error: null }
    image = desc.map
  } else return { look: null, error: `Terrain layer material "${ref}" is not a ground material (${BUILTIN_GROUND_MATERIALS.join(', ')}), "builtin:<name>", a .material.json file or an image.` }
  if (!image) return { look: desc ? fromDesc(desc) : null, error: null }
  const size = GROUND_TEXTURE_SIZE
  let rgba: Uint8ClampedArray
  let normals: Uint8ClampedArray | null = null
  try {
    rgba = await imagePixels(options.url(image), image, size)
    // A normal map gives the layer its relief (the shader bumps by height): turned into heights here.
    if (desc?.normalMap) normals = await imagePixels(options.url(desc.normalMap), desc.normalMap, size)
  } catch (error) {
    return { look: null, error: `Terrain layer "${ref}": ${(error as Error).message}.` }
  }
  const heights = normals ? heightsFromNormals(normals, size) : null
  const [tr, tg, tb] = desc ? hexRgb(desc.color) : [255, 255, 255]
  const pixels = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    const r = rgba[i * 4]!
    const g = rgba[i * 4 + 1]!
    const b = rgba[i * 4 + 2]!
    pixels[i * 4] = Math.round((r * tr) / 255)
    pixels[i * 4 + 1] = Math.round((g * tg) / 255)
    pixels[i * 4 + 2] = Math.round((b * tb) / 255)
    // Heights from the normal map; images without one: brightness stands in.
    pixels[i * 4 + 3] = heights ? heights[i]! : Math.round(r * 0.3 + g * 0.55 + b * 0.15)
  }
  return { look: { pixels, roughness: desc?.roughness ?? 0.85, bump: heights ? Math.min(2, Math.max(0.3, desc?.normalScale ?? 1)) : 1 }, error: null }
}

async function imagePixels(url: string, path: string, size: number): Promise<Uint8ClampedArray> {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error(`the image "${path}" could not be loaded`))
    img.src = url
  })
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('no 2D canvas')
  ctx.drawImage(img, 0, 0, size, size)
  return ctx.getImageData(0, 0, size, size).data
}

/**
 * Heights (0..255) of a seamless tangent-space normal map (OpenGL, green
 * up): the surface whose slopes best match the normals, found by relaxing
 * toward them (wrapping at the edges, as the texture tiles).
 */
export function heightsFromNormals(rgba: ArrayLike<number>, size: number, iterations = 80): Uint8Array {
  const count = size * size
  const gx = new Float32Array(count)
  const gy = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const nx = rgba[i * 4]! / 127.5 - 1
    const ny = rgba[i * 4 + 1]! / 127.5 - 1
    const nz = Math.max(0.15, rgba[i * 4 + 2]! / 127.5 - 1)
    gx[i] = -nx / nz
    // Image rows go down; green points up.
    gy[i] = ny / nz
  }
  // Divergence of the slopes, then Jacobi steps on the Poisson equation.
  const div = new Float32Array(count)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x
    const xl = y * size + ((x + size - 1) % size)
    const yu = ((y + size - 1) % size) * size + x
    div[i] = gx[i]! - gx[xl]! + gy[i]! - gy[yu]!
  }
  let h = new Float32Array(count)
  let next = new Float32Array(count)
  for (let k = 0; k < iterations; k++) {
    for (let y = 0; y < size; y++) {
      const up = ((y + size - 1) % size) * size
      const down = ((y + 1) % size) * size
      const row = y * size
      for (let x = 0; x < size; x++) {
        const l = (x + size - 1) % size
        const r = (x + 1) % size
        next[row + x] = (h[row + l]! + h[row + r]! + h[up + x]! + h[down + x]! - div[row + x]!) / 4
      }
    }
    ;[h, next] = [next, h]
  }
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < count; i++) {
    if (h[i]! < lo) lo = h[i]!
    if (h[i]! > hi) hi = h[i]!
  }
  const out = new Uint8Array(count)
  const k = 255 / Math.max(1e-6, hi - lo)
  for (let i = 0; i < count; i++) out[i] = Math.round((h[i]! - lo) * k)
  return out
}

/** A layer's typical color (hex) for swatches and maps. */
export function layerSwatch(ref: string): string {
  if (isGroundMaterial(ref)) return groundMaterialColorOf(ref)
  const builtin = builtinName(ref)
  if (builtin && BUILTIN_INFO[builtin]) return builtinMaterial(builtin).color
  return '#888888'
}
