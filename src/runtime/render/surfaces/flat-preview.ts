/**
 * A layered material worked out on the CPU for a flat, upward patch of
 * ground: what picker swatches show, and what a terrain layer that names a
 * layered material paints with (the terrain has its own slope and height
 * rules, so "On top" counts as everywhere and heights as none here).
 * Uses the same coverage math as the shader (shared/surface/layers.ts).
 */
import { BUILTIN_INFO, plainMaterial, type BuiltinMaterial, type MaterialDesc } from '@shared/material'
import { drawnLayers, layerCoverage, layerSuitability, type SurfacePoint } from '@shared/surface/layers'
import { surfacePixels, type SurfacePixels } from './surface-textures'
import { builtinMaterial, builtinName } from '@shared/material'
import { PRESET_INFO, presetName } from '@shared/surface/presets'
import { resolveMaterialFields } from '@shared/material'

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)

function hexLinear(hex: string): [number, number, number] {
  const c = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex
  const v = Number.parseInt(c.slice(1, 7), 16)
  return [toLinear(((v >> 16) & 255) / 255), toLinear(((v >> 8) & 255) / 255), toLinear((v & 255) / 255)]
}

function hash(x: number, y: number, s: number): number {
  const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453
  return h - Math.floor(h)
}
/** Value noise; with `period` > 0 it repeats every `period` cells (tileable bakes). */
function valueNoise(x: number, y: number, s: number, period = 0): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  const u = fx * fx * (3 - 2 * fx)
  const v = fy * fy * (3 - 2 * fy)
  const w = (n: number) => (period > 0 ? ((n % period) + period) % period : n)
  const a = hash(w(xi), w(yi), s)
  const b = hash(w(xi + 1), w(yi), s)
  const c = hash(w(xi), w(yi + 1), s)
  const d = hash(w(xi + 1), w(yi + 1), s)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}
function fbm(x: number, y: number, s: number, period = 0): number {
  if (period > 0) return valueNoise(x, y, s, period) * 0.55 + valueNoise(x * 2 + 11, y * 2, s, period * 2) * 0.3 + valueNoise(x * 4 + 23, y * 4, s, period * 4) * 0.15
  return valueNoise(x, y, s) * 0.55 + valueNoise(x * 2.03 + 11.7, y * 2.03, s) * 0.3 + valueNoise(x * 4.11 + 23.1, y * 4.11, s) * 0.15
}
/** A length that divides `meters` a whole number of times (so a bake tiles). */
function fit(length: number, meters: number): number {
  return meters / Math.max(1, Math.round(meters / length))
}

/** The description a layer reference gives without reading files (null for files and images). */
export function layerDescNow(ref: string): MaterialDesc | null {
  const builtin = builtinName(ref)
  if (builtin) return builtinMaterial(builtin)
  const preset = presetName(ref)
  if (preset) {
    const { layers: _l, ...base } = PRESET_INFO[preset].fields
    return resolveMaterialFields(base)
  }
  return null
}

interface Sampler {
  px: SurfacePixels
  color: [number, number, number]
  rough: number
  tile: number
}

function sampler(desc: MaterialDesc, tint: string, tile: [number, number] | null, size: number): Sampler {
  const name: BuiltinMaterial = desc.builtin ?? 'plaster'
  const px = surfacePixels(name, size)
  const c = hexLinear(desc.color)
  const t = hexLinear(tint)
  // Colors of a material without built-in textures still show, on a neutral grain.
  const color: [number, number, number] = desc.builtin ? [c[0] * t[0], c[1] * t[1], c[2] * t[2]] : [c[0] * t[0] / 0.75, c[1] * t[1] / 0.75, c[2] * t[2] / 0.75]
  return { px, color, rough: desc.roughness, tile: (tile ?? desc.tileSize)[0] }
}

function sample(s: Sampler, mx: number, my: number): { r: number; g: number; b: number; h: number; nx: number; ny: number; rough: number; crev: number } {
  const S = s.px.size
  const x = ((Math.floor((mx / s.tile) * S) % S) + S) % S
  const y = ((Math.floor((my / s.tile) * S) % S) + S) % S
  const o = (y * S + x) * 4
  const a = s.px.albedo
  const d = s.px.data
  return {
    r: toLinear(a[o]! / 255) * s.color[0],
    g: toLinear(a[o + 1]! / 255) * s.color[1],
    b: toLinear(a[o + 2]! / 255) * s.color[2],
    h: a[o + 3]! / 255,
    nx: d[o]! / 127.5 - 1,
    ny: d[o + 1]! / 127.5 - 1,
    rough: (d[o + 2]! / 127.5) * s.rough,
    crev: d[o + 3]! / 255,
  }
}

export interface FlatOptions {
  /** Pixels per side of the result. */
  size: number
  /** Meters shown across. Default: twice the base tile. */
  meters?: number
  /** Light it (a swatch) or give plain colors (a terrain layer). */
  lit?: boolean
  /** Texture size to sample from. */
  textureSize?: number
  /** The result repeats seamlessly (terrain layers): tile and patch sizes are nudged to fit. */
  tileable?: boolean
}

/** RGBA (sRGB) of a material on flat ground, its layers applied; alpha holds the height (unlit) or 255 (lit). */
export function flatMaterialPixels(desc: MaterialDesc, options: FlatOptions): Uint8ClampedArray {
  const size = options.size
  const tex = options.textureSize ?? 256
  const meters = options.meters ?? desc.tileSize[0] * 2
  const tileable = !!options.tileable
  const base = sampler(desc.builtin ? desc : { ...desc, builtin: null }, '#ffffff', null, tex)
  if (tileable) base.tile = fit(base.tile, meters)
  const layers = drawnLayers(desc.layers).map((layer) => {
    const ld = layer.material ? layerDescNow(layer.material) : plainMaterial('#ffffff', 0, 0.06)
    const s = ld ? sampler(ld, layer.color, layer.tileSize, tex) : null
    if (s && tileable) s.tile = fit(s.tile, meters)
    return { layer, s }
  })
  const brkPeriod = tileable ? Math.max(1, Math.round(meters * 3.1)) : 0
  const brkScale = tileable ? brkPeriod / meters : 3.1
  const out = new Uint8ClampedArray(size * size * 4)
  const light = [-0.45, 0.55, 0.7]
  const ll = Math.hypot(light[0]!, light[1]!, light[2]!)
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const mx = (px / size) * meters
      const my = (py / size) * meters
      const b = sample(base, mx, my)
      let r = b.r
      let g = b.g
      let bl = b.b
      let h = b.h
      let nx = b.nx
      let ny = b.ny
      let rough = b.rough
      let crev = b.crev
      const brk = tileable
        ? valueNoise(mx * brkScale, my * brkScale, 3, brkPeriod) * 0.6 + valueNoise(mx * brkScale * 4, my * brkScale * 4, 5, brkPeriod * 4) * 0.4
        : valueNoise(mx * 3.1, my * 3.1, 3) * 0.6 + valueNoise(mx * 11.3, my * 11.3, 5) * 0.4
      for (const { layer, s } of layers) {
        const p: SurfacePoint = {
          normalY: 1,
          y: 0,
          cavity: clamp01(crev * 1.7),
          edge: clamp01((h - 0.62) / 0.33) * 0.7,
          patch: (sizeM, seed) => {
            if (!tileable) return fbm(mx / sizeM + seed * 17.13, my / sizeM, seed)
            const k = Math.max(1, Math.round(meters / sizeM))
            return fbm((mx / meters) * k + seed * 17, (my / meters) * k, seed, k)
          },
          paint: () => 0,
        }
        // Terrain and swatches have no world height: rules by height count as met.
        const rules = { ...layer, where: layer.where.filter((w) => w.on !== 'height' && w.on !== 'slope' && w.on !== 'painted') }
        const suit = layerSuitability(rules, p)
        if (layer.material && s) {
          const l = sample(s, mx, my)
          const c = layerCoverage(layer, suit, l.h, h, brk)
          r += (l.r - r) * c
          g += (l.g - g) * c
          bl += (l.b - bl) * c
          nx += (l.nx - nx) * c
          ny += (l.ny - ny) * c
          rough += (l.rough - rough) * c
          crev += (l.crev - crev) * c
          h += (l.h - h) * c
        } else {
          const c = layerCoverage(layer, suit, 0.5, h, brk) * layer.wetness
          const dark = 1 + (0.62 - 0.2 * rough - 1) * c
          r *= dark
          g *= dark
          bl *= dark
          rough += (0.06 - rough) * c
          nx *= 1 - c
          ny *= 1 - c
        }
      }
      const o = (py * size + px) * 4
      if (options.lit) {
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny))
        const diffuse = Math.max(0, (nx * light[0]! + ny * light[1]! + nz * light[2]!) / ll)
        const spec = Math.pow(Math.max(0, diffuse), 2 + (1 - clamp01(rough)) * 60) * (1 - clamp01(rough)) * 0.6
        const k = 0.35 + diffuse * 0.95
        out[o] = Math.round(toSrgb(clamp01(r * k + spec)) * 255)
        out[o + 1] = Math.round(toSrgb(clamp01(g * k + spec)) * 255)
        out[o + 2] = Math.round(toSrgb(clamp01(bl * k + spec)) * 255)
        out[o + 3] = 255
      } else {
        out[o] = Math.round(toSrgb(clamp01(r)) * 255)
        out[o + 1] = Math.round(toSrgb(clamp01(g)) * 255)
        out[o + 2] = Math.round(toSrgb(clamp01(bl)) * 255)
        out[o + 3] = Math.round(clamp01(h) * 255)
      }
    }
  }
  return out
}

/** Average color of a built-in (for flat tiles where nothing else is known). */
export function builtinColor(name: BuiltinMaterial): string {
  return BUILTIN_INFO[name].fields.color ?? '#ffffff'
}
