/**
 * Side-view backdrops drawn by code at the map's pixel size: wide strips
 * that tile horizontally (mountains, hills, a tree line, clouds, cave rock,
 * castle towers) and a sun, as built-in sprites
 * `builtin:backdrop/<kind>/<look>`. Each parallax layer holds one strip and
 * repeats it, so a backdrop costs one or two quads per layer.
 *
 * Colors come from the 2D kit's ramps, faded toward the sky's haze the
 * farther a strip stands (atmospheric perspective). Light from the upper
 * left, as everywhere else.
 */
import type { SpriteSheet } from '../sprite'
import { tileLook, type Rgba } from './look'
import type { TilemapLook } from './format'

export const BACKDROP_KINDS = ['mountains', 'hills', 'trees', 'clouds', 'cave', 'castle', 'sun', 'moon'] as const
export type BackdropKind = (typeof BACKDROP_KINDS)[number]
export const BACKDROP_PREFIX = 'builtin:backdrop/'

/** Strip size in meters [width, height] per kind. */
const SIZE: Record<BackdropKind, [number, number]> = {
  mountains: [48, 16],
  hills: [40, 10],
  trees: [32, 8],
  clouds: [56, 8],
  cave: [40, 14],
  castle: [48, 14],
  sun: [3, 3],
  moon: [2.5, 2.5],
}

/**
 * Meters of plain ground under a strip that stands on the ground (its "foot"):
 * the strip's own bottom color carried on down, so when the camera goes lower
 * than where the strip was laid out (pits, caves, tall maps) its base never
 * shows with sky under it. The pivot sits at the top of the foot, so the
 * strip itself stays where it was placed.
 */
const FOOT: Record<BackdropKind, number> = { mountains: 8, hills: 8, trees: 8, clouds: 0, cave: 8, castle: 8, sun: 0, moon: 0 }

/** Haze (the sky near the horizon) each strip fades toward, and how much. */
const HAZE: Rgba = [168, 204, 232, 255]
const FADE: Record<BackdropKind, number> = { mountains: 0.42, hills: 0.26, trees: 0.1, clouds: 0, cave: 0.35, castle: 0.42, sun: 0, moon: 0 }

export function backdropSprite(kind: BackdropKind, look: TilemapLook): string {
  return `${BACKDROP_PREFIX}${kind}/${look}`
}

export function parseBackdropSprite(path: string): { kind: BackdropKind; look: TilemapLook } | null {
  if (!path.startsWith(BACKDROP_PREFIX)) return null
  const [kind, look] = path.slice(BACKDROP_PREFIX.length).split('/')
  if (!(BACKDROP_KINDS as readonly string[]).includes(kind ?? '') || (look !== 'classic' && look !== 'rich')) return null
  return { kind: kind as BackdropKind, look }
}

/** Width and height of a strip in meters. */
export function backdropSize(kind: BackdropKind): [number, number] {
  return SIZE[kind]
}

function hash(x: number, s: number): number {
  let h = (x * 374761393 + s * 668265263) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** 1D value noise wrapping at `period` (pixels), cell `cell`. */
function wrap1(x: number, cell: number, period: number, seed: number): number {
  const n = Math.max(1, Math.round(period / cell))
  const f = x / (period / n)
  const i = Math.floor(f)
  const t = f - i
  const s = t * t * (3 - 2 * t)
  const a = hash(((i % n) + n) % n, seed)
  const b = hash((((i + 1) % n) + n) % n, seed)
  return a + (b - a) * s
}

function fbm1(x: number, period: number, cells: number[], seed: number): number {
  let sum = 0
  let amp = 1
  let total = 0
  for (let k = 0; k < cells.length; k++) {
    sum += wrap1(x, cells[k]!, period, seed + k * 31) * amp
    total += amp
    amp *= 0.5
  }
  return sum / total
}

function mix(a: Rgba, b: Rgba, t: number): Rgba {
  return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t), 255]
}

interface Img {
  width: number
  height: number
  data: Uint8ClampedArray
}

function put(img: Img, x: number, y: number, c: Rgba): void {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return
  const i = (y * img.width + x) * 4
  img.data[i] = c[0]
  img.data[i + 1] = c[1]
  img.data[i + 2] = c[2]
  img.data[i + 3] = c[3]
}

const BAYER = [0, 2, 3, 1]
const dither = (x: number, y: number, t: number) => (BAYER[(y & 1) * 2 + (x & 1)]! + 0.5) / 4 < t

/**
 * A silhouette strip: `profile(x)` is the height in pixels of the shape at
 * column x (wrapping); filled to the bottom and shaded by its slope (light
 * from the upper left) into the ramp, then faded toward the haze.
 */
function silhouette(img: Img, profile: (x: number) => number, ramp: Rgba[], base: number, fade: number, extra?: (x: number, y: number, top: number, c: Rgba) => Rgba, shade?: (x: number) => number): void {
  const W = img.width
  const H = img.height
  const heights = Array.from({ length: W }, (_, x) => Math.max(0, Math.min(H, Math.round(profile(x)))))
  const at = (k: number) => ramp[Math.max(0, Math.min(ramp.length - 1, k))]!
  // Facets: the slope over a wide window (light from the upper left), never pixel noise.
  // Facets: each peak's ridge runs down from its top, slightly slanted; left of it is lit, right of it in shade.
  const r = Math.max(3, Math.round(H / 10))
  const peaks: { x: number; top: number; lean: number }[] = []
  for (let x = 0; x < W; x++) {
    let max = true
    for (let d = 1; d <= r && max; d++) if (heights[(x + d) % W]! > heights[x]! || heights[(x - d + W) % W]! >= heights[x]!) max = false
    if (max) peaks.push({ x, top: H - heights[x]!, lean: (hash(x, 77) - 0.5) * 0.6 })
  }
  const facetAt = (x: number, y: number): number => {
    if (shade) return shade(x)
    if (!peaks.length) return 0
    let best = peaks[0]!
    let bd = Infinity
    for (const pk of peaks) {
      let d = Math.abs(x - pk.x)
      d = Math.min(d, W - d) + Math.max(0, pk.top - y) * 4
      if (d < bd) {
        bd = d
        best = pk
      }
    }
    let dx = x - (best.x + (y - best.top) * best.lean)
    if (dx > W / 2) dx -= W
    if (dx < -W / 2) dx += W
    // Facets are wedges widening down from the peak: away from them the slope stays plain (no vertical edges).
    const reach = Math.max(2, (y - best.top) * 0.75)
    return dx < -1 && -dx < reach ? 0.5 : dx > 1 && dx < reach ? -0.3 : 0
  }
  for (let x = 0; x < W; x++) {
    const h = heights[x]!
    const top = H - h
    for (let y = top; y < H; y++) {
      const s = facetAt(x, y)
      const depth = y - top
      // Lit where the ground rises to the right (it faces the light at the upper left); dithered between facets.
      let k = base
      if (s > 0.35 || (s > 0.15 && dither(x, y, (s - 0.15) / 0.2))) k = base + 1
      else if (s < -0.7) k = base - 2
      else if (s < -0.25 || (s < -0.1 && dither(x, y, (-0.1 - s) / 0.15))) k = base - 1
      if (depth === 0) k = Math.max(k, base)
      // Fade toward the bottom into the haze (things far away stand in air).
      let c = at(k)
      if (extra) c = extra(x, y, top, c)
      // Air: more haze toward the bottom of the strip (by height, the same in every column), in quarter steps with a dither between.
      const air = Math.min(0.85, fade + 0.22 * (y / H))
      const lo = Math.floor(air * 6) / 6
      c = mix(c, HAZE, dither(x, y, (air - lo) * 6) ? lo + 1 / 6 : lo)
      put(img, x, y, c)
    }
  }
}

/** A small leaf-shaped cluster of pixels (offsets). */
const CLUSTER: readonly (readonly [number, number])[] = [[0, -1], [-1, 0], [0, 0], [1, 0], [0, 1], [1, 1]]

/** 2D value noise wrapping at `period` along x (pixels); `cell` the feature size. */
function noise2(x: number, z: number, cell: number, period: number, seed: number): number {
  const n = Math.max(1, Math.round(period / cell))
  const fx = x / (period / n)
  const ix = Math.floor(fx)
  const iz = Math.floor(z)
  const tx = fx - ix
  const tz = z - iz
  const sx = tx * tx * (3 - 2 * tx)
  const sz = tz * tz * (3 - 2 * tz)
  const h = (i: number, j: number) => hash((((i % n) + n) % n) + j * 7919, seed)
  const a = h(ix, iz) + (h(ix + 1, iz) - h(ix, iz)) * sx
  const b = h(ix, iz + 1) + (h(ix + 1, iz + 1) - h(ix, iz + 1)) * sx
  return a + (b - a) * sz
}

/** Ridged noise (sharp crests, soft valleys), 0..1, wrapping along x. */
function ridged(x: number, z: number, period: number, cells: number[], seed: number): number {
  let sum = 0
  let amp = 1
  let total = 0
  for (let k = 0; k < cells.length; k++) {
    const q = 1 - Math.abs(2 * noise2(x, z * (k + 1), cells[k]!, period, seed + k * 31) - 1)
    sum += q * q * amp
    total += amp
    amp *= 0.5
  }
  return sum / total
}

/** Every open pixel below something drawn in its column gets `c` (the haze at the feet of ridges). */
function fillDown(img: Img, c: Rgba): void {
  for (let x = 0; x < img.width; x++) {
    let seen = false
    for (let y = 0; y < img.height; y++) {
      const o = (y * img.width + x) * 4 + 3
      if (img.data[o]) seen = true
      else if (seen) put(img, x, y, c)
    }
  }
}

function blank(w: number, h: number): Img {
  return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }
}

function rampOf(look: TilemapLook, material: string): Rgba[] {
  return tileLook(look).ramp(material)
}

/** The strip with its foot (FOOT) under it: the bottom row's most common color, carried down. */
function withFoot(img: Img, footPx: number): Img {
  if (footPx <= 0) return img
  const W = img.width
  const H = img.height
  const out = blank(W, H + footPx)
  out.data.set(img.data)
  const counts = new Map<number, number>()
  for (let x = 0; x < W; x++) {
    const o = ((H - 1) * W + x) * 4
    if (img.data[o + 3]! < 255) continue
    const key = (img.data[o]! << 16) | (img.data[o + 1]! << 8) | img.data[o + 2]!
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  let best = -1
  let n = 0
  for (const [key, c] of counts) if (c > n) [best, n] = [key, c]
  if (best < 0) return img
  const c: Rgba = [(best >> 16) & 255, (best >> 8) & 255, best & 255, 255]
  for (let y = H; y < H + footPx; y++) for (let x = 0; x < W; x++) {
    // Columns open at the bottom (gaps between shapes) stay open.
    if (img.data[((H - 1) * W + x) * 4 + 3]! < 255) continue
    put(out, x, y, c)
  }
  return out
}

function draw(kind: BackdropKind, look: TilemapLook): Img {
  const P = tileLook(look).tile
  const [wm, hm] = SIZE[kind]
  const W = Math.round(wm * P)
  const H = Math.round(hm * P)
  const img = blank(W, H)
  const tl = tileLook(look)
  const base = tl.base
  switch (kind) {
    case 'mountains': {
      // A ridged height field drawn ridge behind ridge, far to near: every row lit by its own slope
      // (light from the upper left), snow on the high parts, each farther row hazier.
      const stone = rampOf(look, 'stone')
      const snow = rampOf(look, 'snow')
      const rows = Math.max(16, Math.round(H / 10))
      const ht = (x: number, z: number) => {
        const r = ridged(x, z, W, [W / 3, W / 8, W / 20], 11)
        return r * (0.5 + 0.5 * fbm1(x + z * 97, W, [W / 2.5], 13))
      }
      const hs = new Float32Array(W)
      for (let k = 0; k < rows; k++) {
        const u = k / (rows - 1)
        const z = 3 - u * 1.6
        const baseY = H * (0.5 + 0.45 * u)
        const amp = H * (0.8 - 0.45 * u)
        for (let x = 0; x < W; x++) hs[x] = ht(x, z)
        const air = Math.min(0.9, FADE.mountains + (1 - u) * 0.3)
        for (let x = 0; x < W; x++) {
          const h = hs[x]!
          const y0 = Math.round(baseY - h * amp)
          const slope = (hs[(x + 4) % W]! - hs[(x - 4 + W) % W]!) * 6
          const tone = slope > 0.3 ? base + 1 : slope > -0.12 ? base : slope > -0.5 ? base - 1 : base - 2
          const high = h * (1.1 - 0.45 * u) > 0.5 + (fbm1(x, W, [W / 30], 15) - 0.5) * 0.1
          const ramp = high ? snow : stone
          const c = mix(ramp[Math.max(1, Math.min(ramp.length - 1, tone))]!, HAZE, Math.round(air * 8) / 8)
          const deep = Math.ceil(H / rows) + 6
          for (let y = Math.max(0, y0); y < Math.min(H, y0 + deep); y++) put(img, x, y, c)
        }
      }
      // Whatever is still open below the ridges is the haze at their feet.
      fillDown(img, mix(stone[base - 1]!, HAZE, 0.7))
      break
    }
    case 'hills': {
      // Rolling rows of hills, each topped with a fringe of tiny trees and sinking into mist at its foot.
      const grass = rampOf(look, 'grass')
      const pine = rampOf(look, 'pine')
      const leaf = rampOf(look, 'leaf')
      const rows = 4
      for (let r = 0; r < rows; r++) {
        const u = r / (rows - 1)
        const top = (x: number) => H * (0.28 + 0.2 * u + 0.28 * fbm1(x, W, [W / 2, W / 5, W / 13], 21 + r * 5))
        const haze = FADE.hills + (1 - u) * 0.32
        for (let x = 0; x < W; x++) {
          const t = Math.round(top(x))
          const slope = (top(x + 4) - top(x - 4)) * 0.15
          for (let y = t; y < H; y++) {
            const d = (y - t) / (H - t + 1)
            const lit = y - t < 2 ? 1 : slope > 0.2 ? 0 : slope < -0.25 ? -1 : 0
            const band = Math.sin((y / P) * 1.4 + fbm1(x, W, [W / 6], 23 + r) * 5) > 0.6 ? -1 : 0
            let c = grass[Math.max(1, Math.min(grass.length - 1, base + lit + band))]!
            // Mist gathers at each row's foot.
            const mist = Math.min(1, haze + d * 0.9)
            c = mix(c, HAZE, Math.round(mist * 7) / 7)
            put(img, x, y, c)
          }
          // Trees along the crest: small pines and round trees, lit on the left.
          if (hash(x, 24 + r) < 0.16 + 0.1 * u) {
            const th = Math.round(P * (0.25 + 0.35 * u) * (0.7 + 0.6 * hash(x, 25 + r)))
            const round = hash(x, 26 + r) < 0.4
            for (let dy = 0; dy < th; dy++) {
              const w = round ? Math.round(Math.sqrt(Math.max(0, 1 - ((dy - th / 2) / (th / 2)) ** 2)) * th * 0.45) : Math.round((dy / th) * th * 0.32)
              for (let dx = -w; dx <= w; dx++) {
                const k = dx < 0 ? base : dx === 0 ? base - 1 : base - 2
                const ramp2 = round ? leaf : pine
                put(img, ((x + dx) % W + W) % W, t - th + dy + 1, mix(ramp2[Math.max(1, k)]!, HAZE, Math.round(haze * 7) / 7))
              }
            }
          }
        }
      }
      break
    }
    case 'trees': {
      // A wood's edge: crowns built from many small leaf clusters, dark inside and lit only on the
      // side facing the light, pines between them, trunks in the shade below.
      const pine = rampOf(look, 'pine')
      const leaf = rampOf(look, 'leaf')
      const dark = rampOf(look, 'leaf-dark')
      const bark = rampOf(look, 'bark')
      const at = (ramp: Rgba[], k: number) => ramp[Math.max(1, Math.min(ramp.length - 1, k))]!
      const paint = (x: number, y: number, c: Rgba) => {
        if (y < 0 || y >= H) return
        put(img, ((Math.round(x) % W) + W) % W, Math.round(y), mix(c, HAZE, FADE.trees))
      }
      for (let x = 0; x < W; x++) {
        const h = Math.round(H * (0.34 + 0.08 * fbm1(x, W, [W / 6, W / 14], 33)))
        for (let y = H - h; y < H; y++) paint(x, y, at(dark, base - 2 - (y > H - h * 0.5 ? 1 : 0)))
      }
      const step = Math.max(4, Math.round(P * 0.8))
      const trees: { x: number; h: number; pine: boolean; w: number; i: number }[] = []
      for (let i = 0, x0 = 0; x0 < W - step / 2; i++, x0 += step) trees.push({ i, x: x0 + Math.round((hash(i, 34) - 0.5) * step * 0.8), h: H * (0.55 + 0.4 * hash(i, 31)), pine: hash(i, 32) < 0.4, w: step * (1.4 + 0.9 * hash(i, 35)) })
      trees.sort((p1, p2) => p1.h - p2.h)
      for (const t of trees) {
        const top = H - t.h
        if (t.pine) {
          const tiers = 4
          for (let y = Math.floor(top); y < H; y++) {
            const v = (y - top) / t.h
            const tier = (v * tiers) % 1
            const half = (t.w / 2) * Math.min(1, v * 1.15) * (0.55 + 0.45 * tier)
            for (let dx = -Math.ceil(half); dx <= Math.ceil(half); dx++) {
              if (Math.abs(dx) > half) continue
              const ragged = hash(t.x + dx, y) < 0.25 && Math.abs(dx) > half - 1.5
              if (ragged) continue
              const k = dx < -half * 0.25 ? base + (tier < 0.3 ? 1 : 0) : dx > half * 0.35 ? base - 2 : base - 1
              paint(t.x + dx, y, at(pine, k))
            }
          }
        } else {
          const r = t.w * 0.8
          const ry = Math.max(r * 0.9, t.h * 0.3)
          const cy = top + ry
          for (let y = Math.floor(cy); y < H; y++) for (let dx = -1; dx <= 1; dx++) paint(t.x + dx, y, at(bark, dx < 0 ? base : base - 2))
          // The crown's dark body (a bumpy round), then clusters of leaves: mid tones where light reaches,
          // the lightest only on the side facing it.
          for (let y = Math.floor(cy - ry - 1); y < cy + ry + 1; y++) for (let dx = -Math.ceil(r) - 1; dx <= Math.ceil(r) + 1; dx++) {
            const ang = Math.atan2(y - cy, dx)
            const bump = 0.08 * Math.sin(ang * 7 + t.i) + 0.06 * Math.sin(ang * 13 + t.i * 3)
            if (Math.hypot(dx / r, (y - cy) / ry) > 0.92 + bump) continue
            paint(t.x + dx, y, at(leaf, base - 2))
          }
          const n = Math.round((r * ry) / 1.6)
          for (let pass = 1; pass < 3; pass++) {
            for (let m = 0; m < n * (pass === 1 ? 1 : 0.6); m++) {
              const a = hash(m * 3 + pass, t.i + 90) * Math.PI * 2
              const q = Math.sqrt(hash(m * 5 + pass, t.i + 91)) * 0.9
              const nx = Math.cos(a) * q
              const ny = Math.sin(a) * q
              const light = -nx * 0.55 - ny * 0.8
              if (pass === 1 && light < -0.2) continue
              if (pass === 2 && light < 0.3) continue
              const k = pass === 1 ? (light > 0.1 ? base : base - 1) : base + 1
              for (const [ox, oy] of CLUSTER) paint(t.x + nx * r + ox, cy + ny * ry + oy, at(leaf, k))
            }
          }
        }
      }
      break
    }
    case 'clouds': {
      const white: Rgba = [250, 250, 252, 255]
      const lit: Rgba = [255, 255, 255, 255]
      const shade: Rgba = [214, 226, 240, 255]
      const deep: Rgba = [188, 204, 226, 255]
      const n = Math.round(wm / 9)
      for (let c = 0; c < n; c++) {
        const cx = (c + 0.2 + hash(c, 41) * 0.6) * (W / n)
        const cy = H * (0.35 + 0.4 * hash(c, 42))
        const puffs: [number, number, number][] = []
        const len = P * (3 + hash(c, 43) * 4)
        for (let k = 0; k < 7; k++) {
          const t = k / 6 - 0.5
          puffs.push([cx + t * len, cy - Math.cos(t * Math.PI) * P * 0.6 * hash(k, c + 44) - P * 0.1, P * (0.7 + 0.6 * hash(k, c + 45) * (1 - Math.abs(t)))])
        }
        const flat = cy + P * 0.55
        for (let y = 0; y < H; y++) for (let x = Math.floor(cx - len); x < cx + len; x++) {
          let inside = false
          let top = Infinity
          for (const [px, py, r] of puffs) {
            const d = Math.hypot(x - px, y - py)
            if (d < r) {
              inside = true
              top = Math.min(top, (y - (py - r)) / (2 * r))
            }
          }
          if (!inside || y > flat) continue
          const under = (flat - y) / (P * 0.8)
          const c2 = top < 0.18 ? lit : under < 0.35 ? (dither(x, y, 0.5) ? deep : shade) : under < 0.7 ? shade : white
          put(img, ((x % W) + W) % W, y, c2)
        }
      }
      break
    }
    case 'cave': {
      // Rock columns and stalactites in the dark: a floor profile and a ceiling profile.
      const rock = rampOf(look, 'stone-dark')
      silhouette(img, (x) => H * (0.25 + 0.35 * fbm1(x, W, [W / 6, W / 15, W / 40], 51)), rock, base, FADE.cave)
      const top = (x: number) => H * (0.1 + 0.3 * Math.pow(fbm1(x, W, [W / 8, W / 20, W / 50], 52), 2))
      for (let x = 0; x < W; x++) {
        const h = Math.round(top(x))
        for (let y = 0; y < h; y++) put(img, x, y, mix(rock[y === h - 1 ? base : base - 1]!, HAZE, FADE.cave + 0.1))
      }
      // The cave stands in darkness, not in haze: darken the whole strip.
      for (let i = 0; i < img.data.length; i += 4) {
        if (!img.data[i + 3]) continue
        img.data[i] = img.data[i]! * 0.45
        img.data[i + 1] = img.data[i + 1]! * 0.45
        img.data[i + 2] = img.data[i + 2]! * 0.55
      }
      break
    }
    case 'castle': {
      const stone = rampOf(look, 'stone-dark')
      const roof = rampOf(look, 'roof-slate')
      const heights = new Float32Array(W)
      const roofAt = new Uint8Array(W)
      // Walls with crenellations, towers with pointed roofs.
      for (let x = 0; x < W; x++) heights[x] = H * 0.32 + ((Math.floor(x / (P * 0.25)) % 2) === 0 ? P * 0.25 : 0)
      const towers = Math.round(wm / 8)
      for (let k = 0; k < towers; k++) {
        const cx = (k + 0.3 + hash(k, 61) * 0.4) * (W / towers)
        const tw = P * (1.4 + hash(k, 62))
        const th = H * (0.5 + 0.25 * hash(k, 63))
        for (let x = Math.floor(cx - tw / 2); x < cx + tw / 2; x++) heights[((x % W) + W) % W] = th
        for (let x = Math.floor(cx - tw / 2 - P * 0.2); x < cx + tw / 2 + P * 0.2; x++) {
          const t = Math.abs(x - cx) / (tw / 2 + P * 0.2)
          const v = th + (1 - t) * P * 2.2
          const i = ((x % W) + W) % W
          if (v > heights[i]!) {
            heights[i] = v
            roofAt[i] = 1
          }
        }
      }
      silhouette(img, (x) => heights[x]!, stone, base, FADE.castle, (x, y, top, c) => {
        if (roofAt[x] && y - top < P * 2.2 * (1 - 0) && y < H - heights[x]! + P * 2.2) return mix(roof[c === stone[base + 1] ? base + 1 : base]!, c, 0.2)
        // Windows: dark slits.
        if ((x % Math.round(P * 1.5)) === Math.round(P * 0.7) && (y % Math.round(P * 2)) < P * 0.5 && y - top > P) return stone[1]!
        return c
      })
      break
    }
    case 'sun':
    case 'moon': {
      const sun = kind === 'sun'
      const core: Rgba = sun ? [255, 246, 214, 255] : [232, 236, 250, 255]
      const ring: Rgba = sun ? [255, 226, 150, 255] : [196, 204, 230, 255]
      const cx = W / 2
      const cy = H / 2
      const r = W * (sun ? 0.22 : 0.28)
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
        if (d < r) put(img, x, y, !sun && Math.hypot(x - cx - r * 0.35, y - cy + r * 0.2) < r * 0.75 && d > r * 0.55 ? ring : d > r - 1.2 ? ring : core)
        else if (sun && d < r * 1.6 && dither(x, y, 0.25 * (1 - (d - r) / (r * 0.6)) * 2)) put(img, x, y, [ring[0], ring[1], ring[2], 200])
      }
      break
    }
  }
  return img
}

const cache = new Map<string, { image: Img; sheet: SpriteSheet }>()

/** The built-in sheet of a backdrop sprite value, or null. Bottom-left pivot, the map's pixels per unit. */
export function backdropSheet(path: string): { image: Img; sheet: SpriteSheet } | null {
  const parsed = parseBackdropSprite(path)
  if (!parsed) return null
  let hit = cache.get(path)
  if (!hit) {
    const strip = draw(parsed.kind, parsed.look)
    const foot = Math.round(FOOT[parsed.kind] * tileLook(parsed.look).tile)
    const image = withFoot(strip, foot)
    const round = parsed.kind === 'sun' || parsed.kind === 'moon'
    const sheet: SpriteSheet = {
      format: 'foliage.sprite',
      version: 1,
      image: `${parsed.kind}.png`,
      pixelsPerUnit: tileLook(parsed.look).tile,
      filter: 'pixel',
      // Bottom-left of the strip itself (above its foot).
      pivot: round ? [0.5, 0.5] : [0, image.height > strip.height ? (image.height - strip.height) / image.height : 0],
      animations: {},
    } as SpriteSheet
    hit = { image, sheet }
    cache.set(path, hit)
  }
  return hit
}
