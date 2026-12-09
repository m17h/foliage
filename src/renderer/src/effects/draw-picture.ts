/**
 * "Draw your own…" for a part of an effect: a small pixel art document to
 * draw the particle in Pixel Studio, started from what the part looks like
 * now (its engine picture, colored over its life, a few frames), sized so
 * one picture pixel is one art pixel of the scene, in the effect's palette
 * when it has one. It has no export of its own: effects read the document
 * itself (and an exported game carries it because the effect names it).
 */
import type { EffectDoc, Emitter } from '@shared/effects/format'
import { rangeMax } from '@shared/effects/format'
import { gradientStops, rgbToHex } from '@shared/effects/curves'
import { effectSlug } from '@shared/effects/edit'
import { paletteColors, paletteMatcher } from '@shared/effects/picture'
import { createPixelDoc, type PixelDoc } from '@shared/pixel/format'
import { ATLAS_WIDTH, particleAtlas, SHAPE_TILES, TILE, ATLAS_COLUMNS } from '@runtime/effects/shapes'

/** Frames a new particle picture starts with. */
export const DRAW_FRAMES = 4

const OUTLINE = '#1b1626'

/** Side of a new picture in pixels: the part's largest particle in art pixels (8 to 32). */
export function pictureSide(emitter: Emitter, pixelsPerUnit: number): number {
  return Math.max(8, Math.min(32, Math.round(rangeMax(emitter.size) * pixelsPerUnit)))
}

const linearToHex = (r: number, g: number, b: number) => {
  const enc = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)
  return rgbToHex([enc(r), enc(g), enc(b)])
}

/** The part's colors over life (hex), at most `count`, from birth to end. */
function lifeColors(emitter: Emitter, count: number): string[] {
  const stops = gradientStops(emitter.color)
  const out: string[] = []
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : i / (count - 1)
    let k = 0
    for (let j = 1; j < stops.length; j++) if (t >= (stops[j - 1]![0] + stops[j]![0]) / 2) k = j
    const s = stops[k]!
    out.push(linearToHex(s[1], s[2], s[3]))
  }
  return out
}

/** A darker shade of a hex color (for the picture's edge). */
function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1, 7), 16)
  const f = (v: number) => Math.round(v * amount)
  return rgbToHex([f((n >> 16) & 255) / 255, f((n >> 8) & 255) / 255, f(n & 255) / 255])
}

/**
 * The document to draw in: `side` x `side`, DRAW_FRAMES frames over the
 * particle's life, the engine picture's silhouette in the part's colors (an
 * edge one shade darker). `palette`: the effect's palette colors, if any.
 */
export function startingPicture(emitter: Emitter, side: number, palette: readonly string[] | null, base: string): PixelDoc {
  const fill = lifeColors(emitter, DRAW_FRAMES)
  const own = [...new Set([...fill, ...fill.map((c) => shade(c, 0.62)), OUTLINE])]
  const colors = palette && palette.length ? [...palette] : own
  const match = paletteMatcher(colors)
  const doc = createPixelDoc({ width: side, height: side, palette: colors.slice(0, 255).map((color, i) => ({ name: `c${i + 1}`, color })), frames: DRAW_FRAMES, frameDuration: 100, base, layers: ['Particle'] })
  doc.export = { ...doc.export, enabled: false }
  doc.pivot = [0.5, 0.5]
  doc.notes = 'A particle picture for an effect: one picture pixel is one art pixel in 2D. Frames play over each particle\'s life (or as the effect\'s Picture settings say).'
  const index = new Map(match.colors.map((c, i) => [c, i + 1]))
  const atlas = particleAtlas()
  const info = SHAPE_TILES[emitter.render.shape]
  const layer = doc.layers[0]!.id
  doc.cels[layer] = Array.from({ length: DRAW_FRAMES }, (_, f) => {
    const tile = info.tile + (info.frames > 1 ? Math.min(info.frames - 1, Math.round((f / DRAW_FRAMES) * info.frames)) : 0)
    const tx = (tile % ATLAS_COLUMNS) * TILE
    const ty = Math.floor(tile / ATLAS_COLUMNS) * TILE
    const body = index.get(match.nearest(fill[f]!)) ?? 1
    const edge = index.get(match.nearest(shade(fill[f]!, 0.62))) ?? body
    // Area average of the tile under each picture pixel.
    const alpha = new Float32Array(side * side)
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        let sum = 0
        let n = 0
        const x0 = Math.floor((x * TILE) / side), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * TILE) / side))
        const y0 = Math.floor((y * TILE) / side), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * TILE) / side))
        for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
          sum += atlas[((ty + sy) * ATLAS_WIDTH + tx + sx) * 4 + 3]! / 255
          n++
        }
        alpha[y * side + x] = n ? sum / n : 0
      }
    }
    const cel = new Uint8Array(side * side)
    for (let i = 0; i < side * side; i++) if (alpha[i]! >= 0.35) cel[i] = alpha[i]! >= 0.6 ? body : edge
    return cel
  })
  return doc
}

/** Where the picture goes: next to the effect, named after it and the part, never over a file. */
export function picturePath(effectPath: string, doc: EffectDoc, emitter: Emitter, taken: ReadonlySet<string>): string {
  const slash = effectPath.lastIndexOf('/')
  const dir = effectPath.startsWith('builtin:') || slash < 0 ? 'effects' : effectPath.slice(0, slash)
  const stem = `${effectSlug(doc.name)}-${effectSlug(emitter.name)}`
  let path = `${dir}/${stem}.pixel.json`
  for (let n = 2; taken.has(path); n++) path = `${dir}/${stem}-${n}.pixel.json`
  return path
}

/** Colors of the effect's palette when it names a built-in or a list (project files: the caller reads them). */
export function effectPaletteColors(doc: EffectDoc): string[] | null {
  return paletteColors(doc.pixel.palette)
}
