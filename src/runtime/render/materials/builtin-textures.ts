/**
 * Textures of the built-in materials, made by the engine (no files):
 * a color detail map (multiplied by the material's color, so it is mostly
 * light gray with variation), a normal map and a roughness map, all
 * tileable. Pure and deterministic: the same pixels in the editor, the game
 * and tests.
 */
import type { BuiltinMaterial } from '@shared/material'
import { fbmTile, rng, worleyTile } from '../world/noise'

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
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/** Running-bond pattern: mortar 0, brick/board 1, and a per-brick random value. */
function bond(cols: number, rows: number, mortar: number, seed: number): { mask: Float32Array; id: Float32Array } {
  const next = rng(seed)
  const ids = new Float32Array(cols * rows * 2)
  for (let i = 0; i < ids.length; i++) ids[i] = next()
  const mask = new Float32Array(S * S)
  const id = new Float32Array(S * S)
  for (let y = 0; y < S; y++) {
    const fy = (y / S) * rows
    const row = Math.floor(fy)
    const ry = fy - row
    for (let x = 0; x < S; x++) {
      let fx = (x / S) * cols + (row % 2 ? 0.5 : 0)
      fx = ((fx % cols) + cols) % cols
      const col = Math.floor(fx)
      const rx = fx - col
      const edge = Math.min(rx * (S / cols), (1 - rx) * (S / cols), ry * (S / rows), (1 - ry) * (S / rows))
      mask[y * S + x] = smooth(mortar * 0.5, mortar * 1.5, edge)
      id[y * S + x] = ids[(row % rows) * cols + col]!
    }
  }
  return { mask, id }
}

function layersFor(name: BuiltinMaterial): Layers {
  switch (name) {
    case 'ground': {
      const n = fbmTile(S, { cells: 4, octaves: 6, seed: 11 })
      const pebbles = worleyTile(S, { cells: 24, seed: 12 })
      const height = map(n, (v, i) => v * 0.7 + smooth(0.35, 0.05, pebbles[i]!) * 0.35)
      return { height, shade: map(height, (v, i) => 0.78 + v * 0.35 + (pebbles[i]! < 0.15 ? 0.08 : 0)), hue: map(n, (v) => (v - 0.5) * 1.2), rough: map(n, (v) => 0.85 + v * 0.15), bump: 2.2 }
    }
    case 'grass': {
      const patches = fbmTile(S, { cells: 3, octaves: 4, seed: 21 })
      const blades = fbmTile(S, { cells: 64, octaves: 2, seed: 22, gain: 0.6 })
      const height = map(blades, (v, i) => v * 0.8 + patches[i]! * 0.2)
      return { height, shade: map(blades, (v, i) => 0.7 + v * 0.45 + (patches[i]! - 0.5) * 0.2), hue: map(patches, (v, i) => (v - 0.5) * 2.2 + (blades[i]! - 0.5) * 0.6), rough: map(blades, (v) => 0.9 + v * 0.1), bump: 2.6 }
    }
    case 'stone': {
      const { mask, id } = bond(2, 2, 3, 31)
      const n = fbmTile(S, { cells: 8, octaves: 5, seed: 32 })
      const height = map(mask, (m, i) => m * (0.8 + n[i]! * 0.2))
      return { height, shade: map(mask, (m, i) => (0.62 + m * 0.3) * (0.9 + id[i]! * 0.18) + (n[i]! - 0.5) * 0.18), hue: map(id, (v) => (v - 0.5) * 0.5), rough: map(n, (v, i) => 0.75 + v * 0.2 + (1 - mask[i]!) * 0.1), bump: 3 }
    }
    case 'rock': {
      const cells = worleyTile(S, { cells: 6, seed: 41 })
      const n = fbmTile(S, { cells: 6, octaves: 6, seed: 42 })
      const height = map(cells, (v, i) => v * 0.55 + n[i]! * 0.45)
      return { height, shade: map(height, (v, i) => 0.68 + v * 0.42 + (n[i]! - 0.5) * 0.12), hue: map(n, (v) => (v - 0.5) * 0.6), rough: map(n, (v) => 0.8 + v * 0.2), bump: 3.4 }
    }
    case 'wood':
    case 'planks': {
      const planks = name === 'planks'
      const grain = new Float32Array(S * S)
      const warp = fbmTile(S, { cells: 4, octaves: 4, seed: 51 })
      const fine = fbmTile(S, { cells: 32, octaves: 3, seed: 52 })
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const i = y * S + x
          // Grain runs along X; rings from a warped stripe pattern.
          const v = (y / S) * (planks ? 24 : 14) + warp[i]! * 4
          grain[i] = 0.5 + 0.5 * Math.sin(v * Math.PI * 2) * 0.6 + (fine[i]! - 0.5) * 0.5
        }
      }
      const seams = planks ? bond(1, 4, 2, 53) : { mask: map(grain, () => 1), id: map(grain, () => 0.5) }
      const height = map(grain, (v, i) => v * 0.35 + seams.mask[i]! * 0.65)
      return { height, shade: map(grain, (v, i) => (0.72 + v * 0.3) * (0.88 + seams.id[i]! * 0.22) * (0.55 + seams.mask[i]! * 0.45)), hue: map(seams.id, (v, i) => (v - 0.5) * 0.6 + (grain[i]! - 0.5) * 0.4), rough: map(grain, (v) => 0.75 + v * 0.2), bump: planks ? 2.4 : 1.2 }
    }
    case 'metal': {
      const brushed = new Float32Array(S * S)
      const next = rng(61)
      const lines = new Float32Array(S)
      for (let y = 0; y < S; y++) lines[y] = next()
      const n = fbmTile(S, { cells: 4, octaves: 4, seed: 62 })
      for (let i = 0; i < brushed.length; i++) brushed[i] = lines[Math.floor(i / S)]! * 0.5 + n[i]! * 0.5
      return { height: map(brushed, (v) => v * 0.2), shade: map(brushed, (v) => 0.88 + v * 0.14), rough: map(brushed, (v) => 0.75 + v * 0.5), bump: 0.6 }
    }
    case 'brick': {
      const { mask, id } = bond(4, 8, 2.5, 71)
      const n = fbmTile(S, { cells: 16, octaves: 4, seed: 72 })
      const height = map(mask, (m, i) => m * (0.85 + n[i]! * 0.15))
      return {
        height,
        shade: map(mask, (m, i) => (m > 0.5 ? (0.78 + id[i]! * 0.3) * (0.9 + n[i]! * 0.2) : 1.25 + n[i]! * 0.1)),
        hue: map(mask, (m, i) => (m > 0.5 ? (id[i]! - 0.5) * 0.8 : -2.5)),
        rough: map(n, (v, i) => 0.8 + v * 0.15 + (1 - mask[i]!) * 0.05),
        bump: 3,
      }
    }
    case 'sand': {
      const n = fbmTile(S, { cells: 4, octaves: 5, seed: 81 })
      const grains = fbmTile(S, { cells: 128, octaves: 1, seed: 82 })
      const height = new Float32Array(S * S)
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = y * S + x
        height[i] = 0.5 + 0.35 * Math.sin(((x / S) * 8 + n[i]! * 2.5) * Math.PI * 2) + (grains[i]! - 0.5) * 0.3
      }
      return { height, shade: map(height, (v, i) => 0.88 + v * 0.12 + (grains[i]! - 0.5) * 0.12), hue: map(n, (v) => (v - 0.5) * 0.4), rough: map(grains, (v) => 0.9 + v * 0.1), bump: 1.4 }
    }
    case 'snow': {
      const n = fbmTile(S, { cells: 3, octaves: 5, seed: 91 })
      const sparkle = fbmTile(S, { cells: 128, octaves: 1, seed: 92 })
      return { height: n, shade: map(n, (v) => 0.93 + v * 0.08), hue: map(n, (v) => (0.5 - v) * 0.3), rough: map(sparkle, (v) => (v > 0.78 ? 0.35 : 0.85)), bump: 1 }
    }
    case 'plaster': {
      const n = fbmTile(S, { cells: 8, octaves: 5, seed: 101 })
      return { height: n, shade: map(n, (v) => 0.92 + v * 0.1), rough: map(n, (v) => 0.85 + v * 0.15), bump: 0.8 }
    }
    case 'water': {
      const n = fbmTile(S, { cells: 4, octaves: 5, seed: 111, gain: 0.55 })
      return { height: n, shade: map(n, () => 1), rough: map(n, () => 1), bump: 1.6 }
    }
    case 'glass':
      return { height: new Float32Array(S * S), shade: new Float32Array(S * S).fill(1), rough: new Float32Array(S * S).fill(1), bump: 0 }
  }
}

/** Pixels of a built-in material's textures. */
export function builtinPixels(name: BuiltinMaterial): BuiltinPixels {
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
