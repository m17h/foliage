/**
 * A tiny RGBA canvas for drawing tiles in code, plus seeded noise that wraps
 * at a period (seamless textures).
 */
import type { Rgba } from '../look'

export class Img {
  readonly data: Uint8ClampedArray
  constructor(
    readonly width: number,
    readonly height: number,
    data?: Uint8ClampedArray,
  ) {
    this.data = data ?? new Uint8ClampedArray(width * height * 4)
  }

  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height
  }

  get(x: number, y: number): Rgba {
    const i = (y * this.width + x) * 4
    const d = this.data
    return [d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!]
  }

  alpha(x: number, y: number): number {
    if (!this.inside(x, y)) return 0
    return this.data[(y * this.width + x) * 4 + 3]!
  }

  /** Sets a pixel (outside: ignored). */
  set(x: number, y: number, c: Rgba): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return
    const i = (y * this.width + x) * 4
    const d = this.data
    d[i] = c[0]
    d[i + 1] = c[1]
    d[i + 2] = c[2]
    d[i + 3] = c[3]
  }

  /** Draws a pixel over what is there (alpha blending). */
  blend(x: number, y: number, c: Rgba): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height || c[3] <= 0) return
    if (c[3] >= 255) return this.set(x, y, c)
    const i = (y * this.width + x) * 4
    const d = this.data
    const a = c[3] / 255
    const da = d[i + 3]! / 255
    const oa = a + da * (1 - a)
    if (oa <= 0) return
    d[i] = (c[0] * a + d[i]! * da * (1 - a)) / oa
    d[i + 1] = (c[1] * a + d[i + 1]! * da * (1 - a)) / oa
    d[i + 2] = (c[2] * a + d[i + 2]! * da * (1 - a)) / oa
    d[i + 3] = oa * 255
  }

  fill(c: Rgba): void {
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) this.set(x, y, c)
  }

  rect(x0: number, y0: number, w: number, h: number, c: Rgba): void {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) this.set(x, y, c)
  }

  /** Copies `src` (or a part) here; transparent pixels are skipped unless `opaque`. */
  draw(src: Img, dx: number, dy: number, sx = 0, sy = 0, w = src.width, h = src.height, opaque = false): void {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (sx + x < 0 || sy + y < 0 || sx + x >= src.width || sy + y >= src.height) continue
      const i = ((sy + y) * src.width + sx + x) * 4
      const a = src.data[i + 3]!
      if (!a && !opaque) continue
      const c: Rgba = [src.data[i]!, src.data[i + 1]!, src.data[i + 2]!, a]
      if (opaque) this.set(dx + x, dy + y, c)
      else this.blend(dx + x, dy + y, c)
    }
  }

  clone(): Img {
    return new Img(this.width, this.height, this.data.slice())
  }

  /** A part of this image as a new one (wrapping around: a seamless texture's window). */
  crop(x0: number, y0: number, w: number, h: number, wrap = false): Img {
    const out = new Img(w, h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let sx = x0 + x
      let sy = y0 + y
      if (wrap) {
        sx = ((sx % this.width) + this.width) % this.width
        sy = ((sy % this.height) + this.height) % this.height
      } else if (!this.inside(sx, sy)) continue
      const i = (sy * this.width + sx) * 4
      const o = (y * w + x) * 4
      out.data[o] = this.data[i]!
      out.data[o + 1] = this.data[i + 1]!
      out.data[o + 2] = this.data[i + 2]!
      out.data[o + 3] = this.data[i + 3]!
    }
    return out
  }

  flipX(): Img {
    const out = new Img(this.width, this.height)
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) out.set(this.width - 1 - x, y, this.get(x, y))
    return out
  }
}

export function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Value noise wrapping every `period` pixels (`cell` pixels per lattice step; period must be a multiple of cell). */
export function wrapNoise(x: number, y: number, cell: number, period: number, seed: number): number {
  const n = Math.max(1, Math.round(period / cell))
  const fx = x / cell
  const fy = y / cell
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const s = (v: number) => v * v * (3 - 2 * v)
  const at = (xx: number, yy: number) => hash2(((xx % n) + n) % n, ((yy % n) + n) % n, seed)
  const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * s(tx)
  const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * s(tx)
  return a + (b - a) * s(ty)
}

/** Fractal wrapping noise (0..1). */
export function fbm(x: number, y: number, cell: number, period: number, seed: number, octaves = 3): number {
  let sum = 0
  let amp = 1
  let total = 0
  let c = cell
  for (let o = 0; o < octaves && c >= 1; o++) {
    sum += wrapNoise(x, y, c, period, seed + o * 101) * amp
    total += amp
    amp *= 0.5
    c /= 2
  }
  return sum / total
}

export function shade(c: Rgba, k: number): Rgba {
  return [Math.max(0, Math.min(255, c[0] * k)), Math.max(0, Math.min(255, c[1] * k)), Math.max(0, Math.min(255, c[2] * k)), c[3]]
}

export function withAlpha(c: Rgba, a: number): Rgba {
  return [c[0], c[1], c[2], a]
}

export function mix(a: Rgba, b: Rgba, t: number): Rgba {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t]
}
