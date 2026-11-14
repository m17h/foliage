/**
 * Built-in ground materials, made procedurally (no files), so painting
 * works in an empty project: grass, meadow, forest floor, dirt, mud, sand,
 * gravel, rock, cliff, snow. Each is a seamless tile: sRGB color in RGB and
 * a height in A (used to blend layers by height, so rock pokes through grass
 * at its cracks, and for bump detail).
 *
 * TODO(3D look): when the shared material pipeline lands, a layer's
 * `material` will name one of its materials; `groundMaterialPixels` is the
 * single place to switch.
 */
import type { BuiltinGroundMaterial } from '@shared/terrain/format'

export const GROUND_TEXTURE_SIZE = 256

/** Surface response of a material: roughness and how strongly its height shows as bumps. */
export const GROUND_SURFACE: Record<BuiltinGroundMaterial, { roughness: number; bump: number }> = {
  grass: { roughness: 0.95, bump: 0.6 },
  meadow: { roughness: 0.95, bump: 0.5 },
  'forest-floor': { roughness: 0.95, bump: 0.8 },
  dirt: { roughness: 0.92, bump: 0.9 },
  mud: { roughness: 0.55, bump: 0.5 },
  sand: { roughness: 0.9, bump: 0.4 },
  gravel: { roughness: 0.88, bump: 1.2 },
  rock: { roughness: 0.82, bump: 1.6 },
  cliff: { roughness: 0.85, bump: 1.8 },
  snow: { roughness: 0.6, bump: 0.35 },
}

// --- periodic noise ---------------------------------------------------------------------

function hashInt(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)

/** Value noise with period `p` lattice cells (tiles seamlessly), [0, 1]. */
function vnoise(x: number, y: number, p: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = fade(x - xi)
  const fy = fade(y - yi)
  const m = (v: number) => ((v % p) + p) % p
  const a = hashInt(m(xi), m(yi), seed)
  const b = hashInt(m(xi + 1), m(yi), seed)
  const c = hashInt(m(xi), m(yi + 1), seed)
  const d = hashInt(m(xi + 1), m(yi + 1), seed)
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
}

/** Fractal value noise over a unit tile (u, v in [0, 1)), base period `p` cells. */
function fbm(u: number, v: number, p: number, octaves: number, seed: number, gain = 0.5): number {
  let sum = 0
  let amp = 1
  let norm = 0
  let period = p
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(u * period, v * period, period, seed + o * 13)
    norm += amp
    amp *= gain
    period *= 2
  }
  return sum / norm
}

/** Periodic cellular noise: distance to the nearest and second-nearest feature point (in cells) and the nearest cell's id. */
function worley(u: number, v: number, p: number, seed: number): [number, number, number] {
  const x = u * p
  const y = v * p
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  let f1 = 9
  let f2 = 9
  let id = 0
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const cx = xi + dx
    const cy = yi + dy
    const mx = ((cx % p) + p) % p
    const my = ((cy % p) + p) % p
    const px = cx + hashInt(mx, my, seed)
    const py = cy + hashInt(mx, my, seed + 7)
    const d = Math.hypot(px - x, py - y)
    if (d < f1) {
      f2 = f1
      f1 = d
      id = hashInt(mx, my, seed + 3)
    } else if (d < f2) f2 = d
  }
  return [f1, f2, id]
}

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

type Pixel = [number, number, number, number]

/** Color (linear-ish 0..1, written as sRGB-ish bytes) and height of one material at (u, v). */
function shade(material: BuiltinGroundMaterial, u: number, v: number, out: Pixel): void {
  switch (material) {
    case 'grass':
    case 'meadow': {
      const meadow = material === 'meadow'
      const patch = fbm(u, v, 3, 4, 11)
      const blades = fbm(u * 1, v * 1, 48, 2, 21)
      const streak = vnoise(u * 160, v * 40, 160, 5) * 0.5 + vnoise(u * 40, v * 160, 160, 6) * 0.5
      const dry = smooth(0.62, 0.8, fbm(u, v, 6, 3, 31))
      const base: Pixel = meadow ? [0.42, 0.5, 0.2, 0] : [0.27, 0.4, 0.14, 0]
      const light = 0.78 + patch * 0.38 + (blades - 0.5) * 0.22 + (streak - 0.5) * 0.2
      out[0] = mix(base[0] * light, 0.55, dry * 0.35)
      out[1] = mix(base[1] * light, 0.5, dry * 0.25)
      out[2] = mix(base[2] * light, 0.22, dry * 0.3)
      if (meadow) {
        // A few specks of small flowers.
        const [f1, , id] = worley(u, v, 40, 77)
        if (f1 < 0.09 && id > 0.55) {
          const yellow = id > 0.8
          out[0] = yellow ? 0.92 : 0.95
          out[1] = yellow ? 0.82 : 0.95
          out[2] = yellow ? 0.25 : 0.9
        }
      }
      out[3] = clamp(0.35 + blades * 0.35 + streak * 0.2)
      break
    }
    case 'forest-floor': {
      const n = fbm(u, v, 4, 4, 41)
      const [f1, , id] = worley(u, v, 18, 43)
      const leaf = f1 < 0.32 ? 1 : 0
      const needles = vnoise(u * 120, v * 30, 120, 44) * 0.5 + vnoise(u * 30, v * 120, 120, 45) * 0.5
      const tone = 0.7 + n * 0.5
      out[0] = (leaf ? mix(0.34, 0.45, id) : 0.21) * tone + (needles - 0.5) * 0.06
      out[1] = (leaf ? mix(0.22, 0.3, id) : 0.19) * tone + (needles - 0.5) * 0.05
      out[2] = (leaf ? 0.1 : 0.1) * tone
      out[3] = clamp(0.3 + (leaf ? 0.25 : 0) + n * 0.3 + needles * 0.15)
      break
    }
    case 'dirt':
    case 'mud': {
      const mud = material === 'mud'
      const n = fbm(u, v, 4, 5, mud ? 51 : 61)
      const [f1, f2, id] = worley(u, v, mud ? 10 : 28, mud ? 53 : 63)
      // A few pebbles of different sizes, not a pattern of dots.
      const pebble = mud ? 0 : smooth(0.18 + id * 0.22, 0.1 + id * 0.15, f1) * (id > 0.72 ? 1 : 0)
      const crack = mud ? smooth(0.08, 0.0, f2 - f1) * 0.6 : 0
      const tone = 0.75 + n * 0.45
      const base: Pixel = mud ? [0.22, 0.16, 0.11, 0] : [0.37, 0.28, 0.19, 0]
      out[0] = mix(base[0] * tone, 0.5 + id * 0.1, pebble * 0.6) * (1 - crack * 0.5)
      out[1] = mix(base[1] * tone, 0.46 + id * 0.08, pebble * 0.6) * (1 - crack * 0.5)
      out[2] = mix(base[2] * tone, 0.4 + id * 0.06, pebble * 0.6) * (1 - crack * 0.5)
      out[3] = clamp(0.25 + n * 0.35 + pebble * 0.4 - crack * 0.3)
      break
    }
    case 'sand': {
      const n = fbm(u, v, 4, 3, 71)
      const grain = hashInt(Math.floor(u * 512), Math.floor(v * 512), 72)
      const ripple = Math.sin((u * 14 + fbm(u, v, 3, 3, 73) * 2.5) * Math.PI * 2) * 0.5 + 0.5
      const tone = 0.88 + n * 0.2 + (grain - 0.5) * 0.08 + ripple * 0.05
      out[0] = 0.76 * tone
      out[1] = 0.67 * tone
      out[2] = 0.5 * tone
      out[3] = clamp(0.3 + ripple * 0.3 + n * 0.2)
      break
    }
    case 'gravel': {
      const [f1, f2, id] = worley(u, v, 26, 81)
      const stone = smooth(0.05, 0.16, f2 - f1)
      const n = fbm(u, v, 6, 3, 82)
      const tone = (0.38 + id * 0.25) * (0.6 + stone * 0.5) * (0.85 + n * 0.3)
      out[0] = tone * 1.02
      out[1] = tone * 0.98
      out[2] = tone * 0.92
      out[3] = clamp(stone * 0.8 * (1 - f1) + 0.1)
      break
    }
    case 'rock':
    case 'cliff': {
      const cliff = material === 'cliff'
      const seed = cliff ? 91 : 101
      const n = fbm(u, v, 4, 6, seed, 0.55)
      const fine = fbm(u, v, 32, 3, seed + 1, 0.5)
      // Veins: thin dark lines where a noise crosses its middle (no cell pattern).
      const veinNoise = fbm(u, v, 5, 4, seed + 2, 0.5)
      const vein = smooth(0.018, 0.0, Math.abs(veinNoise - 0.5)) * smooth(0.4, 0.65, fbm(u, v, 3, 3, seed + 4))
      const strata = Math.sin((v * (cliff ? 7 : 4) + n * 2.2) * Math.PI * 2) * 0.5 + 0.5
      const lichen = smooth(0.6, 0.74, fbm(u, v, 5, 3, seed + 5)) * (cliff ? 0.25 : 0.5)
      const tone = (cliff ? 0.33 : 0.4) * (0.6 + n * 0.6 + (fine - 0.5) * 0.3 + strata * 0.1) * (1 - vein * 0.18)
      out[0] = mix(tone * 1.04, 0.4, lichen * 0.4)
      out[1] = mix(tone * 1.0, 0.43, lichen * 0.4)
      out[2] = mix(tone * 0.93, 0.28, lichen * 0.4)
      out[3] = clamp(0.3 + n * 0.5 + (fine - 0.5) * 0.25 + strata * 0.08 - vein * 0.5)
      break
    }
    case 'snow': {
      const n = fbm(u, v, 3, 4, 111)
      const sparkle = hashInt(Math.floor(u * 256), Math.floor(v * 256), 112) > 0.985 ? 0.06 : 0
      const tone = 0.88 + n * 0.12 + sparkle
      out[0] = 0.9 * tone
      out[1] = 0.93 * tone
      out[2] = 0.98 * tone
      out[3] = clamp(0.3 + n * 0.4)
      break
    }
  }
}

const cache = new Map<string, Uint8Array>()

/** RGBA bytes (RGB sRGB-ish color, A height) of a built-in material, `size` x `size`, cached. */
export function groundMaterialPixels(material: BuiltinGroundMaterial, size = GROUND_TEXTURE_SIZE): Uint8Array {
  const key = `${material}:${size}`
  const hit = cache.get(key)
  if (hit) return hit
  const out = new Uint8Array(size * size * 4)
  const px: Pixel = [0, 0, 0, 0]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      shade(material, x / size, y / size, px)
      const o = (y * size + x) * 4
      // Linear-ish values to sRGB bytes.
      out[o] = Math.round(Math.pow(clamp(px[0]), 1 / 2.2) * 255)
      out[o + 1] = Math.round(Math.pow(clamp(px[1]), 1 / 2.2) * 255)
      out[o + 2] = Math.round(Math.pow(clamp(px[2]), 1 / 2.2) * 255)
      out[o + 3] = Math.round(clamp(px[3]) * 255)
    }
  }
  cache.set(key, out)
  return out
}

/** Average color (sRGB hex) of a built-in material, for maps and swatches. */
export function groundMaterialColor(material: BuiltinGroundMaterial): string {
  const pixels = groundMaterialPixels(material)
  let r = 0
  let g = 0
  let b = 0
  const count = pixels.length / 4
  for (let i = 0; i < pixels.length; i += 4) {
    r += pixels[i]!
    g += pixels[i + 1]!
    b += pixels[i + 2]!
  }
  const hex = (v: number) => Math.round(v / count).toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}
