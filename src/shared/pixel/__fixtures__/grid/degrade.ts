/**
 * Test helper: turns a 1:1 sprite into "fake pixel art" the way image
 * generators and resizing do (used by grid-recovery.test.ts), and scores a
 * recovery against the original sprite.
 *
 * - non-integer and slightly non-square cells (`scale`, `scaleY`)
 * - drift: the grid's lines bend and its cells vary in size (`drift` px)
 * - box blur, noise, a flat or gradient backdrop, a glow spilling onto it
 * - JPEG-like compression (8x8 DCT blocks, halved color resolution)
 */
import { rgbToOklab } from '../../color'
import type { RgbaImage } from '../../png'

export type Img = { width: number; height: number; data: Uint8ClampedArray }

export interface Degradation {
  scale: number
  scaleY?: number
  drift: number
  blur: number
  noise: number
  backdrop: [number, number, number]
  /** Second backdrop color: a vertical gradient with a vignette. */
  backdrop2?: [number, number, number]
  /** 0..1: how much of the sprite's color spills onto the backdrop around it. */
  glow?: number
  /** JPEG-like quality (1..100). */
  jpeg?: number
  /** Margin around the sprite as a share of its size (default 0.15; 0 for full-bleed tiles). */
  margin?: number
  seed?: number
}

export function degrade(sprite: Img, o: Degradation): Img {
  let seed = o.seed ?? 7
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2 ** 32 - 0.5
  }
  const S = o.scale
  const Sy = o.scaleY ?? o.scale
  const D = o.drift
  const margin = o.margin ?? 0.15
  const W = Math.round(sprite.width * S * (1 + 2 * margin))
  const H = Math.round(sprite.height * Sy * (1 + 2 * margin))
  const ox = sprite.width * S * margin
  const oy = sprite.height * Sy * margin
  const a = new Float32Array(W * H * 3)
  const inside = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x - ox + D * Math.sin(y / 70) + D * 0.8 * Math.sin(x / 90)) / S
      const v = (y - oy + D * Math.sin(x / 80) + D * 0.7 * Math.sin(y / 60)) / Sy
      const X = Math.floor(u)
      const Y = Math.floor(v)
      let c: number[] = o.backdrop2
        ? o.backdrop.map((b, i) => b + (o.backdrop2![i]! - b) * (y / H) * (0.6 + 0.4 * Math.hypot(x / W - 0.5, y / H - 0.5)))
        : o.backdrop
      if (X >= 0 && Y >= 0 && X < sprite.width && Y < sprite.height) {
        const k = (Y * sprite.width + X) * 4
        if (sprite.data[k + 3]! >= 128) {
          c = [sprite.data[k]!, sprite.data[k + 1]!, sprite.data[k + 2]!]
          inside[y * W + x] = 1
        }
      }
      for (let i = 0; i < 3; i++) a[(y * W + x) * 3 + i] = c[i]! + rnd() * o.noise
    }
  }
  if (o.glow) glow(a, inside, W, H, Math.round(S * 1.5), o.glow)
  const out = new Uint8ClampedArray(W * H * 4)
  const r = o.blur
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      for (let i = 0; i < 3; i++) {
        let s = 0
        let n = 0
        for (let j = -r; j <= r; j++) {
          for (let k = -r; k <= r; k++) {
            const X = x + k
            const Y = y + j
            if (X < 0 || Y < 0 || X >= W || Y >= H) continue
            s += a[(Y * W + X) * 3 + i]!
            n++
          }
        }
        out[(y * W + x) * 4 + i] = s / n
      }
      out[(y * W + x) * 4 + 3] = 255
    }
  }
  if (o.jpeg) jpegLike(out, W, H, o.jpeg)
  return { width: W, height: H, data: out }
}

/** The sprite's colors box-blurred over radius `R` and blended onto the backdrop around it. */
function glow(a: Float32Array, inside: Uint8Array, W: number, H: number, R: number, amount: number): void {
  const tmp = new Float32Array(W * H * 3)
  for (let y = 0; y < H; y++) {
    for (let i = 0; i < 3; i++) {
      let s = 0
      for (let x = -R; x < W + R; x++) {
        if (x + R < W) s += a[(y * W + x + R) * 3 + i]! * inside[y * W + x + R]!
        if (x - R - 1 >= 0) s -= a[(y * W + x - R - 1) * 3 + i]! * inside[y * W + x - R - 1]!
        if (x >= 0 && x < W) tmp[(y * W + x) * 3 + i] = s / (2 * R + 1)
      }
    }
  }
  for (let x = 0; x < W; x++) {
    for (let i = 0; i < 3; i++) {
      let s = 0
      for (let y = -R; y < H + R; y++) {
        if (y + R < H) s += tmp[((y + R) * W + x) * 3 + i]!
        if (y - R - 1 >= 0) s -= tmp[((y - R - 1) * W + x) * 3 + i]!
        if (y >= 0 && y < H && !inside[y * W + x]) a[(y * W + x) * 3 + i] = a[(y * W + x) * 3 + i]! * (1 - amount) + (s / (2 * R + 1)) * amount * 1.6
      }
    }
  }
}

/** JPEG-like: YCbCr, color at half resolution, 8x8 DCT quantized with the standard tables. */
export function jpegLike(d: Uint8ClampedArray, W: number, H: number, quality: number): void {
  const QY = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99]
  const QC = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, ...new Array<number>(32).fill(99)]
  const sc = quality < 50 ? 5000 / quality : 200 - quality * 2
  const table = (t: number[]) => t.map((v) => Math.max(1, Math.floor((v * sc + 50) / 100)))
  const qy = table(QY)
  const qc = table(QC)
  const Y = new Float32Array(W * H)
  const Cb = new Float32Array(W * H)
  const Cr = new Float32Array(W * H)
  for (let i = 0; i < W * H; i++) {
    const r = d[i * 4]!
    const g = d[i * 4 + 1]!
    const b = d[i * 4 + 2]!
    Y[i] = 0.299 * r + 0.587 * g + 0.114 * b - 128
    Cb[i] = -0.1687 * r - 0.3313 * g + 0.5 * b
    Cr[i] = 0.5 * r - 0.4187 * g - 0.0813 * b
  }
  const cw = Math.ceil(W / 2)
  const ch = Math.ceil(H / 2)
  const half = (C: Float32Array) => {
    const o = new Float32Array(cw * ch)
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        let s = 0
        let n = 0
        for (let j = 0; j < 2; j++) {
          for (let i = 0; i < 2; i++) {
            const X = 2 * x + i
            const YY = 2 * y + j
            if (X < W && YY < H) {
              s += C[YY * W + X]!
              n++
            }
          }
        }
        o[y * cw + x] = s / n
      }
    }
    return o
  }
  const COS = new Float32Array(64)
  for (let i = 0; i < 8; i++) for (let u = 0; u < 8; u++) COS[i * 8 + u] = Math.cos(((2 * i + 1) * u * Math.PI) / 16)
  const blocks = (P: Float32Array, w: number, h: number, q: number[]) => {
    const f = new Float32Array(64)
    const F = new Float32Array(64)
    for (let by = 0; by < h; by += 8) {
      for (let bx = 0; bx < w; bx += 8) {
        for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) f[j * 8 + i] = P[Math.min(h - 1, by + j) * w + Math.min(w - 1, bx + i)]!
        for (let v = 0; v < 8; v++) {
          for (let u = 0; u < 8; u++) {
            let s = 0
            for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) s += f[j * 8 + i]! * COS[i * 8 + u]! * COS[j * 8 + v]!
            const cu = u ? 1 : Math.SQRT1_2
            const cv = v ? 1 : Math.SQRT1_2
            F[v * 8 + u] = Math.round((0.25 * cu * cv * s) / q[v * 8 + u]!) * q[v * 8 + u]!
          }
        }
        for (let j = 0; j < 8; j++) {
          for (let i = 0; i < 8; i++) {
            if (by + j >= h || bx + i >= w) continue
            let s = 0
            for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) s += (u ? 1 : Math.SQRT1_2) * (v ? 1 : Math.SQRT1_2) * F[v * 8 + u]! * COS[i * 8 + u]! * COS[j * 8 + v]!
            P[(by + j) * w + bx + i] = 0.25 * s
          }
        }
      }
    }
  }
  const cb = half(Cb)
  const cr = half(Cr)
  blocks(Y, W, H, qy)
  blocks(cb, cw, ch, qc)
  blocks(cr, cw, ch, qc)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      const k = (y >> 1) * cw + (x >> 1)
      const yy = Y[i]! + 128
      d[i * 4] = yy + 1.402 * cr[k]!
      d[i * 4 + 1] = yy - 0.34414 * cb[k]! - 0.71414 * cr[k]!
      d[i * 4 + 2] = yy + 1.772 * cb[k]!
    }
  }
}

const LAB = new Map<number, [number, number, number]>()
function labAt(d: ArrayLike<number>, k: number): [number, number, number] {
  const key = (d[k]! << 16) | (d[k + 1]! << 8) | d[k + 2]!
  let v = LAB.get(key)
  if (!v) {
    v = rgbToOklab(d[k]!, d[k + 1]!, d[k + 2]!)
    LAB.set(key, v)
  }
  return v
}

function bounds(img: RgbaImage): { x: number; y: number } | null {
  let x0 = Infinity
  let y0 = Infinity
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.data[(y * img.width + x) * 4 + 3]! < 128) continue
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
    }
  }
  return x0 === Infinity ? null : { x: x0, y: y0 }
}

/**
 * Share (0..1) of the sprite's pixels the recovery got right, at the best
 * alignment: a pixel counts when either side is opaque; it is right when
 * both are and their colors are within 0.06 in OKLab.
 */
export function recoveryScore(recovered: RgbaImage | null, truth: Img): number {
  if (!recovered) return 0
  // Aligned by the subjects' bounding boxes, then the best within ten pixels of that (a kept halo moves the box).
  const tb = bounds(truth)
  const rb = bounds(recovered)
  if (!tb || !rb) return 0
  let best = 0
  for (let oy = rb.y - tb.y - 10; oy <= rb.y - tb.y + 10; oy++) {
    for (let ox = rb.x - tb.x - 10; ox <= rb.x - tb.x + 10; ox++) {
      let ok = 0
      let n = 0
      for (let y = 0; y < truth.height; y++) {
        for (let x = 0; x < truth.width; x++) {
          const k = (y * truth.width + x) * 4
          const X = x + ox
          const Y = y + oy
          const inside = X >= 0 && Y >= 0 && X < recovered.width && Y < recovered.height
          const r = inside ? (Y * recovered.width + X) * 4 : -1
          const ta = truth.data[k + 3]! >= 128
          const ra = inside && recovered.data[r + 3]! >= 128
          if (!ta && !ra) continue
          n++
          if (ta && ra) {
            const A = labAt(truth.data, k)
            const B = labAt(recovered.data, r)
            if (Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]) < 0.06) ok++
          }
        }
      }
      if (n && ok / n > best) best = ok / n
    }
  }
  return best
}
