/**
 * Ground textures: one seamless field per terrain, `period` tiles square,
 * cut into that many tiles. A cell shows the piece at its position modulo
 * the period, so texture continues across cells (no seams, no visible
 * repeat every tile), and big shapes (patches of darker grass, sand
 * ripples, cobble rows) span several tiles.
 *
 * Every recipe draws in the material's ramp only (palette-exact pixel art;
 * the classic look avoids dithering).
 */
import type { Rgba, TileLook } from '../look'
import { fbm, hash2, Img, mix, rng } from './canvas'

export interface Tones {
  line: Rgba
  deep: Rgba
  shadow: Rgba
  half: Rgba
  base: Rgba
  light: Rgba
}

export function tonesOf(look: TileLook, material: string): Tones {
  const r = look.ramp(material)
  const b = look.base
  const at = (k: number) => r[Math.max(0, Math.min(r.length - 1, k))]!
  if (r.length <= 4) return { line: at(0), deep: at(1), shadow: at(1), half: at(b - 1), base: at(b), light: at(b + 1) }
  return { line: at(0), deep: at(b - 3), shadow: at(b - 2), half: at(b - 1), base: at(b), light: at(b + 1) }
}

/** A field painter with wrap-around. */
class Field {
  readonly img: Img
  constructor(readonly size: number) {
    this.img = new Img(size, size)
  }
  set(x: number, y: number, c: Rgba): void {
    const s = this.size
    this.img.set(((x % s) + s) % s, ((y % s) + s) % s, c)
  }
  get(x: number, y: number): Rgba {
    const s = this.size
    return this.img.get(((x % s) + s) % s, ((y % s) + s) % s)
  }
  fill(c: Rgba): void {
    this.img.fill(c)
  }
}

/** Points spread over the field without rows (Poisson-ish, wrapping distance). */
function spread(size: number, count: number, minDist: number, rand: () => number): [number, number][] {
  const pts: [number, number][] = []
  for (let tries = 0; pts.length < count && tries < count * 25; tries++) {
    const p: [number, number] = [Math.floor(rand() * size), Math.floor(rand() * size)]
    let ok = true
    for (const q of pts) {
      let dx = Math.abs(q[0] - p[0])
      let dy = Math.abs(q[1] - p[1])
      dx = Math.min(dx, size - dx)
      dy = Math.min(dy, size - dy)
      if (dx * dx + dy * dy < minDist * minDist) {
        ok = false
        break
      }
    }
    if (ok) pts.push(p)
  }
  return pts
}

export interface FieldOptions {
  art: string
  look: TileLook
  material: string
  material2?: string
  /** Field side in pixels (period * tile). */
  size: number
  seed: number
  /** Animation frame (0..frames-1) and count. */
  frame?: number
  frames?: number
  /** The crafted ground art of game palettes (kit2d/palette.ts `tiles: "painted"`). */
  painted?: boolean
}

/** Draws a seamless ground field. */
export function groundField(o: FieldOptions): Img {
  const S = o.size
  const t = o.look.tile
  const rich = t >= 32
  const f = new Field(S)
  const c = tonesOf(o.look, o.material)
  const rand = rng(o.seed * 9973 + 17)
  const area = S * S
  const frame = o.frame ?? 0
  const frames = o.frames ?? 1
  // Big soft patches (span tiles): a second tone where the noise is low.
  const patches = (low: Rgba, high: Rgba | null, cell: number, lo: number, hi: number, seed: number) => {
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const n = fbm(x, y, S / Math.max(3, Math.round(S / Math.max(cell, t))), S, seed, 3)
      if (n < lo) f.set(x, y, low)
      else if (high && n > hi + 0.08) f.set(x, y, high)
    }
  }
  // A soft patch: solid core, dithered rim (ordered 2x2), wrapping around the field.
  const softBlob = (cx: number, cy: number, r: number, tone: Rgba, rim: number) => {
    const sd = Math.floor(rand() * 1000)
    for (let y = Math.floor(cy - r - rim - 1); y <= cy + r + rim + 1; y++) for (let x = Math.floor(cx - r - rim - 1); x <= cx + r + rim + 1; x++) {
      const d = Math.hypot(x + 0.5 - cx, (y + 0.5 - cy) * 1.25) + (hash2(x >> 1, y >> 1, sd) - 0.5) * 1.6
      if (d < r) {
        // The core is a 50% checker: a mid tone between two ramp steps, never a hard spot.
        if (((x + y) & 1) === 0) f.set(x, y, tone)
      } else if (d < r + rim) {
        const keep = 0.5 * (1 - (d - r) / (rim + 1))
        const th = ([0, 2, 3, 1][(((y % 2) + 2) % 2) * 2 + (((x % 2) + 2) % 2)]! + 0.5) / 4
        if (th < keep) f.set(x, y, tone)
      }
    }
  }
  /** Where a noise field is low (high with `above`), a dither of `tone` over base-coloured pixels: irregular soft patches. */
  const dappled = (tone: Rgba, at: number, seed: number, above = false) => {
    const lattice = S / Math.max(3, Math.round(S / (t * 1.5)))
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const n = fbm(x, y, lattice, S, seed, 3)
      const d = above ? n - (1 - at) : at - n
      if (d <= 0) continue
      const share = Math.min(0.375, d * 5)
      const cur = f.get(x, y)
      if (cur[0] !== c.base[0] || cur[1] !== c.base[1] || cur[2] !== c.base[2]) continue
      if (([0, 2, 3, 1][(y & 1) * 2 + (x & 1)]! + 0.5) / 4 < share) f.set(x, y, tone)
    }
  }
  if (o.painted) {
    const done = paintedField(o, f, c, rand)
    if (done) return f.img
  }
  switch (o.art) {
    case 'grass':
    case 'grass-dark':
    case 'grass-light':
    case 'tall-grass':
    case 'meadow': {
      const tall = o.art === 'tall-grass'
      f.fill(c.base)
      // Darker and lighter stretches: the same grass with an ordered dither of the next tone.
      if (o.art !== 'grass' && o.art !== 'tall-grass') {
        const tone = o.art === 'grass-dark' ? c.half : c.light
        // 4x4 ordered dither: dark grass a quarter of the next tone down, light grass one pixel in eight up.
        const share = o.art === 'grass-dark' ? 0.25 : 0.125
        const B4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if ((B4[(y & 3) * 4 + (x & 3)]! + 0.5) / 16 < share) f.set(x, y, tone)
      }
      // Small soft patches of a neighbouring tone, dithered at their rims (the large scale comes from light and dark grass terrains).
      // Irregular stretches of a neighbouring tone as a dither (shapes from noise, never round spots).
      if (o.art === 'grass' || o.art === 'tall-grass') dappled(c.half, rich ? 0.3 : 0.2, o.seed + 40)
      if (tall) {
        // Blades: dark roots, a lit top edge, leaning with the wind over the frames.
        const pts = spread(S, Math.round(area / (rich ? 11 : 8)), rich ? 2.6 : 2, rand)
        for (const [x, y] of pts) {
          const h = rich ? 4 + Math.floor(rand() * 4) : 3 + Math.floor(rand() * 2)
          const lean = (hash2(x, y, 7) < 0.5 ? -1 : 1) * (frame % 2 === 0 ? 0 : 1)
          for (let k = 0; k < h; k++) f.set(x + (k >= h - 2 ? lean : 0), y - k, k === h - 1 ? c.light : k === 0 ? c.shadow : k < h / 2 ? c.half : c.base)
        }
      } else {
        // Tufts in little clumps (never an even stipple): a light blade pair over a dark root.
        for (const [cx, cy] of spread(S, Math.round(area / (rich ? 170 : 150)), t * 0.45, rand)) {
          const n = 1 + Math.floor(rand() * (rich ? 4 : 3))
          for (let i = 0; i < n; i++) {
            const x = cx + Math.round((rand() - 0.5) * t * 0.4)
            const y = cy + Math.round((rand() - 0.5) * t * 0.3)
            const lean = rand() < 0.5 ? -1 : 1
            f.set(x, y, c.light)
            f.set(x + lean, y - 1, c.light)
            f.set(x, y + 1, c.half)
            if (rich) {
              f.set(x - lean, y, c.base)
              f.set(x + lean, y + 1, c.half)
            }
          }
        }
        // Seeds and clover: a few darker specks, also clumped.
        for (const [x, y] of spread(S, Math.round(area / (rich ? 220 : 160)), 6, rand)) {
          f.set(x, y, c.half)
          if (rand() < 0.5) f.set(x + 1, y + 1, c.half)
        }
      }
      break
    }
    case 'dirt':
    case 'path':
    case 'worn':
    case 'cave-floor': {
      f.fill(o.art === 'worn' ? c.light : c.base)
      // Darker and lighter patches with dithered rims, then pebbles and cracks.
      dappled(c.half, rich ? 0.22 : 0.3, o.seed + 41)
      if (o.art === 'worn') dappled(c.base, 0.24, o.seed + 42, true)
      const stones = tonesOf(o.look, o.art === 'cave-floor' ? 'stone-dark' : 'stone')
      for (const [cx, cy] of spread(S, Math.round(area / (o.art === 'dirt' ? 130 : 200)), t * 0.4, rand)) {
        // Pebbles in twos and threes: a light top, a dark underside.
        const n = 1 + Math.floor(rand() * 3)
        for (let i = 0; i < n; i++) {
          const x = cx + Math.round((rand() - 0.5) * 5)
          const y = cy + Math.round((rand() - 0.5) * 4)
          const big = rich && rand() < 0.4
          f.set(x, y, rand() < 0.5 ? stones.light : stones.base)
          if (big) f.set(x + 1, y, stones.base)
          f.set(x, y + 1, stones.shadow)
          if (big) f.set(x + 1, y + 1, stones.shadow)
        }
      }
      if (o.art === 'dirt' || o.art === 'cave-floor') {
        // Hairline cracks.
        for (const [x0, y0] of spread(S, Math.round(area / (rich ? 700 : 520)), 10, rand)) {
          let x = x0
          let y = y0
          for (let k = 0; k < (rich ? 6 : 4); k++) {
            f.set(x, y, c.shadow)
            x += rand() < 0.6 ? 1 : 0
            y += rand() < 0.5 ? 1 : -1
          }
        }
      }
      if (o.art === 'cave-floor') for (const [x, y] of spread(S, Math.round(area / 260), 8, rand)) {
        f.set(x, y, stones.light)
        f.set(x + 1, y, stones.base)
        f.set(x, y + 1, c.shadow)
        f.set(x + 1, y + 1, c.shadow)
      }
      break
    }
    case 'earth': {
      // Side-view earth: strata, buried stones and a few roots (depth darkening comes from the map).
      f.fill(c.base)
      dappled(c.half, 0.34, o.seed + 43)
      const stones = tonesOf(o.look, 'stone')
      const line = o.look.outline === 'dark' ? o.look.outlineColor : stones.line
      // Strata: long gently wavy darker bands with a lighter edge above.
      const band = rich ? 20 : 12
      for (let y0 = Math.floor(rand() * band); y0 < S; y0 += band + Math.floor(rand() * 5)) {
        const ph = rand() * 10
        const amp = 1 + rand() * 2.5
        for (let x = 0; x < S; x++) {
          // Soft wavy strata: a darker seam, broken only now and then.
          const y = y0 + Math.round(Math.sin((x / S) * Math.PI * 2 * 2 + ph) * amp + Math.sin((x / S) * Math.PI * 2 * 5 + ph * 2) * 0.8)
          if (hash2(x >> 3, y0, o.seed) < 0.93) f.set(x, y, c.half)
          if (rich && hash2(x >> 2, y0 + 1, o.seed) < 0.5) f.set(x, y + 1, c.half)
        }
      }
      // Buried stones: lit top-left, outlined.
      for (const [cx, cy] of spread(S, Math.round(area / (rich ? 1100 : 650)), t * 1.1, rand)) {
        const rw = (rich ? 3 : 2) + Math.floor(rand() * (rich ? 4 : 2))
        const rh = Math.max(2, rw - 1)
        for (let y = -rh; y <= rh; y++) for (let x = -rw; x <= rw; x++) {
          const d = (x / rw) ** 2 + (y / rh) ** 2
          if (d > 1) continue
          const edge = (x / (rw - 0.8)) ** 2 + (y / (rh - 0.8)) ** 2 > 1
          f.set(cx + x, cy + y, edge ? line : x + y < -1 ? stones.light : x + y > 2 ? stones.shadow : stones.base)
        }
      }
      // Fossils now and then: a little spiral shell in the stone's light tone.
      for (const [cx, cy] of spread(S, Math.max(1, Math.round(area / (rich ? 9000 : 5000))), t * 3, rand)) {
        const r = rich ? 3 : 2
        for (let a = 0; a < Math.PI * 4; a += 0.35) {
          const rr = (r * a) / (Math.PI * 4)
          f.set(cx + Math.round(Math.cos(a) * rr), cy + Math.round(Math.sin(a) * rr), stones.light)
        }
      }
      // Roots: thin dark squiggles going down.
      for (const [x0, y0] of spread(S, Math.round(area / (rich ? 900 : 600)), t, rand)) {
        let x = x0
        for (let k = 0; k < (rich ? 9 : 6); k++) {
          f.set(x, y0 + k, c.shadow)
          if (rand() < 0.35) x += rand() < 0.5 ? 1 : -1
        }
      }
      break
    }
    case 'farmland': {
      f.fill(c.base)
      const row = rich ? 8 : 4
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const r = y % row
        if (r === 0) f.set(x, y, c.light)
        else if (r === row - 1) f.set(x, y, c.shadow)
        else if (r === row - 2 && rich) f.set(x, y, c.half)
      }
      for (const [x, y] of spread(S, Math.round(area / 60), 4, rand)) if (y % row !== 0) f.set(x, y, c.half)
      break
    }
    case 'sand':
    case 'sandstone': {
      f.fill(c.base)
      patches(c.half, c.light, t * 3, 0.3, 0.74, o.seed + 3)
      // Ripples: short curved light dashes with a dark pixel below.
      for (const [x, y] of spread(S, Math.round(area / (rich ? 60 : 46)), rich ? 6 : 5, rand)) {
        const len = rich ? 4 + Math.floor(rand() * 3) : 3
        for (let k = 0; k < len; k++) f.set(x + k, y + (k === 0 || k === len - 1 ? 1 : 0), c.light)
        f.set(x + Math.floor(len / 2), y + 1, c.half)
      }
      for (const [x, y] of spread(S, Math.round(area / 120), 5, rand)) f.set(x, y, c.shadow)
      break
    }
    case 'snow': {
      f.fill(c.base)
      patches(c.half, null, t * 2, 0.3, 1, o.seed + 4)
      for (const [x, y] of spread(S, Math.round(area / 40), 4, rand)) f.set(x, y, c.light)
      for (const [x, y] of spread(S, Math.round(area / 160), 6, rand)) {
        f.set(x, y, c.shadow)
        f.set(x + 1, y, c.half)
      }
      break
    }
    case 'water':
    case 'side-water':
    case 'lava': {
      const lava = o.art === 'lava'
      f.fill(c.base)
      if (rich) patches(c.half, null, t, 0.3, 1, o.seed + 5)
      if (lava) patches(c.light, null, t, 0.25, 1, o.seed + 9)
      // Glints that twinkle over the frames (each lives two of four frames, never all at once).
      for (const [x, y] of spread(S, Math.round(area / (rich ? 40 : 30)), rich ? 6 : 5, rand)) {
        const phase = Math.floor(hash2(x, y, 11) * frames)
        const on = frames <= 1 || (frame - phase + frames) % frames < Math.max(1, frames / 2)
        if (!on) continue
        const shift = (frame - phase + frames) % frames
        const len = 1 + Math.floor(hash2(x, y, 12) * (rich ? 4 : 3))
        for (let k = 0; k < len; k++) f.set(x + k + shift, y, lava ? c.light : c.light)
        if (rich && len > 2) f.set(x + 1 + shift, y + 1, c.half)
      }
      break
    }
    case 'stone-floor':
    case 'castle':
    case 'stone': {
      // Cobbles / blocks: a jittered lattice of stones, mortar between, per-stone tone and a lit top-left rim.
      const cell = o.art === 'castle' ? t : rich ? 12 : 8
      const n = Math.max(1, Math.round(S / cell))
      const step = S / n
      const ids = new Int32Array(S * S)
      const edge = new Uint8Array(S * S)
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        let best = Infinity
        let second = Infinity
        let id = 0
        const ci = Math.floor(x / step)
        const cj = Math.floor(y / step)
        for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
          const wi = ((i % n) + n) % n
          const wj = ((j % n) + n) % n
          const jit = o.art === 'castle' ? 0.1 : 0.55
          const px = i * step + step / 2 + (hash2(wi, wj, o.seed) - 0.5) * step * jit
          const py = j * step + step / 2 + (hash2(wj, wi, o.seed + 1) - 0.5) * step * jit
          const d = o.art === 'castle' ? Math.max(Math.abs(x + 0.5 - px) * 0.7, Math.abs(y + 0.5 - py)) : Math.hypot(x + 0.5 - px, y + 0.5 - py)
          if (d < best) {
            second = best
            best = d
            id = wj * n + wi
          } else if (d < second) second = d
        }
        ids[y * S + x] = id
        edge[y * S + x] = second - best < (rich ? 1.6 : 1.2) ? 1 : 0
      }
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = y * S + x
        if (edge[i]) {
          f.set(x, y, c.shadow)
          continue
        }
        const id = ids[i]!
        // Paving is a large area under characters: mostly mid tones, so moods (dusk, dream) do not wash it out.
        const paving = o.art === 'stone-floor'
        const tone = hash2(id, 5, o.seed) < (paving ? 0.42 : 0.3) ? c.half : hash2(id, 6, o.seed) < (paving ? 0.1 : 0.25) ? c.light : c.base
        // Rim light on the top-left inside edge, shade on the bottom-right.
        const up = edge[((y - 1 + S) % S) * S + x] || ids[((y - 1 + S) % S) * S + x] !== id
        const left = edge[y * S + ((x - 1 + S) % S)] || ids[y * S + ((x - 1 + S) % S)] !== id
        const down = edge[((y + 1) % S) * S + x] || ids[((y + 1) % S) * S + x] !== id
        f.set(x, y, up || (left && !paving) ? c.light : (down || (left && paving)) && rich ? c.half : tone)
      }
      if (o.art === 'stone') for (const [x, y] of spread(S, Math.round(area / 300), 8, rand)) f.set(x, y, c.half)
      break
    }
    case 'cave':
    case 'rock':
    case 'cave-back': {
      f.fill(c.base)
      patches(c.half, c.light, t, 0.38, 0.7, o.seed + 6)
      // Strata and cracks.
      for (const [x0, y0] of spread(S, Math.round(area / (rich ? 120 : 90)), 6, rand)) {
        let x = x0
        let y = y0
        const len = rich ? 7 : 5
        for (let k = 0; k < len; k++) {
          f.set(x, y, c.shadow)
          f.set(x, y - 1, k % 2 ? c.light : c.base)
          x += 1
          y += rand() < 0.3 ? (rand() < 0.5 ? 1 : -1) : 0
        }
      }
      break
    }
    case 'bricks':
    case 'brick-back': {
      const bh = rich ? 8 : 4
      const bw = bh * 2
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const row = Math.floor(y / bh)
        const off = (row % 2) * (bw / 2)
        const lx = (x + off) % bw
        const ly = y % bh
        const brick = Math.floor((x + off) / bw) + row * 131
        const tone = hash2(brick, row, o.seed) < 0.3 ? c.half : hash2(brick, 3, o.seed) < 0.2 ? c.light : c.base
        f.set(x, y, ly === bh - 1 || lx === bw - 1 ? c.shadow : ly === 0 ? c.light : tone)
      }
      break
    }
    case 'wood-floor':
    case 'wood':
    case 'bridge':
    case 'wood-back':
    case 'platform': {
      // Horizontal planks, end joints staggered, grain dashes.
      const ph = rich ? 8 : 4
      for (let y = 0; y < S; y++) {
        const plank = Math.floor(y / ph)
        const ly = y % ph
        const jointA = Math.floor(hash2(plank, 1, o.seed) * S)
        const jointB = (jointA + Math.floor(S / 2) + Math.floor(hash2(plank, 2, o.seed) * t)) % S
        for (let x = 0; x < S; x++) {
          const seg = (x >= Math.min(jointA, jointB) && x < Math.max(jointA, jointB)) ? 1 : 0
          const tone = hash2(plank * 2 + seg, 4, o.seed) < 0.3 ? c.half : c.base
          let col = ly === ph - 1 ? c.shadow : ly === 0 ? c.light : tone
          if (x === jointA || x === jointB) col = c.shadow
          f.set(x, y, col)
        }
      }
      for (const [x, y] of spread(S, Math.round(area / 50), 4, rand)) {
        if (y % ph === 0 || y % ph === ph - 1) continue
        f.set(x, y, c.half)
        f.set(x + 1, y, c.half)
        if (rich) f.set(x + 2, y, c.half)
      }
      break
    }
    case 'ice': {
      f.fill(c.base)
      patches(c.half, c.light, t * 2, 0.3, 0.7, o.seed + 7)
      for (const [x0, y0] of spread(S, Math.round(area / 150), 8, rand)) for (let k = 0; k < (rich ? 6 : 4); k++) f.set(x0 + k, y0 - k, c.light)
      break
    }
    case 'carpet': {
      const gold = tonesOf(o.look, 'gold')
      f.fill(c.base)
      const p = rich ? 8 : 4
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const dx = Math.abs((x % p) - p / 2 + 0.5)
        const dy = Math.abs((y % p) - p / 2 + 0.5)
        if (Math.abs(dx + dy - p / 3) < 0.6) f.set(x, y, c.half)
        if (dx < 0.6 && dy < 0.6) f.set(x, y, gold.base)
      }
      break
    }
    case 'calm': {
      // Wall tops: quiet, so a mass of wall reads as one dark block.
      f.fill(c.base)
      patches(c.half, null, t * 3, 0.3, 1, o.seed + 12)
      for (const [x, y] of spread(S, Math.round(area / 90), 6, rand)) f.set(x, y, c.light)
      break
    }
    default: {
      f.fill(c.base)
      patches(c.half, c.light, t * 2, 0.35, 0.7, o.seed + 8)
    }
  }
  return f.img
}


/**
 * The crafted ground art of game palettes (`tiles: "painted"`): what top-down games drawn by hand do.
 * Big quiet areas in two or three tones with crisp cluster edges (no speckle, no checker patches),
 * detail in small readable marks (grass clumps with a lit tip and a dark root, pebbles in the ground's
 * own colors with a shadow under them, cobbles with a lit top and a dark foot), and nothing that
 * lines up into a grid. Returns false for arts it leaves to the classic recipes.
 */
function paintedField(o: FieldOptions, f: Field, c: Tones, rand: () => number): boolean {
  const S = o.size
  const t = o.look.tile
  const rich = t >= 32
  const area = S * S
  /** A pebble: lit top-left, the ground's dark below it (pebbles sit in the ground, not on a grey sticker). */
  const pebble = (x: number, y: number, w: number, h: number, st: Tones) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const corner = (i === 0 || i === w - 1) && (j === 0 || j === h - 1) && w > 2 && h > 1
      if (corner) continue
      f.set(x + i, y + j, j === 0 && i < w - 1 ? st.light : j === h - 1 ? st.half : st.base)
    }
    for (let i = w > 2 ? 1 : 0; i < (w > 2 ? w - 1 : w); i++) f.set(x + i, y + h, c.shadow)
  }
  switch (o.art) {
    case 'grass':
    case 'grass-dark':
    case 'grass-light':
    case 'meadow': {
      const dark = o.art === 'grass-dark'
      const light = o.art === 'grass-light'
      f.fill(dark ? c.half : c.base)
      // Large-scale tone comes from the map's ground variation (continuous across cells, so edge tiles
      // never show a seam); a full ramp step baked in here read as camouflage. Light grass is lighter.
      if (light) f.fill(mix(c.base, c.light, 0.35))
      // Tufts: a fan of blades over a shadowed root (they stand up from the ground, so a lawn reads as
      // grass at game size, not as a flat color with specks), bigger and denser in some stretches.
      const shadowTone = dark ? c.shadow : c.half
      const lattice = S / Math.max(2, Math.round(S / (t * 2)))
      const tuft = (cx: number, cy: number, blades: number, tall: number) => {
        const lean = rand() < 0.5 ? -1 : 1
        // The root: a short dark row under the fan.
        for (let i = -Math.floor(blades / 2) - 1; i <= Math.floor(blades / 2) + 1; i++) f.set(cx + i, cy + 1, shadowTone)
        for (let b = 0; b < blades; b++) {
          const off = b - (blades - 1) / 2
          const h = Math.max(2, Math.round(tall - Math.abs(off) * 0.9 + (rand() - 0.5) * 1.5))
          const tip = Math.sign(off) || (rand() < 0.5 ? lean : 0)
          for (let k = 0; k < h; k++) {
            const x = Math.round(cx + off + (k >= h - 2 ? tip : 0))
            f.set(x, cy - k, k === 0 ? shadowTone : k === h - 1 ? c.light : k >= h - 2 && !dark ? c.light : light ? c.base : mix(c.base, c.light, 0.5))
          }
        }
      }
      for (const [cx, cy] of spread(S, Math.round(area / (rich ? 46 : 40)), rich ? 5 : 4, rand)) {
        // Thick in some stretches, thin in others (a lawn is never evenly combed).
        const n = fbm(cx, cy, lattice, S, o.seed + 47, 2)
        if (n < 0.4) continue
        const big = n > 0.55 && rand() < 0.6
        tuft(cx, cy, rich ? (big ? 5 : 3) : big ? 3 : 2, rich ? (big ? 5 : 3) : big ? 3 : 2)
      }
      // Fine grain between them: single lit blades with a dark foot.
      for (const [x, y] of spread(S, Math.round(area / (rich ? 140 : 110)), rich ? 5 : 4, rand)) {
        f.set(x, y, c.light)
        f.set(x, y + 1, shadowTone)
      }
      return true
    }
    case 'dirt':
    case 'path':
    case 'worn': {
      const worn = o.art === 'worn'
      f.fill(worn ? c.light : c.base)
      // Grains: tiny two-pixel dashes of the darker tone, in loose groups.
      for (const [cx, cy] of spread(S, Math.round(area / (rich ? 160 : 120)), rich ? 5 : 4, rand)) {
        const n = 1 + Math.floor(rand() * 3)
        for (let i = 0; i < n; i++) {
          const x = cx + Math.round((rand() - 0.5) * 6)
          const y = cy + Math.round((rand() - 0.5) * 4)
          f.set(x, y, c.half)
          if (rand() < 0.5) f.set(x + 1, y, c.half)
        }
      }
      // Pebbles in the ground's own colors (warm, never grey stickers), a few bigger ones.
      const st = tonesOf(o.look, o.material)
      for (const [x, y] of spread(S, Math.round(area / (rich ? 300 : 220)), t * 0.5, rand)) {
        const big = rich && rand() < 0.35
        pebble(x, y, big ? 4 : rich ? 3 : 2, big ? 3 : 2, { ...st, light: c.light, base: worn ? c.base : c.light, half: c.half })
      }
      if (o.art === 'dirt') {
        // A hairline crack here and there.
        for (const [x0, y0] of spread(S, Math.round(area / (rich ? 900 : 700)), 12, rand)) {
          let x = x0
          let y = y0
          for (let k = 0; k < (rich ? 5 : 3); k++) {
            f.set(x, y, c.shadow)
            x += 1
            y += rand() < 0.4 ? (rand() < 0.5 ? 1 : -1) : 0
          }
        }
      }
      return true
    }
    case 'stone-floor': {
      // Cobbles: rounded stones of a few sizes, set in dark joints; each with a lit top edge and a
      // darker foot, tones varying stone by stone but never far from the middle (a big area under characters).
      const cell = rich ? 9 : 6
      const n = Math.max(1, Math.round(S / cell))
      const step = S / n
      const ids = new Int32Array(S * S)
      const gap = new Uint8Array(S * S)
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        let best = Infinity
        let second = Infinity
        let id = 0
        const ci = Math.floor(x / step)
        const cj = Math.floor(y / step)
        for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
          const wi = ((i % n) + n) % n
          const wj = ((j % n) + n) % n
          // Rows offset by half a stone (laid, not scattered), with a little jitter.
          const px = i * step + step / 2 + (wj % 2 ? step / 2 : 0) + (hash2(wi, wj, o.seed) - 0.5) * step * 0.35
          const py = j * step + step / 2 + (hash2(wj, wi, o.seed + 1) - 0.5) * step * 0.3
          const dx = x + 0.5 - px
          const dy = (y + 0.5 - py) * 1.15
          const d = Math.hypot(dx, dy)
          if (d < best) {
            second = best
            best = d
            id = wj * n + wi
          } else if (d < second) second = d
        }
        ids[y * S + x] = id
        gap[y * S + x] = second - best < (rich ? 1.7 : 1.2) ? 1 : 0
      }
      const at = (x: number, y: number) => ((y + S) % S) * S + ((x + S) % S)
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = at(x, y)
        if (gap[i]) {
          f.set(x, y, c.shadow)
          continue
        }
        const id = ids[i]!
        const tone = hash2(id, 5, o.seed) < 0.34 ? c.half : hash2(id, 6, o.seed) < 0.12 ? c.light : c.base
        const topEdge = gap[at(x, y - 1)] || ids[at(x, y - 1)] !== id
        const footEdge = gap[at(x, y + 1)] || ids[at(x, y + 1)] !== id
        const leftEdge = gap[at(x - 1, y)] || ids[at(x - 1, y)] !== id
        f.set(x, y, topEdge && !leftEdge ? c.light : footEdge ? c.half : tone)
      }
      // Moss or dirt caught in a few joints.
      const moss = tonesOf(o.look, 'moss')
      for (const [x, y] of spread(S, Math.round(area / (rich ? 500 : 400)), 10, rand)) if (gap[at(x, y)]) {
        f.set(x, y, moss.shadow)
        if (gap[at(x + 1, y)]) f.set(x + 1, y, moss.half)
      }
      return true
    }
    default:
      return false
  }
}
