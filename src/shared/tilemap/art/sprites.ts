/**
 * Decorations (one cell, several variants, some animated) and objects
 * (several cells: trees, boulders), drawn by code in the look's ramps.
 * Every result is a list of variants, each a list of animation frames.
 */
import type { Rgba, TileLook } from '../look'
import { hash2, Img, rng, withAlpha } from './canvas'
import { tonesOf, type Tones } from './ground'
import { groundShadow, shadedForm } from './shapes'

type Frames = Img[]
const SHADOW: Rgba = [24, 14, 30, 0]

function lineOf(look: TileLook, tones: Tones): Rgba {
  return look.outline === 'dark' ? look.outlineColor : tones.line
}

/** Small flower: 4 petals around a center (rich: 5 px cross; classic: 3 px). */
function flower(img: Img, x: number, y: number, petals: Tones, center: Rgba, rich: boolean, stem: Tones): void {
  img.set(x, y + 1, stem.shadow)
  if (rich) img.set(x, y + 2, stem.half)
  img.set(x - 1, y, petals.base)
  img.set(x + 1, y, petals.base)
  img.set(x, y - 1, petals.light)
  img.set(x, y + (rich ? 1 : 0) === y ? y : y, center)
  if (rich) {
    img.set(x, y + 1, petals.half)
    img.set(x - 1, y - 1, petals.light)
  }
  img.set(x, y, center)
}

export function decorFrames(art: string, look: TileLook, material: string, frames: number, seed: number, painted = false): Frames[] {
  const t = look.tile
  const rich = t >= 32
  const u = t / 16
  const c = tonesOf(look, material)
  const line = lineOf(look, c)
  const variants: Frames[] = []
  const count = 4
  for (let v = 0; v < count; v++) {
    const rand = rng(seed * 101 + v * 7 + 3)
    const list: Img[] = []
    const n = Math.max(1, frames)
    for (let f = 0; f < n; f++) {
      const img = new Img(t, t)
      const r = rng(seed * 101 + v * 7 + 3) // same layout every frame
      const sway = n > 1 ? (f % 2 === 0 ? 0 : 1) : 0
      switch (art) {
        case 'flowers': {
          const colors = ['flower-red', 'flower-yellow', 'flower-white', 'flower-blue', 'flower-pink']
          if (painted) {
            // A clump of one kind (a meadow reads as patches of color, not confetti): leaves under,
            // flowers close together, the front ones lower; lit petals on top.
            const stem = tonesOf(look, 'leaf')
            const kind = [colors[2], colors[1], colors[4], colors[0], colors[2], colors[3]][v % 6]!
            const p = tonesOf(look, kind)
            const k = rich ? 4 + Math.floor(r() * 3) : 2 + Math.floor(r() * 2)
            const cx = t / 2 + Math.round((r() - 0.5) * t * 0.3)
            const cy = t / 2 + Math.round((r() - 0.5) * t * 0.2)
            const spots: [number, number][] = []
            for (let i = 0; i < k; i++) spots.push([cx + Math.round((r() - 0.5) * t * 0.42), cy + Math.round((r() - 0.5) * t * 0.3)])
            spots.sort((a, b) => a[1] - b[1])
            for (const [x, y] of spots) {
              img.set(x - 1, y + 2, stem.shadow)
              img.set(x + 1, y + 2, stem.half)
              img.set(x, y + 2, stem.base)
            }
            for (const [x, y] of spots) flower(img, x, y, p, tonesOf(look, 'flower-yellow').light, rich, stem)
            break
          }
          const stem = tonesOf(look, 'leaf')
          const k = rich ? 3 + Math.floor(r() * 3) : 2 + Math.floor(r() * 2)
          const kind = colors[Math.floor(r() * colors.length)]!
          for (let i = 0; i < k; i++) {
            const p = tonesOf(look, r() < 0.7 ? kind : colors[Math.floor(r() * colors.length)]!)
            const x = 2 + Math.floor(r() * (t - 4))
            const y = 2 + Math.floor(r() * (t - 5))
            flower(img, x, y, p, tonesOf(look, 'flower-yellow').light, rich, stem)
          }
          break
        }
        case 'tufts':
        case 'side-tufts': {
          const side = art === 'side-tufts'
          const k = rich ? 3 : 2
          for (let i = 0; i < k; i++) {
            const x = 2 + Math.floor(r() * (t - 4))
            const y = side ? t - 1 : 3 + Math.floor(r() * (t - 4))
            const h = Math.round((2 + r() * 3) * u)
            for (let b = -1; b <= 1; b++) for (let j = 0; j < h - Math.abs(b); j++) {
              const lean = j > h / 2 ? sway * (b || 1) : 0
              img.set(x + b * 1 + lean + (j > h * 0.7 ? b : 0), y - j, j === h - 1 - Math.abs(b) ? c.light : j === 0 ? c.shadow : c.base)
            }
          }
          break
        }
        case 'pebbles':
        case 'rubble':
        case 'side-rocks': {
          const big = art === 'rubble'
          const k = big ? 2 + Math.floor(r() * 2) : 3 + Math.floor(r() * 3)
          for (let i = 0; i < k; i++) {
            const rr = (big ? 1.6 + r() * 1.6 : 0.9 + r() * 1.1) * u
            const x = 3 * u + r() * (t - 6 * u)
            const y = art === 'side-rocks' ? t - rr : 3 * u + r() * (t - 6 * u)
            const form = shadedForm(look, Math.ceil(rr * 2 + 2), Math.ceil(rr * 2 + 2), [[rr + 1, rr + 1, rr]], c, { seed: seed + i, outline: rich || big })
            if (art !== 'side-rocks') groundShadow(img, x + 0.5, y + rr * 0.8, rr, rr * 0.5, 60)
            img.draw(form, Math.round(x - rr - 1), Math.round(y - rr - 1))
          }
          break
        }
        case 'mushrooms':
        case 'side-mushrooms': {
          const k = 1 + Math.floor(r() * 3)
          const stem = tonesOf(look, 'bone')
          for (let i = 0; i < k; i++) {
            const x = Math.round(3 * u + r() * (t - 6 * u))
            const y = art === 'side-mushrooms' ? t - 1 : Math.round(5 * u + r() * (t - 8 * u))
            const cap = Math.max(1, Math.round((1.4 + r()) * u))
            const sh = Math.max(1, Math.round(2 * u))
            img.rect(x, y - sh, Math.max(1, Math.round(u)), sh, stem.base)
            for (let dy = -cap; dy <= 0; dy++) for (let dx = -cap; dx <= cap; dx++) {
              if (dx * dx + (dy * 1.6) ** 2 > cap * cap + 1) continue
              img.set(x + dx, y - sh + dy, dy === -cap ? c.light : dx > cap / 2 ? c.half : c.base)
            }
            if (rich) img.set(x - 1, y - sh - cap + 1, stem.light)
          }
          break
        }
        case 'leaves': {
          const colors = ['leaf-autumn', 'leaf-dead', 'flower-red']
          for (let i = 0; i < (rich ? 7 : 4); i++) {
            const lt = tonesOf(look, colors[Math.floor(r() * colors.length)]!)
            const x = 1 + Math.floor(r() * (t - 3))
            const y = 1 + Math.floor(r() * (t - 3))
            img.set(x, y, lt.base)
            img.set(x + 1, y, lt.light)
            if (rich) img.set(x, y + 1, lt.half)
          }
          break
        }
        case 'reeds': {
          const k = rich ? 5 : 3
          const head = tonesOf(look, 'bark')
          for (let i = 0; i < k; i++) {
            const x = 2 + Math.floor(r() * (t - 4))
            const h = Math.round((7 + r() * 6) * u)
            const y = t - 2
            for (let j = 0; j < h; j++) img.set(x + (j > h * 0.6 ? sway : 0), y - j, j > h - 4 * u ? head.base : j === 0 ? c.shadow : c.base)
          }
          break
        }
        case 'lilies': {
          const k = 1 + Math.floor(r() * 2)
          for (let i = 0; i < k; i++) {
            const rr = (2 + r() * 1.5) * u
            const x = rr + 1 + r() * (t - 2 * rr - 2)
            const y = rr + 1 + r() * (t - 2 * rr - 2)
            const form = shadedForm(look, Math.ceil(rr * 2 + 2), Math.ceil(rr * 1.4 + 2), [[rr + 1, rr * 0.7 + 1, rr]], c, { seed: seed + i })
            // A notch.
            for (let k2 = 0; k2 < rr; k2++) form.set(Math.round(rr + 1 + k2 * 0.5), Math.round(rr * 0.7 + 1 - k2 * 0.4), [0, 0, 0, 0])
            img.draw(form, Math.round(x - rr - 1), Math.round(y - rr * 0.7 - 1))
            if (r() < 0.4) img.set(Math.round(x), Math.round(y - 1), tonesOf(look, 'flower-pink').light)
          }
          break
        }
        case 'crops': {
          const kinds = ['wheat', 'cabbage', 'carrot', 'pumpkin']
          const kind = kinds[v % kinds.length]!
          const ct = tonesOf(look, kind)
          const leaf = tonesOf(look, 'leaf')
          for (let row = 0; row < 2; row++) for (let col = 0; col < 2; col++) {
            const x = Math.round((col + 0.5) * t / 2)
            const y = Math.round((row + 0.75) * t / 2)
            if (kind === 'wheat') {
              const h = Math.round(6 * u)
              for (let j = 0; j < h; j++) for (const dx of [-1, 1]) img.set(x + dx + (j > h / 2 ? sway : 0), y - j, j > h - 3 * u ? ct.light : ct.base)
            } else if (kind === 'pumpkin') {
              const form = shadedForm(look, Math.round(6 * u), Math.round(5 * u), [[3 * u, 2.6 * u, 2.4 * u]], ct, { seed })
              img.draw(form, Math.round(x - 3 * u), Math.round(y - 4 * u))
              img.set(x, Math.round(y - 4 * u), leaf.base)
            } else {
              const form = shadedForm(look, Math.round(6 * u), Math.round(5 * u), [[3 * u, 2.6 * u, 2.4 * u], [2 * u, 2 * u, 1.6 * u], [4 * u, 2 * u, 1.6 * u]], leaf, { seed })
              img.draw(form, Math.round(x - 3 * u), Math.round(y - 4 * u))
              if (kind === 'carrot') img.set(x, y, ct.base)
            }
          }
          break
        }
        case 'bones': {
          const b = c
          const x = Math.round(3 * u + r() * 6 * u)
          const y = Math.round(5 * u + r() * 6 * u)
          const len = Math.round(6 * u)
          for (let k = 0; k < len; k++) img.set(x + k, y + (k >> 2), b.base)
          img.set(x - 1, y - 1, b.light)
          img.set(x - 1, y + 1, b.light)
          img.set(x + len, y + (len >> 2) - 1, b.light)
          img.set(x + len, y + (len >> 2) + 1, b.light)
          if (r() < 0.6) {
            // A skull.
            const sx = Math.round(4 * u + r() * 6 * u)
            const sy = Math.round(3 * u)
            const form = shadedForm(look, Math.round(5 * u) + 2, Math.round(5 * u) + 2, [[2.5 * u + 1, 2.4 * u + 1, 2.3 * u]], b, { seed })
            img.draw(form, sx, sy)
            img.set(sx + Math.round(1.8 * u), sy + Math.round(2.6 * u), line)
            img.set(sx + Math.round(3.4 * u), sy + Math.round(2.6 * u), line)
          }
          break
        }
        case 'bush': {
          const balls: [number, number, number][] = []
          for (let k = 0; k < 6; k++) balls.push([t * (0.28 + 0.44 * hash2(k, v, seed)), t * (0.32 + 0.3 * hash2(k, v + 9, seed)), t * (0.22 + 0.08 * hash2(k, 3, seed))])
          balls.push([t / 2, t * 0.55, t * 0.36])
          groundShadow(img, t / 2, t * 0.86, t * 0.42, t * 0.14, 80)
          img.draw(shadedForm(look, t, t, balls, c, { seed: seed + v, texture: 0.25 }), 0, -Math.round(u))
          if (v % 2 === 1) for (let k = 0; k < 3; k++) img.set(Math.round(t * (0.3 + 0.4 * hash2(k, 5, seed + v))), Math.round(t * (0.3 + 0.3 * hash2(k, 6, seed + v))), tonesOf(look, 'apple').base)
          break
        }
        case 'rock': {
          const balls: [number, number, number][] = [[t * 0.5, t * 0.55, t * 0.36], [t * (0.35 + 0.1 * rand()), t * 0.5, t * 0.26], [t * (0.62 + 0.1 * rand()), t * 0.6, t * 0.24]]
          groundShadow(img, t / 2, t * 0.84, t * 0.44, t * 0.14, 90)
          const form = shadedForm(look, t, t, balls, c, { seed: seed + v, texture: 0.1 })
          img.draw(form, 0, -Math.round(u))
          break
        }
        case 'torch':
        case 'side-torch': {
          const wood = tonesOf(look, 'wood')
          const fire = tonesOf(look, 'fire')
          const x = t >> 1
          const y = Math.round(t * 0.55)
          img.rect(x - Math.round(u), y, Math.max(2, Math.round(2 * u)), Math.round(5 * u), wood.base)
          img.rect(x - Math.round(u), y, 1, Math.round(5 * u), wood.light)
          img.rect(x - Math.round(2 * u), y + Math.round(4 * u), Math.max(3, Math.round(4 * u)), Math.max(1, Math.round(u)), tonesOf(look, 'iron').base)
          // Flame: flickers over the frames.
          const fh = Math.round((4 + (f % 2) + (f === 2 ? 1 : 0)) * u)
          for (let j = 0; j < fh; j++) {
            const wdt = Math.max(0, Math.round((1 - j / fh) * 2 * u))
            const off = j > fh / 2 ? ((f + j) % 3) - 1 : 0
            for (let dx = -wdt; dx <= wdt; dx++) img.set(x + dx + off, y - 1 - j, Math.abs(dx) === wdt ? fire.shadow : j < fh / 3 ? fire.light : fire.base)
          }
          break
        }
        case 'vines': {
          const k = rich ? 3 : 2
          for (let i = 0; i < k; i++) {
            const x = 2 + Math.floor(r() * (t - 4))
            const h = Math.round((6 + r() * 9) * u)
            for (let j = 0; j < h; j++) {
              const dx = Math.round(Math.sin(j * 0.5 + i) * 0.8) + (j > h / 2 ? sway : 0)
              img.set(x + dx, j, c.base)
              if (j % Math.round(3 * u) === 1) {
                img.set(x + dx + 1, j, c.light)
                img.set(x + dx - 1, j + 1, c.half)
              }
            }
          }
          break
        }
        case 'side-flowers': {
          const stem = tonesOf(look, 'leaf')
          const colors = ['flower-yellow', 'flower-red', 'flower-white', 'flower-blue']
          for (let i = 0; i < (rich ? 3 : 2); i++) {
            const x = 2 + Math.floor(r() * (t - 4))
            const h = Math.round((3 + r() * 4) * u)
            for (let j = 0; j < h; j++) img.set(x, t - 1 - j, stem.base)
            const p = tonesOf(look, colors[Math.floor(r() * colors.length)]!)
            flower(img, x, t - 1 - h, p, tonesOf(look, 'flower-yellow').light, rich, stem)
          }
          break
        }
        case 'chain': {
          const ir = c
          for (let y = 0; y < t; y += Math.round(3 * u)) {
            img.rect((t >> 1) - 1, y, 2, Math.round(2 * u), ir.base)
            img.set((t >> 1) - 1, y, ir.light)
          }
          break
        }
        case 'spikes': {
          const k = 4
          const w = t / k
          for (let i = 0; i < k; i++) {
            const cx = (i + 0.5) * w
            const h = Math.round(t * 0.55)
            for (let j = 0; j < h; j++) {
              const half = (1 - j / h) * (w / 2)
              for (let dx = -Math.ceil(half); dx <= Math.ceil(half); dx++) {
                if (Math.abs(dx) > half) continue
                img.set(Math.round(cx + dx), t - 1 - j, Math.abs(dx) >= half - 0.8 ? line : dx < 0 ? c.light : c.half)
              }
            }
          }
          break
        }
        default: {
          img.rect(t >> 2, t >> 2, t >> 1, t >> 1, c.base)
        }
      }
      list.push(img)
    }
    variants.push(list)
  }
  return variants
}

/** Objects several cells big: [w, h] cells, drawn with the anchor cell at the bottom center. */
export function objectFrames(art: string, look: TileLook, material: string, material2: string | undefined, footprint: [number, number], seed: number, painted = false): Frames[] {
  const t = look.tile
  const u = t / 16
  const W = footprint[0] * t
  const H = footprint[1] * t
  const leaf = tonesOf(look, material)
  const bark = tonesOf(look, material2 ?? 'bark')
  const out: Frames[] = []
  for (let v = 0; v < 3; v++) {
    const img = new Img(W, H)
    const cx = W / 2
    const r = rng(seed * 53 + v)
    const trunk = (x: number, top: number, bottom: number, width: number) => {
      const line = lineOf(look, bark)
      for (let y = top; y < bottom; y++) {
        const flare = y > bottom - 3 * u ? Math.round((y - (bottom - 3 * u)) * 0.6) : 0
        for (let dx = -width / 2 - flare; dx < width / 2 + flare; dx++) {
          const xx = Math.round(x + dx)
          const edge = dx < -width / 2 - flare + 1 || dx >= width / 2 + flare - 1
          img.set(xx, y, edge ? line : dx < -width / 6 ? bark.light : dx > width / 5 ? bark.shadow : bark.base)
        }
      }
    }
    switch (art) {
      case 'oak':
      case 'birch':
      case 'side-tree': {
        // Side view: the picture's bottom row is the ground's surface, so the trunk reaches it (roots
        // flaring out on it) and there is no top-down ground shadow (it would hang in the air).
        const side = art === 'side-tree'
        if (!side) groundShadow(img, cx + 2 * u, H - 3 * u, W * 0.36, 3 * u, 90)
        const trunkTop = H - t * (side ? 1.8 : 1.6)
        trunk(cx, Math.round(trunkTop), side ? H : H - Math.round(2 * u), Math.round((art === 'birch' ? 4 : 5) * u))
        if (art === 'birch') for (let y = Math.round(trunkTop); y < H - 2 * u; y += Math.round(3 * u)) img.set(Math.round(cx + (hash2(y, 1, seed) - 0.5) * 3 * u), y, bark.line)
        const balls: [number, number, number][] = []
        const crownCy = H - t * (art === 'side-tree' ? 2.6 : 2.5)
        const R = W * (art === 'birch' ? 0.36 : 0.42)
        for (let k = 0; k < 9; k++) {
          const a = (k / 9) * Math.PI * 2 + r()
          const d = R * (0.35 + 0.35 * r())
          balls.push([cx + Math.cos(a) * d, crownCy + Math.sin(a) * d * 0.8, R * (0.45 + 0.15 * r())])
        }
        balls.push([cx, crownCy, R * 0.75])
        img.draw(shadedForm(look, W, H, balls, leaf, { seed: seed + v, texture: painted ? 0.34 : 0.3, clumps: painted }), 0, 0)
        if (art === 'oak' && v === 2) for (let k = 0; k < 4; k++) img.set(Math.round(cx + (r() - 0.5) * R), Math.round(crownCy + (r() - 0.3) * R * 0.6), tonesOf(look, 'apple').base)
        break
      }
      case 'pine': {
        if (painted) {
          paintedPine(img, look, leaf, bark, W, H, u, cx, seed + v * 17, r)
          break
        }
        groundShadow(img, cx + 2 * u, H - 3 * u, W * 0.3, 3 * u, 90)
        trunk(cx, H - Math.round(t * 1.1), H - Math.round(2 * u), Math.round(4 * u))
        const line = lineOf(look, leaf)
        const tiers = 4
        const top = Math.round(2 * u)
        const bottom = H - Math.round(t * 0.85)
        for (let k = 0; k < tiers; k++) {
          const ty0 = top + ((bottom - top) * k) / tiers * 0.85
          const ty1 = top + ((bottom - top) * (k + 1.2)) / tiers
          const halfW = (W * 0.18) + (W * 0.32 * (k + 1)) / tiers
          for (let y = Math.round(ty0); y < ty1; y++) {
            const p = (y - ty0) / (ty1 - ty0)
            const hw = halfW * Math.min(1, p * 1.15)
            for (let dx = -Math.ceil(hw); dx <= Math.ceil(hw); dx++) {
              if (Math.abs(dx) > hw) continue
              const xx = Math.round(cx + dx)
              const edge = Math.abs(dx) > hw - 1 || y >= ty1 - 1
              const lit = dx < -hw * 0.3 && p < 0.8
              img.set(xx, y, edge ? line : lit ? leaf.light : dx > hw * 0.35 || p > 0.75 ? leaf.shadow : leaf.base)
            }
          }
        }
        break
      }
      case 'palm': {
        groundShadow(img, cx + 3 * u, H - 3 * u, W * 0.3, 3 * u, 90)
        // A leaning segmented trunk.
        const top = H - t * 2.8
        for (let y = Math.round(top); y < H - 2 * u; y++) {
          const p = (y - top) / (H - 2 * u - top)
          const x = cx + (1 - p) * 4 * u
          trunk(x, y, y + 1, Math.round(4 * u))
          if (Math.round(y) % Math.round(3 * u) === 0) img.rect(Math.round(x - 2 * u), y, Math.round(4 * u), 1, bark.shadow)
        }
        const balls: [number, number, number][] = []
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2
          for (let s = 1; s <= 5; s++) balls.push([cx + 4 * u + Math.cos(a) * s * 3.2 * u, top + Math.sin(a) * s * 1.6 * u + s * s * 0.25 * u, 2.2 * u])
        }
        img.draw(shadedForm(look, W, H, balls, leaf, { seed: seed + v, clumps: painted }), 0, 0)
        break
      }
      case 'boulder': {
        groundShadow(img, W / 2 + 2 * u, H - 4 * u, W * 0.45, 4 * u, 100)
        const balls: [number, number, number][] = [[W * 0.5, H * 0.55, W * 0.38], [W * 0.32, H * 0.62, W * 0.26], [W * 0.68, H * 0.66, W * 0.25], [W * 0.5, H * 0.4, W * 0.24]]
        img.draw(shadedForm(look, W, H, balls, leaf, { seed: seed + v, texture: 0.12, clumps: painted }), 0, -Math.round(2 * u))
        break
      }
      case 'side-bush': {
        const balls: [number, number, number][] = []
        for (let k = 0; k < 6; k++) balls.push([W * (0.15 + 0.7 * (k / 5)), H * (0.55 + 0.15 * r()), H * (0.35 + 0.15 * r())])
        img.draw(shadedForm(look, W, H, balls, leaf, { seed: seed + v, texture: 0.25 }), 0, Math.round(2 * u))
        break
      }
      default:
        img.rect(0, 0, W, H, leaf.base)
    }
    out.push([img])
  }
  return out
}

export { withAlpha, SHADOW }


/**
 * A pine drawn as painted pixel art (game palettes): tiers of drooping boughs with ragged needle
 * edges, each lit on its upper left and shaded underneath by the tier above, a dark core where
 * the trunk is, a few bright needle tips; a soft shadow on the ground.
 */
function paintedPine(img: Img, look: TileLook, leaf: Tones, bark: Tones, W: number, H: number, u: number, cx: number, seed: number, r: () => number): void {
  const t = look.tile
  groundShadow(img, cx + 2 * u, H - 3 * u, W * 0.32, 3 * u, 96)
  const line = lineOf(look, leaf)
  // Trunk, only its foot shows under the lowest boughs.
  const tw = Math.round(4 * u)
  for (let y = H - Math.round(t * 1.0); y < H - Math.round(2 * u); y++) {
    for (let dx = -tw / 2; dx < tw / 2; dx++) img.set(Math.round(cx + dx), y, dx < -tw / 4 ? bark.light : dx >= tw / 4 ? bark.shadow : bark.base)
  }
  const tiers = 5
  const top = Math.round(1.5 * u)
  const bottom = H - Math.round(t * 0.7)
  const mask = new Uint8Array(W * H)
  const tone = new Int8Array(W * H).fill(-1)
  for (let k = 0; k < tiers; k++) {
    const f = k / (tiers - 1)
    const y0 = top + (bottom - top) * f * 0.78
    const y1 = top + (bottom - top) * Math.min(1, (k + 1.35) / tiers)
    const half = W * (0.1 + 0.36 * Math.pow((k + 1) / tiers, 0.85))
    for (let y = Math.floor(y0); y < y1; y++) {
      const p = (y - y0) / (y1 - y0)
      // Boughs droop: wide at their bottom edge, with a ragged needle fringe.
      const w = half * Math.pow(p, 0.7)
      for (let x = Math.floor(cx - w - 2); x <= cx + w + 2; x++) {
        const dx = x + 0.5 - cx
        const rag = (hash2(x, k, seed) - 0.5) * 2.2 * u + Math.sin((x + k * 7) * 0.9) * 0.8 * u
        if (Math.abs(dx) > w + (p > 0.75 ? rag : rag * 0.4)) continue
        // Lower edge of the tier: needle tips hang down in a saw line.
        if (p > 0.86 && hash2(x >> 1, k, seed + 3) < (p - 0.86) * 5) continue
        const i = y * W + x
        if (x < 0 || x >= W || y < 0 || y >= H) continue
        mask[i] = 1
        // Light from the upper left: lit top-left of each tier, shade on the right and underneath.
        const side = dx / Math.max(1, w)
        const lit = p < 0.55 && side < -0.15 ? 3 : side < 0.25 && p < 0.7 ? 2 : side > 0.55 || p > 0.86 ? 0 : 1
        tone[i] = lit
      }
    }
  }
  // The shadow of each tier on the one below (a band just under the tier's bottom edge).
  const toneOf = [leaf.shadow, leaf.half, leaf.base, leaf.light]
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x
    if (!mask[i]) continue
    let v = tone[i]!
    // Clusters, not noise: break flat bands with a few needle strokes of the next tone.
    if (hash2(x >> 1, y, seed + 9) < 0.12) v = Math.max(0, Math.min(3, v + (hash2(x, y, seed + 11) < 0.5 ? -1 : 1)))
    img.set(x, y, toneOf[v]!)
  }
  // Outline: selective (the darkest tone where it meets the outside).
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!mask[y * W + x]) continue
    const out = (xx: number, yy: number) => xx < 0 || yy < 0 || xx >= W || yy >= H || !mask[yy * W + xx]
    if (out(x - 1, y) || out(x + 1, y) || out(x, y - 1) || out(x, y + 1)) img.set(x, y, out(x, y - 1) && x < cx ? leaf.half : line)
  }
  // Bright needle tips on the lit side.
  for (let k = 0; k < 14; k++) {
    const x = Math.round(cx - W * 0.3 * r())
    const y = Math.round(top + (bottom - top) * r())
    if (mask[y * W + x] && tone[y * W + x]! >= 2) img.set(x, y, leaf.light)
  }
}
