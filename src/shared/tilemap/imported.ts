/**
 * Tilesets made outside the built-in ones, used as they are:
 *
 *   - `*.tileset.json` with a known layout (`"type": "autotile"`, rule
 *     `blob47` or `corner16`, as pixel_generate writes them, or any set
 *     described the same way): the whole set becomes ONE terrain that fits
 *     itself like a built-in one. A map names it `<file>#<id>` (id: the
 *     file's `terrain` field, else its name).
 *   - any image (`.png`): sliced into a grid of tiles (the map's tile size,
 *     or `tileSize` of its `.tileset.json`), each placeable as an explicit
 *     tile `<image>/<index>` (row-major).
 *
 * Both become an atlas (the same structure as the built-in one), so the
 * drawing code does not care where a picture came from.
 */
import { z } from 'zod'
import { ColorCyclesSchema } from '../color-cycle'
import type { AtlasPic, AtlasSlot, TerrainPics, TileAtlas } from './art/atlas'
import { BLOB_MASKS, reduceMask } from './art/shapes'
import { DIAGONAL_COUNT, diagonalTile, type TilePixels } from './diagonals'
import type { TilemapLook, TilemapView } from './format'
import type { TerrainSpec } from './terrains'

export const TilesetFileSchema = z.object({
  type: z.literal('autotile').optional(),
  rule: z.enum(['blob47', 'corner16']).optional(),
  tileSize: z.tuple([z.number().int().min(4).max(256), z.number().int().min(4).max(256)]),
  image: z.string().min(1),
  columns: z.number().int().min(1).max(1024).optional(),
  margin: z.number().int().min(0).max(64).optional(),
  spacing: z.number().int().min(0).max(64).optional(),
  /** Terrain id (default: the file name). */
  terrain: z.string().max(40).optional(),
  /** What the terrain means: blocks, water... (like a map's terrain overrides). */
  blocks: z.boolean().optional(),
  water: z.boolean().optional(),
  hazard: z.boolean().optional(),
  oneWay: z.boolean().optional(),
  surface: z.string().max(20).optional(),
  /** blob47 seen from above: steps of one cell are drawn as straight diagonals, cut and dressed from the set's own edges. */
  diagonals: z.boolean().optional(),
  tiles: z.array(z.object({ id: z.number().int().min(0), mask: z.number().int().min(0).max(255).optional(), corners: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(), variantOf: z.number().int().optional(), background: z.boolean().optional() })).default([]),
  variants: z.record(z.string(), z.array(z.number().int())).default({}),
  /**
   * Whole tiles laid out by position instead of at random: cell (x, y) shows `tiles[(y % size) * size + x % size]`
   * (pieces of one seamless field, so a big area flows without a tile grid). pixel_generate autotile writes it.
   */
  pattern: z.object({ size: z.number().int().min(1).max(8), tiles: z.array(z.number().int().min(0)) }).optional(),
  /** Color cycles of the art (water, lava flowing without extra frames): see color-cycle.ts. */
  cycles: ColorCyclesSchema.optional(),
})
export type TilesetFile = z.infer<typeof TilesetFileSchema>

export interface RgbaSheet {
  width: number
  height: number
  data: Uint8ClampedArray
}

const GUTTER = 1

/** The terrain id a tileset file stands for. */
export function tilesetTerrainId(path: string, file: TilesetFile | null): string {
  const base = path.slice(path.lastIndexOf('/') + 1).replace(/\.tileset\.json$|\.png$/i, '')
  return (file?.terrain || base).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'tiles'
}

/**
 * An atlas of an outside tileset: its tiles copied into slots with an
 * extruded border, an explicit picture per tile and, for autotile layouts,
 * a terrain.
 */
export function importedAtlas(path: string, sheet: RgbaSheet, file: TilesetFile | null, options: { tile: number; look: TilemapLook; view: TilemapView }): TileAtlas {
  const [tw, th] = file?.tileSize ?? [options.tile, options.tile]
  const margin = file?.margin ?? 0
  const spacing = file?.spacing ?? 0
  const columns = file?.columns ?? Math.max(1, Math.floor((sheet.width - margin + spacing) / (tw + spacing)))
  const rows = Math.max(1, Math.floor((sheet.height - margin + spacing) / (th + spacing)))
  const count = columns * rows
  // Pack: one row of slots per sheet row, with gutters.
  const width = columns * (tw + 2 * GUTTER)
  // Below the sheet: the pictures of its diagonals.
  const cuts = file?.type === 'autotile' && file.rule === 'blob47' && options.view === 'top' && tw === th ? DIAGONAL_COUNT : 0
  const height = (rows + Math.ceil(cuts / columns)) * (th + 2 * GUTTER)
  const pixels = new Uint8ClampedArray(width * height * 4)
  const slots: AtlasSlot[] = []
  const pics: AtlasPic[] = []
  for (let i = 0; i < count; i++) {
    const c = i % columns
    const r = Math.floor(i / columns)
    const sx0 = margin + c * (tw + spacing)
    const sy0 = margin + r * (th + spacing)
    const dx0 = c * (tw + 2 * GUTTER) + GUTTER
    const dy0 = r * (th + 2 * GUTTER) + GUTTER
    for (let y = -GUTTER; y < th + GUTTER; y++) for (let x = -GUTTER; x < tw + GUTTER; x++) {
      const sx = Math.min(sheet.width - 1, sx0 + Math.max(0, Math.min(tw - 1, x)))
      const sy = Math.min(sheet.height - 1, sy0 + Math.max(0, Math.min(th - 1, y)))
      const si = (sy * sheet.width + sx) * 4
      const di = ((dy0 + y) * width + dx0 + x) * 4
      pixels[di] = sheet.data[si]!
      pixels[di + 1] = sheet.data[si + 1]!
      pixels[di + 2] = sheet.data[si + 2]!
      pixels[di + 3] = sheet.data[si + 3]!
    }
    slots.push({ x: dx0, y: dy0, w: tw, h: th })
    pics.push({ frames: [i], fps: 0, w: 1, h: 1, below: 1 })
  }
  /** Cuts the set's diagonals into slots of their own. */
  const addDiagonals = (blob: Int32Array, full: number): number[] => {
    const tile = (mask: number): TilePixels => {
      const slot = slots[blob[mask]! >= 0 ? blob[mask]! : full]!
      return (x, y) => {
        const i = ((slot.y + y) * width + slot.x + x) * 4
        return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, pixels[i + 3]!]
      }
    }
    return Array.from({ length: cuts }, (_, k) => {
      const art = diagonalTile(k, tw, tile)
      const i = count + k
      const dx0 = (i % columns) * (tw + 2 * GUTTER) + GUTTER
      const dy0 = Math.floor(i / columns) * (th + 2 * GUTTER) + GUTTER
      for (let y = -GUTTER; y < th + GUTTER; y++) for (let x = -GUTTER; x < tw + GUTTER; x++) {
        const si = (Math.max(0, Math.min(th - 1, y)) * tw + Math.max(0, Math.min(tw - 1, x))) * 4
        pixels.set(art.subarray(si, si + 4), ((dy0 + y) * width + dx0 + x) * 4)
      }
      slots.push({ x: dx0, y: dy0, w: tw, h: th })
      pics.push({ frames: [i], fps: 0, w: 1, h: 1, below: 1 })
      return i
    })
  }
  const terrains = new Map<string, TerrainPics>()
  const corners = new Map<number, readonly number[]>()
  if (file?.type === 'autotile' && file.rule && file.tiles.length) {
    const id = tilesetTerrainId(path, file)
    const spec: TerrainSpec = {
      id: `${path}#${id}`,
      name: id,
      view: options.view,
      kind: 'ground',
      material: 'dirt',
      priority: 45,
      layer: 'ground',
      // A ground set seen from the side is what the hero stands on: solid unless the file says otherwise
      // (a one-way ledge, water, a hazard). Seen from above it is floor.
      blocks: file.blocks ?? (options.view === 'side' && !file.oneWay && !file.water && !file.hazard),
      water: file.water,
      hazard: file.hazard,
      oneWay: file.oneWay,
      surface: (file.surface as TerrainSpec['surface']) ?? 'dirt',
    }
    const blob = new Int32Array(256).fill(-1)
    let full = -1
    if (file.rule === 'blob47') {
      for (const t of file.tiles) if (t.mask !== undefined && t.variantOf === undefined && t.id < count) blob[t.mask] = t.id
      full = blob[255]!
    } else {
      // Corner sets: a cell's corner belongs to the terrain when the three neighbours around it do too.
      const byCorners = new Map<string, number>()
      for (const t of file.tiles) if (t.corners && t.id < count) corners.set(t.id, t.corners)
      for (const t of file.tiles) if (t.corners && t.variantOf === undefined && t.id < count) byCorners.set(t.corners.join(''), t.id)
      for (const m of BLOB_MASKS) {
        const corner = (side1: number, diag: number, side2: number) => (m & side1 && m & diag && m & side2 ? 1 : 0)
        const key = [corner(1, 128, 64), corner(1, 2, 4), corner(64, 32, 16), corner(16, 8, 4)].join('')
        blob[m] = byCorners.get(key) ?? -1
      }
      full = byCorners.get('1111') ?? -1
    }
    for (let m = 0; m < 256; m++) blob[m] = blob[reduceMask(m)]! >= 0 ? blob[reduceMask(m)]! : full
    const variants = full >= 0 ? [full, ...(file.variants[String(full)] ?? []).filter((v) => v < count)] : []
    // A pattern lays the whole tiles out by position (period = its size); otherwise period 1 and the
    // variants are picked per cell (autotile.ts).
    const pattern = file.pattern && file.pattern.tiles.length === file.pattern.size ** 2 && file.pattern.tiles.every((v) => v < count) ? file.pattern : null
    terrains.set(spec.id, { id: spec.id, spec, period: pattern ? pattern.size : 1, full: pattern ? [...pattern.tiles] : variants, blob, blobs: edgeVariants(file, blob, count), face: [], links: [], variants: [], single: full, ...(cuts && full >= 0 ? { diagonals: { pics: addDiagonals(blob, full), on: file.diagonals === true } } : {}) })
  }
  return { look: options.look, view: options.view, tile: tw, width, height, pixels, normals: flatNormals(width, height), slots, pics, terrains, buildMs: 0, ...(corners.size ? { corners } : {}), ...(file?.cycles?.length ? { cycles: file.cycles } : {}) }
}

/** The edge pictures, and the other drawings of them the file lists (`variants`): one is picked per cell. */
function edgeVariants(file: TilesetFile, blob: Int32Array, count: number): Int32Array[] {
  const others = (pic: number) => (file.variants[String(pic)] ?? []).filter((v) => v < count)
  let most = 0
  for (let m = 0; m < 255; m++) if (blob[m]! >= 0 && blob[m] !== blob[255]) most = Math.max(most, others(blob[m]!).length)
  return [blob, ...Array.from({ length: Math.min(7, most) }, (_, k) => blob.map((pic, m) => {
    const list = m === 255 || pic < 0 ? [] : others(pic)
    return list.length ? list[k % list.length]! : pic
  }))]
}

function flatNormals(width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < out.length; i += 4) {
    out[i] = 128
    out[i + 1] = 128
    out[i + 2] = 255
    out[i + 3] = 255
  }
  return out
}

/** A bare or dot-prefixed name is relative to the tileset. Other paths start at the project root. */
export function tilesetImagePath(path: string, image: string): string {
  if (image.includes('/') && !image.startsWith('.')) return image
  return path.slice(0, path.lastIndexOf('/') + 1) + image.replace(/^\.\//, '')
}

/** The sheets a map uses (from its imported terrains and explicit tiles). */
export function sheetsOf(terrains: readonly { source?: string; id: string }[], tiles: readonly string[]): string[] {
  const out = new Set<string>()
  for (const t of terrains) {
    const src = t.source ?? ''
    if (src.includes('#')) out.add(src.slice(0, src.lastIndexOf('#')))
  }
  for (const ref of tiles) {
    if (ref.startsWith('builtin/')) continue
    const cut = ref.lastIndexOf('/')
    if (cut > 0) out.add(ref.slice(0, cut))
  }
  return [...out]
}
