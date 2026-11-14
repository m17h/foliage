/**
 * Baked effects in a palette: slash, impact, explosion, smoke, fire,
 * sparkle, magic, splash. Each is a short animation drawn the way effects
 * are hand-animated: a bright first frame or anticipation, big readable
 * shapes made of 3-4 tone bands (no noise speckle), shapes that break up
 * and thin out instead of fading, and uneven timing (holds on the impact,
 * quick tails).
 *
 * Colors come from the palette's ramps by hue (fire: warm ramps, magic:
 * violet or blue, water: blue, smoke: the grayest ramp, flashes: the
 * lightest color), so effects match the art they sit in.
 *
 * Entry point: `makeEffect(kind, size, model, { seed })` -> frames
 * (indexed rasters) and durations.
 */
import { rgbToOklch } from './color'
import type { PaletteModel } from './palette-model'
import { createRaster, type Raster } from './raster'

export const EFFECT_KINDS = ['slash', 'impact', 'explosion', 'smoke', 'fire', 'sparkle', 'magic', 'splash'] as const
export type EffectKind = (typeof EFFECT_KINDS)[number]

export interface Effect {
  frames: Raster[]
  durations: number[]
  loop: boolean
}

function hash(x: number, y: number, s: number): number {
  let h = (x * 374761393 + y * 668265263 + s * 982451653) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function noise(x: number, y: number, cell: number, s: number): number {
  const fx = x / cell
  const fy = y / cell
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const sm = (v: number) => v * v * (3 - 2 * v)
  const a = hash(x0, y0, s) + (hash(x0 + 1, y0, s) - hash(x0, y0, s)) * sm(tx)
  const b = hash(x0, y0 + 1, s) + (hash(x0 + 1, y0 + 1, s) - hash(x0, y0 + 1, s)) * sm(tx)
  return a + (b - a) * sm(ty)
}

/** Ramp (dark to light) whose middle color is closest to a hue; `gray` picks the least saturated. */
export function rampByHue(model: PaletteModel, hue: number | 'gray', minChroma = 0.05): number[] {
  let best: number[] | null = null
  let bestScore = Infinity
  for (const ramp of model.ramps) {
    if (ramp.length < (hue === 'gray' ? 3 : 2) || (model.hasExplicit && !model.explicit[ramp[0]!])) continue
    const mid = model.colors[ramp[Math.floor(ramp.length / 2)]!]!
    const [, C, h] = rgbToOklch(mid[0], mid[1], mid[2])
    const score = hue === 'gray' ? C * 10 - ramp.length * 0.05 : C < minChroma ? Infinity : Math.abs(((h - hue + 540) % 360) - 180) * 0.5 - C * 300 - ramp.length * 2
    if (score < bestScore) {
      bestScore = score
      best = ramp
    }
  }
  return best ?? model.ramps[0] ?? [model.darkest]
}

/** The lightest color in the palette (flashes, cores). */
function lightest(model: PaletteModel): number {
  let best = 1
  for (let v = 1; v < model.colors.length; v++) if (model.colors[v] && model.light[v]! > model.light[best]!) best = v
  return best
}

const tone = (ramp: readonly number[], t: number) => ramp[Math.max(0, Math.min(ramp.length - 1, Math.round(t * (ramp.length - 1))))]!

/** Draws a field: value per pixel 0..1 mapped onto bands of colors (0 = empty). */
function fieldFrame(size: number, f: (x: number, y: number) => number, bands: { at: number; color: number }[]): Raster {
  const r = createRaster(size, size)
  const sorted = [...bands].sort((a, b) => b.at - a.at)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const v = f(x + 0.5, y + 0.5)
    const band = sorted.find((b) => v >= b.at)
    if (band) r.data[y * size + x] = band.color
  }
  return cleanSpecks(r)
}

/** Removes 1-pixel islands of a color (effects read as clusters). */
function cleanSpecks(r: Raster): Raster {
  const { width: w, height: h, data } = r
  const out = data.slice()
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = data[y * w + x]!
    let same = 0
    const counts = new Map<number, number>()
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + dx!
      const yy = y + dy!
      const u = xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : data[yy * w + xx]!
      if (u === v) same++
      counts.set(u, (counts.get(u) ?? 0) + 1)
    }
    if (same === 0) out[y * w + x] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0]
  }
  return { width: w, height: h, data: out }
}

/** One effect: frames, durations and whether it loops. */
export function makeEffect(kind: EffectKind, size: number, model: PaletteModel, options: { seed?: number } = {}): Effect {
  const s = options.seed ?? 1
  const S = Math.max(8, Math.min(128, Math.round(size)))
  const c = S / 2
  const white = lightest(model)
  const fire = rampByHue(model, 50)
  const red = rampByHue(model, 30)
  const smoke = rampByHue(model, 'gray')
  const magic = rampByHue(model, 300)
  const water = rampByHue(model, 230)
  const frames: Raster[] = []
  const durations: number[] = []
  const add = (r: Raster, ms: number) => {
    frames.push(r)
    durations.push(ms)
  }
  switch (kind) {
    case 'slash': {
      // A clean crescent sweeping clockwise: the head races ahead with a bright leading edge, the body is a
      // light band thickest just behind the head, the tail thins, breaks into dashes and is gone in 5 frames.
      const R = S * 0.36
      const a0 = (-160 * Math.PI) / 180
      const a1 = (40 * Math.PI) / 180
      const keys = [
        { head: 0.32, tail: 0.12, thick: 0.05, breakup: 0 },
        { head: 0.82, tail: 0.1, thick: 0.13, breakup: 0 },
        { head: 1, tail: 0.38, thick: 0.11, breakup: 0 },
        { head: 1, tail: 0.62, thick: 0.08, breakup: 0.25 },
        { head: 1, tail: 0.85, thick: 0.05, breakup: 0.4 },
      ]
      const light = tone(water, 0.85)
      const mid = tone(water, 0.55)
      for (const k of keys) {
        const r = createRaster(S, S)
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
          const dx = x + 0.5 - c
          const dy = y + 0.5 - c
          let a = Math.atan2(dy, dx)
          if (a < a0) a += Math.PI * 2
          const u = (a - a0) / (a1 - a0)
          if (u < k.tail || u > k.head) continue
          // 0 at the tail, 1 at the head.
          const along = (u - k.tail) / Math.max(1e-3, k.head - k.tail)
          const taper = along > 0.9 ? (1 - along) / 0.1 : 1
          const half = (S * k.thick * Math.pow(along, 0.6) * Math.max(0.25, taper)) / 2 + 0.35
          const dr = Math.hypot(dx, dy) - R
          if (Math.abs(dr) > half) continue
          if (k.breakup && hash(Math.floor(u * 40), 1, s) < k.breakup * (1 - along)) continue
          // The outer rim near the head is the bright cutting edge; the inner side and the tail are darker.
          const edgeT = dr > half - 1.2 && along > 0.35
          r.data[y * S + x] = edgeT || along > 0.88 ? white : along > 0.3 && dr > -half + 1 ? light : mid
        }
        frames.push(cleanSpecks(r))
      }
      durations.push(40, 80, 70, 60, 50)
      return { frames, durations, loop: false }
    }
    case 'impact': {
      const star = (rad: number, spikes: number, ring: number, holes: number) =>
        fieldFrame(S, (x, y) => {
          const dx = x - c
          const dy = y - c
          const r = Math.hypot(dx, dy) / (S / 2)
          const a = Math.atan2(dy, dx)
          const spike = Math.pow(Math.abs(Math.cos((a * spikes) / 2)), 8)
          const core = rad * (0.45 + 0.55 * spike)
          let v = r < core ? 1 - r / core : 0
          if (ring > 0 && Math.abs(r - ring) < 0.06) v = Math.max(v, 0.4)
          if (holes && noise(x, y, 2, s + 3) < holes) v = 0
          return v
        }, [{ at: 0.5, color: white }, { at: 0.2, color: tone(fire, 0.85) }, { at: 0.01, color: tone(red, 0.6) }])
      add(star(0.35, 4, 0, 0), 50)
      add(star(0.95, 8, 0, 0), 90)
      add(star(0.7, 8, 0.75, 0.15), 60)
      add(star(0.4, 8, 0.9, 0.45), 50)
      add(star(0.15, 8, 0.98, 0.7), 40)
      return { frames, durations, loop: false }
    }
    case 'explosion': {
      const ball = (rad: number, heat: number, rise: number, holes: number) =>
        fieldFrame(S, (x, y) => {
          const n = noise(x, y - rise * S, S / 6, s)
          const dx = x - c
          const dy = y - (c + S * 0.12) + rise * S
          const r = Math.hypot(dx, dy * 1.1) / (S / 2) + (n - 0.5) * 0.35
          if (r > rad) return 0
          if (holes && noise(x, y, S / 10, s + 9) < holes) return 0
          return (1 - r / rad) * heat + (1 - heat) * 0.3
        }, bandsFor(rad))
      const bandsFor = (rad: number) => (rad < 0.9 ? [{ at: 0.6, color: white }, { at: 0.35, color: tone(fire, 0.85) }, { at: 0.15, color: tone(fire, 0.5) }, { at: 0.01, color: tone(red, 0.3) }] : [{ at: 0.62, color: tone(fire, 0.7) }, { at: 0.42, color: tone(smoke, 0.85) }, { at: 0.25, color: tone(smoke, 0.65) }, { at: 0.01, color: tone(smoke, 0.4) }])
      add(ball(0.25, 1, 0, 0), 40)
      add(ball(0.6, 1, 0, 0), 60)
      add(ball(0.85, 1, 0.02, 0), 80)
      add(ball(0.95, 0.7, 0.05, 0.1), 80)
      add(ball(0.98, 0.45, 0.09, 0.3), 80)
      add(ball(0.98, 0.3, 0.13, 0.5), 70)
      add(ball(0.98, 0.2, 0.17, 0.7), 60)
      return { frames, durations, loop: false }
    }
    case 'smoke': {
      for (let f = 0; f < 6; f++) {
        const t = f / 5
        add(fieldFrame(S, (x, y) => {
          let v = 0
          for (let p = 0; p < 3; p++) {
            const px = c + (hash(p, 1, s) - 0.5) * S * 0.3 + Math.sin(t * 3 + p) * S * 0.05
            const py = S * (0.8 - 0.55 * t) - p * S * 0.12
            const pr = S * (0.12 + 0.12 * t + p * 0.02)
            const d = Math.hypot(x - px, y - py) / pr
            v = Math.max(v, 1 - d)
          }
          if (noise(x, y + t * S, S / 8, s) < t * 0.8 - 0.1) return 0
          return v
        }, [{ at: 0.5, color: tone(smoke, 0.65) }, { at: 0.25, color: tone(smoke, 0.45) }, { at: 0.01, color: tone(smoke, 0.25) }]), f === 0 ? 80 : 100)
      }
      return { frames, durations, loop: false }
    }
    case 'fire': {
      for (let f = 0; f < 6; f++) {
        add(fieldFrame(S, (x, y) => {
          const h = 1 - y / S
          const wobble = Math.sin(h * 6 + f * (Math.PI / 3)) * S * 0.06 * h
          const width = S * 0.32 * Math.pow(1 - h, 0.6) * (0.8 + 0.2 * Math.sin(f * 2.1))
          const dx = Math.abs(x - c - wobble) / Math.max(0.5, width)
          if (dx > 1 || h < 0.04) return 0
          const n = noise(x, y + f * S * 0.17, S / 6, s)
          const v = (1 - dx) * (1 - h * 0.85) + (n - 0.5) * 0.5
          return v < 0.05 ? 0 : v
        }, [{ at: 0.55, color: white }, { at: 0.38, color: tone(fire, 0.9) }, { at: 0.18, color: tone(fire, 0.55) }, { at: 0.05, color: tone(red, 0.4) }]), 90)
      }
      return { frames, durations, loop: true }
    }
    case 'sparkle': {
      const sizes = [0.1, 0.3, 0.5, 0.3, 0.15, 0]
      for (const k of sizes) {
        add(fieldFrame(S, (x, y) => {
          if (!k) return 0
          const dx = Math.abs(x - c) / (S / 2)
          const dy = Math.abs(y - c) / (S / 2)
          const cross = (dx < 0.07 && dy < k) || (dy < 0.07 && dx < k) ? 1 - Math.max(dx, dy) / k : 0
          const diag = Math.abs(dx - dy) < 0.06 && dx < k * 0.45 ? 0.3 : 0
          return Math.max(cross, diag)
        }, [{ at: 0.45, color: white }, { at: 0.01, color: tone(fire.length ? fire : magic, 0.8) }]), k === 0.5 ? 90 : 60)
      }
      return { frames, durations, loop: true }
    }
    case 'magic': {
      for (let f = 0; f < 8; f++) {
        const rot = (f / 8) * Math.PI * 2
        add(fieldFrame(S, (x, y) => {
          const dx = x - c
          const dy = (y - c) * 1.6
          const r = Math.hypot(dx, dy) / (S / 2)
          const a = Math.atan2(dy, dx)
          let v = Math.abs(r - 0.75) < 0.05 ? 0.3 : 0
          // Orbiting motes with short trails.
          for (let m = 0; m < 4; m++) {
            const ang = rot + (m * Math.PI) / 2
            const da = Math.abs(((a - ang + Math.PI * 3) % (Math.PI * 2)) - Math.PI)
            if (Math.abs(r - 0.75) < 0.12 && da < 0.5) v = Math.max(v, 1 - da / 0.5)
          }
          // Rising motes.
          const rx = Math.floor(x / 3)
          const rise = (hash(rx, 7, s) * S + f * 2) % S
          if (hash(rx, 3, s) > 0.7 && Math.abs(y - (S - rise)) < 1 && Math.abs(dx) < S * 0.35) v = Math.max(v, 0.6)
          return v
        }, [{ at: 0.65, color: white }, { at: 0.35, color: tone(magic, 0.75) }, { at: 0.01, color: tone(magic, 0.45) }]), 80)
      }
      return { frames, durations, loop: true }
    }
    case 'splash': {
      // Impact, a crown that rises and opens with droplets at its tips, droplets flying out on arcs and
      // landing, and a ring spreading and settling on the surface.
      const base = Math.round(S * 0.84)
      const light = tone(water, 0.8)
      const mid = tone(water, 0.5)
      const deep = tone(water, 0.3)
      const put = (r: Raster, x: number, y: number, v: number) => {
        const xi = Math.round(x)
        const yi = Math.round(y)
        if (xi >= 0 && yi >= 0 && xi < S && yi < S) r.data[yi * S + xi] = v
      }
      const drop = (r: Raster, x: number, y: number, big: boolean) => {
        put(r, x, y, white)
        if (big && S >= 20) {
          put(r, x + 1, y, light)
          put(r, x, y + 1, light)
          put(r, x + 1, y + 1, mid)
        } else put(r, x, y + 1, mid)
      }
      const ring = (r: Raster, rx: number, gaps: number) => {
        const ry = Math.max(1, rx * 0.22)
        for (let k = 0; k < 64; k++) {
          const a = (k / 64) * Math.PI * 2
          if (gaps && hash(k, 9, s) < gaps) continue
          put(r, c + Math.cos(a) * rx, base + Math.sin(a) * ry, Math.sin(a) > 0 ? light : mid)
        }
      }
      const crown = (r: Raster, width: number, height: number, open: number) => {
        // Two curved walls leaning outward, a lit tip on each, thin water sheet between them at the base.
        for (const side of [-1, 1]) {
          for (let k = 0; k <= 10; k++) {
            const t = k / 10
            const x = c + side * (width * (0.5 + 0.5 * t) + open * t * t * S * 0.08)
            const y = base - height * t
            put(r, x, y, t > 0.85 ? white : t > 0.4 ? light : mid)
            if (t < 0.6) put(r, x - side, y, mid)
          }
        }
        for (let x = Math.round(c - width * 0.5); x <= Math.round(c + width * 0.5); x++) put(r, x, base, deep)
      }
      // Droplets: start at the crown tips and fly on parabolas.
      const drops = Array.from({ length: 6 }, (_, k) => ({
        side: k % 2 ? 1 : -1,
        vx: (0.18 + hash(k, 2, s) * 0.22) * S,
        vy: (0.55 + hash(k, 3, s) * 0.3) * S,
        big: k < 2,
      }))
      const fly = (r: Raster, t: number) => {
        for (const d of drops) {
          const x = c + d.side * (S * 0.14 + d.vx * t)
          const y = base - S * 0.32 - d.vy * t + S * 2.4 * t * t
          if (y < base - 1) drop(r, x, y, d.big)
          else put(r, x, base, light)
        }
      }
      const f = () => createRaster(S, S)
      { const r = f(); ring(r, S * 0.12, 0); put(r, c, base - 2, white); put(r, c - 1, base - 1, light); put(r, c + 1, base - 1, light); frames.push(r) }
      { const r = f(); ring(r, S * 0.2, 0); crown(r, S * 0.16, S * 0.22, 0); frames.push(r) }
      { const r = f(); ring(r, S * 0.27, 0); crown(r, S * 0.18, S * 0.32, 1); for (const sd of [-1, 1]) drop(r, c + sd * S * 0.3, base - S * 0.36, true); frames.push(r) }
      { const r = f(); ring(r, S * 0.33, 0.1); crown(r, S * 0.2, S * 0.16, 2); fly(r, 0.22); frames.push(r) }
      { const r = f(); ring(r, S * 0.38, 0.25); fly(r, 0.42); frames.push(r) }
      { const r = f(); ring(r, S * 0.42, 0.5); fly(r, 0.6); frames.push(r) }
      durations.push(50, 60, 90, 70, 70, 90)
      return { frames, durations, loop: false }
    }
  }
}
