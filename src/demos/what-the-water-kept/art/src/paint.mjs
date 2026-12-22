// The paint box every picture of the game is made with: one palette, one light
// (upper left), bristle strokes, an oil-paint pass and canvas grain.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(path.join(process.env.CANVAS_HOME || here, 'x.js'))
export const { createCanvas, Path2D, GlobalFonts, loadImage } = require('@napi-rs/canvas')
export const ROOT = path.resolve(here, '../..')
export const OUT = path.join(ROOT, 'assets/art')
GlobalFonts.registerFromPath(path.join(ROOT, 'assets/fonts/IMFeENrm28P.ttf'), 'Fell')
GlobalFonts.registerFromPath(path.join(ROOT, 'art/fonts/IMFeENit28P.ttf'), 'FellIt')

// ---- palette: each material dark -> light, shadows cooler, lights warmer
export const C = {
  stone: ['#13262d', '#223c44', '#3b5a5e', '#64827c', '#9cb09a', '#d6d8b8'],
  rose: ['#231f2e', '#43374a', '#74545e', '#a87c78', '#d0a892', '#efd2b4'],
  ochre: ['#24262c', '#4a4440', '#7d6a50', '#b2935f', '#dbbf84', '#f3e2b2'],
  green: ['#132a2c', '#22463f', '#3f6b59', '#6b927a', '#a0bb98', '#d3dcb6'],
  roof: ['#191d2b', '#2d3044', '#51465a', '#815c61', '#b37c69', '#dba883'],
  slate: ['#141d2a', '#22303f', '#3a4c5a', '#5c7078', '#8a9c98', '#bcc6b4'],
  wood: ['#19171c', '#352a2a', '#5a4434', '#886743', '#b8925a', '#e2c386'],
  brass: ['#321c18', '#6e3b1d', '#b06c24', '#e09a39', '#f8c868', '#ffecb0'],
  iron: ['#0d161c', '#1a2a32', '#30454b', '#4f6964', '#7c9285', '#b3bfa4'],
  weed: ['#0d2627', '#1a4138', '#336245', '#628a50', '#a3b468', '#dbd991'],
  coral: ['#3b1b33', '#752f48', '#b64f55', '#e2825f', '#f6b685', '#ffe0b4'],
  red: ['#2a1420', '#5a1f2a', '#96332f', '#c9563b', '#e88b58', '#f9c58d'],
  bone: ['#2c3338', '#5a6160', '#8f8f80', '#bfb798', '#e3d8b2', '#fbf3d2'],
  glass: ['#0c2027', '#153640', '#2a5c62', '#55918c', '#9ccab4', '#e2f2cc'],
}
export const PI = Math.PI
// ---- numbers
export function rng(seed) {
  let s = seed >>> 0 || 1
  const f = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  f.r = (a, b) => a + (b - a) * f(); f.i = (a, b) => Math.floor(f.r(a, b + 1)); f.pick = a => a[Math.floor(f() * a.length)]; f.chance = p => f() < p
  return f
}
const P = new Uint8Array(512)
{ const r = rng(9041), a = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } for (let i = 0; i < 512; i++) P[i] = a[i & 255] }
const fade = t => t * t * (3 - 2 * t)
export function noise(x, y) {
  const X = Math.floor(x), Y = Math.floor(y), u = fade(x - X), v = fade(y - Y)
  const h = (i, j) => P[(P[(X + i) & 255] + Y + j) & 255] / 255
  return (h(0, 0) * (1 - u) + h(1, 0) * u) * (1 - v) + (h(0, 1) * (1 - u) + h(1, 1) * u) * v
}
export function fbm(x, y, o = 4) { let a = 0.5, s = 0, n = 0; for (let i = 0; i < o; i++) { s += a * noise(x, y); n += a; x = x * 2.03 + 17; y = y * 2.03 + 5; a *= 0.5 } return s / n }
export const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v))
// ---- color
export const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const arr = c => typeof c === 'string' ? hex(c) : c
export const rgba = (c, a = 1) => { const [r, g, b] = arr(c); return `rgba(${r | 0},${g | 0},${b | 0},${a})` }
export const mix = (a, b, t) => { const A = arr(a), B = arr(b); return A.map((v, i) => lerp(v, B[i], t)) }
export const ramp = (R, t) => { t = clamp(t) * (R.length - 1); const i = Math.min(R.length - 2, Math.floor(t)); return mix(R[i], R[i + 1], t - i) }
// ---- shapes (lists of [x, y])
export const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
export const ell = (cx, cy, rx, ry, a0 = 0, a1 = PI * 2, n = 40) => Array.from({ length: n + 1 }, (_, i) => { const a = lerp(a0, a1, i / n); return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry] })
export const archPts = (x, y, w, h, k = 1) => { const r = w / 2; return [[x, y + h], ...ell(x + r, y + r * k, r, r * k, PI, PI * 2, 18), [x + w, y + h]] }
export const rot = (pts, a, cx, cy) => pts.map(([x, y]) => [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)])
export const curve = (pts, n = 14, closed = false) => {
  const o = [], L = pts.length, g = i => closed ? pts[(i + L) % L] : pts[clamp(i, 0, L - 1)]
  for (let i = 0; i < (closed ? L : L - 1); i++) {
    const [a, b, c, d] = [g(i - 1), g(i), g(i + 1), g(i + 2)]
    for (let k = 0; k < n; k++) { const t = k / n, t2 = t * t, t3 = t2 * t; o.push([0, 1].map(q => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t2 + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t3))) }
  }
  if (!closed) o.push(pts[L - 1])
  return o
}
// a hand's line: never quite straight
export function wob(pts, amp = 1.5, closed = true, freq = 0.02, seed = 0) {
  const o = [], L = pts.length
  for (let i = 0; i < (closed ? L : L - 1); i++) {
    const a = pts[i], b = pts[(i + 1) % L], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 14))
    for (let k = 0; k < n; k++) { const t = k / n, x = lerp(a[0], b[0], t), y = lerp(a[1], b[1], t); o.push([x + (fbm(x * freq + seed, y * freq, 3) - 0.5) * amp * 3, y + (fbm(x * freq + 50, y * freq + seed + 9, 3) - 0.5) * amp * 3]) }
  }
  if (!closed) o.push(pts[L - 1])
  return o
}
export function toPath(pts, closed = true) { const p = new Path2D(); pts.forEach(([x, y], i) => i ? p.lineTo(x, y) : p.moveTo(x, y)); if (closed) p.closePath(); return p }
const box = pts => { const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]); const x0 = Math.min(...xs), y0 = Math.min(...ys); return [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0] }

export class Painting {
  constructor(w, h, seed = 1) { this.w = Math.round(w); this.h = Math.round(h); this.cv = createCanvas(this.w, this.h); this.g = this.cv.getContext('2d'); this.r = rng(seed); this.seed = seed }
  // a loaded brush: many hairs, each a little lighter or darker, running dry
  stroke(pts, width, color, alpha = 0.8, o = {}) {
    const g = this.g, r = this.r, n = Math.max(3, Math.round(width / (o.hair ?? 1.6))), base = arr(color), L = pts.length
    if (L < 2) return
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round'
    if (alpha >= 0.95) { g.strokeStyle = rgba(base); g.lineWidth = width; g.stroke(toPath(pts, false)) }
    for (let i = 0; i < n; i++) {
      const off = ((i + 0.5) / n - 0.5) * width, v = r.r(-1, 1) * (o.vary ?? 16)
      const s = Math.floor(r() * L * 0.12), e = L - Math.floor(r() * L * 0.25 * (o.dry ?? 1)); if (e - s < 2) continue
      g.strokeStyle = rgba(base.map(c => clamp(c + v, 0, 255)), alpha * r.r(0.45, 1)); g.lineWidth = r.r(0.7, 1.5) * (width / n) * 1.25
      g.beginPath()
      for (let k = s; k < e; k++) {
        const a = pts[Math.max(0, k - 1)], b = pts[Math.min(L - 1, k + 1)], nx = -(b[1] - a[1]), ny = b[0] - a[0], m = Math.hypot(nx, ny) || 1
        const x = pts[k][0] + nx / m * off, y = pts[k][1] + ny / m * off
        if (k === s) g.moveTo(x, y); else g.lineTo(x, y)
      }
      g.stroke()
    }
    g.restore()
  }
  dab(x, y, len, width, ang, color, alpha = 0.7, bend = 0.15) {
    const c = Math.cos(ang), s = Math.sin(ang), b = this.r.r(-bend, bend) * len, pts = []
    for (let i = 0; i <= 6; i++) { const t = i / 6 - 0.5, q = (0.25 - t * t) * 4 * b; pts.push([x + c * t * len - s * q, y + s * t * len + c * q]) }
    this.stroke(pts, width, color, alpha)
  }
  clip(pts, fn) { const g = this.g; g.save(); g.clip(pts instanceof Path2D ? pts : toPath(pts)); fn(g); g.restore() }
  fill(pts, color, alpha = 1) { this.g.fillStyle = rgba(color, alpha); this.g.fill(pts instanceof Path2D ? pts : toPath(pts)) }
  // block in a shape, then work it with strokes. tone(u, v): 0 dark .. 1 light
  area(pts, R, o = {}) {
    const [x0, y0, w, h] = box(pts), r = this.r
    const tone = o.tone ?? ((u, v) => 0.62 - v * 0.3 - u * 0.12), size = o.size ?? clamp(Math.min(w, h) * 0.18, 5, 34), len = o.len ?? size * 3
    const W = o.wob === 0 ? pts : wob(pts, o.wob ?? 1.2, true, 0.02, this.seed)
    this.fill(W, ramp(R, tone(0.5, 0.5)))
    this.clip(W, () => {
      const n = Math.min(9000, Math.ceil((w * h) / (size * len) * (o.density ?? 3.2)))
      for (let i = 0; i < n; i++) {
        const x = r.r(x0, x0 + w), y = r.r(y0, y0 + h), u = (x - x0) / (w || 1), v = (y - y0) / (h || 1)
        const patch = (fbm(x * 0.012 + this.seed, y * 0.012, 4) - 0.5) * (o.patch ?? 0.45)
        let col = ramp(R, tone(u, v) + patch + r.r(-0.06, 0.06) * (o.rough ?? 1)); if (o.tint) col = mix(col, r.pick(o.tint), r.r(0, o.tintAmt ?? 0.25))
        const a = typeof o.angle === 'function' ? o.angle(u, v) : (o.angle ?? 1.2)
        this.dab(x, y, len * r.r(0.6, 1.3), size * r.r(0.6, 1.2), a + r.r(-0.3, 0.3), col, o.alpha ?? 0.6)
      }
    })
    return W
  }
  // broken light (or dark) along a line
  edge(pts, color, width = 3, alpha = 0.8, gap = 0.25) {
    const p = pts.length > 24 ? pts : wob(pts, 0.6, false, 0.03, this.seed), r = this.r; let i = 0
    while (i < p.length - 1) { const n = r.i(4, 12), s = p.slice(i, Math.min(p.length, i + n + 1)); if (!r.chance(gap) && s.length > 1) this.stroke(s, width * r.r(0.6, 1.2), color, alpha * r.r(0.6, 1), { dry: 0.4, hair: 1.1 }); i += n }
  }
  line(pts, color, width = 2, alpha = 1) { const g = this.g; g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = rgba(color, alpha); g.lineWidth = width; g.stroke(toPath(pts, false)); g.restore() }
  glow(x, y, rad, color, alpha = 0.8, mode = 'lighter') {
    const g = this.g; g.save(); g.globalCompositeOperation = mode; const q = g.createRadialGradient(x, y, 0, x, y, rad)
    q.addColorStop(0, rgba(color, alpha)); q.addColorStop(0.35, rgba(color, alpha * 0.45)); q.addColorStop(1, rgba(color, 0)); g.fillStyle = q; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); g.restore()
  }
  shade(pts, stops, dir = [0, 1], mode = 'multiply') {
    const [x0, y0, w, h] = box(pts)
    this.clip(pts, g => { g.globalCompositeOperation = mode; const q = g.createLinearGradient(x0, y0, x0 + w * dir[0], y0 + h * dir[1]); stops.forEach(([t, c, a]) => q.addColorStop(t, rgba(c, a))); g.fillStyle = q; g.fillRect(x0 - 5, y0 - 5, w + 10, h + 10) })
  }
  // a vertical wash over everything already painted
  wash(stops, mode = 'multiply', dir = [0, 1]) {
    const t = createCanvas(this.w, this.h), k = t.getContext('2d'), g = this.g
    k.drawImage(this.cv, 0, 0); k.globalCompositeOperation = 'source-in'; const q = k.createLinearGradient(0, 0, this.w * dir[0], this.h * dir[1]); stops.forEach(([s, c, a]) => q.addColorStop(s, rgba(c, a))); k.fillStyle = q; k.fillRect(0, 0, this.w, this.h)
    g.save(); g.globalCompositeOperation = mode; g.drawImage(t, 0, 0); g.restore()
  }
  weed(x, y, len, o = {}) {
    const r = this.r, R = o.ramp ?? C.weed, up = o.up ? -1 : 1, n = o.n ?? r.i(3, 7)
    for (let i = 0; i < n; i++) {
      const sway = r.r(-0.35, 0.35), L = len * r.r(0.4, 1), x0 = x + r.r(-1, 1) * (o.spread ?? 8), pts = []
      for (let k = 0; k <= 9; k++) { const t = k / 9; pts.push([x0 + Math.sin(t * 3 + i) * len * 0.06 + sway * L * t * t, y + up * L * t]) }
      this.stroke(pts, r.r(1.6, 4) * (o.w ?? 1), ramp(R, r.r(0.15, 0.7)), 0.85)
      if (r.chance(0.7)) for (let k = 2; k < 9; k++) { const s = r.chance(0.5) ? 1 : -1; this.dab(pts[k][0] + s * 3, pts[k][1], len * 0.09 + 3, 2.4 * (o.w ?? 1), up * (PI / 2 - s * 0.8), ramp(R, r.r(0.3, 0.85)), 0.8) }
    }
  }
  moss(pts, amt = 1) { const r = this.r, q = wob(pts, 0.5, false, 0.02, this.seed); for (const [x, y] of q) { if (fbm(x * 0.02, y * 0.02 + this.seed) < 0.48) continue; for (let k = 0; k < 2 * amt; k++) this.dab(x + r.r(-7, 7), y + r.r(-3, 6), r.r(4, 12), r.r(3, 6), r.r(-0.4, 0.4), ramp(C.weed, r.r(0.3, 0.85)), 0.8) } }
  // ---- finishing: oil smoothing, raised paint, canvas
  finish(o = {}) {
    const { w, h, g } = this, im = g.getImageData(0, 0, w, h), d = im.data, N = w * h, R = o.oil ?? 3
    const lum0 = new Float32Array(N); for (let i = 0; i < N; i++) lum0[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11
    if (R > 0) {
      const W = w + 1, S = [0, 1, 2, 3, 4].map(() => new Float64Array(W * (h + 1)))
      for (let y = 0; y < h; y++) {
        const s = [0, 0, 0, 0, 0]
        for (let x = 0; x < w; x++) { const i = y * w + x, k = i * 4, a = d[k + 3] / 255; s[0] += d[k] * a; s[1] += d[k + 1] * a; s[2] += d[k + 2] * a; s[3] += a; s[4] += lum0[i] * lum0[i] * a; const q = (y + 1) * W + x + 1; for (let c = 0; c < 5; c++) S[c][q] = S[c][q - W] + s[c] }
      }
      const sum = (T, A, B, D, E) => T[E] - T[B] - T[D] + T[A], keep = o.keep ?? 0.25
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const k = (y * w + x) * 4; if (d[k + 3] === 0) continue
        let tw = 0, cr = 0, cg = 0, cb = 0
        for (let q = 0; q < 4; q++) {
          const x0 = q & 1 ? x : Math.max(0, x - R), x1 = (q & 1 ? Math.min(w - 1, x + R) : x) + 1, y0 = q & 2 ? y : Math.max(0, y - R), y1 = (q & 2 ? Math.min(h - 1, y + R) : y) + 1
          const A = y0 * W + x0, B = y0 * W + x1, D = y1 * W + x0, E = y1 * W + x1, a = sum(S[3], A, B, D, E); if (a < 0.5) continue
          const r = sum(S[0], A, B, D, E) / a, gg = sum(S[1], A, B, D, E) / a, b = sum(S[2], A, B, D, E) / a, L = r * 0.3 + gg * 0.59 + b * 0.11
          const va = Math.max(0, sum(S[4], A, B, D, E) / a - L * L), wt = 1 / (1 + va * va * 0.02) + 1e-9
          tw += wt; cr += r * wt; cg += gg * wt; cb += b * wt
        }
        if (tw > 0) { d[k] = lerp(cr / tw, d[k], keep); d[k + 1] = lerp(cg / tw, d[k + 1], keep); d[k + 2] = lerp(cb / tw, d[k + 2], keep) }
      }
    }
    const ridge = o.ridge ?? 0.22, grain = o.grain ?? 9
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, k = i * 4; if (d[k + 3] === 0) continue
      const j = Math.max(0, y - 1) * w + Math.max(0, x - 1), e = d[j * 4 + 3] > 200 && d[k + 3] > 200 ? clamp((lum0[i] - lum0[j]) * ridge, -12, 12) : 0
      const cn = (noise(x * 0.9, y * 0.35) + noise(x * 0.35 + 90, y * 0.9) - 1) * grain * 0.7 + (fbm(x * 0.03, y * 0.03, 2) - 0.5) * grain
      for (let c = 0; c < 3; c++) d[k + c] = clamp(d[k + c] * (1 + cn / 130) + e, 0, 255)
    }
    g.putImageData(im, 0, 0); return this
  }
  save(name, sheet) {
    const f = path.join(OUT, name + '.webp'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, this.cv.toBuffer('image/webp', 96))
    if (sheet) fs.writeFileSync(path.join(OUT, name + '.sprite.json'), JSON.stringify({ format: 'foliage.sprite', version: 1, image: path.basename(name) + '.webp', filter: 'smooth', ...sheet }, null, 1))
    return this
  }
}
