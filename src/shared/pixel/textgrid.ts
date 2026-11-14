/**
 * Text grids: pixels as rows of palette keys, the most reliable way for a
 * language model to read and write small art exactly.
 *
 *   rows: ["..oo..",
 *          ".osso.",
 *          "osssso"]
 *
 * One character per pixel. Each palette color has a one-character key (its
 * `key`); "." is transparent (erases) and "~" leaves the pixel as it is.
 * Spaces between characters are allowed and ignored when every row uses
 * them the same way ("o s s o"), so either style works. Rows must all have
 * the same number of pixels; errors name the row and what was expected.
 */
import { GRID_KEEP, GRID_TRANSPARENT } from './keys'
import type { PaletteColor } from './format'
import type { Raster, Rect } from './raster'

export interface ParsedGrid {
  width: number
  height: number
  /** Pixel values; -1 means keep. */
  cells: Int16Array
}

function splitRow(row: string, spaced: boolean): string[] {
  const chars = [...row]
  if (!spaced) return chars
  return chars.filter((_, i) => i % 2 === 0)
}

/** Parses grid rows against a palette. Throws a precise error on mistakes. */
export function parseGrid(rows: readonly string[], palette: readonly PaletteColor[]): ParsedGrid {
  if (!rows.length) throw new Error('The grid has no rows.')
  const keyToValue = new Map<string, number>()
  palette.forEach((p, i) => keyToValue.set(p.key, i + 1))
  // Spaced style: every other character is a space in every non-trivial row.
  const trimmed = rows.map((r) => r.replace(/\s+$/, ''))
  const spaced = trimmed.every((r) => r.length <= 1 || [...r].every((ch, i) => (i % 2 === 1 ? ch === ' ' : ch !== ' ')))
    && trimmed.some((r) => r.length > 1)
  const split = trimmed.map((r) => splitRow(r, spaced))
  const width = Math.max(...split.map((r) => r.length))
  const height = rows.length
  const cells = new Int16Array(width * height)
  const unknown = new Map<string, number>()
  split.forEach((cells_, y) => {
    if (cells_.length !== width) {
      throw new Error(`Grid row ${y} has ${cells_.length} pixels but row ${split.findIndex((r) => r.length === width)} has ${width}. Every row needs the same number of characters (use "~" to keep a pixel, "." for transparent).`)
    }
    cells_.forEach((ch, x) => {
      let v: number
      if (ch === GRID_KEEP) v = -1
      else if (ch === GRID_TRANSPARENT) v = 0
      else {
        const found = keyToValue.get(ch)
        if (found === undefined) {
          unknown.set(ch, (unknown.get(ch) ?? 0) + 1)
          v = -1
        } else v = found
      }
      cells[y * width + x] = v
    })
  })
  if (unknown.size) {
    const legend = palette.map((p) => `${p.key}=${p.name}`).join(' ')
    throw new Error(`Unknown grid characters: ${[...unknown.keys()].map((c) => JSON.stringify(c)).join(', ')}. Keys: ${legend}, "." transparent, "~" keep.`)
  }
  return { width, height, cells }
}

/** Writes a parsed grid into a raster at (x, y). Returns pixels changed. */
export function applyGrid(target: Raster, grid: ParsedGrid, x: number, y: number, mask?: Uint8Array | null): number {
  let changed = 0
  for (let gy = 0; gy < grid.height; gy++) {
    for (let gx = 0; gx < grid.width; gx++) {
      const v = grid.cells[gy * grid.width + gx]!
      if (v < 0) continue
      const tx = x + gx
      const ty = y + gy
      if (tx < 0 || ty < 0 || tx >= target.width || ty >= target.height) continue
      const i = ty * target.width + tx
      if (mask && !mask[i]) continue
      if (target.data[i] !== v) {
        target.data[i] = v
        changed++
      }
    }
  }
  return changed
}

/** A region as grid rows using the palette's keys. */
export function formatGrid(r: Raster, palette: readonly PaletteColor[], rect?: Rect): string[] {
  const x0 = Math.max(0, rect?.x ?? 0)
  const y0 = Math.max(0, rect?.y ?? 0)
  const x1 = Math.min(r.width, rect ? rect.x + rect.w : r.width)
  const y1 = Math.min(r.height, rect ? rect.y + rect.h : r.height)
  const rows: string[] = []
  for (let y = y0; y < y1; y++) {
    let row = ''
    for (let x = x0; x < x1; x++) {
      const v = r.data[y * r.width + x]!
      row += v ? (palette[v - 1]?.key ?? '?') : GRID_TRANSPARENT
    }
    rows.push(row)
  }
  return rows
}

/** "o=outline(1) s=skin(2) ..." legend for a palette. */
export function gridLegend(palette: readonly PaletteColor[]): string {
  return palette.map((p, i) => `${p.key}=${p.name}(${i + 1})`).join(' ')
}
