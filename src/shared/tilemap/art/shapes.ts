/**
 * Tile pictures beyond plain ground: the 47 edge shapes of a terrain over
 * whatever lies below it, wall tops and faces, fences, side-view ground,
 * slopes, and round shaded forms (bushes, canopies, rocks) lit from the
 * upper left like the 2D kit's props.
 */
import { blobMask } from '../../pixel/tiles'
import type { Rgba, TileLook } from '../look'
import { hash2, Img, mix, rng, withAlpha } from './canvas'
import type { Tones } from './ground'

/** Neighbour bits of blob masks. */
export const N = 1, NE = 2, E = 4, SE = 8, S = 16, SW = 32, W = 64, NW = 128

/** Clears diagonal bits whose two sides are not both set (47 distinct masks remain). */
export function reduceMask(m: number): number {
  let v = m
  if (!(m & N && m & E)) v &= ~NE
  if (!(m & S && m & E)) v &= ~SE
  if (!(m & S && m & W)) v &= ~SW
  if (!(m & N && m & W)) v &= ~NW
  return v
}

export const BLOB_MASKS: readonly number[] = (() => {
  const out = new Set<number>()
  for (let m = 0; m < 256; m++) out.add(reduceMask(m))
  return [...out].sort((a, b) => a - b)
})()

export type EdgeStyle = 'grass' | 'soft' | 'hard' | 'snow' | 'rim' | 'dither'

const SHADOW: Rgba = [24, 14, 30, 0]

/** Smooth value noise in pixels (cell size c). */
function smoothNoise(x: number, y: number, c: number, seed: number): number {
  const fx = x / c
  const fy = y / c
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const s = (v: number) => v * v * (3 - 2 * v)
  const a = hash2(x0, y0, seed) + (hash2(x0 + 1, y0, seed) - hash2(x0, y0, seed)) * s(tx)
  const b = hash2(x0, y0 + 1, seed) + (hash2(x0 + 1, y0 + 1, seed) - hash2(x0, y0 + 1, seed)) * s(tx)
  return a + (b - a) * s(ty)
}

/**
 * The shape of a terrain inside a cell from its 8 neighbours: like the blob
 * set's, but corners are cut close to diagonals (a staircase of cells reads
 * as a slanted, wavy edge, not steps) and the edge wanders by up to
 * amp of a half cell. The edge always crosses the cell's sides at their middle,
 * and wandering fades to nothing on the sides, so every variant meets every
 * neighbour's.
 */
export function organicMask(t: number, mask: number, amp: number, seed: number): Uint8Array {
  const m = new Uint8Array(t * t)
  const half = (t - 1) / 2
  const pOuter = 2
  const pInner = 2
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
    const east = x > half
    const south = y > half
    const a = Math.abs(x - half) / half
    const b = Math.abs(y - half) / half
    const horiz = mask & (east ? E : W)
    const vert = mask & (south ? S : N)
    const diag = mask & (east ? (south ? SE : NE) : south ? SW : NW)
    // Wandering is free in the middle of the cell and settles only near its sides (where neighbours must meet).
    const ramp = (v: number) => Math.min(1, v / 0.14)
    const horizEdge = (_x: number, _y: number) => !!horiz && !vert
    const vertEdge = (_x: number, _y: number) => !!vert && !horiz
    const fx = ramp(Math.min(x, t - 1 - x) / (t - 1))
    const fy = ramp(Math.min(y, t - 1 - y) / (t - 1))
    const fade = fx * fy * (3 - 2 * fx * fy) * 0.5 + fx * fy * 0.5
    // Along a straight edge: a wave along it, its own per side and variant; at corners, noise.
    const along = (u: number, side: number) => {
      // A bulge in or out and a gentle S-curve, both by chance: neighbouring cells differ, so a row does not repeat.
      const big = hash2(side, 1, seed) * 2 - 1
      const s2 = (hash2(side, 2, seed) * 2 - 1) * 0.45
      const f = (u + 0.5) / t
      return big * 0.6 * Math.sin(Math.PI * f) + s2 * Math.sin(Math.PI * 2 * f)
    }
    const noise2d = (smoothNoise(x, y, Math.max(2, t / 4), seed) - 0.5) * 1.6 + (smoothNoise(x, y, Math.max(1, t / 10), seed + 7) - 0.5) * 0.6
    const wave = horizEdge(x, y) ? along(x, south ? 2 : 0) : vertEdge(x, y) ? along(y, east ? 1 : 3) : noise2d
    const wob = amp * fade * wave
    let inside: boolean
    if (horiz && vert) inside = diag ? true : Math.pow(Math.pow(Math.max(0, 1 - a), pInner) + Math.pow(Math.max(0, 1 - b), pInner), 1 / pInner) > 0.5 - wob
    else if (horiz) inside = b < 0.5 + wob
    else if (vert) inside = a < 0.5 + wob
    else inside = Math.pow(Math.pow(a, pOuter) + Math.pow(b, pOuter), 1 / pOuter) < 0.5 + wob
    m[y * t + x] = inside ? 1 : 0
  }
  return m
}

const BAYER = [0, 2, 3, 1]

/** Wet edge on the water side of a painted bank. Small broken crests follow
 * the same contour as the land. The water's own moving glints show through. */
export function shoreFoam(look: TileLook, land: Uint8Array, water: Tones, seed: number): Img {
  const t = look.tile
  const out = new Img(t, t)
  const wash = withAlpha(water.light, 130)
  const crest = withAlpha(mix(water.light, look.ramp('snow')[look.base]!, 0.8), 235)
  const reach = t >= 32 ? 4 : 3
  // Stamp a narrow band outwards from the contour. A diagonal pixel is farther
  // than a cardinal one, so diagonal banks have the same weight as straight ones.
  const distance = new Uint8Array(t * t).fill(255)
  for (let i = 0; i < land.length; i++) {
    if (!land[i]) continue
    const x = i % t
    const y = Math.floor(i / t)
    if ((x === 0 || land[i - 1]) && (x === t - 1 || land[i + 1]) &&
      (y === 0 || land[i - t]) && (y === t - 1 || land[i + t])) continue
    for (let dy = Math.max(-y, -reach); dy <= Math.min(t - 1 - y, reach); dy++) {
      for (let dx = Math.max(-x, -reach); dx <= Math.min(t - 1 - x, reach); dx++) {
        const j = i + dy * t + dx
        distance[j] = Math.min(distance[j]!, dx * dx + dy * dy)
      }
    }
  }
  for (let i = 0; i < distance.length; i++) {
    if (land[i] || distance[i]! > reach * reach) continue
    const x = i % t
    const y = Math.floor(i / t)
    const d = Math.round(Math.sqrt(distance[i]!))
    const swell = smoothNoise(x, y, t / 5, seed)
    const edge = swell > 0.66 ? 2 : 1
    if (d === edge && swell > 0.32) out.set(x, y, crest)
    else if (d <= edge + 1 || swell > 0.75) out.set(x, y, wash)
  }
  return out
}

/**
 * A terrain's tile for neighbour mask and variant: its
 * texture inside the shape, transparent outside, with an edge by style and
 * a soft shadow onto whatever lies below (it lies over lower terrains).
 * Soft styles fade out over a dithered band, so the terrain below shows
 * through gradually, as hand-drawn ground does. `shape` replaces the
 * organic shape (side-view back walls: see `backWallMask`).
 */
export function edgeTile(look: TileLook, texture: Img, tones: Tones, mask: number, style: EdgeStyle, seed: number, variant = 0, shape?: Uint8Array): Img {
  const t = look.tile
  const rich = t >= 32
  const amp = style === 'hard' ? 0 : style === 'grass' ? 0.95 : style === 'dither' ? 0.9 : 0.75
  const m = shape ?? organicMask(t, mask, amp, seed + variant * 7919)
  const inside = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= t || y >= t) {
      // Beyond the tile: inside when the neighbour that way is this terrain.
      const bx = x < 0 ? W : x >= t ? E : 0
      const by = y < 0 ? N : y >= t ? S : 0
      if (bx && by) {
        const d = bx === W ? (by === N ? NW : SW) : by === N ? NE : SE
        return !!(mask & bx && mask & by && mask & d)
      }
      return !!(mask & (bx || by))
    }
    return !!m[y * t + x]
  }
  /** Pixels to the nearest outside pixel (1 = on the edge), up to 4. */
  const depth = (x: number, y: number) => {
    for (let r = 1; r <= 4; r++) {
      for (let k = -r; k <= r; k++) {
        if (!inside(x + k, y - r) || !inside(x + k, y + r) || !inside(x - r, y + k) || !inside(x + r, y + k)) return r
      }
    }
    return 5
  }
  const out = new Img(t, t)
  const band = style === 'dither' ? (rich ? 3 : 2) : style === 'soft' ? (rich ? 2 : 1) : 0
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
    if (!m[y * t + x]) continue
    if (band) {
      const d = depth(x, y)
      if (d <= band) {
        // Ordered dither: fewer of this terrain's pixels the nearer the edge.
        const keep = d / (band + 1)
        const th = (BAYER[(y & 1) * 2 + (x & 1)]! + 0.5) / 4
        if (th > keep) continue
      }
    }
    out.set(x, y, texture.get(x, y))
  }
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
    if (!m[y * t + x]) {
      // Shadow of the edge onto the terrain below (just under its south edges), dithered off.
      if (style === 'grass' || style === 'snow' || style === 'hard' || style === 'rim') {
        if (inside(x, y - 1)) out.set(x, y, withAlpha(SHADOW, 84))
        else if (inside(x, y - 2) && ((x + y) & 1) === 0) out.set(x, y, withAlpha(SHADOW, 60))
      }
      continue
    }
    if (out.alpha(x, y) === 0) continue
    const up = !inside(x, y - 1)
    const down = !inside(x, y + 1)
    const left = !inside(x - 1, y)
    const right = !inside(x + 1, y)
    const edge = up || down || left || right
    switch (style) {
      case 'grass':
        if (edge) out.set(x, y, down ? tones.shadow : up ? tones.light : tones.half)
        else if (!inside(x, y + 2) && ((x + y) & 1) === 0) out.set(x, y, tones.half)
        else if (rich && !inside(x, y + 3) && ((x + y) & 3) === 0) out.set(x, y, tones.half)
        break
      case 'snow':
        if (edge) out.set(x, y, down ? tones.half : up ? tones.light : tones.base)
        break
      case 'hard':
        if (edge) out.set(x, y, look.outline === 'dark' ? look.outlineColor : tones.line)
        else if (rich && !inside(x, y - 2)) out.set(x, y, tones.light)
        break
      case 'rim':
        if (edge) out.set(x, y, down || right ? tones.shadow : tones.light)
        break
      default:
        // Soft ground: a slightly darker lip where it meets what is below.
        if (edge && (down || right) && ((x + y) & 1) === 0) out.set(x, y, tones.half)
    }
  }
  if (style === 'grass') {
    // Blades poking out over the top edge, in little clumps.
    const rand = rng(seed * 31 + mask + variant * 101)
    let clump = 0
    for (let x = 1; x < t - 1; x++) {
      if (clump <= 0 && rand() < (rich ? 0.22 : 0.18)) clump = 1 + Math.floor(rand() * (rich ? 4 : 3))
      for (let y = 1; y < t; y++) {
        if (!m[y * t + x] || inside(x, y - 1)) continue
        if (clump > 0) {
          out.set(x, y - 1, tones.base)
          if (rand() < 0.5 && y > 1) out.set(x, y - 2, tones.light)
          clump--
        }
        break
      }
    }
    if (shape) {
      // On a painted bank, small fans stand just inside the lip. Leave
      // space between clumps and keep their roots off the water.
      const height = rich ? 4 : 3
      for (let y = height; y < t; y++) for (let x = 2; x < t - 2; x++) {
        if (!m[y * t + x] || (inside(x, y + 1) && inside(x + 1, y) && inside(x - 1, y))) continue
        if (!inside(x, y - height) || rand() > (rich ? 0.13 : 0.1)) continue
        const lean = rand() < 0.5 ? 1 : -1
        for (let dx = -1; dx <= 1; dx++) {
          if (!inside(x + dx, y - 1)) continue
          const h = height - Math.abs(dx)
          out.set(x + dx, y - 1, tones.half)
          for (let k = 2; k < h; k++) out.set(x + dx, y - k, tones.base)
          out.set(x + dx + (dx || lean), y - h, tones.light)
        }
        x += 3
      }
    }
  }
  return out
}

/**
 * Lit round forms: a height field from overlapping balls, shaded by light
 * from the upper left into the ramp's tones, outlined, with a little
 * texture noise. `balls`: [cx, cy, r] in pixels.
 */
export function shadedForm(look: TileLook, w: number, h: number, balls: readonly [number, number, number][], tones: Tones, options: { texture?: number; seed?: number; outline?: boolean; flatTop?: boolean; clumps?: boolean } = {}): Img {
  const out = new Img(w, h)
  const hgt = new Float32Array(w * h).fill(-1)
  for (const [cx, cy, r] of balls) {
    for (let y = Math.max(0, Math.floor(cy - r - 1)); y < Math.min(h, Math.ceil(cy + r + 1)); y++) {
      for (let x = Math.max(0, Math.floor(cx - r - 1)); x < Math.min(w, Math.ceil(cx + r + 1)); x++) {
        const dx = (x + 0.5 - cx) / r
        const dy = (y + 0.5 - cy) / r
        const d = dx * dx + dy * dy
        if (d > 1) continue
        const z = Math.sqrt(1 - d) * r + (cy - r) * -0.02
        const i = y * w + x
        if (z > hgt[i]!) hgt[i] = z
      }
    }
  }
  const seed = options.seed ?? 1
  const tex = options.texture ?? 0.15
  const L = [-0.55, -0.62, 0.56]
  const band = (v: number): Rgba => (v > 0.78 ? tones.light : v > 0.52 ? tones.base : v > 0.3 ? tones.half : v > 0.12 ? tones.shadow : tones.deep)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    if (hgt[i]! < 0) continue
    const at = (xx: number, yy: number) => (xx < 0 || yy < 0 || xx >= w || yy >= h || hgt[yy * w + xx]! < 0 ? 0 : hgt[yy * w + xx]!)
    const gx = at(x + 1, y) - at(x - 1, y)
    const gy = at(x, y + 1) - at(x, y - 1)
    let nx = -gx * 0.5
    let ny = -gy * 0.5
    let nz = 1
    const l = Math.hypot(nx, ny, nz)
    nx /= l
    ny /= l
    nz /= l
    let v = nx * L[0]! + ny * L[1]! + nz * L[2]!
    // Painted (game palettes): the texture comes in leaf-sized clumps (3 x 2, staggered), so light
    // breaks into clusters of leaves instead of grain.
    const grain = options.clumps ? hash2(Math.floor((x + (Math.floor(y / 2) % 2) * 1.5) / 3), Math.floor(y / 2), seed) - 0.5 : hash2(x >> 1, y >> 1, seed) - 0.5
    v = v * 0.75 + 0.25 + grain * tex
    out.set(x, y, band(v))
  }
  if (options.outline !== false) {
    const line = look.outline === 'dark' ? look.outlineColor : tones.line
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (hgt[y * w + x]! < 0) continue
      const edge = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const xx = x + dx!
        const yy = y + dy!
        return xx < 0 || yy < 0 || xx >= w || yy >= h || hgt[yy * w + xx]! < 0
      })
      if (edge) out.set(x, y, line)
    }
  }
  return out
}

/** A soft oval shadow on the ground (alpha only). */
export function groundShadow(img: Img, cx: number, cy: number, rx: number, ry: number, alpha = 80): void {
  for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
    const d = ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2
    if (d <= 1 && img.alpha(x, y) === 0) img.set(x, y, withAlpha(SHADOW, alpha))
  }
}

// --- walls -------------------------------------------------------------------------------

/** A wall's top (seen from above) for neighbour mask `mask`: dark top, lit rim, outline where it ends. */
export function wallTop(look: TileLook, texture: Img, tones: Tones, mask: number, seed: number, cliff = false): Img {
  const t = look.tile
  const m = blobMask(t, mask, cliff ? t / 6 : 0, seed)
  const out = new Img(t, t)
  const inside = (x: number, y: number) => {
    if (x < 0) return !!(mask & W)
    if (x >= t) return !!(mask & E)
    if (y < 0) return !!(mask & N)
    if (y >= t) return !!(mask & S)
    return !!m[y * t + x]
  }
  const line = look.outline === 'dark' ? look.outlineColor : tones.line
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
    if (!m[y * t + x]) continue
    out.set(x, y, texture.get(x, y))
    const up = !inside(x, y - 1)
    const left = !inside(x - 1, y)
    const right = !inside(x + 1, y)
    const down = !inside(x, y + 1)
    if (up || left || right || (down && !cliff)) out.set(x, y, line)
    else if (!inside(x, y - 2) || !inside(x - 2, y)) out.set(x, y, tones.light)
  }
  return out
}

/**
 * One face tile of a wall: `row` of `height` rows (0 = top), `col` 0 single,
 * 1 left end, 2 middle, 3 right end.
 */
export function wallFace(look: TileLook, texture: Img, faceTones: Tones, topTones: Tones, row: number, height: number, col: number, style: 'stone' | 'wood' | 'plaster' | 'rock' | 'cliff', seed: number): Img {
  const t = look.tile
  const rich = t >= 32
  const out = new Img(t, t)
  out.draw(texture, 0, 0, 0, 0, t, t, true)
  const line = look.outline === 'dark' ? look.outlineColor : faceTones.line
  const beam = style === 'plaster' ? topTones : null
  if (beam) {
    // Timber frame: posts at the ends, a beam along the top and the middle.
    const bw = rich ? 3 : 2
    if (row === 0) out.rect(0, 0, t, bw, beam.base)
    if (row === height - 1) out.rect(0, t - bw, t, bw, beam.half)
    if (col === 1 || col === 0) out.rect(0, 0, bw, t, beam.base)
    if (col === 3 || col === 0) out.rect(t - bw, 0, bw, t, beam.half)
  }
  if (row === 0) {
    // The wall's top edge: a cap (cliffs: grass hanging over the rock).
    if (style === 'cliff') {
      const rand = rng(seed + col * 7)
      for (let x = 0; x < t; x++) {
        const drop = 1 + Math.floor(rand() * (rich ? 4 : 3))
        for (let y = 0; y < drop; y++) out.set(x, y, y === drop - 1 ? topTones.shadow : topTones.base)
      }
    } else {
      out.rect(0, 0, t, 1, faceTones.light)
      if (rich) out.rect(0, 1, t, 1, faceTones.base)
    }
  }
  if (row === height - 1) {
    // Foot of the wall: darker, a contact line.
    for (let x = 0; x < t; x++) {
      out.set(x, t - 1, line)
      out.blend(x, t - 2, withAlpha(SHADOW, 90))
      if (rich) out.blend(x, t - 3, withAlpha(SHADOW, 50))
    }
  }
  // Ends.
  if (col === 0 || col === 1) for (let y = 0; y < t; y++) {
    out.set(0, y, line)
    if (!beam) out.set(1, y, faceTones.light)
  }
  if (col === 0 || col === 3) for (let y = 0; y < t; y++) {
    out.set(t - 1, y, line)
    if (!beam) out.set(t - 2, y, faceTones.shadow)
  }
  return out
}

// --- fences (4 neighbours) ----------------------------------------------------------------

export function fenceTile(look: TileLook, tones: Tones, bits: number, style: 'fence' | 'hedge' | 'platform' | 'ladder', seed: number, texture?: Img): Img {
  const t = look.tile
  const n = !!(bits & 1), e = !!(bits & 2), s = !!(bits & 4), w = !!(bits & 8)
  const out = new Img(t, t)
  const line = look.outline === 'dark' ? look.outlineColor : tones.line
  const u = t / 16
  if (style === 'hedge') {
    // A rounded hedge block joined to its neighbours.
    let mask = (n ? N : 0) | (e ? E : 0) | (s ? S : 0) | (w ? W : 0)
    if (n && e) mask |= NE
    if (s && e) mask |= SE
    if (s && w) mask |= SW
    if (n && w) mask |= NW
    const m = blobMask(t, mask, t / 8, seed)
    const balls: [number, number, number][] = []
    for (let k = 0; k < 7; k++) balls.push([t * (0.2 + 0.6 * hash2(k, 1, seed)), t * (0.2 + 0.5 * hash2(k, 2, seed)), t * 0.3])
    const form = shadedForm(look, t, t, [...balls, [t / 2, t / 2, t * 0.5]], tones, { outline: false, seed })
    for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) if (m[y * t + x]) out.set(x, y, form.alpha(x, y) ? form.get(x, y) : tones.base)
    for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
      if (!m[y * t + x]) continue
      const open = (xx: number, yy: number) => (xx < 0 ? !w : xx >= t ? !e : yy < 0 ? !n : yy >= t ? !s : !m[yy * t + xx])
      if (open(x + 1, y) || open(x - 1, y) || open(x, y - 1) || open(x, y + 1)) out.set(x, y, line)
      else if (open(x, y + 2) || open(x, y + 3)) out.set(x, y, tones.shadow)
    }
    if (!s) for (let x = 0; x < t; x++) if (out.alpha(x, t - 1) === 0) out.set(x, t - 1, withAlpha(SHADOW, 80))
    return out
  }
  if (style === 'ladder') {
    const rail = Math.round(3 * u)
    const x0 = Math.round(3 * u)
    const x1 = t - x0 - rail
    out.rect(x0, 0, rail, t, tones.base)
    out.rect(x1, 0, rail, t, tones.base)
    out.rect(x0, 0, 1, t, tones.light)
    out.rect(x1, 0, 1, t, tones.light)
    out.rect(x0 + rail - 1, 0, 1, t, tones.shadow)
    out.rect(x1 + rail - 1, 0, 1, t, tones.shadow)
    for (let y = Math.round(2 * u); y < t; y += Math.round(5 * u)) {
      out.rect(x0 + rail, y, x1 - x0 - rail, Math.max(1, Math.round(1.5 * u)), tones.base)
      out.rect(x0 + rail, y, x1 - x0 - rail, 1, tones.light)
      out.rect(x0 + rail, y + Math.max(1, Math.round(1.5 * u)), x1 - x0 - rail, 1, tones.shadow)
    }
    return out
  }
  if (style === 'platform') {
    const th = Math.round(5 * u)
    if (texture) out.draw(texture, 0, 0, 0, 0, t, th, true)
    else out.rect(0, 0, t, th, tones.base)
    out.rect(0, 0, t, 1, tones.light)
    out.rect(0, th - 1, t, 1, line)
    if (!w) for (let y = 0; y < th; y++) out.set(0, y, line)
    if (!e) for (let y = 0; y < th; y++) out.set(t - 1, y, line)
    // Brackets under the ends.
    const bracket = (x0: number, dir: number) => {
      for (let k = 0; k < Math.round(5 * u); k++) {
        out.set(x0 + dir * k, th + k, tones.shadow)
        out.set(x0 + dir * k + dir, th + k, tones.half)
      }
    }
    if (!w) bracket(Math.round(2 * u), 1)
    if (!e) bracket(t - 1 - Math.round(2 * u), -1)
    return out
  }
  // Fence: posts and two rails (3/4 view).
  const post = (cx: number) => {
    const pw = Math.max(2, Math.round(3 * u))
    const top = Math.round(3 * u)
    const bottom = t - Math.round(2 * u)
    out.rect(cx - (pw >> 1), top, pw, bottom - top, tones.base)
    out.rect(cx - (pw >> 1), top, 1, bottom - top, tones.light)
    out.rect(cx - (pw >> 1) + pw - 1, top, 1, bottom - top, tones.shadow)
    out.rect(cx - (pw >> 1), top - 1, pw, 1, line)
    out.rect(cx - (pw >> 1), bottom, pw, 1, line)
    out.blend(cx - (pw >> 1), bottom + 1, withAlpha(SHADOW, 90))
  }
  const rail = (y: number, x0: number, x1: number) => {
    const rh = Math.max(1, Math.round(2 * u))
    out.rect(x0, y, x1 - x0, rh, tones.base)
    out.rect(x0, y, x1 - x0, 1, tones.light)
    out.rect(x0, y + rh, x1 - x0, 1, line)
  }
  const c = t >> 1
  const r1 = Math.round(5 * u)
  const r2 = Math.round(10 * u)
  const x0 = w ? 0 : c
  const x1 = e ? t : c + 1
  if (w || e) {
    rail(r1, x0, x1)
    rail(r2, x0, x1)
  }
  if (n || s) {
    const y0 = n ? 0 : c
    const y1 = s ? t : c
    out.rect(c - 1, y0, 2, y1 - y0, tones.half)
    out.rect(c - 1, y0, 1, y1 - y0, tones.base)
  }
  post(c)
  return out
}

// --- side view ground ------------------------------------------------------------------------

/**
 * Where side-view ground is solid inside its cell, from its neighbour mask.
 * Unlike the top-down blob shapes (whose edges meet the neighbour mid-cell),
 * side-view ground fills its cell right up to every open side: the drawn
 * surface is the collider's, so feet, walls, slopes and the things placed on
 * a cell's top line up with what is drawn. Only two things are trimmed: outer
 * corners (two open sides meeting) are rounded by a few pixels, and an open
 * underside is ragged inward (nothing stands on it). Inner corners stay
 * full: the ground below a step continues under the step.
 */
export function sideMask(t: number, mask: number, seed: number): Uint8Array {
  const m = new Uint8Array(t * t).fill(1)
  const rc = Math.max(2, Math.round(t / 8))
  const rag = Math.max(1, Math.round(t / 12))
  const open = (b: number) => !(mask & b)
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
    // Rounded outer corners: the pixel's center outside the quarter circle of radius rc in that corner.
    const cut = (cx: boolean, cy: boolean) => {
      const dx = cx ? x + 0.5 - rc : t - rc - (x + 0.5)
      const dy = cy ? y + 0.5 - rc : t - rc - (y + 0.5)
      return dx < 0 && dy < 0 && dx * dx + dy * dy > rc * rc
    }
    if ((open(N) && open(W) && cut(true, true)) || (open(N) && open(E) && cut(false, true)) || (open(S) && open(W) && cut(true, false)) || (open(S) && open(E) && cut(false, false))) {
      m[y * t + x] = 0
      continue
    }
    if (open(S)) {
      // Ragged underside, fading to nothing at the cell's sides so neighbours meet.
      const fade = Math.sin((Math.PI * (x + 0.5)) / t)
      const depth = Math.round(rag * fade * Math.min(1, smoothNoise(x, 0, Math.max(2, t / 4), seed + 71) * 1.6))
      if (y >= t - depth) m[y * t + x] = 0
    }
  }
  return m
}

/**
 * Side-view ground for neighbour mask `mask`: its texture, a surface lip
 * (grass, moss, snow) where it is open to the sky, a darker underside where
 * open below, outlines on open sides. The surface is the cell's top edge
 * (see `sideMask`); a slope's lip (`slopeTile`) continues it at the same height.
 */
export function sideTile(look: TileLook, texture: Img, tones: Tones, lip: Tones | null, mask: number, seed: number): Img {
  const t = look.tile
  const rich = t >= 32
  const m = sideMask(t, mask, seed)
  const out = new Img(t, t)
  const inside = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= t || y >= t) {
      const bx = x < 0 ? W : x >= t ? E : 0
      const by = y < 0 ? N : y >= t ? S : 0
      if (bx && by) return !!(mask & bx && mask & by && mask & (bx === W ? (by === N ? NW : SW) : by === N ? NE : SE))
      return !!(mask & (bx || by))
    }
    return !!m[y * t + x]
  }
  const line = look.outline === 'dark' ? look.outlineColor : tones.line
  const depth = lip ? (rich ? 7 : 4) : rich ? 3 : 2
  const rand = rng(seed * 13 + mask)
  for (let x = 0; x < t; x++) {
    const ragged = lip ? Math.floor(rand() * (rich ? 3 : 2)) : 0
    // Grass blades: a lighter streak reaching a little deeper into the lip in some columns.
    const blade = lip && rand() < (rich ? 0.3 : 0.2) ? 1 : 0
    for (let y = 0; y < t; y++) {
      if (!m[y * t + x]) continue
      let d = 0
      while (d < depth + 3 && inside(x, y - d - 1)) d++
      let c = texture.get(x, y)
      if (d < depth + ragged && !(y - d - 1 < 0 && mask & N)) {
        const lt = lip ?? tones
        // Row 0 is the outline (below); the light band under it matches the slope's.
        c = d <= 1 + blade ? lt.light : d < depth + ragged - 1 ? lt.base : lt.shadow
      } else if (d === depth + ragged && lip && !(y - d - 1 < 0 && mask & N)) c = tones.shadow
      // Underside and open sides shade inward.
      let under = 0
      while (under < 3 && inside(x, y + under + 1)) under++
      if (under < 2 && !(mask & S && y + under + 1 >= t)) c = under === 0 ? tones.deep : tones.shadow
      out.set(x, y, c)
      const open = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y + 1) || !inside(x, y - 1)
      if (open) out.set(x, y, line)
    }
  }
  // Blade tips: on an open top, a few outline pixels catch the light (the surface itself stays on row 0).
  if (lip && !(mask & N)) for (let x = 1; x < t - 1; x++) {
    if (!m[x] || !m[x - 1] || !m[x + 1]) continue
    if (hash2(x, 5, seed + mask) < (rich ? 0.16 : 0.1)) out.set(x, 0, lip.base)
  }
  return out
}

/**
 * A 45 degree slope (side view) and its foot: solid below the diagonal, with
 * the same lip as flat ground (`sideTile`: the same depth, ragged bottom,
 * lighter blade streaks), so ramp and flat read as one surface. Measured
 * straight down from the diagonal, the lip near the slope's low end reaches
 * below the cell: `foot` is that part, drawn over the cell under the slope,
 * so the lip runs on unbroken into the flat ground's at the foot (and meets
 * it at the same depth at the crest). `texture` is the solid ground's own
 * piece for the cell, so the earth inside a ramp is the earth around it.
 */
export function slopeTiles(look: TileLook, texture: Img, tones: Tones, lip: Tones | null, rises: 'right' | 'left', seed: number): { tile: Img; foot: Img } {
  const t = look.tile
  const rich = t >= 32
  const tile = new Img(t, t)
  const foot = new Img(t, t)
  const line = look.outline === 'dark' ? look.outlineColor : tones.line
  const depth = lip ? (rich ? 7 : 4) : rich ? 3 : 2
  const lt = lip ?? tones
  const rand = rng(seed * 13 + 4099)
  for (let xs = 0; xs < t; xs++) {
    // Per column like `sideTile`: a ragged lip bottom and an occasional lighter blade streak.
    const ragged = lip ? Math.floor(rand() * (rich ? 3 : 2)) : 0
    const blade = lip && rand() < (rich ? 0.3 : 0.2) ? 1 : 0
    const x = rises === 'right' ? xs : t - 1 - xs
    const surface = t - 1 - xs
    for (let y = surface; y < 2 * t; y++) {
      const d = y - surface
      let c: Rgba | null = null
      if (d === 0) c = line
      else if (d < depth + ragged) c = d <= 1 + blade ? lt.light : d < depth + ragged - 1 ? lt.base : lt.shadow
      else if (d === depth + ragged && lip) c = tones.shadow
      if (y < t) tile.set(x, y, c ?? texture.get(x, y))
      else if (c) foot.set(x, y - t, c)
      else break
    }
  }
  // Blades along the slope.
  if (lip) for (let x = 0; x < t; x += 2) {
    const xs = rises === 'right' ? x : t - 1 - x
    const y = t - 2 - xs
    if (y >= 0 && hash2(x, 3, 9) < 0.5) tile.set(x, y, lip.base)
  }
  return { tile, foot }
}

/** A 45 degree slope (side view): solid below the diagonal, lip along it (see `slopeTiles`). */
export function slopeTile(look: TileLook, texture: Img, tones: Tones, lip: Tones | null, rises: 'right' | 'left', seed = 9): Img {
  return slopeTiles(look, texture, tones, lip, rises, seed).tile
}

/**
 * Side-view liquid (water, lava) for neighbour mask `mask`, where walls and
 * floors count as liquid: it fills its cell to every wall and the floor with
 * square corners, and only an open top (the surface) is drawn: a flat
 * waterline with small crests that move with the frame. Open sides and
 * bottoms (liquid hanging in the air) get a plain edge.
 */
export function sideLiquid(look: TileLook, texture: Img, tones: Tones, mask: number, frame: number, alpha: number): Img {
  const t = look.tile
  const rich = t >= 32
  const out = new Img(t, t)
  const top = !(mask & N)
  const s = top ? (rich ? 2 : 1) : 0
  const a = (c: Rgba, k = alpha) => withAlpha(c, Math.min(c[3] || 255, k))
  for (let y = s; y < t; y++) for (let x = 0; x < t; x++) {
    let c = a(texture.get(x, y))
    if (top && y === s) c = a(tones.light, Math.min(255, alpha + 40))
    else if (top && y <= s + (rich ? 2 : 1)) c = a(mix(texture.get(x, y), tones.light, 0.35))
    else if ((!(mask & S) && y === t - 1) || (!(mask & W) && x === 0) || (!(mask & E) && x === t - 1)) c = a(tones.shadow, Math.min(255, alpha + 30))
    out.set(x, y, c)
  }
  if (top) {
    // Crests: short bumps on the waterline, on a period that divides the cell (so neighbours line up), moving each frame.
    const period = rich ? 8 : 8
    for (let x = 0; x < t; x++) {
      const p = (x + frame * 2) % period
      if (p === 0 || p === 1) out.set(x, s - 1, a(tones.light, Math.min(255, alpha + 40)))
      if (rich && p === 0) out.set(x, s - 2, a(tones.light, alpha))
    }
  }
  return out
}

/**
 * Where a side-view back wall (bricks, planks) covers its cell: up to every
 * open side with square corners (a window is exactly its cells), except
 * corners that hang over an opening (open below and beside): those are
 * rounded by a whole cell, so the narrower top row of a window turns into an
 * arch. Other outer corners are only softened by a pixel or two.
 */
export function backWallMask(t: number, mask: number): Uint8Array {
  const m = new Uint8Array(t * t).fill(1)
  const open = (b: number) => !(mask & b)
  const small = Math.max(1, Math.round(t / 16))
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
    for (const [hx, hy] of [[W, N], [E, N], [W, S], [E, S]] as const) {
      if (!open(hx) || !open(hy)) continue
      const r = hy === S ? t : small
      const dx = hx === W ? x + 0.5 - r : t - r - (x + 0.5)
      const dy = hy === N ? y + 0.5 - r : t - r - (y + 0.5)
      if (dx < 0 && dy < 0 && dx * dx + dy * dy > r * r) m[y * t + x] = 0
    }
  }
  return m
}

/** Fringe sides: from the north, east, south or west neighbour. */
export const FRINGE_SIDES = [N, E, S, W] as const
/** Fringe corners: from the north-east, south-east, south-west or north-west neighbour. */
export const FRINGE_CORNERS = [NE, SE, SW, NW] as const

/**
 * Where two natural side-view grounds meet (earth over cave rock, earth on
 * stone): a ragged band of the higher terrain reaching into the lower one's
 * cell from side `side` (N, E, S or W), or a rounded lobe from a corner
 * (NE, SE, SW, NW) where it touches only diagonally, so the boundary is
 * a crumbly line instead of square steps. Its ends sit at a fixed depth at
 * the cell's corners so neighbouring cells join; `taper` bit 1 / 2 fades the
 * band out toward the first / second end (counter-clockwise from the side)
 * where the cell is open there, so it never covers an outline.
 */
export function fringeTile(look: TileLook, texture: Img, tones: Tones, side: number, taper: number, seed: number): Img {
  const t = look.tile
  const rich = t >= 32
  const out = new Img(t, t)
  const base = t * 0.22
  const amp = t * 0.3
  const corner = side === NE || side === SE || side === SW || side === NW
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
    // u along the band (0..t-1), v into the cell from its side.
    let u: number, v: number
    if (corner) {
      const cx = side === NE || side === SE ? t : 0
      const cy = side === NE || side === NW ? 0 : t
      v = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
      u = 0
    } else if (side === N) [u, v] = [x, y]
    else if (side === S) [u, v] = [t - 1 - x, t - 1 - y]
    else if (side === W) [u, v] = [t - 1 - y, x]
    else [u, v] = [y, t - 1 - x]
    let reach: number
    if (corner) reach = base * (1.1 + 0.4 * hash2(side, 7, seed))
    else {
      const f = (u + 0.5) / t
      // Bumps and teeth: smooth noise for lumps plus a finer jitter, fading to the fixed depth at both ends.
      const lump = (smoothNoise(u, side, Math.max(2, t / 4), seed) - 0.5) * 2
      const tooth = (smoothNoise(u, side * 3 + 1, Math.max(1, t / 10), seed + 13) - 0.5) * 2
      const settle = Math.sin(Math.PI * f)
      // Crumbs: a pixel or two of jitter every other pixel, so the line is broken, not smooth.
      const crumb = (hash2(u >> 1, side * 5 + 2, seed) - 0.5) * t * 0.1
      reach = base + amp * settle * (lump * 0.85 + tooth * 0.5) + crumb * settle
      // Tapered ends reach nothing over their last pixels (the outline or lip there stays clean).
      const fadeA = taper & 1 ? Math.max(0, Math.min(1, (u - 1.5) / (t * 0.4))) : 1
      const fadeB = taper & 2 ? Math.max(0, Math.min(1, (t - 2.5 - u) / (t * 0.4))) : 1
      reach *= Math.min(fadeA, fadeB)
    }
    if (v >= reach) continue
    // A dithered rim and a dark crumb line where the band ends.
    const edge = reach - v
    if (edge < 1 && ((x + y) & 1)) continue
    out.set(x, y, edge < (rich ? 2 : 1.4) && ((x * 3 + y) & 3) === 0 ? tones.shadow : texture.get(x, y))
  }
  return out
}

/** Darkens an image (backdrops sit behind the playable ground). */
export function darken(img: Img, k: number, tint: Rgba = [20, 16, 40, 255]): Img {
  const out = img.clone()
  for (let i = 0; i < out.data.length; i += 4) {
    if (!out.data[i + 3]) continue
    const c = mix([out.data[i]!, out.data[i + 1]!, out.data[i + 2]!, 255], tint, k)
    out.data[i] = c[0]
    out.data[i + 1] = c[1]
    out.data[i + 2] = c[2]
  }
  return out
}
