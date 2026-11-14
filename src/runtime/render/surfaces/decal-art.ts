/**
 * The built-in decals, drawn by the engine (no files): each one is a color
 * image with its shape in alpha, and a data image with a tangent normal
 * (RG) and a height (B, for anything that wants it). Pure and
 * deterministic: the same pixels in the editor, the game and tests.
 *
 * Image space: u runs along the decal's +X, v along its -Z (the image's top
 * is the decal's forward end).
 */
import type { BuiltinDecal } from '@shared/surface/decal'
import { fbmTile, rng } from '../world/noise'

export interface DecalPixels {
  size: number
  /** RGBA: color (sRGB) and coverage. */
  color: Uint8Array
  /** RGBA: normal X/Y, height, wet beyond what shows (a puddle's rim; 0 for most). */
  data: Uint8Array
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

interface Canvas {
  S: number
  r: Float32Array
  g: Float32Array
  b: Float32Array
  a: Float32Array
  h: Float32Array
  /** Wet beyond what shows (0..1): a puddle's damp rim. */
  w: Float32Array
  /** Normal strength. */
  bump: number
}

function canvas(S: number, bump: number): Canvas {
  const n = S * S
  return { S, r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n), a: new Float32Array(n), h: new Float32Array(n), w: new Float32Array(n), bump }
}

/** Soft radial falloff with a noisy edge, 1 in the middle and 0 outside `radius` (0..0.5 of the image). */
function blob(c: Canvas, cx: number, cy: number, radius: number, rough: Float32Array, wobble: number): Float32Array {
  const out = new Float32Array(c.S * c.S)
  for (let y = 0; y < c.S; y++) for (let x = 0; x < c.S; x++) {
    const i = y * c.S + x
    const d = Math.hypot(x / c.S - cx, y / c.S - cy) / radius
    out[i] = smooth(1.0, 0.7, d + (rough[i]! - 0.5) * wobble)
  }
  return out
}

function setPx(c: Canvas, i: number, rgb: [number, number, number], a: number, h: number): void {
  c.r[i] = rgb[0]
  c.g[i] = rgb[1]
  c.b[i] = rgb[2]
  c.a[i] = a
  c.h[i] = h
}

/** Fades everything toward the image border so no decal shows its square (art that repeats along V: the sides only). */
function vignette(c: Canvas, tiles: boolean): void {
  for (let y = 0; y < c.S; y++) for (let x = 0; x < c.S; x++) {
    const e = (tiles ? Math.min(x, c.S - 1 - x) : Math.min(x, y, c.S - 1 - x, c.S - 1 - y)) / c.S
    const k = smooth(0.0, 0.06, e)
    c.a[y * c.S + x]! *= k
    c.w[y * c.S + x]! *= k
  }
}

/**
 * A fallen leaf (sizes in fractions of the image): pointed or broad, a midrib and veins, a stalk at the
 * round end, slightly curled; drawn over what is there.
 */
function leaf(c: Canvas, cx: number, cy: number, angle: number, len: number, broad: boolean, col: [number, number, number], level: number, next: () => number): void {
  const S = c.S
  const L = len * S
  const W = L * (broad ? 0.55 + next() * 0.15 : 0.32 + next() * 0.1)
  const ca = Math.cos(angle)
  const sa = Math.sin(angle)
  const shade = 0.78 + next() * 0.32
  const curl = 0.1 + next() * 0.15
  const r = Math.ceil(L * 0.7) + 2
  const px0 = cx * S
  const py0 = cy * S
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const x = Math.round(px0) + dx
    const y = Math.round(py0) + dy
    if (x < 0 || y < 0 || x >= S || y >= S) continue
    const ox = x - px0
    const oy = y - py0
    const lx = (ox * ca + oy * sa) / (L * 0.5)
    const ly = (-ox * sa + oy * ca) / (W * 0.5)
    const i = y * S + x
    if (lx < -1 && lx > -1.3 && Math.abs(ly) * W * 0.5 < 0.7) {
      setPx(c, i, [col[0] * 0.55, col[1] * 0.55, col[2] * 0.55], 1, level)
      continue
    }
    if (lx <= -1 || lx >= 1) continue
    const halfW = Math.sqrt(1 - lx * lx) * (broad ? 1 - Math.max(0, lx) * 0.35 : 1 - Math.abs(lx) * 0.25)
    const across = Math.abs(ly) / Math.max(halfW, 1e-3)
    const cov = clamp01((1 - across) * halfW * W * 0.5 + 0.5)
    if (cov <= 0) continue
    const rib = Math.abs(ly) < 0.07 ? 0.78 : 1
    const vein = Math.abs(((lx * 3 + Math.abs(ly) * 2) * 1.5) % 1 - 0.5) < 0.06 ? 0.92 : 1
    const k = shade * rib * vein * (0.88 + across * 0.18)
    c.r[i] = c.r[i]! + (col[0] * k - c.r[i]!) * cov
    c.g[i] = c.g[i]! + (col[1] * k - c.g[i]!) * cov
    c.b[i] = c.b[i]! + (col[2] * k - c.b[i]!) * cov
    c.a[i] = Math.max(c.a[i]!, cov)
    c.h[i] = c.h[i]! + (level + across * across * curl - c.h[i]!) * cov
  }
}

function draw(name: BuiltinDecal, S: number): Canvas {
  const n = S * S
  const noise = fbmTile(S, { cells: 6, octaves: 5, seed: 300 + name.length * 7 })
  const fine = fbmTile(S, { cells: 48, octaves: 3, seed: 400 + name.length })
  const c = canvas(S, 3)
  switch (name) {
    case 'cracks': {
      // Branching cracks from the middle: random walks that split.
      const next = rng(11)
      const lines: [number, number, number, number, number][] = []
      const walk = (x: number, y: number, angle: number, width: number, steps: number, depth: number) => {
        for (let k = 0; k < steps; k++) {
          const nx = x + Math.cos(angle) * 0.012
          const ny = y + Math.sin(angle) * 0.012
          lines.push([x, y, nx, ny, width])
          x = nx
          y = ny
          angle += (next() - 0.5) * 0.7
          width *= 0.985
          if (depth < 3 && next() < 0.05) walk(x, y, angle + (next() < 0.5 ? 0.8 : -0.8), width * 0.7, Math.round(steps * 0.5), depth + 1)
          if (Math.hypot(x - 0.5, y - 0.5) > 0.46) break
        }
      }
      for (let k = 0; k < 6; k++) walk(0.5, 0.5, (k / 6) * Math.PI * 2 + next() * 0.6, 0.008, 40, 0)
      const dist = new Float32Array(n).fill(1)
      for (const [x0, y0, x1, y1, w] of lines) {
        const minX = Math.max(0, Math.floor((Math.min(x0, x1) - 0.03) * S))
        const maxX = Math.min(S - 1, Math.ceil((Math.max(x0, x1) + 0.03) * S))
        const minY = Math.max(0, Math.floor((Math.min(y0, y1) - 0.03) * S))
        const maxY = Math.min(S - 1, Math.ceil((Math.max(y0, y1) + 0.03) * S))
        for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
          const px = x / S
          const py = y / S
          const dx = x1 - x0
          const dy = y1 - y0
          const t = clamp01(((px - x0) * dx + (py - y0) * dy) / (dx * dx + dy * dy || 1e-9))
          const d = Math.hypot(px - x0 - dx * t, py - y0 - dy * t) / w
          const i = y * S + x
          if (d < dist[i]!) dist[i] = d
        }
      }
      for (let i = 0; i < n; i++) {
        const core = smooth(1.0, 0.3, dist[i]!)
        const rim = smooth(2.5, 1.0, dist[i]!) * 0.35
        setPx(c, i, [0.12, 0.1, 0.09], Math.max(core, rim * 0.6), 1 - core * 0.9)
      }
      c.bump = 4
      break
    }
    case 'puddle': {
      // Clear standing water: its color only deepens the ground a little (the surface shows through,
      // darker); the data image's wet mask covers the water (mirror-flat, glossy) and a damp rim around it.
      const body = blob(c, 0.5, 0.5, 0.38, noise, 0.9)
      const rim = blob(c, 0.5, 0.5, 0.47, noise, 0.9)
      for (let i = 0; i < n; i++) {
        const deep = smooth(0.0, 0.6, body[i]!)
        setPx(c, i, [0.05, 0.055, 0.06], smooth(0.0, 0.2, body[i]!) * (0.08 + deep * 0.14), 0.5)
        c.w[i] = Math.max(smooth(0.0, 0.15, body[i]!), smooth(0.0, 0.8, rim[i]!) * 0.7)
      }
      c.bump = 0.3
      break
    }
    case 'moss':
    case 'splotch': {
      const shape = blob(c, 0.5, 0.5, 0.43, noise, 1.3)
      const tufts = fbmTile(S, { cells: 64, octaves: 2, seed: 77 })
      for (let i = 0; i < n; i++) {
        const t = tufts[i]!
        const col: [number, number, number] = name === 'moss' ? [0.13 + t * 0.1, 0.17 + t * 0.11, 0.06 + t * 0.03] : [0.8, 0.8, 0.8]
        setPx(c, i, col, smooth(0.0, 0.25, shape[i]! - (1 - t) * 0.15), shape[i]! * (0.5 + t * 0.5))
      }
      c.bump = 3
      break
    }
    case 'leaves': {
      // Small fallen leaves (5-10 cm when the decal is 2 m across), thick in the middle, scattered at the edge.
      const next = rng(21)
      const palette: [number, number, number][] = [[0.36, 0.2, 0.08], [0.46, 0.3, 0.09], [0.32, 0.12, 0.05], [0.48, 0.38, 0.12], [0.26, 0.16, 0.07], [0.42, 0.28, 0.12]]
      const count = 420
      for (let k = 0; k < count; k++) {
        const ang = next() * Math.PI * 2
        const rad = Math.pow(next(), 0.75) * 0.42
        leaf(c, 0.5 + Math.cos(ang) * rad, 0.5 + Math.sin(ang) * rad, next() * Math.PI * 2, 0.025 + next() * 0.025, next() < 0.45, palette[Math.floor(next() * palette.length)]!, 0.3 + (k / count) * 0.6, next)
      }
      c.bump = 2.5
      break
    }
    case 'path': {
      // A trodden dirt trail along V that repeats: packed and paler in the middle where feet go, looser and
      // darker toward ragged edges, small stones; tileable along its length.
      const wob = fbmTile(S, { cells: 3, octaves: 4, seed: 501 })
      const grit = fbmTile(S, { cells: 120, octaves: 2, seed: 502 })
      const stones = fbmTile(S, { cells: 180, octaves: 1, seed: 503 })
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = y * S + x
        const u = x / S - 0.5 + (wob[i]! - 0.5) * 0.12
        const edge = Math.abs(u) + (noise[i]! - 0.5) * 0.2 + (fine[i]! - 0.5) * 0.08
        const a = smooth(0.4, 0.24, edge)
        const worn = smooth(0.22, 0.02, Math.abs(u))
        const stone = stones[i]! > 0.76 ? smooth(0.76, 0.82, stones[i]!) * (1 - worn * 0.6) : 0
        const k = (0.82 + grit[i]! * 0.3) * (0.85 + worn * 0.2)
        let col: [number, number, number] = [0.3 * k, 0.24 * k, 0.17 * k]
        if (stone > 0) col = [col[0] + (0.42 - col[0]) * stone, col[1] + (0.4 - col[1]) * stone, col[2] + (0.36 - col[2]) * stone]
        setPx(c, i, col, a * (0.82 + worn * 0.16), 0.45 - worn * 0.12 + grit[i]! * 0.12 + stone * 0.15 + smooth(0.24, 0.32, Math.abs(u)) * 0.1)
      }
      c.bump = 3
      break
    }
    case 'stain': {
      const shape = blob(c, 0.5, 0.5, 0.42, noise, 1.4)
      for (let i = 0; i < n; i++) {
        const ring = smooth(0.0, 0.25, shape[i]!) * (1 - smooth(0.25, 1.0, shape[i]!) * 0.5)
        setPx(c, i, [0.14, 0.12, 0.1], ring * 0.55, 0.5)
      }
      c.bump = 0
      break
    }
    case 'scorch': {
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = y * S + x
        const d = Math.hypot(x / S - 0.5, y / S - 0.5) / 0.46
        const ang = Math.atan2(y / S - 0.5, x / S - 0.5)
        const rays = 0.5 + 0.5 * Math.sin(ang * 9 + noise[i]! * 6)
        const a = smooth(1.0, 0.2, d + (noise[i]! - 0.5) * 0.4 - rays * 0.15)
        const soot = 0.03 + fine[i]! * 0.05
        setPx(c, i, [soot * 1.2, soot, soot * 0.9], a * 0.95, 0.5 - a * 0.08)
      }
      c.bump = 1
      break
    }
    case 'tracks': {
      // Two tire tracks along V that repeat: tread blocks pressed in, soil pushed up at the sides.
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = y * S + x
        const u = x / S - 0.5
        const v = y / S
        const lane = Math.min(Math.abs(u - 0.24), Math.abs(u + 0.24))
        const inTrack = smooth(0.08, 0.065, lane + (fine[i]! - 0.5) * 0.01)
        const lip = smooth(0.11, 0.085, lane) * (1 - inTrack)
        const chevron = 0.5 + 0.5 * Math.sin((v * 32 + lane * 4 * Math.sign(u)) * Math.PI * 2)
        const tread = smooth(0.35, 0.65, chevron)
        const a = Math.max(inTrack * (0.6 + tread * 0.25) * (0.85 + noise[i]! * 0.3), lip * 0.35)
        setPx(c, i, inTrack > 0.1 ? [0.14, 0.12, 0.1] : [0.3, 0.25, 0.19], a, 0.5 - inTrack * (0.25 + tread * 0.2) + lip * 0.2)
        c.w[i] = inTrack * 0.25
      }
      c.bump = 4
      break
    }
    case 'footprints': {
      // Shoe prints, left and right, pressed into soft ground: one stride per image (made for a decal about
      // 0.6 m wide), repeating along V. A tread of bars, a separate heel, soil pushed up around.
      const prints = [
        { cx: 0.36, cy: 0.27, ang: -0.06 },
        { cx: 0.64, cy: 0.77, ang: 0.06 },
      ]
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = y * S + x
        let inside = 0
        let rim = 0
        let tread = 0
        for (const p of prints) {
          for (const wrap of [-1, 0, 1]) {
            const dx = x / S - p.cx
            const dy = y / S + wrap - p.cy
            const lx = (dx * Math.cos(p.ang) - dy * Math.sin(p.ang)) / 0.075
            const ly = (dx * Math.sin(p.ang) + dy * Math.cos(p.ang)) / 0.21
            if (Math.abs(lx) > 2 || Math.abs(ly) > 2) continue
            // Toe toward the image top (forward), heel behind.
            const fore = Math.hypot(lx / (1 - Math.max(0, -ly - 0.5) * 0.5), (ly + 0.32) / 0.62)
            const heel = Math.hypot(lx * 1.12, (ly - 0.66) / 0.3)
            const d = Math.min(fore, heel)
            const sole = smooth(1.0, 0.88, d)
            inside = Math.max(inside, sole)
            rim = Math.max(rim, smooth(1.35, 1.05, d) * (1 - sole))
            const bars = 0.5 + 0.5 * Math.sin(ly * 26)
            tread = Math.max(tread, sole * smooth(0.3, 0.7, bars) * (heel < fore ? 0.6 : 1))
          }
        }
        const a = Math.max(inside * (0.62 + tread * 0.18) * (0.85 + noise[i]! * 0.3), rim * 0.3)
        setPx(c, i, inside > 0.1 ? [0.12, 0.1, 0.08] : [0.3, 0.25, 0.19], a, 0.5 - inside * (0.28 + tread * 0.12) + rim * 0.18)
        c.w[i] = inside * 0.5
      }
      c.bump = 5
      break
    }
    case 'blood': {
      const next = rng(31)
      const shape = blob(c, 0.5, 0.5, 0.22, noise, 1.0)
      const a = new Float32Array(n)
      for (let i = 0; i < n; i++) a[i] = shape[i]!
      for (let k = 0; k < 26; k++) {
        const ang = next() * Math.PI * 2
        const rad = 0.18 + next() * 0.27
        const cx = 0.5 + Math.cos(ang) * rad
        const cy = 0.5 + Math.sin(ang) * rad
        const r = 0.006 + next() * 0.02
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
          const d = Math.hypot(x / S - cx, y / S - cy) / r
          if (d < 1.2) a[y * S + x] = Math.max(a[y * S + x]!, smooth(1.0, 0.8, d))
        }
      }
      for (let i = 0; i < n; i++) setPx(c, i, [0.32 + fine[i]! * 0.05, 0.02, 0.02], a[i]! * 0.95, 0.5 + a[i]! * 0.06)
      c.bump = 1
      break
    }
    case 'arrow': {
      // A painted road arrow pointing to the image top (the decal's forward end): crisp edges, a few chips.
      const px = 1.2 / S
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const u = x / S - 0.5
        const v = y / S
        // Signed distances (negative inside): a triangle head and a straight shaft.
        const head = Math.max((Math.abs(u) - (v - 0.07) * 0.78) * 0.79, 0.07 - v, v - 0.45)
        const shaft = Math.max(Math.abs(u) - 0.085, 0.4 - v, v - 0.93)
        const d = Math.min(head, shaft)
        const i = y * S + x
        const chips = 1 - smooth(0.66, 0.74, fine[i]!) * 0.8
        const a = smooth(px, -px, d) * chips * (0.88 + noise[i]! * 0.12)
        setPx(c, i, [0.8, 0.8, 0.74], a, 0.5 + a * 0.05)
      }
      c.bump = 1
      break
    }
    case 'grime': {
      // Dirt streaks running down the image (V), heaviest at the top edge where it collects.
      const streaks = fbmTile(S, { cells: 40, octaves: 3, seed: 61 })
      const wob = fbmTile(S, { cells: 4, octaves: 3, seed: 62 })
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = y * S + x
        const col = streaks[x]! // one value per column: vertical streaks
        const v = y / S + (noise[i]! - 0.5) * 0.25
        const run = smooth(0.42, 0.62, col + (wob[i]! - 0.5) * 0.15) * smooth(1.0, 0.1, v)
        const top = smooth(0.25, 0.0, v) * 0.7
        const side = smooth(0.5, 0.36, Math.abs(x / S - 0.5))
        setPx(c, i, [0.09, 0.075, 0.06], Math.max(run, top) * side * 0.85, 0.5)
      }
      c.bump = 0
      break
    }
  }
  vignette(c, name === 'path' || name === 'tracks' || name === 'footprints')
  return c
}

const cache = new Map<string, DecalPixels>()

/** Pixels of a built-in decal at `size`, made once per page. */
export function decalPixels(name: BuiltinDecal, size = 512): DecalPixels {
  const key = `${name}|${size}`
  const hit = cache.get(key)
  if (hit) return hit
  const c = draw(name, size)
  const S = size
  const color = new Uint8Array(S * S * 4)
  const data = new Uint8Array(S * S * 4)
  const toSrgb = (v: number) => Math.round(clamp01(v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x
    const o = i * 4
    color[o] = toSrgb(c.r[i]!)
    color[o + 1] = toSrgb(c.g[i]!)
    color[o + 2] = toSrgb(c.b[i]!)
    color[o + 3] = Math.round(clamp01(c.a[i]!) * 255)
    const hx = (xx: number) => c.h[y * S + Math.min(S - 1, Math.max(0, xx))]!
    const hy = (yy: number) => c.h[Math.min(S - 1, Math.max(0, yy)) * S + x]!
    const dx = (hx(x + 1) - hx(x - 1)) * c.bump
    const dy = (hy(y + 1) - hy(y - 1)) * c.bump
    const len = Math.hypot(dx, dy, 1)
    data[o] = Math.round((-dx / len * 0.5 + 0.5) * 255)
    data[o + 1] = Math.round((dy / len * 0.5 + 0.5) * 255)
    data[o + 2] = Math.round(clamp01(c.h[i]!) * 255)
    data[o + 3] = Math.round(clamp01(c.w[i]!) * 255)
  }
  const out = { size, color, data }
  cache.set(key, out)
  return out
}
