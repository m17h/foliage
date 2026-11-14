/**
 * Small pictures of materials and decals for the interface (picker grids,
 * the layers list, the decal picker): made by the engine's own texture code,
 * lit like a patch of ground, and cached as data URLs.
 */
import { BUILTIN_INFO, builtinMaterial, builtinName, resolveMaterialFields, type MaterialDesc } from '@shared/material'
import { PRESET_INFO, presetName } from '@shared/surface/presets'
import { builtinDecalName } from '@shared/surface/decal'
import { flatMaterialPixels } from '@runtime/render/surfaces/flat-preview'
import { decalPixels } from '@runtime/render/surfaces/decal-art'

const cache = new Map<string, string>()

function toUrl(pixels: Uint8ClampedArray, size: number, checker = false): string {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  if (checker) {
    // Decals show on a neutral ground so their shape reads.
    ctx.fillStyle = '#8b8a86'
    ctx.fillRect(0, 0, size, size)
    const temp = document.createElement('canvas')
    temp.width = size
    temp.height = size
    temp.getContext('2d')!.putImageData(new ImageData(pixels as unknown as Uint8ClampedArray<ArrayBuffer>, size, size), 0, 0)
    ctx.drawImage(temp, 0, 0)
  } else ctx.putImageData(new ImageData(pixels as unknown as Uint8ClampedArray<ArrayBuffer>, size, size), 0, 0)
  return canvas.toDataURL()
}

/** The description of a built-in or ready-made reference (null for files and images). */
export function knownDesc(ref: string): MaterialDesc | null {
  const builtin = builtinName(ref)
  if (builtin) return builtinMaterial(builtin)
  const preset = presetName(ref)
  if (preset) return resolveMaterialFields(PRESET_INFO[preset].fields)
  return null
}

/** A lit swatch of a material description (any size). */
export function descSwatch(key: string, desc: MaterialDesc, size = 64): string {
  const k = `${key}|${size}`
  let url = cache.get(k)
  if (!url) {
    const pixels = flatMaterialPixels(desc, { size, lit: true, textureSize: 256, meters: Math.max(1.5, desc.tileSize[0] * 1.5) })
    url = toUrl(pixels, size)
    cache.set(k, url)
  }
  return url
}

/** A lit swatch for a built-in or ready-made reference, or null. */
export function refSwatch(ref: string, size = 64): string | null {
  const cached = cache.get(`${ref}|${size}`)
  if (cached) return cached
  const desc = knownDesc(ref)
  if (!desc) return null
  if (desc.kind !== 'standard') {
    // Water and glass: their color, flat.
    const c = BUILTIN_INFO[builtinName(ref)!]?.fields.color ?? '#888888'
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 4
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = c
    ctx.fillRect(0, 0, 4, 4)
    const url = canvas.toDataURL()
    cache.set(`${ref}|${size}`, url)
    return url
  }
  return descSwatch(ref, desc, size)
}

/** A built-in decal on a neutral ground, or null. */
export function decalSwatch(ref: string, size = 64): string | null {
  const name = builtinDecalName(ref)
  if (!name) return null
  const k = `decal:${name}|${size}`
  let url = cache.get(k)
  if (!url) {
    const big = decalPixels(name, 256)
    const out = new Uint8ClampedArray(size * size * 4)
    const step = 256 / size
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = (Math.floor(y * step) * 256 + Math.floor(x * step)) * 4
      out.set(big.color.subarray(i, i + 4), (y * size + x) * 4)
    }
    url = toUrl(out, size, true)
    cache.set(k, url)
  }
  return url
}
