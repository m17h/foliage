/**
 * Textures of the built-in materials, made by the engine (no files):
 * a color detail map (multiplied by the material's color, so it is mostly
 * light gray with variation), a normal map and a roughness map, all
 * tileable. Pure and deterministic: the same pixels in the editor, the game
 * and tests.
 */
import type { BuiltinMaterial } from '@shared/material'
import { fbmTile } from '../world/noise'
import { surfacePixels } from '../surfaces/surface-textures'

export const BUILTIN_TEXTURE_SIZE = 256

export interface BuiltinPixels {
  size: number
  /** RGBA, sRGB: detail color (around light gray). */
  color: Uint8Array
  /** RGBA, linear: tangent-space normal (OpenGL convention, +Y green). */
  normal: Uint8Array
  /** RGBA, linear: roughness multiplier in G (glTF convention). */
  roughness: Uint8Array
}

interface Layers {
  height: Float32Array
  /** Brightness multiplier per pixel (about 0.6..1.15). */
  shade: Float32Array
  /** Hue shift per pixel: -1 (cooler/greener) .. 1 (warmer). */
  hue?: Float32Array
  rough: Float32Array
  /** Normal strength. */
  bump: number
}

const S = BUILTIN_TEXTURE_SIZE

function map(values: Float32Array, fn: (v: number, i: number) => number): Float32Array {
  const out = new Float32Array(values.length)
  for (let i = 0; i < values.length; i++) out[i] = fn(values[i]!, i)
  return out
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Water and glass keep their own simple textures (their shading does the work). */
function layersFor(name: BuiltinMaterial): Layers {
  if (name === 'water') {
    const n = fbmTile(S, { cells: 4, octaves: 5, seed: 111, gain: 0.55 })
    return { height: n, shade: map(n, () => 1), rough: map(n, () => 1), bump: 1.6 }
  }
  return { height: new Float32Array(S * S), shade: new Float32Array(S * S).fill(1), rough: new Float32Array(S * S).fill(1), bump: 0 }
}

/** Every other built-in: its textures come from the layered set (surface-textures.ts), at this size. */
function fromSurface(name: BuiltinMaterial): BuiltinPixels {
  const p = surfacePixels(name, S)
  const color = new Uint8Array(S * S * 4)
  const normal = new Uint8Array(S * S * 4)
  const roughness = new Uint8Array(S * S * 4)
  for (let i = 0; i < S * S; i++) {
    const o = i * 4
    color[o] = p.albedo[o]!
    color[o + 1] = p.albedo[o + 1]!
    color[o + 2] = p.albedo[o + 2]!
    color[o + 3] = 255
    normal[o] = p.data[o]!
    normal[o + 1] = p.data[o + 1]!
    const nx = p.data[o]! / 127.5 - 1
    const ny = p.data[o + 1]! / 127.5 - 1
    normal[o + 2] = Math.round((Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) * 0.5 + 0.5) * 255)
    normal[o + 3] = 255
    roughness[o] = 255
    roughness[o + 1] = Math.min(255, p.data[o + 2]! * 2)
    roughness[o + 2] = 255
    roughness[o + 3] = 255
  }
  return { size: S, color, normal, roughness }
}

/** Pixels of a built-in material's textures. */
export function builtinPixels(name: BuiltinMaterial): BuiltinPixels {
  if (name !== 'water' && name !== 'glass') return fromSurface(name)
  const layers = layersFor(name)
  const color = new Uint8Array(S * S * 4)
  const normal = new Uint8Array(S * S * 4)
  const roughness = new Uint8Array(S * S * 4)
  const h = layers.height
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x
      const shade = layers.shade[i]!
      const hue = layers.hue ? layers.hue[i]! : 0
      // Detail color around 0.78 (sRGB) so the material color reads true; hue tilts warm/cool.
      const base = Math.min(1, 0.8 * shade)
      color[i * 4] = Math.round(clamp01(base * (1 + hue * 0.06)) * 255)
      color[i * 4 + 1] = Math.round(clamp01(base * (1 + hue * 0.02)) * 255)
      color[i * 4 + 2] = Math.round(clamp01(base * (1 - hue * 0.07)) * 255)
      color[i * 4 + 3] = 255
      // Normal from the height's slope (wrapping, so it tiles).
      const xl = h[y * S + ((x + S - 1) % S)]!
      const xr = h[y * S + ((x + 1) % S)]!
      const yu = h[((y + S - 1) % S) * S + x]!
      const yd = h[((y + 1) % S) * S + x]!
      const dx = (xr - xl) * layers.bump
      const dy = (yd - yu) * layers.bump
      const len = Math.hypot(dx, dy, 1)
      normal[i * 4] = Math.round((-dx / len * 0.5 + 0.5) * 255)
      // +Y up in the image is -row: OpenGL convention.
      normal[i * 4 + 1] = Math.round((dy / len * 0.5 + 0.5) * 255)
      normal[i * 4 + 2] = Math.round((1 / len * 0.5 + 0.5) * 255)
      normal[i * 4 + 3] = 255
      const r = clamp01(layers.rough[i]!)
      roughness[i * 4] = 255
      roughness[i * 4 + 1] = Math.round(r * 255)
      roughness[i * 4 + 2] = 255
      roughness[i * 4 + 3] = 255
    }
  }
  return { size: S, color, normal, roughness }
}
