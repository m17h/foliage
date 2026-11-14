/** Seeded random numbers and 2D noise (simplex, fractal, ridged), deterministic everywhere. */

/** mulberry32: small, fast, good enough for placement and noise permutations. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Integer hash of two coordinates and a seed, in [0, 1). */
export function hash2(x: number, z: number, seed = 0): number {
  let h = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1)) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const F2 = 0.5 * (Math.sqrt(3) - 1)
const G2 = (3 - Math.sqrt(3)) / 6
const GRAD = [1, 1, -1, 1, 1, -1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1]

export class Noise2D {
  private readonly perm = new Uint8Array(512)

  constructor(seed = 0) {
    const random = rng(seed * 2654435761 + 1)
    const p = new Uint8Array(256)
    for (let i = 0; i < 256; i++) p[i] = i
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      const t = p[i]!
      p[i] = p[j]!
      p[j] = t
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255]!
  }

  /** Simplex noise in about [-1, 1]. */
  simplex(x: number, y: number): number {
    const perm = this.perm
    const s = (x + y) * F2
    const i = Math.floor(x + s)
    const j = Math.floor(y + s)
    const t = (i + j) * G2
    const x0 = x - (i - t)
    const y0 = y - (j - t)
    const i1 = x0 > y0 ? 1 : 0
    const j1 = 1 - i1
    const x1 = x0 - i1 + G2
    const y1 = y0 - j1 + G2
    const x2 = x0 - 1 + 2 * G2
    const y2 = y0 - 1 + 2 * G2
    const ii = i & 255
    const jj = j & 255
    let n = 0
    let t0 = 0.5 - x0 * x0 - y0 * y0
    if (t0 > 0) {
      const g = (perm[ii + perm[jj]!]! & 7) * 2
      t0 *= t0
      n += t0 * t0 * (GRAD[g]! * x0 + GRAD[g + 1]! * y0)
    }
    let t1 = 0.5 - x1 * x1 - y1 * y1
    if (t1 > 0) {
      const g = (perm[ii + i1 + perm[jj + j1]!]! & 7) * 2
      t1 *= t1
      n += t1 * t1 * (GRAD[g]! * x1 + GRAD[g + 1]! * y1)
    }
    let t2 = 0.5 - x2 * x2 - y2 * y2
    if (t2 > 0) {
      const g = (perm[ii + 1 + perm[jj + 1]!]! & 7) * 2
      t2 *= t2
      n += t2 * t2 * (GRAD[g]! * x2 + GRAD[g + 1]! * y2)
    }
    return 70 * n
  }

  /** Fractal sum of `octaves` simplex layers, about [-1, 1]. */
  fbm(x: number, y: number, octaves = 5, lacunarity = 2, gain = 0.5): number {
    let sum = 0
    let amp = 1
    let norm = 0
    let f = 1
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.simplex(x * f + o * 17.3, y * f - o * 9.1)
      norm += amp
      amp *= gain
      f *= lacunarity
    }
    return sum / norm
  }

  /** Ridged multifractal in [0, 1]: sharp crests, like mountain ranges. */
  ridged(x: number, y: number, octaves = 5, lacunarity = 2, gain = 0.5): number {
    let sum = 0
    let amp = 1
    let norm = 0
    let f = 1
    let prev = 1
    for (let o = 0; o < octaves; o++) {
      let v = 1 - Math.abs(this.simplex(x * f + o * 31.7, y * f + o * 7.7))
      v *= v
      sum += v * amp * prev
      norm += amp
      prev = v
      amp *= gain
      f *= lacunarity
    }
    return sum / norm
  }
}

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a || 1e-9))
  return t * t * (3 - 2 * t)
}
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
