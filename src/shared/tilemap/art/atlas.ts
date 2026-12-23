/**
 * The built-in tile atlas of a look and view: every picture of every
 * built-in terrain packed into one image (one texture, so a whole chunk of a
 * layer is one draw call), with a normal map made from it for 2D light.
 *
 * Each picture sits in a slot with a 1 px border copied from its own edge
 * (extruded), so sampling never picks up a neighbour in the atlas: no
 * bleeding or seams at any zoom.
 *
 * Built by code on first use (a few hundred milliseconds), the same for a
 * given look and view everywhere (the editor, Play, exported games).
 */
import type { ColorCycle } from '../../color-cycle'
import type { TilemapLook, TilemapView } from '../format'
import { tileLook, type TileLook } from '../look'
import { onPaletteChange, paletteKey, paintedTiles } from '../../kit2d/palette'
import { BUILTIN_TERRAINS, type TerrainSpec } from '../terrains'
import { Img } from './canvas'
import { groundField, tonesOf } from './ground'
import { backWallMask, BLOB_MASKS, darken, E, edgeTile, fenceTile, FRINGE_CORNERS, FRINGE_SIDES, fringeTile, N, organicMask, reduceMask, S, shoreFoam, sideLiquid, sideTile, slopeTiles, W, wallFace, wallTop, type EdgeStyle } from './shapes'
import { decorFrames, objectFrames } from './sprites'

export interface AtlasSlot {
  x: number
  y: number
  w: number
  h: number
}

/** A picture: one or more frames (slots), its size in cells and how many bottom rows draw below. */
export interface AtlasPic {
  frames: number[]
  fps: number
  w: number
  h: number
  below: number
}

export interface TerrainPics {
  id: string
  spec: TerrainSpec
  /** Ground / solid: texture pieces (period x period, row-major) and the edge picture per reduced mask (-1 none). */
  period: number
  full: number[]
  blob: Int32Array
  /** Edge variants (blobs[0] is blob): picked per cell, so no edge repeats along a shore. */
  blobs: Int32Array[]
  /** Painted grass: preferred edge variant by field position (sparse to dense). */
  edgeDensity?: number[]
  /** Painted land only: foam to draw over water, by edge variant and neighbour mask. */
  foam?: number[][]
  /** Pictures of steps drawn as straight diagonals (tilemap/diagonals.ts: `diagonalOf`), and whether the set wants them. */
  diagonals?: { pics: number[]; on: boolean }
  /** Walls and cliffs: face pictures [row][col: single, left end, middle, right end]. */
  face: number[][]
  /** Fences: per NESW bit set (16). */
  links: number[]
  /** Decor and objects: variants. */
  variants: number[]
  /** Slopes. */
  single: number
  /** Side-view slopes: the lip's continuation drawn over the cell under the slope's low end. */
  foot?: number
  /**
   * Side-view natural ground (earth, stone, cave rock, sand): ragged bands of it reaching into a lower
   * neighbour's cell. Per variant: [side (N, E, S, W) * 4 + taper] then 16 + corner (NE, SE, SW, NW).
   */
  fringe?: number[][]
}

/** Side-view grounds that meet each other with a ragged boundary instead of a straight cell edge. */
export const NATURAL_SIDE_GROUND: ReadonlySet<string> = new Set(['earth', 'stone', 'cave', 'sandstone'])
/** Side-view liquids: they fill up to walls and floors and are drawn flat-topped. */
export const SIDE_LIQUIDS: ReadonlySet<string> = new Set(['side-water', 'lava'])

export interface TileAtlas {
  look: TilemapLook
  view: TilemapView
  tile: number
  width: number
  height: number
  pixels: Uint8ClampedArray
  normals: Uint8ClampedArray
  slots: AtlasSlot[]
  pics: AtlasPic[]
  terrains: Map<string, TerrainPics>
  /** Milliseconds it took to build (diagnostics). */
  buildMs: number
  /** The game palette it is drawn in (`paletteKey()`; '' or absent: the kit's colors). Built-in atlases only. */
  palette?: string
  /** Color cycles that come with the art (an outside tileset's `cycles`). */
  cycles?: ColorCycle[]
  /** Corner sets (an outside tileset's `corner16`): which corners [NW, NE, SW, SE] of each picture are its terrain. */
  corners?: ReadonlyMap<number, readonly number[]>
}

const GUTTER = 1

class Packer {
  readonly images: Img[] = []
  readonly pics: AtlasPic[] = []
  private readonly banks = new Map<number, { shapes: Uint8Array[]; foam: number[] }>()

  /** Share the silhouettes across painted land. Three organic banks and one
   * straight one fit in the existing texture, even for a classic atlas. */
  bank(look: TileLook, variant: number) {
    const known = this.banks.get(variant)
    if (known) return known
    const water = tonesOf(look, 'water')
    const shapes: Uint8Array[] = []
    const foam = new Array<number>(256).fill(-1)
    const seed = seedOf('shore') + variant * 7919
    for (const mask of BLOB_MASKS) {
      if (mask === 255) continue
      const shape = organicMask(look.tile, mask, variant < 0 ? 0 : 0.62, seed)
      shapes[mask] = shape
      foam[mask] = this.pic([shoreFoam(look, shape, water, seed + mask)])
    }
    for (let m = 0; m < 256; m++) foam[m] = foam[reduceMask(m)]!
    const bank = { shapes, foam }
    this.banks.set(variant, bank)
    return bank
  }

  slot(img: Img): number {
    this.images.push(img)
    return this.images.length - 1
  }

  pic(frames: Img[], fps = 0, w = 1, h = 1, below = h): number {
    this.pics.push({ frames: frames.map((f) => this.slot(f)), fps, w, h, below })
    return this.pics.length - 1
  }

  /** Shelf-packs every slot into one image. */
  pack(tile: number): { width: number; height: number; pixels: Uint8ClampedArray; slots: AtlasSlot[] } {
    const order = this.images.map((img, i) => ({ img, i })).sort((a, b) => b.img.height - a.img.height || b.img.width - a.img.width)
    const area = this.images.reduce((n, img) => n + (img.width + 2 * GUTTER) * (img.height + 2 * GUTTER), 0)
    let width = 256
    while (width * width < area * 1.15 && width < 4096) width *= 2
    const slots: AtlasSlot[] = new Array(this.images.length)
    let x = 0
    let y = 0
    let shelf = 0
    for (const { img, i } of order) {
      const w = img.width + 2 * GUTTER
      const h = img.height + 2 * GUTTER
      if (x + w > width) {
        x = 0
        y += shelf
        shelf = 0
      }
      slots[i] = { x: x + GUTTER, y: y + GUTTER, w: img.width, h: img.height }
      x += w
      shelf = Math.max(shelf, h)
    }
    y += shelf
    let height = Math.max(tile, 1)
    while (height < y) height *= 2
    const pixels = new Uint8ClampedArray(width * height * 4)
    const put = (px: number, py: number, src: Uint8ClampedArray, si: number) => {
      const o = (py * width + px) * 4
      pixels[o] = src[si]!
      pixels[o + 1] = src[si + 1]!
      pixels[o + 2] = src[si + 2]!
      pixels[o + 3] = src[si + 3]!
    }
    this.images.forEach((img, i) => {
      const s = slots[i]!
      for (let yy = -GUTTER; yy < img.height + GUTTER; yy++) {
        for (let xx = -GUTTER; xx < img.width + GUTTER; xx++) {
          const sx = Math.max(0, Math.min(img.width - 1, xx))
          const sy = Math.max(0, Math.min(img.height - 1, yy))
          put(s.x + xx, s.y + yy, img.data, (sy * img.width + sx) * 4)
        }
      }
    })
    return { width, height, pixels, slots }
  }
}

function edgeStyleOf(spec: TerrainSpec): EdgeStyle {
  switch (spec.art ?? spec.id) {
    case 'grass':
    case 'tall-grass':
      return 'grass'
    case 'snow':
      return 'snow'
    case 'worn':
      return 'dither'
    case 'stone-floor':
    case 'wood-floor':
    case 'bridge':
    case 'carpet':
    case 'cave-back':
    case 'brick-back':
    case 'wood-back':
      return 'hard'
    default:
      return 'soft'
  }
}

function emptyPics(spec: TerrainSpec): TerrainPics {
  const blob = new Int32Array(256).fill(-1)
  return { id: spec.id, spec, period: 1, full: [], blob, blobs: [blob], face: [], links: [], variants: [], single: -1 }
}

let hash = 0
function seedOf(id: string): number {
  hash = 2166136261
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619)
  return (hash >>> 0) % 100000
}

/** Ground fields made while building one atlas (a slope takes its solid ground's field). */
let fieldMemo: Map<string, Img> | null = null
function fieldOf(o: Parameters<typeof groundField>[0]): Img {
  const key = JSON.stringify({ ...o, look: o.look.tile })
  let f = fieldMemo?.get(key)
  if (!f) {
    f = groundField(o)
    fieldMemo?.set(key, f)
  }
  return f
}

function buildTerrain(p: Packer, spec: TerrainSpec, look: TileLook): TerrainPics {
  const t = look.tile
  const rich = t >= 32
  const out = emptyPics(spec)
  const art = spec.art ?? spec.id
  const seed = seedOf(spec.id)
  const tones = tonesOf(look, spec.material)
  const frames = Math.max(1, spec.frames ?? 1)
  const fps = spec.fps ?? 0
  switch (spec.kind) {
    case 'ground':
    case 'solid': {
      // Side-view ground fills big areas: a longer period so stones and strata never line up.
      // Long periods: a field's tufts and patches repeat only every 6 (rich) or 10 (classic) tiles.
      const period = spec.kind === 'solid' ? (rich ? 8 : 10) : rich ? 6 : 10
      out.period = period
      const backdrop = art === 'cave-back' || art === 'brick-back' || art === 'wood-back'
      const fieldArt = art === 'earth' ? 'earth' : art === 'cave-back' ? 'cave' : art === 'brick-back' ? 'bricks' : art === 'side-water' ? 'water' : art
      const fields = Array.from({ length: frames }, (_, f) => {
        let img = fieldOf({ art: fieldArt, look, material: spec.material, size: period * t, seed, frame: f, frames, painted: paintedTiles() })
        if (backdrop) img = darken(img, 0.45)
        return img
      })
      const water = art === 'side-water' || art === 'lava'
      const paintedLand = spec.view === 'top' && paintedTiles() && !spec.water && spec.layer === 'ground'
      const grass = paintedLand && spec.material === 'grass' && frames === 1
      const density: number[] = []
      for (let j = 0; j < period; j++) for (let i = 0; i < period; i++) {
        const pieces = fields.map((field) => field.crop(i * t, j * t, t, t))
        if (grass) {
          // Lit tips measure cover independently of the base shade of a grass variant.
          const pixels = pieces[0]!.data
          const [r, g, b] = tones.light
          let tips = 0
          for (let k = 0; k < pixels.length; k += 4) if (pixels[k] === r && pixels[k + 1] === g && pixels[k + 2] === b) tips++
          density.push(tips)
        }
        if (art === 'side-water') for (const piece of pieces) for (let k = 3; k < piece.data.length; k += 4) piece.data[k] = 200
        out.full.push(p.pic(pieces, fps))
      }
      const lip = spec.kind === 'solid' && spec.material2 ? tonesOf(look, spec.material2) : null
      // Variation terrains (light and dark grass, worn dirt) fade into what they lie on.
      const variation = ['grass-dark', 'grass-light', 'dirt-light', 'path-worn'].includes(spec.id)
      const style: EdgeStyle = variation ? 'dither' : water ? 'rim' : edgeStyleOf(spec)
      const variantCount = spec.kind === 'solid' || frames > 1 || backdrop ? 1 : 3
      // Sample sparse, middling and lush parts of the field, then match the
      // edges to its local density without baking every field piece 47 times.
      const samples: number[] = []
      if (grass) {
        const sorted = density.map((_, i) => i).sort((a, b) => density[a]! - density[b]!)
        for (let v = 0; v < variantCount; v++) samples.push(sorted[Math.floor((v + 0.5) * sorted.length / variantCount)]!)
        const low = density[samples[0]!]!
        const span = Math.max(1, density[samples[variantCount - 1]!]! - low)
        out.edgeDensity = density.map(n => Math.max(0, Math.min(1, (n - low) / span)))
      }
      const liquid = spec.view === 'side' && SIDE_LIQUIDS.has(art)
      // Built back walls (bricks, planks): windows are exactly their cells, with arched tops (rock openings stay organic).
      const backWall = spec.view === 'side' && (art === 'brick-back' || art === 'wood-back')
      // Liquids depend only on their 4 sides: one picture per side combination.
      const liquidPics = new Map<number, number>()
      out.blobs = []
      for (let v = 0; v < variantCount; v++) {
        // Each variant takes its texture from a different piece of the field, so shores do not repeat either.
        const pi = samples[v] ?? (v * 7) % (period * period)
        const shore = paintedLand ? p.bank(look, style === 'hard' ? -1 : v) : null
        if (shore) (out.foam ??= []).push(shore.foam)
        const base = fields.map((field) => field.crop((pi % period) * t, Math.floor(pi / period) * t, t, t))
        const blob = new Int32Array(256).fill(-1)
        for (const mask of BLOB_MASKS) {
          if (mask === 255) {
            blob[mask] = out.full[0]!
            continue
          }
          if (liquid) {
            const sides = mask & (N | E | S | W)
            let pic = liquidPics.get(sides)
            if (pic === undefined) liquidPics.set(sides, (pic = p.pic(base.map((tex, f) => sideLiquid(look, tex, tones, sides, f, art === 'side-water' ? 200 : 255)), fps)))
            blob[mask] = pic
            continue
          }
          const pics = base.map((tex) => {
            if (spec.kind === 'solid') return sideTile(look, tex, tones, lip, mask, seed)
            const img = edgeTile(look, tex, tones, mask, style, seed, v, backWall ? backWallMask(t, mask) : shore?.shapes[mask])
            if (art === 'side-water') for (let k = 3; k < img.data.length; k += 4) if (img.data[k]! > 200) img.data[k] = 200
            return img
          })
          blob[mask] = p.pic(pics, fps)
        }
        for (let m = 0; m < 256; m++) blob[m] = blob[reduceMask(m)]!
        out.blobs.push(blob)
      }
      out.blob = out.blobs[0]!
      if (spec.kind === 'solid' && spec.view === 'side' && NATURAL_SIDE_GROUND.has(art)) {
        // Ragged bands reaching into lower natural neighbours (3 variants, picked per cell, so a long boundary does not repeat).
        out.fringe = []
        for (let v = 0; v < 3; v++) {
          const pi = (v * 11 + 5) % (period * period)
          const tex = fields[0]!.crop((pi % period) * t, Math.floor(pi / period) * t, t, t)
          const set: number[] = []
          for (const side of FRINGE_SIDES) for (let taper = 0; taper < 4; taper++) set.push(p.pic([fringeTile(look, tex, tones, side, taper, seed + v * 131)]))
          for (const corner of FRINGE_CORNERS) set.push(p.pic([fringeTile(look, tex, tones, corner, 0, seed + v * 131)]))
          out.fringe.push(set)
        }
      }
      break
    }
    case 'wall':
    case 'cliff': {
      const cliff = spec.kind === 'cliff'
      const height = spec.height ?? 2
      const topTones = tonesOf(look, spec.material)
      const faceTones = tonesOf(look, spec.material2 ?? spec.material)
      const period = rich ? 4 : 8
      const topField = groundField({ art: cliff ? 'grass' : 'calm', look, material: spec.material, size: period * t, seed })
      const topTex = topField.crop(0, 0, t, t)
      const faceArt = art === 'stone-wall' ? 'bricks' : art === 'wood-wall' ? 'wood' : art === 'plaster-wall' ? 'plaster' : 'rock'
      const faceTex = groundField({ art: faceArt === 'plaster' ? 'snow' : faceArt, look, material: spec.material2 ?? spec.material, size: t, seed: seed + 1 })
      for (const mask of BLOB_MASKS) out.blob[mask] = p.pic([cliff ? edgeTile(look, topTex, topTones, mask, 'grass', seed) : wallTop(look, topTex, topTones, mask, seed)])
      for (let m = 0; m < 256; m++) out.blob[m] = out.blob[reduceMask(m)]!
      out.blobs = [out.blob]
      out.period = period
      out.full = []
      for (let j = 0; j < period; j++) for (let i = 0; i < period; i++) {
        const piece = topField.crop(i * t, j * t, t, t)
        out.full.push(p.pic([cliff ? piece : wallTop(look, piece, topTones, 255, seed)]))
      }
      const style = cliff ? 'cliff' : art === 'wood-wall' ? 'wood' : art === 'plaster-wall' ? 'plaster' : art === 'cave-wall' ? 'rock' : 'stone'
      for (let row = 0; row < height; row++) {
        const cols: number[] = []
        for (let col = 0; col < 4; col++) cols.push(p.pic([wallFace(look, faceTex, faceTones, topTones, row, height, col, style, seed + row * 4 + col)]))
        out.face.push(cols)
      }
      break
    }
    case 'fence': {
      const style = art === 'hedge' ? 'hedge' : art === 'platform' ? 'platform' : art === 'ladder' ? 'ladder' : 'fence'
      const tex = style === 'platform' ? groundField({ art: 'wood', look, material: spec.material, size: t, seed }) : undefined
      for (let bits = 0; bits < 16; bits++) out.links.push(p.pic([fenceTile(look, tones, bits, style, seed + bits, tex)]))
      break
    }
    case 'decor': {
      for (const v of decorFrames(art, look, spec.material, frames, seed, paintedTiles())) out.variants.push(p.pic(v, fps))
      break
    }
    case 'object': {
      const fp = spec.footprint ?? [1, 1]
      for (const v of objectFrames(art, look, spec.material, spec.material2, fp, seed, paintedTiles())) out.variants.push(p.pic(v, fps, fp[0], fp[1], spec.below ?? 1))
      break
    }
    case 'slope': {
      const lip = spec.material2 ? tonesOf(look, spec.material2) : null
      if (spec.view === 'side') {
        // The solid ground's own field, piece by piece like it (the earth in a ramp continues the earth around it).
        const period = rich ? 8 : 10
        const field = fieldOf({ art, look, material: spec.material, size: period * t, seed: seedOf(art) })
        out.period = period
        for (let j = 0; j < period; j++) for (let i = 0; i < period; i++) {
          const made = slopeTiles(look, field.crop(i * t, j * t, t, t), tones, lip, spec.rises ?? 'right', seed + j * period + i)
          out.full.push(p.pic([made.tile]))
          if (i === 0 && j === 0) out.foot = p.pic([made.foot])
        }
        out.single = out.full[0]!
      } else {
        const tex = fieldOf({ art, look, material: spec.material, size: t, seed })
        out.single = p.pic([slopeTiles(look, tex, tones, lip, spec.rises ?? 'right', 9).tile])
      }
      break
    }
  }
  return out
}

/** Normal map of the atlas (OpenGL: green up): ground relief from brightness, raised forms rounded at their edges. */
function normalsOf(width: number, height: number, pixels: Uint8ClampedArray, slots: readonly AtlasSlot[]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < out.length; i += 4) {
    out[i] = 128
    out[i + 1] = 128
    out[i + 2] = 255
    out[i + 3] = 255
  }
  const luma = (x: number, y: number) => {
    const o = (y * width + x) * 4
    return (0.3 * pixels[o]! + 0.59 * pixels[o + 1]! + 0.11 * pixels[o + 2]!) / 255
  }
  const alpha = (x: number, y: number) => pixels[(y * width + x) * 4 + 3]! / 255
  for (const s of slots) {
    const h = (x: number, y: number) => {
      // Clamped inside the slot: tiles meet flat, so no grid shows in the light.
      const cx = Math.max(s.x, Math.min(s.x + s.w - 1, x))
      const cy = Math.max(s.y, Math.min(s.y + s.h - 1, y))
      return luma(cx, cy) * 0.9 + alpha(cx, cy) * 1.4
    }
    for (let y = s.y - GUTTER; y < s.y + s.h + GUTTER; y++) {
      for (let x = s.x - GUTTER; x < s.x + s.w + GUTTER; x++) {
        const dx = h(x + 1, y) - h(x - 1, y)
        const dy = h(x, y + 1) - h(x, y - 1)
        let nx = -dx * 1.6
        let ny = -dy * 1.6
        let nz = 1
        const l = Math.hypot(nx, ny, nz)
        nx /= l
        ny /= l
        nz /= l
        const o = (y * width + x) * 4
        out[o] = Math.round((nx * 0.5 + 0.5) * 255)
        out[o + 1] = Math.round((ny * 0.5 + 0.5) * 255)
        out[o + 2] = Math.round((nz * 0.5 + 0.5) * 255)
        out[o + 3] = 255
      }
    }
  }
  return out
}

const cache = new Map<string, TileAtlas>()

/**
 * The art's version: atlases kept from an earlier session are used only when
 * it matches. Bump it whenever the built-in pictures change (the atlas test
 * checks fingerprints against it, so a change without a bump fails).
 */
export const ATLAS_VERSION = 10

/** Cache key of a built-in atlas: look, view and the active game palette (kit2d/palette.ts). */
export const builtinAtlasKey = (look: TilemapLook, view: TilemapView, palette = paletteKey()) => `${look}|${view}|${palette}`

/** Both sides of Play must agree on the art version and active palette. */
export const atlasPreviewKey = (look: TilemapLook, view: TilemapView) => `${ATLAS_VERSION}:${builtinAtlasKey(look, view)}`

// Atlases of another palette are not drawn again once it changed (their textures go with the views that used them).
onPaletteChange(() => {
  for (const key of [...cache.keys()]) if (!key.endsWith(`|${paletteKey()}`)) cache.delete(key)
})

/** Is the built-in atlas of a look and view (in the active palette) in this page already (no building)? */
export function builtinAtlasReady(look: TilemapLook, view: TilemapView): boolean {
  return cache.has(builtinAtlasKey(look, view))
}

/** Keeps an atlas made elsewhere (a worker, or an earlier session) as this page's built-in one. */
export function rememberBuiltinAtlas(atlas: TileAtlas): void {
  cache.set(builtinAtlasKey(atlas.look, atlas.view, atlas.palette ?? ''), atlas)
}

/** The built-in atlas of a look and view in the active palette (built once per page; see the runtime's atlas cache for getting it without a stall). */
export function builtinAtlas(look: TilemapLook, view: TilemapView): TileAtlas {
  const key = builtinAtlasKey(look, view)
  let atlas = cache.get(key)
  if (atlas) return atlas
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const tl = tileLook(look)
  const p = new Packer()
  const terrains = new Map<string, TerrainPics>()
  fieldMemo = new Map()
  try {
    for (const spec of BUILTIN_TERRAINS) if (spec.view === view) terrains.set(spec.id, buildTerrain(p, spec, tl))
  } finally {
    fieldMemo = null
  }
  const packed = p.pack(tl.tile)
  const normals = normalsOf(packed.width, packed.height, packed.pixels, packed.slots)
  atlas = {
    look,
    view,
    tile: tl.tile,
    width: packed.width,
    height: packed.height,
    pixels: packed.pixels,
    normals,
    slots: packed.slots,
    pics: p.pics,
    terrains,
    buildMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started),
    palette: paletteKey(),
  }
  cache.set(key, atlas)
  return atlas
}
