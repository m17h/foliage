/**
 * Where a tile map's water is, as shapes the water drawing and its waves use
 * (runtime/water/tile-water.ts). Pure and unit tested.
 *
 * Water cells are cells where any shown layer holds a terrain or tile that
 * means water (lava and other hazards are not water).
 *
 * Side view: each column of water cells is one run from its top cell down.
 * A run whose top is open (nothing solid above it, or the map's top edge) has
 * a surface; surface cells next to each other at the same height form a
 * segment, the stretch of surface one row of waves runs along. Runs under a
 * ceiling are water without a surface (no reflection, no waves).
 *
 * Top-down: the water cells merged into rectangles; a cell only partly wet
 * (./wet.ts) gives the rectangles of its wet parts.
 *
 * Cells: x right, y down (as in the map file); cell (x, y) covers map-local
 * x..x+1 and -(y+1)..-y.
 */
import { CHUNK, type TilemapDoc } from '../tilemap/format'
import { chunkOf, type TilemapData } from '../tilemap/data'
import { mergeRects, type CellRect } from '../tilemap/query'
import type { WetGrid } from './wet'

export interface WaterRun {
  x: number
  /** First water row (its top is the surface when open). */
  top: number
  /** Row after the last water row. */
  bottom: number
  /** Index in `segments`, or -1 under a ceiling. */
  segment: number
}

export interface WaterSegment {
  /** First column and the column after the last. */
  x0: number
  x1: number
  /** The surface's row: the surface is the top edge of this row. */
  y: number
}

export interface TileWaterShape {
  view: 'side' | 'top'
  /** Side view: one run per column of water. */
  runs: WaterRun[]
  segments: WaterSegment[]
  /** Top-down: water cells merged into rectangles (parts of a cell for one only partly wet). */
  rects: CellRect[]
  /** Water cells in all. */
  cells: number
}

export interface CellMeaning {
  water: boolean
  hazard: boolean
  blocks: boolean
}

/**
 * Finds the water of a map. `meaning` reads a cell value's meaning (the map's resolver); `wet`: the wet parts of
 * a water cell of a layer, null when all of it is (top-down).
 */
export function tileWaterShape(doc: Pick<TilemapDoc, 'view' | 'layers'>, data: TilemapData, meaning: (value: number) => CellMeaning | null, wet?: (layer: number, x: number, y: number) => WetGrid | null): TileWaterShape {
  const W = data.width
  const H = data.height
  const out: TileWaterShape = { view: doc.view === 'side' ? 'side' : 'top', runs: [], segments: [], rects: [], cells: 0 }
  const isWater = new Map<number, boolean>()
  const waterValue = (v: number): boolean => {
    let w = isWater.get(v)
    if (w === undefined) {
      const m = meaning(v)
      w = !!m && m.water && !m.hazard
      isWater.set(v, w)
    }
    return w
  }
  // Water cells, from the chunks that were painted.
  let mask: Uint8Array | null = null
  const partly = new Map<number, WetGrid[]>()
  doc.layers.forEach((layer, li) => {
    if (!layer.visible) return
    const chunks = data.layers[li]
    if (!chunks) return
    for (const [key, cells] of chunks) {
      const [cx, cy] = chunkOf(key)
      for (let i = 0; i < cells.length; i++) {
        const v = cells[i]!
        if (!v || !waterValue(v)) continue
        const x = cx * CHUNK + (i % CHUNK)
        const y = cy * CHUNK + Math.floor(i / CHUNK)
        if (x >= W || y >= H) continue
        mask ??= new Uint8Array(W * H)
        const grid = out.view === 'top' ? (wet?.(li, x, y) ?? null) : null
        if (grid) {
          const at = partly.get(y * W + x)
          if (at) at.push(grid)
          else partly.set(y * W + x, [grid])
          continue
        }
        if (!mask[y * W + x]) {
          mask[y * W + x] = 1
          out.cells++
        }
      }
    }
  })
  if (!mask) return out
  const m: Uint8Array = mask
  if (out.view === 'top') {
    out.rects = mergeRects(m, W, H)
    for (const [i, grids] of partly) {
      // Another layer's water fills the cell.
      if (m[i]) continue
      out.cells++
      for (const { n, wet: parts } of grids) {
        for (const r of mergeRects(parts, n, n)) out.rects.push({ x: (i % W) + r.x / n, y: Math.floor(i / W) + r.y / n, w: r.w / n, h: r.h / n })
      }
    }
    return out
  }
  const solidAbove = (x: number, y: number): boolean => {
    if (y < 0) return false
    for (let li = 0; li < doc.layers.length; li++) {
      if (!doc.layers[li]!.visible) continue
      const v = data.get(li, x, y)
      if (v && meaning(v)?.blocks) return true
    }
    return false
  }
  // Runs per column; open tops gathered as surface cells.
  const surface: { x: number; y: number; run: number }[] = []
  for (let x = 0; x < W; x++) {
    let y = 0
    while (y < H) {
      if (!m[y * W + x]) {
        y++
        continue
      }
      const top = y
      while (y < H && m[y * W + x]) y++
      const run: WaterRun = { x, top, bottom: y, segment: -1 }
      if (!solidAbove(x, top - 1)) surface.push({ x, y: top, run: out.runs.length })
      out.runs.push(run)
    }
  }
  // Surface cells side by side at the same height: one segment.
  surface.sort((a, b) => a.y - b.y || a.x - b.x)
  let current: WaterSegment | null = null
  for (const s of surface) {
    if (!current || current.y !== s.y || current.x1 !== s.x) {
      current = { x0: s.x, x1: s.x + 1, y: s.y }
      out.segments.push(current)
    } else current.x1 = s.x + 1
    out.runs[s.run]!.segment = out.segments.length - 1
  }
  return out
}
