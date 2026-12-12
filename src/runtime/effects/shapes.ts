/**
 * Particle pictures, drawn by the engine's own code into one atlas (no image
 * files): soft dots, glows, sparks, rings, stars, leaves, drops, snowflakes,
 * bubbles, confetti, hearts, shards, and two animated flipbooks (billowing
 * smoke and licking flames, 8 frames each). White with alpha; particles
 * multiply in their color. Pixel-art effects sample the same pictures on an
 * art-pixel grid with a hard edge (see material.ts), so every shape has its
 * pixel version without a second set of art.
 *
 * Deterministic and DOM-free (a Uint8Array), so tests and contact sheets
 * get identical pictures.
 */
import type { ParticleShape } from '@shared/effects/format'

export const TILE = 64
export const ATLAS_COLUMNS = 8
export const ATLAS_ROWS = 4
export const ATLAS_WIDTH = TILE * ATLAS_COLUMNS
export const ATLAS_HEIGHT = TILE * ATLAS_ROWS
export const FLIPBOOK_FRAMES = 8

/** First tile and number of frames of each shape. */
export const SHAPE_TILES: Record<ParticleShape, { tile: number; frames: number }> = {
  soft: { tile: 0, frames: 1 },
  glow: { tile: 1, frames: 1 },
  spark: { tile: 2, frames: 1 },
  streak: { tile: 3, frames: 1 },
  ring: { tile: 4, frames: 1 },
  star: { tile: 5, frames: 1 },
  leaf: { tile: 6, frames: 1 },
  drop: { tile: 7, frames: 1 },
  snow: { tile: 8, frames: 1 },
  bubble: { tile: 9, frames: 1 },
  confetti: { tile: 10, frames: 1 },
  square: { tile: 11, frames: 1 },
  heart: { tile: 12, frames: 1 },
  cross: { tile: 13, frames: 1 },
  petal: { tile: 14, frames: 1 },
  shard: { tile: 15, frames: 1 },
  smoke: { tile: 16, frames: FLIPBOOK_FRAMES },
  flame: { tile: 24, frames: FLIPBOOK_FRAMES },
}

// --- noise ---------------------------------------------------------------------------------

function hash(x: number, y: number, z: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function valueNoise(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z)
  const xf = x - xi, yf = y - yi, zf = z - zi
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf)
  const l = (a: number, b: number, t: number) => a + (b - a) * t
  const c = (dx: number, dy: number, dz: number) => hash(xi + dx, yi + dy, zi + dz)
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v),
    l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  )
}

function fbm(x: number, y: number, z: number, octaves = 4): number {
  let sum = 0, amp = 0.5, f = 1, norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * f, y * f, z * f) * amp
    norm += amp
    amp *= 0.5
    f *= 2.03
  }
  return sum / norm
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

// --- shapes ----------------------------------------------------------------------------------

/** A shape: (u, v in -1..1, frame) -> [brightness 0..1, alpha 0..1]. */
type Painter = (u: number, v: number, frame: number) => [number, number]

const PAINTERS: Record<string, Painter> = {
  soft: (u, v) => {
    const r = Math.hypot(u, v)
    const a = Math.pow(clamp01(1 - r), 1.6)
    return [1, a]
  },
  glow: (u, v) => {
    const r = Math.hypot(u, v)
    const core = Math.exp(-r * r * 18)
    const halo = Math.pow(clamp01(1 - r), 3) * 0.55
    return [1, clamp01(core + halo)]
  },
  spark: (u, v) => {
    // A bright point with a short cross glint.
    const r = Math.hypot(u, v)
    const core = Math.exp(-r * r * 30)
    const glint = Math.exp(-Math.abs(u) * 26) * Math.exp(-v * v * 3) + Math.exp(-Math.abs(v) * 26) * Math.exp(-u * u * 3)
    return [1, clamp01(core + glint * 0.6 * clamp01(1 - r))]
  },
  streak: (u, v) => {
    // Long thin glow along v (stretched particles: rain, sparks in motion).
    const across = Math.exp(-u * u * 40)
    const along = Math.pow(clamp01(1 - Math.abs(v)), 0.8)
    return [1, across * along]
  },
  ring: (u, v) => {
    const r = Math.hypot(u, v)
    const a = Math.exp(-Math.pow((r - 0.72) / 0.11, 2))
    return [1, a * smooth(1, 0.92, r)]
  },
  star: (u, v) => {
    const r = Math.hypot(u, v)
    const ang = Math.atan2(v, u)
    const spikes = Math.pow(Math.abs(Math.cos(ang * 2)), 18)
    const shape = Math.exp(-r * 7) * 0.8 + spikes * Math.exp(-r * 2.6) * clamp01(1 - r)
    return [1, clamp01(shape + Math.exp(-r * r * 40))]
  },
  leaf: (u, v) => {
    // A pointed oval along v with a vein; slightly bent.
    const bend = u + 0.12 * v * v
    const width = 0.42 * Math.pow(clamp01(1 - v * v), 0.7) * (v > 0 ? 1 - v * 0.35 : 1)
    const inside = smooth(width, width - 0.06, Math.abs(bend)) * smooth(0.98, 0.9, Math.abs(v))
    const stem = v < -0.85 && Math.abs(bend) < 0.04 ? 1 : 0
    const vein = 1 - 0.35 * Math.exp(-bend * bend * 900) - 0.15 * Math.exp(-Math.pow(Math.abs(bend) - Math.abs(v + 0.6) * 0.3, 2) * 1200)
    const shade = 0.82 + 0.18 * (1 - Math.abs(bend) / Math.max(0.05, width))
    return [clamp01(vein * shade), Math.max(inside, stem)]
  },
  drop: (u, v) => {
    // Thin tapered streak, brighter at the head (v = 1).
    const t = (v + 1) / 2
    const width = 0.08 + 0.1 * t
    const a = Math.exp(-Math.pow(u / width, 2) * 2.5) * Math.pow(t, 1.5) * smooth(1, 0.9, v)
    return [1, a]
  },
  snow: (u, v) => {
    const r = Math.hypot(u, v)
    const core = smooth(0.55, 0.25, r)
    const soft = Math.pow(clamp01(1 - r), 2) * 0.5
    return [1, clamp01(core + soft)]
  },
  bubble: (u, v) => {
    const r = Math.hypot(u, v)
    const rim = Math.exp(-Math.pow((r - 0.82) / 0.09, 2)) * 0.9
    const fill = r < 0.82 ? 0.12 : 0
    const hl = Math.exp(-(Math.pow(u + 0.32, 2) + Math.pow(v - 0.34, 2)) * 60)
    return [1, clamp01((rim + fill + hl) * smooth(1, 0.9, r))]
  },
  confetti: (u, v) => {
    const a = smooth(0.62, 0.55, Math.abs(u)) * smooth(0.36, 0.3, Math.abs(v))
    return [0.85 + 0.15 * (v > 0 ? 1 : 0), a]
  },
  square: (u, v) => {
    const a = smooth(0.8, 0.72, Math.max(Math.abs(u), Math.abs(v)))
    return [1, a]
  },
  heart: (u, v) => {
    const x = u * 1.15
    const y = -v * 1.15 + 0.25
    const d = Math.pow(x * x + y * y - 0.5, 3) - x * x * y * y * y
    const a = smooth(0.02, -0.02, d)
    return [1, a]
  },
  cross: (u, v) => {
    const bar = (a: number, b: number) => smooth(0.24, 0.18, Math.abs(a)) * smooth(0.85, 0.78, Math.abs(b))
    return [1, Math.max(bar(u, v), bar(v, u))]
  },
  petal: (u, v) => {
    const width = 0.5 * Math.sqrt(clamp01(1 - Math.pow((v + 0.1) / 0.9, 2)))
    const a = smooth(width, width - 0.08, Math.abs(u)) * (v > -0.95 ? 1 : 0)
    return [0.85 + 0.15 * clamp01(v + 0.5), a]
  },
  shard: (u, v) => {
    // A sharp irregular triangle.
    const e1 = v + 0.7
    const e2 = -1.6 * u - 0.55 * v + 0.62
    const e3 = 1.3 * u - 0.6 * v + 0.6
    const d = Math.min(e1, e2, e3)
    return [0.75 + 0.25 * clamp01(u + 0.5), smooth(0, 0.06, d)]
  },
  smoke: (u, v, frame) => {
    // A billowing puff: lumpy noise inside a soft circle, slowly turning over the frames.
    const t = frame / FLIPBOOK_FRAMES
    const r = Math.hypot(u, v)
    const ang = t * Math.PI * 0.5
    const ru = u * Math.cos(ang) - v * Math.sin(ang)
    const rv = u * Math.sin(ang) + v * Math.cos(ang)
    const n = fbm(ru * 2.2 + 7.1, rv * 2.2 + 3.3, t * 1.6, 5)
    const lumps = fbm(ru * 4.5 + 1.3, rv * 4.5, t * 2.4 + 10, 3)
    const edge = 1 - smooth(0.2, 1.0, r + (n - 0.5) * 0.8)
    // Wispy: thin toward the rim, holes where the noise is low.
    const density = clamp01(edge * (0.25 + 1.0 * n * n * 1.6) * (0.6 + 0.6 * lumps) * (1 - 0.35 * r * r))
    // Light from above: tops brighter than undersides, crevices darker.
    const shade = clamp01(0.55 + 0.35 * -v * 0.9 + (lumps - 0.5) * 0.5 + 0.15)
    return [shade, clamp01(density * 1.1)]
  },
  flame: (u, v, frame) => {
    // A teardrop tongue that licks upward; noise scrolls up through the frames.
    const t = frame / FLIPBOOK_FRAMES
    const y = (v + 1) / 2 // 0 bottom .. 1 top
    const n = fbm(u * 2.5 + 3, y * 2.2 - t * 2.0 * 2, 4.2, 4)
    const sway = (fbm(y * 1.7 - t * 2, 9.1, 1.7, 2) - 0.5) * 0.5 * y
    const width = 0.55 * Math.pow(clamp01(1 - y), 0.65) * (0.35 + 0.65 * Math.sqrt(clamp01(y * 3)))
    const d = Math.abs(u - sway) / Math.max(0.001, width)
    const body = smooth(1.05, 0.15, d + (n - 0.5) * 0.9) * smooth(0, 0.12, y)
    const tongue = smooth(0.95, 0.7, y + (n - 0.5) * 0.5)
    const core = smooth(0.6, 0.1, d) * smooth(0.65, 0.2, y)
    return [clamp01(0.6 + 0.4 * core), clamp01(body * tongue * 0.9)]
  },
}

let cached: Uint8Array | null = null

/** The editor builds the same atlas ahead of time. An unsupported or
 * incomplete response leaves the ordinary painter in charge. Never swap
 * the pixels out from under a material already using them. */
export async function prepareParticleAtlas(load: () => Promise<Uint8Array>): Promise<boolean> {
  if (cached) return false
  try {
    const bytes = await load()
    if (cached || bytes.length !== ATLAS_WIDTH * ATLAS_HEIGHT * 4) return false
    cached = bytes
    return true
  } catch {
    return false
  }
}

/** The atlas, ATLAS_WIDTH x ATLAS_HEIGHT RGBA (rows from the top). Built once. */
export function particleAtlas(): Uint8Array {
  if (cached) return cached
  const data = new Uint8Array(ATLAS_WIDTH * ATLAS_HEIGHT * 4)
  const paint = (tile: number, painter: Painter, frame: number) => {
    const tx = (tile % ATLAS_COLUMNS) * TILE
    const ty = Math.floor(tile / ATLAS_COLUMNS) * TILE
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        // Pixel centers; v up.
        const u = ((x + 0.5) / TILE) * 2 - 1
        const v = 1 - ((y + 0.5) / TILE) * 2
        const [b, a] = painter(u, v, frame)
        // One pixel of empty border so neighbours never bleed in.
        const edge = x === 0 || y === 0 || x === TILE - 1 || y === TILE - 1
        const o = ((ty + y) * ATLAS_WIDTH + tx + x) * 4
        const lum = Math.round(clamp01(b) * 255)
        data[o] = lum
        data[o + 1] = lum
        data[o + 2] = lum
        data[o + 3] = edge ? 0 : Math.round(clamp01(a) * 255)
      }
    }
  }
  for (const [name, info] of Object.entries(SHAPE_TILES)) {
    const painter = PAINTERS[name]!
    for (let f = 0; f < info.frames; f++) paint(info.tile + f, painter, f)
  }
  cached = data
  return data
}
