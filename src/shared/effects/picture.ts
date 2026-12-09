/**
 * Particle pictures and pixel-art rules, the pure part (shared by the
 * runtime, the editor, the AI's tools and tests):
 *
 *   - which frame of a picture a particle shows (over its life, one random
 *     frame, or at a fixed speed), mirrored exactly by the particle shader
 *     (runtime/effects/material.ts);
 *   - pixel-art sizes: one picture pixel is one art pixel, and sizes change in
 *     whole steps (2x, 3x when growing; whole pixels when shrinking);
 *   - stepped motion (`pixel.fps`) and quarter-turn rotation for pictures;
 *   - palettes (`pixel.palette`): which colors a palette names, the nearest
 *     palette color (OKLab, so it looks nearest), and the changes that move a
 *     whole effect onto a palette.
 */
import { BUILTIN_PALETTES, builtinPalette } from '../pixel/palettes'
import { rgbToOklab } from '../pixel/color'
import { isImagePath, isSpriteSheetPath } from '../sprite'
import { readField, type EffectRaw, type FieldOp } from './edit'
import { isBuiltinPicture } from './builtin-pictures'
import type { EffectDoc, Gradient, PicturePlayMode } from './format'

// --- picture files ----------------------------------------------------------------------------

/** A pixel art document, a sprite sheet, an image, or one of the engine's own pictures (`builtin:sparkle`). */
export type PictureKind = 'pixel' | 'sheet' | 'image' | 'builtin'

/** What kind of file a picture is, or null when it cannot be one. */
export function pictureKind(path: string): PictureKind | null {
  if (isBuiltinPicture(path)) return 'builtin'
  const lower = path.toLowerCase()
  if (lower.endsWith('.pixel.json')) return 'pixel'
  if (isSpriteSheetPath(lower)) return 'sheet'
  if (isImagePath(lower)) return 'image'
  return null
}

/** Project files an effect reads besides itself (pictures, a palette file): for loading, reloading and exports. */
export function effectFiles(doc: EffectDoc): string[] {
  const out = new Set<string>()
  // Built-in pictures ship inside the engine: no file to load, copy or export.
  for (const e of doc.emitters) if (e.render.picture && !isBuiltinPicture(e.render.picture.file)) out.add(e.render.picture.file)
  const palette = doc.pixel.palette
  if (typeof palette === 'string' && isPaletteFile(palette)) out.add(palette)
  return [...out]
}

// --- frames -----------------------------------------------------------------------------------

export const PLAY_INDEX: Record<PicturePlayMode, number> = { life: 0, random: 1, fps: 2 }

/** Frames per second when neither the effect nor the picture says (classic hand-drawn effect timing). */
export const DEFAULT_PICTURE_FPS = 12

/**
 * The frame (0..frames-1) a particle shows. `life` 0..1 of its life, `lived`
 * seconds since it was born, `rand` its own random number 0..1, `repeats`
 * how many times the frames play over a life (render.frames). The shader
 * computes exactly this.
 */
export function pictureFrame(mode: PicturePlayMode, frames: number, life: number, lived: number, rand: number, fps: number, loop: boolean, repeats = 1): number {
  const n = Math.max(1, Math.floor(frames))
  if (n === 1) return 0
  if (mode === 'random') return Math.min(n - 1, Math.floor(rand * n))
  if (mode === 'fps') {
    const step = Math.floor(Math.max(0, lived) * fps)
    // Looping particles each start on their own frame, so a cloud of coins never spins in step.
    if (loop) return (step + Math.floor(rand * n)) % n
    return Math.min(n - 1, step)
  }
  const t = Math.max(0, life) * Math.max(0.0001, repeats)
  const phase = t - Math.floor(t)
  // The last moment of a single play stays on the last frame (life reaches 1 as it dies).
  if (repeats <= 1 && life >= 1) return n - 1
  return Math.min(n - 1, Math.floor(phase * n))
}

/**
 * Art pixels a picture side of `pixels` takes at relative size `scale` in
 * pixel art: whole multiples when it grows (no uneven pixels), whole pixels
 * when it shrinks, never less than one.
 */
export function pixelSpan(pixels: number, scale: number): number {
  if (!(scale > 0)) return 1
  if (scale >= 1) return pixels * Math.max(1, Math.round(scale))
  return Math.max(1, Math.round(pixels * scale))
}

/** Rotation (radians) snapped to quarter turns: pixel-art pictures never show a rotated grid. */
export function quarterTurn(radians: number): number {
  const q = Math.PI / 2
  return Math.round(radians / q) * q
}

/** Stepped motion: the moment shown for time `t` at `fps` frames per second (0: every moment). */
export function steppedTime(t: number, fps: number | undefined): number {
  if (!fps || fps <= 0) return t
  return Math.floor(t * fps + 1e-9) / fps
}

// --- palettes ---------------------------------------------------------------------------------

/** A palette named by a project file (a pixel document or a pixel style). */
export function isPaletteFile(spec: string): boolean {
  const lower = spec.toLowerCase()
  return lower.endsWith('.pixel.json') || lower.endsWith('.pixelstyle.json')
}

export const BUILTIN_PALETTE_NAMES: readonly string[] = BUILTIN_PALETTES.map((p) => p.name)

/** Colors of a built-in palette or a list; null for a project file (loaded by the runtime) or an unknown name. */
export function paletteColors(spec: string | readonly string[] | undefined): string[] | null {
  if (!spec) return null
  if (Array.isArray(spec)) return [...spec]
  if (isPaletteFile(spec as string)) return null
  const builtin = builtinPalette(spec as string)
  return builtin ? builtin.colors.map((c) => c.color.slice(0, 7).toLowerCase()) : null
}

/** A problem with a palette name, or null. */
export function paletteProblem(spec: string | readonly string[] | undefined): string | null {
  if (!spec || Array.isArray(spec)) return null
  if (isPaletteFile(spec as string)) return null
  if (builtinPalette(spec as string)) return null
  return `There is no built-in palette "${spec}". Built-ins: ${BUILTIN_PALETTE_NAMES.join(', ')}; or name a project *.pixel.json or *.pixelstyle.json, or give hex colors.`
}

const HEX6 = /^#?([0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])/i

function hexBytes(hex: string): [number, number, number] {
  const m = HEX6.exec(hex.trim())
  let h = m ? m[1]! : '000000'
  if (h.length === 3) h = [...h].map((c) => c + c).join('')
  const n = parseInt(h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** A palette ready for nearest-color lookups. */
export interface PaletteMatcher {
  colors: string[]
  nearest(hex: string): string
}

export function paletteMatcher(colors: readonly string[]): PaletteMatcher {
  const list = colors.map((c) => {
    const [r, g, b] = hexBytes(c)
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
    return { hex, lab: rgbToOklab(r, g, b) }
  })
  const cache = new Map<string, string>()
  return {
    colors: list.map((c) => c.hex),
    nearest(hex: string): string {
      const key = hex.toLowerCase()
      const hit = cache.get(key)
      if (hit) return hit
      const [r, g, b] = hexBytes(hex)
      const [L, A, B] = rgbToOklab(r, g, b)
      let best = list[0]?.hex ?? key
      let bestD = Infinity
      for (const c of list) {
        const d = (c.lab[0] - L) ** 2 + (c.lab[1] - A) ** 2 + (c.lab[2] - B) ** 2
        if (d < bestD) {
          bestD = d
          best = c.hex
        }
      }
      cache.set(key, best)
      return best
    },
  }
}

function mapGradient(value: unknown, nearest: (hex: string) => string): unknown {
  if (typeof value === 'string') return nearest(value)
  if (!Array.isArray(value)) return value
  return value.map((v) => (typeof v === 'string' ? nearest(v) : Array.isArray(v) && v.length === 2 && typeof v[1] === 'string' ? [v[0], nearest(v[1])] : v))
}

/**
 * The changes that move a whole effect onto a palette (the Palette row, one
 * undo step): `pixel.palette` is set and every color the file writes (colors
 * over life, per-particle palettes, color variation, trails, the main color
 * and the light) becomes its nearest palette color. `spec` undefined clears
 * the palette and leaves the colors as they are.
 */
export function paletteOps(raw: EffectRaw, spec: string | readonly string[] | undefined, colors: readonly string[] | null): FieldOp[] {
  const ops: FieldOp[] = [{ emitter: null, path: ['pixel', 'palette'], value: Array.isArray(spec) ? [...spec] : spec }]
  if (!spec || !colors || colors.length === 0) return ops
  const { nearest } = paletteMatcher(colors)
  const effectColor = (path: string[]) => {
    const value = readField(raw, { emitter: null, path })
    if (typeof value === 'string') ops.push({ emitter: null, path, value: nearest(value) })
  }
  effectColor(['color'])
  effectColor(['light', 'color'])
  effectColor(['impact', 'flash', 'color'])
  const emitters = Array.isArray(raw.emitters) ? raw.emitters : []
  for (const e of emitters) {
    const name = e && typeof e === 'object' && typeof (e as { name?: unknown }).name === 'string' ? (e as { name: string }).name : 'main'
    const read = (path: string[]) => readField(raw, { emitter: name, path })
    const push = (path: string[], value: unknown) => ops.push({ emitter: name, path, value })
    const color = read(['color'])
    // Unwritten color: the default white, which moves to the palette's nearest too.
    push(['color'], mapGradient(color === undefined ? '#ffffff' : (color as Gradient), nearest))
    const palette = read(['palette'])
    if (Array.isArray(palette)) push(['palette'], [...new Set(palette.map((c) => (typeof c === 'string' ? nearest(c) : c)))])
    const variation = read(['colorVariation', 'color'])
    if (typeof variation === 'string') push(['colorVariation', 'color'], nearest(variation))
    const trail = read(['render', 'trail', 'color'])
    if (trail !== undefined) push(['render', 'trail', 'color'], mapGradient(trail, nearest))
    const along = read(['beam', 'colorOverLength'])
    if (along !== undefined) push(['beam', 'colorOverLength'], mapGradient(along, nearest))
  }
  return ops
}
