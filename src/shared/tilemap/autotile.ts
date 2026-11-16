/**
 * Which pictures show for painted cells: tiles that fit themselves.
 *
 * Ground terrains blend by priority. A cell of terrain T draws T's picture
 * for its 8-neighbour shape (where neighbours of T or anything lying above T
 * are, T continues; elsewhere it ends with an edge, an outline and a soft
 * shadow onto what is below). Under an edge it draws the next lower terrain
 * found around it the same way, until one is whole. So any two (or three)
 * terrains meet properly with only 47 edge pictures per terrain, and grass
 * over dirt over sand over water just works.
 *
 * Walls have a face `height` cells tall along their south side and a top
 * drawn in the above slot (thin walls get their top in the cell north of
 * them); cliffs are walls whose top is walkable ground. Fences join their
 * four neighbours. Objects cover several cells, anchored at their bottom
 * center: their bottom rows draw below things standing near, the rest above.
 *
 * Variants come from the cell's position (the same picture every time the
 * map is drawn), never from a random generator.
 */
import { CHUNK, type TilemapDoc } from './format'
import { TILE_BASE, type TilemapData } from './data'
import { builtinTerrain, meaningOf, type TerrainMeaning, type TerrainSpec } from './terrains'
import type { AtlasPic, TerrainPics, TileAtlas } from './art/atlas'
import { E, N, NE, NW, S, SE, SW, W } from './art/shapes'

/** One picture to draw: cell rectangle (x right, y down, may extend past its cell), slot, atlas and the part of the picture. */
export interface Quad {
  x: number
  y: number
  w: number
  h: number
  /** 0 below things standing on the map, 1 above them. */
  slot: 0 | 1
  /** Atlas index (0 the built-in one). */
  atlas: number
  pic: number
  /** Part of the picture (fractions): left, top, right, bottom. */
  u0: number
  v0: number
  u1: number
  v1: number
  /** Brightness multiplier (large-scale variation), 1 without. */
  light: number
  /** Large-scale variation amount: brightness then follows `variationAt` smoothly across cells (per corner). */
  vary: number
  /** Side view: brightness at the quad's top and bottom (ground darkens with depth). */
  shade?: [number, number]
}

/** A terrain as the map uses it: its catalog entry, its pictures, its meaning. */
export interface ResolvedTerrain {
  index: number
  id: string
  spec: TerrainSpec
  pics: TerrainPics | null
  atlas: number
  meaning: TerrainMeaning
  /** Blend order: priority, then position in the map's list. */
  order: number
}

export interface ResolvedTile {
  atlas: number
  pic: number
  meaning: TerrainMeaning
}

export interface AtlasSource {
  /** Atlases by index (0: built-in for the map's look and view). */
  atlases: TileAtlas[]
  /** An imported terrain (`<tileset>#<id>`) -> [atlas index, pictures], or null when not loaded. */
  importedTerrain?(source: string): { atlas: number; pics: TerrainPics } | null
  /** An explicit tile ref (`builtin/<terrain>/<variant>` or `<tileset>/<index>`) -> [atlas, picture]. */
  tile?(ref: string): { atlas: number; pic: number; meaning?: Partial<TerrainMeaning> } | null
}

const PLAIN = meaningOf(undefined)

/** Terrains and tiles of a map, resolved once per description (and atlases). */
export class MapResolver {
  readonly terrains: ResolvedTerrain[]
  readonly tiles: (ResolvedTile | null)[]
  readonly byId = new Map<string, ResolvedTerrain>()

  constructor(
    readonly doc: TilemapDoc,
    readonly source: AtlasSource,
  ) {
    const builtin = source.atlases[0]!
    this.terrains = doc.terrains.map((t, index) => {
      const ref = t.source ?? t.id
      let spec = builtinTerrain(ref)
      let pics: TerrainPics | null = spec ? (builtin.terrains.get(spec.id) ?? null) : null
      let atlas = 0
      if (!spec && ref.includes('#')) {
        const imported = source.importedTerrain?.(ref) ?? null
        if (imported) {
          spec = imported.pics.spec
          pics = imported.pics
          atlas = imported.atlas
        }
      }
      const s = spec ?? { id: t.id, name: t.id, view: doc.view, kind: 'ground', material: 'dirt', priority: 0, layer: 'ground', surface: 'dirt' }
      const r: ResolvedTerrain = {
        index,
        id: t.id,
        spec: s,
        pics,
        atlas,
        meaning: meaningOf(spec, t),
        order: s.priority * 1000 + index,
      }
      this.byId.set(t.id, r)
      return r
    })
    this.tiles = doc.tiles.map((ref) => {
      const hit: { atlas: number; pic: number; meaning?: Partial<TerrainMeaning> } | null = source.tile?.(ref) ?? builtinTileRef(builtin, ref)
      const named = builtinTerrain(/^builtin\/([a-z0-9-]+)/.exec(ref)?.[1] ?? '')
      if (hit) return { atlas: hit.atlas, pic: hit.pic, meaning: meaningOf(named, hit.meaning) }
      // A built-in tile whose picture is not here (the atlas is on its way): its meaning still counts.
      return named && ref.startsWith('builtin/') ? { atlas: 0, pic: -1, meaning: meaningOf(named) } : null
    })
  }

  terrainOf(value: number): ResolvedTerrain | null {
    return value > 0 && value < TILE_BASE ? (this.terrains[value - 1] ?? null) : null
  }

  meaningOfValue(value: number): TerrainMeaning | null {
    if (!value) return null
    if (value < TILE_BASE) return this.terrains[value - 1]?.meaning ?? PLAIN
    return this.tiles[value - TILE_BASE]?.meaning ?? PLAIN
  }
}

/** `builtin/<terrain>/<variant>`: a built-in decor or object picture placed as an explicit tile. */
function builtinTileRef(atlas: TileAtlas, ref: string): { atlas: number; pic: number } | null {
  const m = /^builtin\/([a-z0-9-]+)(?:\/(\d+))?$/.exec(ref)
  if (!m) return null
  const pics = atlas.terrains.get(m[1]!)
  if (!pics) return null
  const k = Number(m[2] ?? 0)
  const pic = pics.variants[k % Math.max(1, pics.variants.length)] ?? pics.full[k % Math.max(1, pics.full.length)] ?? pics.single
  return pic !== undefined && pic >= 0 ? { atlas: 0, pic } : null
}

function hash3(x: number, y: number, z: number): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483629) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Smooth noise for the large-scale brightness variation (period-free). */
function valueNoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const tx = x - x0
  const ty = y - y0
  const s = (v: number) => v * v * (3 - 2 * v)
  const a = hash3(x0, y0, seed) + (hash3(x0 + 1, y0, seed) - hash3(x0, y0, seed)) * s(tx)
  const b = hash3(x0, y0 + 1, seed) + (hash3(x0 + 1, y0 + 1, seed) - hash3(x0, y0 + 1, seed)) * s(tx)
  return a + (b - a) * s(ty)
}

const DIRS: [number, number, number][] = [
  [0, -1, N],
  [1, -1, NE],
  [1, 0, E],
  [1, 1, SE],
  [0, 1, S],
  [-1, 1, SW],
  [-1, 0, W],
  [-1, -1, NW],
]

/** Blend families: which kinds connect for edges. */
const blendKind = (k: string) => k === 'ground' || k === 'solid'

/** Is (x, y) a wall-like cell of this kind (walls connect with walls, cliffs with cliffs)? Outside the map counts as one. */
function wallAt(data: TilemapData, r: MapResolver, layer: number, x: number, y: number, kind: string): boolean {
  if (!data.inside(x, y)) return true
  const t = r.terrainOf(data.get(layer, x, y))
  return !!t && t.spec.kind === kind
}

/** For a wall or cliff cell: its face row (0 = top of the face) or -1 when it is a top cell. */
export function faceRow(data: TilemapData, r: MapResolver, layer: number, x: number, y: number, kind: string, height: number): number {
  for (let k = 1; k <= height; k++) if (!wallAt(data, r, layer, x, y + k, kind) || !data.inside(x, y + k)) {
    if (!data.inside(x, y + k)) return -1
    return height - k
  }
  return -1
}

/** Pictures of one chunk of one layer. */
export function chunkQuads(doc: TilemapDoc, data: TilemapData, r: MapResolver, layer: number, cx: number, cy: number, out: Quad[] = []): Quad[] {
  const variation = doc.layers[layer]?.variation ?? 0
  const seed = doc.seed
  const x0 = cx * CHUNK
  const y0 = cy * CHUNK
  const x1 = Math.min(data.width, x0 + CHUNK)
  const y1 = Math.min(data.height, y0 + CHUNK)
  const light = (x: number, y: number) => (variation > 0 ? variationAt(variation, seed, x + 0.5, y + 0.5) : 1)
  const push = (x: number, y: number, w: number, h: number, slot: 0 | 1, atlas: number, pic: number, l = 1, u0 = 0, v0 = 0, u1 = 1, v1 = 1) => {
    if (pic < 0) return
    out.push({ x, y, w, h, slot, atlas, pic, u0, v0, u1, v1, light: l, vary: l !== 1 ? variation : 0 })
  }
  const nb: number[] = new Array(8)
  const stack: ResolvedTerrain[] = []
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const v = data.get(layer, x, y)
      if (!v) continue
      if (v >= TILE_BASE) {
        const tile = r.tiles[v - TILE_BASE]
        if (tile && tile.pic >= 0) push(x, y, 1, 1, 0, tile.atlas, tile.pic)
        continue
      }
      const t = r.terrainOf(v)
      if (!t?.pics) continue
      const pics = t.pics
      const kind = t.spec.kind
      if (blendKind(kind)) {
        // Neighbour orders (outside the map: the same as this cell; another family: the same; empty: lowest).
        const side = kind === 'solid'
        for (let k = 0; k < 8; k++) {
          const [dx, dy] = DIRS[k]!
          const nx = x + dx
          const ny = y + dy
          if (!data.inside(nx, ny)) {
            nb[k] = side && dy < 0 ? -Infinity : t.order
            continue
          }
          const nv = data.get(layer, nx, ny)
          if (!nv) {
            nb[k] = -Infinity
            continue
          }
          const nt = r.terrainOf(nv)
          if (!nt || !blendKind(nt.spec.kind)) nb[k] = nv >= TILE_BASE ? -Infinity : t.order
          else if (side) nb[k] = nt.spec.kind === 'solid' ? t.order : nt.order
          else nb[k] = nt.order
        }
        const maskFor = (order: number) => {
          let m = 0
          for (let k = 0; k < 8; k++) if (nb[k]! >= order) m |= DIRS[k]![2]
          return m
        }
        stack.length = 0
        stack.push(t)
        let m = maskFor(t.order)
        if (m !== 255 && !side) {
          // Lower terrains around, highest first, until one is whole here.
          const lower: ResolvedTerrain[] = []
          for (let k = 0; k < 8; k++) {
            const [dx, dy] = DIRS[k]!
            const nt = r.terrainOf(data.get(layer, x + dx, y + dy))
            if (nt && nt.order < t.order && blendKind(nt.spec.kind) && nt.pics && !lower.includes(nt)) lower.push(nt)
          }
          lower.sort((a, b) => b.order - a.order)
          for (const u of lower) {
            stack.push(u)
            if (maskFor(u.order) === 255) break
          }
        }
        const l = light(x, y)
        // Side view: the deeper below the surface, the darker (a smooth gradient, top to bottom of each cell).
        let shade: [number, number] | undefined
        if (side) {
          let d = 0
          while (d < 8) {
            const above = r.terrainOf(data.get(layer, x, y - d - 1))
            if (!above || above.spec.kind !== 'solid') break
            d++
          }
          const at = (k: number) => Math.max(0.55, 1 - 0.065 * Math.max(0, k - 0.6))
          shade = [at(d), at(d + 1)]
        }
        for (let i = stack.length - 1; i >= 0; i--) {
          const u = stack[i]!
          m = maskFor(u.order)
          const up = u.pics!
          let pic: number
          if (m === 255) pic = up.full[((y % up.period) * up.period + (x % up.period)) % up.full.length] ?? up.blob[255]!
          else {
            const blobs = up.blobs ?? [up.blob]
            pic = blobs[blobs.length > 1 ? Math.floor(hash3(x, y, seed + 97 + u.index) * blobs.length) : 0]![m]!
          }
          push(x, y, 1, 1, 0, u.atlas, pic, l)
          if (shade) out[out.length - 1]!.shade = shade
        }
        continue
      }
      switch (kind) {
        case 'wall':
        case 'cliff': {
          const height = t.spec.height ?? 2
          const row = faceRow(data, r, layer, x, y, kind, height)
          const isTop = (xx: number, yy: number) => wallAt(data, r, layer, xx, yy, kind) && (!data.inside(xx, yy) || faceRow(data, r, layer, xx, yy, kind, height) < 0 || kind === 'wall')
          if (row >= 0) {
            const left = wallAt(data, r, layer, x - 1, y, kind)
            const right = wallAt(data, r, layer, x + 1, y, kind)
            const col = left && right ? 2 : right ? 1 : left ? 3 : 0
            push(x, y, 1, 1, 0, t.atlas, pics.face[row]?.[col] ?? -1)
            // A thin wall: its top shows in the cell north of it.
            if (kind === 'wall' && row === 0 && data.inside(x, y - 1) && !wallAt(data, r, layer, x, y - 1, kind)) {
              let m = S
              if (wallAt(data, r, layer, x - 1, y, kind)) m |= W | SW
              if (wallAt(data, r, layer, x + 1, y, kind)) m |= E | SE
              push(x, y - 1, 1, 1, 1, t.atlas, pics.blob[m]!)
            }
            if (kind === 'wall') continue
            continue
          }
          let m = 0
          for (let k = 0; k < 8; k++) {
            const [dx, dy] = DIRS[k]!
            if (isTop(x + dx, y + dy) || (dy > 0 && wallAt(data, r, layer, x + dx, y + dy, kind))) m |= DIRS[k]![2]
          }
          const top = m === 255 && pics.full.length ? pics.full[((y % pics.period) * pics.period + (x % pics.period)) % pics.full.length]! : pics.blob[m]!
          push(x, y, 1, 1, kind === 'wall' ? 1 : 0, t.atlas, top, kind === 'cliff' ? light(x, y) : 1)
          break
        }
        case 'fence': {
          const same = (xx: number, yy: number) => data.inside(xx, yy) && data.get(layer, xx, yy) === v
          const bits = (same(x, y - 1) ? 1 : 0) | (same(x + 1, y) ? 2 : 0) | (same(x, y + 1) ? 4 : 0) | (same(x - 1, y) ? 8 : 0)
          push(x, y, 1, 1, 0, t.atlas, pics.links[bits] ?? pics.links[0] ?? -1)
          break
        }
        case 'decor': {
          if (!pics.variants.length) break
          const k = Math.floor(hash3(x, y, seed + layer * 31 + t.index) * pics.variants.length)
          push(x, y, 1, 1, 0, t.atlas, pics.variants[k]!)
          break
        }
        case 'object': {
          if (!pics.variants.length) break
          const k = Math.floor(hash3(x, y, seed + 5) * pics.variants.length)
          const pic = pics.variants[k]!
          const p = r.source.atlases[t.atlas]?.pics[pic]
          const w = p?.w ?? 1
          const h = p?.h ?? 1
          const below = Math.min(h, p?.below ?? 1)
          const left = x - Math.floor(w / 2)
          const top = y - (h - 1)
          const split = (h - below) / h
          if (below < h) push(left, top, w, h - below, 1, t.atlas, pic, 1, 0, 0, 1, split)
          push(left, top + (h - below), w, below, 0, t.atlas, pic, 1, 0, split, 1, 1)
          break
        }
        case 'slope':
          push(x, y, 1, 1, 0, t.atlas, pics.single)
          break
      }
    }
  }
  return out
}

/**
 * Large-scale brightness of the ground at a point (cells, may be fractional):
 * broad lighter and darker stretches at two scales, never above the art's own
 * colors. Sampled at cell corners, so it shades smoothly across cells.
 */
export function variationAt(amount: number, seed: number, x: number, y: number): number {
  const n = (valueNoise(x / 11, y / 11, seed) * 0.7 + valueNoise(x / 4.3, y / 4.3, seed + 7) * 0.3)
  return 1 - amount * 2 * n
}

/** The same as a color: shade patches lean cool, sunny ones warm (multipliers, 0..1). */
export function variationColor(amount: number, seed: number, x: number, y: number): [number, number, number] {
  const k = variationAt(amount, seed, x, y)
  const w = amount > 0 ? (k - (1 - 2 * amount)) / (2 * amount) : 1
  return [k * (0.93 + 0.07 * w), k * (0.97 + 0.03 * w), k * (1 - 0.06 * w)]
}

/** The picture of a quad's frame at time `time` (seconds). */
export function frameOf(pic: AtlasPic, time: number): number {
  if (pic.frames.length <= 1 || !(pic.fps > 0)) return pic.frames[0]!
  return pic.frames[Math.floor(time * pic.fps) % pic.frames.length]!
}
