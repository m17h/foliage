/**
 * Tiles for real games: auto-tiling sets generated from a few source tiles.
 *
 * - `corner16`: the 16-tile corner (Wang / marching squares) set. Each tile
 *   is defined by which of its four corners are terrain A. Tile index =
 *   NW*1 + NE*2 + SW*4 + SE*8.
 * - `blob47`: the 47-tile blob set for 8-neighbour rules. Each tile is
 *   defined by which of its 8 neighbours are the same terrain, as a bit mask
 *   N=1, NE=2, E=4, SE=8, S=16, SW=32, W=64, NW=128 (diagonals only count
 *   when both adjacent sides are set, which leaves 47 tiles).
 *
 * The transition shape is computed per tile from the rule alone (a smooth
 * field plus wobble that is zero on the tile border), so every pair the rule
 * allows to touch meets exactly. Textures come from seamless source tiles
 * sampled at the same position in every tile, so they continue across tiles.
 * Edges are drawn by view: top-down (dark edge on the side away from the
 * light, rim light facing it, a drop shadow on the lower terrain) or side
 * (a surface lip on top, outline on the sides).
 *
 * Variants of the full tiles (and of edges, by wobble) break repetition:
 * decorations scattered away from the border and small in-ramp texture
 * changes. `paintTileMap` lays a map out with the rule and random variants.
 *
 * Layout for tile painters (`*.tileset.json`, written next to the sheet):
 *   { "type": "autotile", "rule": "corner16" | "blob47", "tileSize": [16, 16],
 *     "image": "tiles.png", "columns": 8,
 *     "tiles": [{ "id": 0, "corners": [0,0,0,1] } | { "id": 0, "mask": 255 }, ...],
 *     "variants": { "15": [16, 17] } }
 * Tile ids are positions in the sheet (row-major). `corners` is [NW, NE, SW,
 * SE] (1 = terrain A); `variants` lists alternative ids per tile id.
 *
 * Entry points: `makeTexture`, `autotileSet`, `paintTileMap`, `checkTileSeams`,
 * `isoGroundTile`, `tilesetJson`.
 */
import type { PaletteModel } from './palette-model'
import { createRaster, type Raster } from './raster'
import { components } from './craft'

export type AutotileRule = 'corner16' | 'blob47'

export interface AutotileOptions {
  rule: AutotileRule
  /** Tile size in pixels (square). */
  tile: number
  view?: 'topdown' | 'side'
  /** Seamless texture of terrain A (tile x tile). */
  fill: Raster
  /** Seamless texture of terrain B; null or omitted = transparent (platforms, cliffs, islands). */
  base?: Raster | null
  /** Side view: texture of the surface lip on top of terrain A (grass on dirt); default: the fill's light tones. */
  lip?: Raster | null
  /** Lip thickness in pixels (side view, default about tile/5). */
  lipDepth?: number
  /** Outline of terrain A against transparency: `auto` (darkest of the ramp, default) or `none`. */
  outline?: 'auto' | 'none'
  /** Light direction (default [-1, -1]). */
  light?: [number, number]
  /** Extra variants of the full-A tile (default 3). */
  variants?: number
  /** Texture variants of fill / base (`makeTextureVariants`): full tiles use them instead of decorations. */
  fillVariants?: Raster[]
  baseVariants?: Raster[]
  /** Stamps scattered in variants (indexed rasters, 0 = transparent). Default: small tufts from the fill's ramp. */
  decorations?: Raster[]
  /** Edge wobble in pixels (default tile/8). */
  wobble?: number
  seed?: number
  /**
   * A seamless field of terrain A `n * tile` pixels square: its n x n pieces become the whole tiles,
   * laid out by position (`AutotileSet.pattern`), so the inside of an area has no grid.
   */
  fillField?: Raster
}

export interface TileInfo {
  id: number
  corners?: [number, number, number, number]
  mask?: number
  /** For variants: the id of the tile it stands in for. */
  variantOf?: number
  /** Blob sets with a lower terrain: the tile for cells without terrain A. */
  background?: boolean
}

export interface AutotileSet {
  rule: AutotileRule
  tile: number
  columns: number
  image: Raster
  tiles: TileInfo[]
  variants: Record<number, number[]>
  /**
   * Whole tiles laid out by position (`size` x `size`, row-major): the full tile of cell (x, y) is
   * `tiles[(y % size) * size + x % size]`, cut from one seamless field, so the texture flows across
   * cells and never shows the tile grid.
   */
  pattern?: { size: number; tiles: number[] }
}

// --- noise --------------------------------------------------------------------------------------

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Value noise with period `period` (seamless when sampled over one period). */
function periodicNoise(x: number, y: number, cell: number, period: number, seed: number): number {
  const n = Math.max(1, Math.round(period / cell))
  const fx = x / cell
  const fy = y / cell
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const s = (v: number) => v * v * (3 - 2 * v)
  const at = (xx: number, yy: number) => hash(((xx % n) + n) % n, ((yy % n) + n) % n, seed)
  const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * s(tx)
  const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * s(tx)
  return a + (b - a) * s(ty)
}

export function seededRandom(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// --- textures -----------------------------------------------------------------------------------

export type TextureKind = 'grass' | 'dirt' | 'stone' | 'sand' | 'water' | 'bricks' | 'planks'
export const TEXTURE_KINDS: readonly TextureKind[] = ['grass', 'dirt', 'stone', 'sand', 'water', 'bricks', 'planks']

/**
 * Seamless terrain textures that stay natural over large fields.
 *
 * A repeated tile always repeats at the tile period; what the eye catches
 * is structure that lines up with that period (stripes, a ladder of
 * highlights, the same blob in every cell). So organic textures are built
 * as a quiet base (the base tone with a few small details placed at
 * irregular spots, clear of the tile border) plus variants that carry the
 * bigger features: tone patches at several sizes and positions, more
 * details. Every variant keeps the base tone on its border, so any variant
 * meets any other (and the transition tiles) without a seam, and nothing
 * crosses the grid in a regular way.
 *
 * Structured materials (stone, bricks, planks) repeat by nature; they get
 * regular courses whose period divides the tile, irregular joints and
 * per-variant cracks and wear.
 *
 * Features stay 1 px clear of the tile border and each tile keeps its mean
 * tone at the base tone, so the shared border ring never reads as a grid.
 *
 * `makeTexture` returns the base tile; `makeTextureVariants` the variants;
 * `textureField` lays a field out of them; `textureBanding` measures
 * banding at the tile period.
 */
export function makeTexture(size: number, ramp: readonly number[], kind: TextureKind = 'grass', seed = 1): Raster {
  return buildTexture(size, ramp, kind, seed, 0)
}

/** `count` busier variants of `makeTexture(size, ramp, kind, seed)`, seamless with it and with each other. */
export function makeTextureVariants(size: number, ramp: readonly number[], kind: TextureKind, count: number, seed = 1): Raster[] {
  return Array.from({ length: Math.max(0, Math.min(16, count)) }, (_, k) => buildTexture(size, ramp, kind, seed, k + 1))
}

function buildTexture(size: number, ramp: readonly number[], kind: TextureKind, seed: number, variant: number): Raster {
  const S = size
  const r = createRaster(S, S)
  const n = ramp.length
  const base = Math.max(0, Math.min(n - 1, kind === 'water' ? Math.floor(n / 2) : Math.floor((n - 1) / 2)))
  const tone = (k: number) => ramp[Math.max(0, Math.min(n - 1, base + k))]!
  const rand = seededRandom(seed * 7919 + S * 31 + variant * 104729)
  r.data.fill(tone(0))
  const busy = variant > 0
  const set = (x: number, y: number, v: number, margin = 1) => {
    if (x >= margin && y >= margin && x < S - margin && y < S - margin) r.data[y * S + x] = v
  }
  /** Details stay 1 px clear of the border, so every tile meets every other on the plain base tone. */
  const put = (x: number, y: number, v: number) => set(x, y, v, 1)
  const get = (x: number, y: number) => r.data[(((y % S) + S) % S) * S + (((x % S) + S) % S)]!
  /** An irregular blob inside the tile (clear of the border by `margin`). */
  const patch = (_cx: number, _cy: number, rx0: number, ry0: number, v: number, margin = 2) => {
    const s = Math.floor(rand() * 1000)
    // Small enough to sit anywhere in the tile, placed uniformly where it fits (no pile-up in the middle).
    const rx = Math.min(rx0, S * 0.22)
    const ry = Math.min(ry0, S * 0.22)
    const cx = margin + rx + 0.5 + rand() * Math.max(0, S - 2 * margin - 2 * rx - 2)
    const cy = margin + ry + 0.5 + rand() * Math.max(0, S - 2 * margin - 2 * ry - 2)
    for (let y = Math.floor(cy - ry - 1); y <= cy + ry + 1; y++) for (let x = Math.floor(cx - rx - 1); x <= cx + rx + 1; x++) {
      const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2
      const wob = (hash(x, y, s) - 0.5) * 0.5 + (periodicNoise(x, y, 2, 64, s) - 0.5) * 0.6
      if (d + wob < 1) set(x, y, v, margin)
    }
  }
  const pick = (m: number) => m + Math.floor(rand() * Math.max(1, S - 2 * m))
  /** Points spread without rows or columns: random, rejecting ones too close to earlier ones. */
  const scatter = (count: number, minDist: number, margin: number) => {
    const pts: [number, number][] = []
    for (let tries = 0; pts.length < count && tries < count * 30; tries++) {
      const p: [number, number] = [pick(margin), pick(margin)]
      if (pts.every(([x, y]) => Math.hypot(x - p[0], y - p[1]) >= minDist)) pts.push(p)
    }
    return pts
  }
  const area = S * S
  const margin = 1
  const extra = busy ? 1.3 : 1
  switch (kind) {
    case 'grass': {
      if (busy && S >= 32 && rand() < 0.5) {
        const big = 0.18 + rand() * 0.16
        patch(pick(4), pick(4), S * big, S * big * (0.6 + rand() * 0.5), tone(rand() < 0.55 || n < 4 ? -1 : 1))
        for (const [x, y] of scatter(1, S / 3, 3)) patch(x, y, 1.5 + rand() * 1.5, 1 + rand(), tone(rand() < 0.6 ? -1 : 1))
      }
      // Tufts: a light blade pair over a dark root, at scattered spots.
      for (const [x, y] of scatter(Math.max(2, Math.round(area / (28 * extra))), 3.5, margin)) {
        const lean = rand() < 0.5 ? -1 : 1
        put(x, y, tone(1))
        put(x + lean, y - 1, tone(1))
        put(x, y + 1, tone(-1))
        put(x + lean, y, tone(-1))
      }
      break
    }
    case 'dirt': {
      if (busy && S >= 32 && rand() < 0.5) {
        patch(pick(4), pick(4), S * (0.15 + rand() * 0.15), S * (0.1 + rand() * 0.12), tone(-1))
        if (rand() < 0.6) patch(pick(3), pick(3), 1.5 + rand() * 2, 1 + rand(), tone(1))
        if (rand() < 0.5) {
          let x = pick(3)
          let y = pick(3)
          for (let k = 0; k < 3 + Math.floor(rand() * 3); k++) {
            set(x, y, tone(-2))
            x += rand() < 0.5 ? 1 : 0
            y += 1
          }
        }
      }
      // Pebbles: a dark 2 px base with a light top.
      for (const [x, y] of scatter(Math.max(2, Math.round(area / (40 * extra))), 4, margin)) {
        put(x, y + 1, tone(-1))
        put(x + 1, y + 1, tone(-1))
        put(x, y, tone(1))
      }
      break
    }
    case 'sand': {
      if (busy && S >= 32 && rand() < 0.5) patch(pick(4), pick(4), S * (0.15 + rand() * 0.2), S * (0.1 + rand() * 0.1), tone(rand() < 0.5 ? -1 : 1))
      // Ripples: short curved light dashes with a dark pixel under their middle.
      for (const [x, y] of scatter(Math.max(2, Math.round(area / (42 * extra))), 5, 1)) {
        const len = 3 + Math.floor(rand() * 2)
        for (let k = 0; k < len; k++) put(x + k, y + (k === 0 || k === len - 1 ? 1 : 0), tone(1))
        put(x + Math.floor(len / 2), y + 1, tone(-1))
      }
      break
    }
    case 'water': {
      // Deep patches only where there is room for them (at 16 px they would gather in the middle of every tile).
      if (busy && S >= 32 && rand() < 0.5) patch(pick(4), pick(4), S * (0.2 + rand() * 0.15), S * (0.12 + rand() * 0.1), tone(-1), 2)
      // Glints: broken horizontal dashes ("== =") of varied length and spacing, never a ladder.
      for (const [x, y] of scatter(Math.max(2, Math.round(area / (28 * extra))), 5, margin)) {
        const a = 1 + Math.floor(rand() * 3)
        for (let k = 0; k < a; k++) put(x + k, y, tone(1))
        if (rand() < 0.6) put(x + a + 1 + Math.floor(rand() * 2), y, tone(1))
        if (rand() < 0.4) put(x + Math.floor(a / 2), y + 1, tone(-1))
      }
      break
    }
    case 'stone': {
      // Cobbles: a jittered grid of stones (its period divides the tile), mortar between, per-stone tone.
      const cell = S >= 32 ? 8 : 4
      const gs = S / cell
      const sd = seed * 13
      const wrap = (i: number) => ((i % gs) + gs) % gs
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        let best = Infinity
        let second = Infinity
        let id = 0
        const ci = Math.floor(x / cell)
        const cj = Math.floor(y / cell)
        for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
          const px = i * cell + cell / 2 + (hash(wrap(i), wrap(j), sd) - 0.5) * cell * 0.5
          const py = j * cell + cell / 2 + (hash(wrap(j), wrap(i), sd + 1) - 0.5) * cell * 0.5
          const d = Math.hypot(x + 0.5 - px, y + 0.5 - py)
          if (d < best) {
            second = best
            best = d
            id = wrap(j) * gs + wrap(i)
          } else if (d < second) second = d
        }
        const lit = hash(id, 3, sd + variant) < 0.35
        r.data[y * S + x] = second - best < 1.2 ? tone(-2) : tone(lit ? 1 : 0)
      }
      if (busy) for (const [x, y] of scatter(1 + Math.floor(rand() * 2), 4, 2)) if (get(x, y) !== tone(-2)) {
        set(x, y, tone(-1))
        set(x + 1, y + 1, tone(-1))
      }
      return r
    }
    case 'bricks': {
      const bh = S >= 32 ? 8 : 4
      const bw = bh * 2
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const row = Math.floor(y / bh)
        const off = (row % 2) * (bw / 2)
        const lx = (x + off) % bw
        const ly = y % bh
        const brick = (Math.floor((x + off) / bw) % (S / bw)) + row * 7
        const shade = hash(brick, row, seed + variant) < 0.3 ? -1 : 0
        r.data[y * S + x] = ly === bh - 1 || lx === bw - 1 ? tone(-2) : ly === 0 && lx < bw - 2 ? tone(1 + shade) : tone(shade)
      }
      if (busy) for (const [x, y] of scatter(1 + Math.floor(rand() * 2), 4, 2)) if (get(x, y) !== tone(-2)) set(x, y, tone(-1))
      return r
    }
    case 'planks': {
      const pw = S >= 32 ? 8 : 4
      const sd = seed * 17
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const plank = Math.floor(x / pw)
        const lx = x % pw
        // End joints at a different height on each plank.
        const joint = Math.floor(hash(plank, 1, sd) * S)
        const segment = y < joint ? 0 : 1
        r.data[y * S + x] = lx === pw - 1 || y === joint ? tone(-2) : lx === 0 ? tone(1) : hash(plank * 2 + segment, 2, sd + variant) < 0.3 ? tone(-1) : tone(0)
      }
      // Wood grain: short dark dashes inside planks.
      for (const [x, y] of scatter(Math.max(2, Math.round(area / (busy ? 40 : 64))), 4, 1)) {
        if (x % pw === 0 || x % pw >= pw - 1 || get(x, y) === tone(-2)) continue
        set(x, y, tone(-1), 0)
        set(x, y + 1, tone(-1), 0)
      }
      return r
    }
  }
  // Organic kinds: keep the tile's mean tone at the base tone (light and dark features in balance), so the
  // plain 1 px border ring every tile shares does not show as a lighter or darker grid line.
  const stepOf = (v: number) => ramp.indexOf(v) - base
  let sum = 0
  for (let i = 0; i < r.data.length; i++) sum += stepOf(r.data[i]!)
  for (let guard = 0; guard < 24 && Math.abs(sum) > area * 0.012; guard++) {
    const k = sum < 0 ? 1 : -1
    if ((k > 0 && base + 1 >= n) || (k < 0 && base < 1)) break
    const [x, y] = [pick(2), pick(2)]
    if (r.data[y * S + x] !== tone(0)) continue
    const size = S >= 32 ? Math.min(2, 1 + Math.abs(sum) / 8) : 1
    patch(x, y, size, Math.max(1, size * 0.6), tone(k), 1)
    sum = 0
    for (let i = 0; i < r.data.length; i++) sum += stepOf(r.data[i]!)
  }
  return r
}


/** A field of `cols` x `rows` tiles: the base tile or (with probability 1 - plain) a random variant. */
export function textureField(baseTile: Raster, variants: readonly Raster[], cols: number, rows: number, seed = 1, plain = 0.4): Raster {
  const T = baseTile.width
  const out = createRaster(cols * T, rows * T)
  const rand = seededRandom(seed)
  for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < cols; tx++) {
    const t = !variants.length || rand() < plain ? baseTile : variants[Math.floor(rand() * variants.length)]!
    for (let y = 0; y < T; y++) out.data.set(t.data.subarray(y * T, y * T + T), (ty * T + y) * out.width + tx * T)
  }
  return out
}

/**
 * Banding at the tile period across a painted field: the column (and row)
 * mean lightness, folded by the tile size, should be flat. Returns the
 * amplitude of its lowest three harmonics (1-3 cycles per tile: stripes the
 * size of a tile) relative to the field's lightness spread, for the worse
 * axis. Regular courses of a quarter tile or finer (bricks, planks, mortar)
 * are not counted. For scale: one tile of random noise repeated scores
 * about 0.2, tile-wide stripes 0.5 and more. Below `TEXTURE_BANDING_LIMIT`
 * (0.3) passes.
 */
export function textureBanding(field: Raster, tile: number, light: ArrayLike<number>): { score: number; axis: 'columns' | 'rows' } {
  const { width: W, height: H, data } = field
  let sum = 0
  let sq = 0
  let count = 0
  for (const v of data) if (v) {
    sum += light[v]!
    sq += light[v]! ** 2
    count++
  }
  if (!count) return { score: 0, axis: 'columns' }
  const mean = sum / count
  const spread = Math.sqrt(Math.max(1e-9, sq / count - mean * mean))
  const measure = (len: number, other: number, at: (a: number, b: number) => number) => {
    const fold = new Float64Array(tile)
    const cnt = new Float64Array(tile)
    for (let a = 0; a < len; a++) for (let b = 0; b < other; b++) {
      const v = at(a, b)
      if (!v) continue
      fold[a % tile] = fold[a % tile]! + light[v]!
      cnt[a % tile] = cnt[a % tile]! + 1
    }
    for (let i = 0; i < tile; i++) fold[i] = cnt[i] ? fold[i]! / cnt[i]! : mean
    let power = 0
    for (let k = 1; k <= 3; k++) {
      let re = 0
      let im = 0
      for (let i = 0; i < tile; i++) {
        re += (fold[i]! - mean) * Math.cos((2 * Math.PI * k * i) / tile)
        im -= (fold[i]! - mean) * Math.sin((2 * Math.PI * k * i) / tile)
      }
      power += ((2 * Math.hypot(re, im)) / tile) ** 2
    }
    return Math.sqrt(power) / spread
  }
  const cols = measure(W, H, (x, y) => data[y * W + x]!)
  const rows = measure(H, W, (y, x) => data[y * W + x]!)
  return cols >= rows ? { score: cols, axis: 'columns' } : { score: rows, axis: 'rows' }
}

/** Pass mark for `textureBanding`. */
export const TEXTURE_BANDING_LIMIT = 0.3

// --- masks --------------------------------------------------------------------------------------

/** Wobble that vanishes on the tile border, so masks of neighbouring tiles agree. */
function wobbleAt(x: number, y: number, t: number, amount: number, seed: number): number {
  if (amount <= 0) return 0
  const u = x / (t - 1)
  const v = y / (t - 1)
  const fade = Math.sin(Math.PI * u) * Math.sin(Math.PI * v)
  return (periodicNoise(x, y, Math.max(2, t / 4), t * 4, seed) - 0.5) * 2 * amount * fade
}

/** Terrain-A mask of a corner tile (corners NW, NE, SW, SE as 0/1). */
export function cornerMask(t: number, corners: readonly number[], wobble: number, seed: number): Uint8Array {
  const [nw, ne, sw, se] = corners as [number, number, number, number]
  const m = new Uint8Array(t * t)
  const k = 1 / Math.max(1, t)
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
    const u = x / (t - 1)
    const v = y / (t - 1)
    // Bilinear field, sharpened toward the corners so single-corner tiles get rounded blobs.
    const f = nw * (1 - u) * (1 - v) + ne * u * (1 - v) + sw * (1 - u) * v + se * u * v
    m[y * t + x] = f + wobble * k * wobbleAt(x, y, t, 1, seed) > 0.5 ? 1 : 0
  }
  return m
}

const BIT = { N: 1, NE: 2, E: 4, SE: 8, S: 16, SW: 32, W: 64, NW: 128 }

/** The 47 blob masks (diagonals only with both adjacent sides). */
export function blobMasks(): number[] {
  const out = new Set<number>()
  for (let m = 0; m < 256; m++) {
    let v = m
    if (!(m & BIT.N && m & BIT.E)) v &= ~BIT.NE
    if (!(m & BIT.S && m & BIT.E)) v &= ~BIT.SE
    if (!(m & BIT.S && m & BIT.W)) v &= ~BIT.SW
    if (!(m & BIT.N && m & BIT.W)) v &= ~BIT.NW
    out.add(v)
  }
  return [...out].sort((a, b) => a - b)
}

/** Terrain-A mask of a blob tile from its neighbour bits: per quadrant full, edge, outer or inner corner. */
export function blobMask(t: number, mask: number, wobble: number, seed: number): Uint8Array {
  const m = new Uint8Array(t * t)
  const half = (t - 1) / 2
  const k = wobble / Math.max(1, t / 2)
  const p = 2.6
  const r = 0.5
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
    const east = x > half
    const south = y > half
    const a = Math.abs(x - half) / half
    const b = Math.abs(y - half) / half
    const horiz = mask & (east ? BIT.E : BIT.W)
    const vert = mask & (south ? BIT.S : BIT.N)
    const diag = mask & (east ? (south ? BIT.SE : BIT.NE) : south ? BIT.SW : BIT.NW)
    const wob = k * wobbleAt(x, y, t, 1, seed)
    let inside: boolean
    if (horiz && vert) inside = diag ? true : Math.pow(Math.pow(Math.max(0, 1 - a), p) + Math.pow(Math.max(0, 1 - b), p), 1 / p) > 1 - r - wob
    else if (horiz) inside = b < r + wob
    else if (vert) inside = a < r + wob
    else inside = Math.pow(Math.pow(a, p) + Math.pow(b, p), 1 / p) < r + wob
    m[y * t + x] = inside ? 1 : 0
  }
  return m
}

// --- rendering ----------------------------------------------------------------------------------

function renderTile(o: AutotileOptions, model: PaletteModel, mask: Uint8Array, rand: () => number, decorate: boolean | 'base'): Raster {
  const t = o.tile
  const out = createRaster(t, t)
  const [lx, ly] = o.light ?? [-1, -1]
  const view = o.view ?? 'topdown'
  const at = (m: Uint8Array, x: number, y: number) => (x < 0 || y < 0 || x >= t || y >= t ? m[Math.min(t - 1, Math.max(0, y)) * t + Math.min(t - 1, Math.max(0, x))]! : m[y * t + x]!)
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
    const i = y * t + x
    if (mask[i]) out.data[i] = o.fill.data[(y % o.fill.height) * o.fill.width + (x % o.fill.width)]!
    else if (o.base) out.data[i] = o.base.data[(y % o.base.height) * o.base.width + (x % o.base.width)]!
  }
  const src = out.data.slice()
  const shift = (v: number, s: number) => (v ? model.shift(v, s) : v)
  if (view === 'topdown') {
    for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
      const i = y * t + x
      const inA = at(mask, x, y)
      if (inA) {
        // Edge of terrain A: dark where it faces away from the light, rim light where it faces it.
        const away = !at(mask, x - Math.sign(lx), y) || !at(mask, x, y - Math.sign(ly))
        const facing = !at(mask, x + Math.sign(lx), y) || !at(mask, x, y + Math.sign(ly))
        if (facing) out.data[i] = o.outline === 'none' ? shift(src[i]!, 1) : model.rampDarkest(src[i]!)
        else if (away) out.data[i] = shift(src[i]!, -1)
      } else if (o.base) {
        // Drop shadow on the lower terrain just past A's far edges.
        if (at(mask, x + Math.sign(lx), y + Math.sign(ly)) || at(mask, x, y + Math.sign(ly))) out.data[i] = shift(src[i]!, 1)
      } else if (o.outline !== 'none') {
        // Transparent outside: outline ring stays inside the tile (so it never clips).
      }
    }
    if (!o.base && o.outline !== 'none') {
      for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
        const i = y * t + x
        if (!mask[i]) continue
        if (!at(mask, x - 1, y) || !at(mask, x + 1, y) || !at(mask, x, y - 1) || !at(mask, x, y + 1)) out.data[i] = model.rampDarkest(src[i]!)
      }
    }
  } else {
    // Side view: a lip on top of terrain A, outline on the open sides and bottom.
    const depth = o.lipDepth ?? Math.max(2, Math.round(t / 5))
    for (let x = 0; x < t; x++) {
      for (let y = 0; y < t; y++) {
        const i = y * t + x
        if (!mask[i]) continue
        // Distance down from the top surface (open air above).
        let d = 0
        while (d <= depth + 1 && y - d - 1 >= 0 && mask[(y - d - 1) * t + x]) d++
        // Terrain continuing past the top edge of the tile: deep inside, no lip.
        if (y - d - 1 < 0 && mask[x]) d = depth + 2
        const ragged = periodicNoise(x, 0, 2, t, (o.seed ?? 1) + 5) > 0.55 ? 1 : 0
        const lipTex = o.lip ? o.lip.data[(y % o.lip.height) * o.lip.width + (x % o.lip.width)]! : shift(src[i]!, -1)
        if (d < depth + ragged) {
          out.data[i] = d === 0 ? shift(lipTex, -1) : lipTex
        } else if (d === depth + ragged) out.data[i] = shift(src[i]!, 1)
        if (o.outline !== 'none' && (!at(mask, x - 1, y) || !at(mask, x + 1, y) || !at(mask, x, y + 1))) out.data[i] = model.rampDarkest(out.data[i]!)
        if (o.outline !== 'none' && !at(mask, x, y - 1)) out.data[i] = model.rampDarkest(out.data[i]!)
      }
    }
  }
  if (decorate === 'base' && o.base) {
    // Pebbles and specks on the lower terrain.
    const decos = autoDecorations({ ...o, fill: o.base }, model)
    const tries = Math.max(1, Math.round((t * t) / 120))
    for (let k = 0; k < tries; k++) {
      const d = decos[2 + Math.floor(rand() * 2)]!
      const x0 = 2 + Math.floor(rand() * Math.max(1, t - d.width - 4))
      const y0 = 2 + Math.floor(rand() * Math.max(1, t - d.height - 4))
      for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) {
        const v = d.data[y * d.width + x]!
        if (v && !mask[(y0 + y) * t + x0 + x]) out.data[(y0 + y) * t + x0 + x] = v
      }
    }
  }
  if (decorate === true) {
    const decos = o.decorations?.length ? o.decorations : autoDecorations(o, model)
    const tries = Math.max(1, Math.round((t * t) / 90))
    for (let k = 0; k < tries; k++) {
      const d = decos[Math.floor(rand() * decos.length)]!
      const x0 = 2 + Math.floor(rand() * Math.max(1, t - d.width - 4))
      const y0 = 2 + Math.floor(rand() * Math.max(1, t - d.height - 4))
      let fits = true
      for (let y = 0; y < d.height && fits; y++) for (let x = 0; x < d.width; x++) if (d.data[y * d.width + x] && !mask[(y0 + y) * t + x0 + x]) fits = false
      if (!fits) continue
      for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) {
        const v = d.data[y * d.width + x]!
        if (v) out.data[(y0 + y) * t + x0 + x] = v
      }
    }
  }
  return out
}

/** Small tufts and pebbles in the fill's ramp. */
function autoDecorations(o: AutotileOptions, model: PaletteModel): Raster[] {
  const counts = new Map<number, number>()
  for (const v of o.fill.data) if (v) counts.set(v, (counts.get(v) ?? 0) + 1)
  const main = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1
  const light = model.shift(main, -1)
  const lighter = model.shift(main, -2)
  const dark = model.shift(main, 1)
  const mk = (w: number, rows: number[][]) => ({ width: w, height: rows.length, data: Uint8Array.from(rows.flat()) })
  return [
    mk(3, [[light, 0, light], [dark, light, dark]]),
    mk(3, [[0, lighter, 0], [light, dark, light]]),
    mk(2, [[light, lighter], [dark, dark]]),
    mk(4, [[0, light, 0, 0], [light, dark, 0, light], [0, 0, light, dark]]),
  ]
}

/** Generates the full auto-tile set: base tiles in rule order, then variants. */
export function autotileSet(o: AutotileOptions, model: PaletteModel): AutotileSet {
  const t = o.tile
  const seed = o.seed ?? 1
  const wobble = o.wobble ?? Math.max(1, t / 8)
  const rand = seededRandom(seed)
  const tiles: TileInfo[] = []
  const rasters: Raster[] = []
  const variants: Record<number, number[]> = {}
  const full = o.rule === 'corner16' ? 15 : 255
  const keys = o.rule === 'corner16' ? Array.from({ length: 16 }, (_, k) => k) : blobMasks()
  const maskOf = (key: number, s: number) =>
    o.rule === 'corner16' ? cornerMask(t, [key & 1, (key >> 1) & 1, (key >> 2) & 1, (key >> 3) & 1], wobble, s) : blobMask(t, key, wobble, s)
  keys.forEach((key) => {
    const id = rasters.length
    rasters.push(renderTile(o, model, maskOf(key, seed), rand, false))
    tiles.push(o.rule === 'corner16' ? { id, corners: [key & 1, (key >> 1) & 1, (key >> 2) & 1, (key >> 3) & 1] } : { id, mask: key })
  })
  // Variants: the full tile with decorations; edge tiles with another wobble.
  const nVar = o.variants ?? 3
  const fullId = keys.indexOf(full)
  const fillVars = o.fillVariants ?? []
  // A seamless field: its pieces are the whole tiles, by position (no random variants needed there).
  let pattern: AutotileSet['pattern']
  const field = o.fillField
  const n = field && field.width === field.height && field.width % t === 0 ? field.width / t : 0
  if (field && n >= 2) {
    const ids: number[] = []
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const piece = createRaster(t, t)
      for (let y = 0; y < t; y++) piece.data.set(field.data.subarray((j * t + y) * field.width + i * t, (j * t + y) * field.width + i * t + t), y * t)
      if (i === 0 && j === 0) {
        // The first piece replaces the plain whole tile, so edges and inside share one field.
        rasters[fullId] = renderTile({ ...o, fill: piece }, model, maskOf(full, seed), rand, false)
        ids.push(fullId)
        continue
      }
      const id = rasters.length
      rasters.push(renderTile({ ...o, fill: piece }, model, maskOf(full, seed), rand, false))
      tiles.push({ ...tiles[fullId]!, id, variantOf: fullId })
      ids.push(id)
    }
    pattern = { size: n, tiles: ids }
  }
  for (let k = 0; k < (pattern ? 0 : fillVars.length || nVar); k++) {
    const id = rasters.length
    rasters.push(fillVars.length ? renderTile({ ...o, fill: fillVars[k]! }, model, maskOf(full, seed), rand, false) : renderTile(o, model, maskOf(full, seed), rand, true))
    tiles.push({ ...tiles[fullId]!, id, variantOf: fullId })
    ;(variants[fullId] ??= []).push(id)
  }
  // The lower terrain: a plain tile (blob sets need one for empty cells) and decorated variants.
  if (o.base) {
    let emptyId = o.rule === 'corner16' ? keys.indexOf(0) : -1
    if (emptyId < 0) {
      emptyId = rasters.length
      rasters.push(renderTile(o, model, new Uint8Array(t * t), rand, false))
      tiles.push({ id: emptyId, background: true })
    }
    const baseVars = o.baseVariants ?? []
    for (let k = 0; k < (baseVars.length || Math.max(1, nVar - 1)); k++) {
      const id = rasters.length
      rasters.push(baseVars.length ? renderTile({ ...o, base: baseVars[k]! }, model, new Uint8Array(t * t), rand, false) : renderTile(o, model, new Uint8Array(t * t), rand, 'base'))
      tiles.push({ ...tiles[emptyId]!, id, variantOf: emptyId })
      ;(variants[emptyId] ??= []).push(id)
    }
  }
  // Wobble varies only inside tiles, so another seed gives a matching alternative for every edge tile.
  if (nVar > 0) {
    keys.forEach((key, idx) => {
      if (key === full || key === 0) return
      const id = rasters.length
      rasters.push(renderTile(o, model, maskOf(key, seed + 101), rand, false))
      tiles.push({ ...tiles[idx]!, id, variantOf: idx })
      ;(variants[idx] ??= []).push(id)
    })
  }
  const columns = o.rule === 'corner16' ? 8 : 12
  const rows = Math.ceil(rasters.length / columns)
  const image = createRaster(columns * t, rows * t)
  rasters.forEach((r, k) => {
    const ox = (k % columns) * t
    const oy = Math.floor(k / columns) * t
    for (let y = 0; y < t; y++) image.data.set(r.data.subarray(y * t, y * t + t), (oy + y) * image.width + ox)
  })
  return { rule: o.rule, tile: t, columns, image, tiles, variants, ...(pattern ? { pattern } : {}) }
}

/** Copies one tile of a set out of its sheet. */
export function tileRaster(set: AutotileSet, id: number): Raster {
  const t = set.tile
  const out = createRaster(t, t)
  const ox = (id % set.columns) * t
  const oy = Math.floor(id / set.columns) * t
  for (let y = 0; y < t; y++) out.data.set(set.image.data.subarray((oy + y) * set.image.width + ox, (oy + y) * set.image.width + ox + t), y * t)
  return out
}

/**
 * Lays out a map. `terrain[y][x]` is 1 for terrain A. For corner16 it marks
 * grid corners (the map is one tile smaller each way); for blob47 it marks
 * cells. Variants are picked at random (deterministic by seed).
 */
export function paintTileMap(set: AutotileSet, terrain: number[][], seed = 1): { image: Raster; ids: number[][] } {
  const t = set.tile
  const rand = seededRandom(seed)
  const H = terrain.length
  const W = terrain[0]?.length ?? 0
  const cell = (x: number, y: number) => (x < 0 || y < 0 || y >= H || x >= W ? 0 : terrain[y]![x] ? 1 : 0)
  const rows = set.rule === 'corner16' ? H - 1 : H
  const cols = set.rule === 'corner16' ? W - 1 : W
  const image = createRaster(Math.max(1, cols) * t, Math.max(1, rows) * t)
  const ids: number[][] = []
  const pick = (base: number) => {
    const alts = set.variants[base]
    if (!alts?.length) return base
    const r = rand()
    // The plain tile a third of the time; texture variants carry the variety.
    return r < 0.3 ? base : alts[Math.floor(rand() * alts.length)]!
  }
  for (let y = 0; y < rows; y++) {
    const row: number[] = []
    for (let x = 0; x < cols; x++) {
      let base: number
      if (set.rule === 'corner16') {
        const key = cell(x, y) | (cell(x + 1, y) << 1) | (cell(x, y + 1) << 2) | (cell(x + 1, y + 1) << 3)
        base = set.tiles.findIndex((ti) => ti.variantOf === undefined && ti.corners && ti.corners[0] + ti.corners[1] * 2 + ti.corners[2] * 4 + ti.corners[3] * 8 === key)
      } else {
        if (!cell(x, y)) {
          const bg = set.tiles.findIndex((ti) => ti.background && ti.variantOf === undefined)
          const id = bg < 0 ? -1 : pick(bg)
          row.push(id)
          if (id >= 0) {
            const r = tileRaster(set, id)
            for (let yy = 0; yy < t; yy++) image.data.set(r.data.subarray(yy * t, yy * t + t), (y * t + yy) * image.width + x * t)
          }
          continue
        }
        let m = 0
        if (cell(x, y - 1)) m |= BIT.N
        if (cell(x + 1, y)) m |= BIT.E
        if (cell(x, y + 1)) m |= BIT.S
        if (cell(x - 1, y)) m |= BIT.W
        if (cell(x + 1, y - 1) && m & BIT.N && m & BIT.E) m |= BIT.NE
        if (cell(x + 1, y + 1) && m & BIT.S && m & BIT.E) m |= BIT.SE
        if (cell(x - 1, y + 1) && m & BIT.S && m & BIT.W) m |= BIT.SW
        if (cell(x - 1, y - 1) && m & BIT.N && m & BIT.W) m |= BIT.NW
        base = set.tiles.findIndex((ti) => ti.variantOf === undefined && ti.mask === m)
      }
      // Whole tiles of a pattern go by position (as the map draws them), the rest pick a variant.
      const whole = set.pattern && base >= 0 && set.pattern.tiles[0] === base
      const id = base < 0 ? -1 : whole ? set.pattern!.tiles[(y % set.pattern!.size) * set.pattern!.size + (x % set.pattern!.size)]! : pick(base)
      row.push(id)
      if (id < 0) continue
      const r = tileRaster(set, id)
      for (let yy = 0; yy < t; yy++) image.data.set(r.data.subarray(yy * t, yy * t + t), (y * t + yy) * image.width + x * t)
    }
    ids.push(row)
  }
  return { image, ids }
}

/**
 * Seam check (T1/T3): for every pair the rule lets touch, the touching
 * columns or rows must agree on terrain (A, B, empty). Returns mismatched
 * pairs (expected 0).
 */
export function checkTileSeams(set: AutotileSet): { pairs: number; mismatched: string[] } {
  const t = set.tile
  const cls = (v: number) => (v ? 1 : 0)
  const mismatched: string[] = []
  let pairs = 0
  const all = set.tiles
  const compatible = (a: TileInfo, b: TileInfo, horizontal: boolean) => {
    if (set.rule === 'corner16') {
      const [, ane, asw, ase] = a.corners!
      const [bnw, bne, bsw] = b.corners!
      return horizontal ? ane === bnw && ase === bsw : asw === bnw && ase === bne
    }
    const am = a.mask!
    const bm = b.mask!
    return horizontal ? !!(am & BIT.E) && !!(bm & BIT.W) && !!(am & BIT.NE) === !!(bm & BIT.NW) && !!(am & BIT.SE) === !!(bm & BIT.SW) : !!(am & BIT.S) && !!(bm & BIT.N) && !!(am & BIT.SW) === !!(bm & BIT.NW) && !!(am & BIT.SE) === !!(bm & BIT.NE)
  }
  const rasters = all.map((ti) => tileRaster(set, ti.id))
  for (const a of all) for (const b of all) for (const horizontal of [true, false]) {
    if (a.background || b.background || !compatible(a, b, horizontal)) continue
    pairs++
    const ra = rasters[a.id]!
    const rb = rasters[b.id]!
    let bad = 0
    for (let k = 0; k < t; k++) {
      const va = horizontal ? ra.data[k * t + t - 1]! : ra.data[(t - 1) * t + k]!
      const vb = horizontal ? rb.data[k * t]! : rb.data[k]!
      if (cls(va) !== cls(vb)) bad++
    }
    if (bad > 1 && mismatched.length < 20) mismatched.push(`${a.id}${horizontal ? '|' : '/'}${b.id} (${bad} px)`)
  }
  return { pairs, mismatched }
}

/** The `*.tileset.json` layout for a set (see the module comment). */
export function tilesetJson(set: AutotileSet, image: string): Record<string, unknown> {
  return {
    type: 'autotile',
    rule: set.rule,
    tileSize: [set.tile, set.tile],
    image,
    columns: set.columns,
    tiles: set.tiles.map((t) => (t.variantOf !== undefined ? { id: t.id, variantOf: t.variantOf } : t.background ? { id: t.id, background: true } : set.rule === 'corner16' ? { id: t.id, corners: t.corners } : { id: t.id, mask: t.mask })),
    variants: set.variants,
    ...(set.pattern ? { pattern: set.pattern } : {}),
    // Paths and ponds painted aslant get straight sides instead of steps (tilemap/diagonals.ts).
    ...(set.rule === 'blob47' ? { diagonals: true } : {}),
  }
}

// --- isometric ground ---------------------------------------------------------------------------

/**
 * An isometric ground tile (2:1 diamond, width = 2 * height) with an
 * optional raised side of `depth` pixels. The top samples a seamless
 * texture in iso space (period = the texture size), so neighbouring diamonds
 * continue each other. `rim` lights the two top edges facing the light.
 */
export function isoGroundTile(width: number, texture: Raster, model: PaletteModel, options: { depth?: number; rim?: boolean; outline?: boolean; offset?: [number, number] } = {}): Raster {
  const w = width % 2 ? width + 1 : width
  const hTop = w / 2
  const depth = options.depth ?? 0
  const out = createRaster(w, hTop + depth)
  const [ox, oy] = options.offset ?? [0, 0]
  const cx = w / 2
  const inTop = (x: number, y: number) => Math.abs(x + 0.5 - cx) / cx + Math.abs(y + 0.5 - hTop / 2) / (hTop / 2) <= 1
  for (let y = 0; y < hTop; y++) for (let x = 0; x < w; x++) {
    if (!inTop(x, y)) continue
    // Iso texture coordinates: u along the down-right axis, v along the down-left axis.
    const u = Math.floor((x - cx) / 2 + y) + ox
    const v = Math.floor(y - (x - cx) / 2) + oy
    const tw = texture.width
    const th = texture.height
    out.data[y * w + x] = texture.data[(((v % th) + th) % th) * tw + (((u % tw) + tw) % tw)]!
  }
  // Sides: left face one step darker, right face two (light from the top-left).
  if (depth > 0) {
    for (let x = 0; x < w; x++) {
      // Bottom edge of the diamond at this x.
      const edgeY = Math.floor(hTop / 2 + (hTop / 2) * (1 - Math.abs(x + 0.5 - cx) / cx) - 0.5)
      for (let d = 1; d <= depth; d++) {
        const y = edgeY + d
        if (y >= out.height) continue
        const above = out.data[edgeY * w + x] || out.data[Math.max(0, edgeY - 1) * w + x]
        if (!above) continue
        out.data[y * w + x] = model.shift(above, x < cx ? 1 : 2)
      }
    }
  }
  if (options.rim !== false) {
    for (let y = 0; y < hTop; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!out.data[i] || !inTop(x, y)) continue
      if (!inTop(x, y - 1) && x < cx + 1) out.data[i] = model.shift(out.data[i]!, -1)
    }
  }
  if (options.outline) {
    const src = out.data.slice()
    for (let y = 0; y < out.height; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!src[i]) continue
      const open = (xx: number, yy: number) => xx < 0 || yy < 0 || xx >= w || yy >= out.height || !src[yy * w + xx]
      if (open(x - 1, y) || open(x + 1, y) || open(x, y - 1) || open(x, y + 1)) out.data[i] = model.rampDarkest(src[i]!)
    }
  }
  return out
}
