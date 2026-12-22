/**
 * Where inside a tile its water is, for a project's own water tiles seen from
 * above. The built-in water fills its cells (the land around reaches over
 * them), but an outside autotile set draws its shore inside the water's own
 * cells: at the outer corner of a pond only a corner of the tile may be wet.
 * Ripples, reflections and `game.water` follow the picture there instead of
 * the whole tile.
 *
 * Read from the picture: see-through means dry. A corner set drawn over a
 * ground of its own (nothing see-through) says it with its corners.
 */
import type { TileAtlas } from '../tilemap/art/atlas'
import { chunkQuads, type MapResolver } from '../tilemap/autotile'
import { chunkKey, type TilemapData } from '../tilemap/data'
import { CHUNK, type TilemapDoc } from '../tilemap/format'

/** The wet parts of one cell: n x n, rows from the top. */
export interface WetGrid {
  n: number
  wet: Uint8Array
}

/** A picture covering less than this (0..255) shows what is under it: dry. */
const COVERS = 40
/** Finest grid (big art is read at this many steps). */
const FINEST = 32

const read = new WeakMap<TileAtlas, Map<number, WetGrid | null>>()

/** The wet parts of a picture of a water tile, or null when all of it is. */
export function wetGrid(atlas: TileAtlas, pic: number): WetGrid | null {
  let known = read.get(atlas)
  if (!known) read.set(atlas, (known = new Map()))
  let grid = known.get(pic)
  if (grid === undefined) known.set(pic, (grid = readGrid(atlas, pic)))
  return grid
}

function readGrid(atlas: TileAtlas, pic: number): WetGrid | null {
  const slot = atlas.slots[atlas.pics[pic]?.frames[0] ?? -1]
  if (!slot) return null
  const n = Math.min(FINEST, slot.w, slot.h)
  const wet = new Uint8Array(n * n)
  let count = 0
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const px = slot.x + Math.floor(((x + 0.5) * slot.w) / n)
    const py = slot.y + Math.floor(((y + 0.5) * slot.h) / n)
    if (atlas.pixels[(py * atlas.width + px) * 4 + 3]! < COVERS) continue
    wet[y * n + x] = 1
    count++
  }
  if (count < n * n) return { n, wet }
  const corners = atlas.corners?.get(pic)
  return corners?.some((c) => !c) ? { n: 2, wet: Uint8Array.from(corners, (c) => (c ? 1 : 0)) } : null
}

/** The wet parts of a map's cells, worked out per chunk when asked for and again after the map changes. */
export class WetTiles {
  private readonly chunks = new Map<string, Map<number, WetGrid | null>>()
  private version = -1

  constructor(
    readonly doc: TilemapDoc,
    readonly data: TilemapData,
    readonly resolver: MapResolver,
  ) {}

  /** The wet parts of the water at a cell of a layer, or null when the whole cell is wet. */
  at(layer: number, x: number, y: number): WetGrid | null {
    if (this.doc.view === 'side') return null
    const v = this.data.get(layer, x, y)
    const t = this.resolver.terrainOf(v)
    // An outside set's autotiles only: built-in water fills its cells, a single tile is what it says it is.
    if (!t || !t.atlas) return null
    if (this.version !== this.data.version) {
      this.version = this.data.version
      this.chunks.clear()
    }
    const cx = Math.floor(x / CHUNK)
    const cy = Math.floor(y / CHUNK)
    const key = `${layer}|${chunkKey(cx, cy)}`
    let cells = this.chunks.get(key)
    if (!cells) {
      this.chunks.set(key, (cells = new Map()))
      for (const q of chunkQuads(this.doc, this.data, this.resolver, layer, cx, cy)) {
        const own = this.resolver.terrainOf(this.data.get(layer, q.x, q.y))
        const atlas = this.resolver.source.atlases[q.atlas]
        if (own && own.atlas === q.atlas && own.atlas && atlas) cells.set(q.y * this.data.width + q.x, wetGrid(atlas, q.pic))
      }
    }
    return cells.get(y * this.data.width + x) ?? null
  }

  /** Whether a point of a cell (0..1 from its left and top) is wet, for a cell that holds water. */
  wetAt(x: number, y: number, fx: number, fy: number): boolean {
    for (let layer = 0; layer < this.doc.layers.length; layer++) {
      const v = this.data.get(layer, x, y)
      if (!v || !this.resolver.meaningOfValue(v)?.water) continue
      const grid = this.at(layer, x, y)
      if (!grid) return true
      const at = (f: number) => Math.min(grid.n - 1, Math.max(0, Math.floor(f * grid.n)))
      if (grid.wet[at(fy) * grid.n + at(fx)]) return true
    }
    return false
  }
}
