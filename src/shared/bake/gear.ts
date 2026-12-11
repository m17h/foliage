/**
 * Gear on baked characters (docs/design/2026-12-10-baked-gear.md), the pure
 * part: where a recipe's gear layers live, which items a recipe bakes, the
 * depth of every finished pixel, hiding an item where the body is in front,
 * depth in a PNG, and composing worn layers over the character's sheet.
 *
 * A layer is laid out exactly like the character's sheet (same frame grid and
 * order), so composing is pixel for pixel over whole images.
 */
import { z } from 'zod'
import { oklabToRgb, rgbToOklab } from '../pixel/color'
import { formatField } from '../naming'
import { KIND_OUTLINE, type ShadedFrame } from './shade'
import { KIND_SMEAR, KIND_STROKE, type FrameOverlay } from './marks'
import type { Cells } from './resolve'
import { baseOf, dirOf, resolveFromRecipe, type BakeRecipe } from './recipe'

export const BAKED_GEAR_FORMAT = 'foliage.bakedGear'
export const BAKED_GEAR_VERSION = 1
/** Bumped when a layer's pixels change for the same inputs (old layers are baked again once). */
export const GEAR_PIPELINE_VERSION = 1

// --- files -------------------------------------------------------------------------------------

export const BakedGearLayerSchema = z.strictObject({
  slot: z.string().min(1).max(80),
  /** "table/id" of the game data. */
  item: z.string().min(1).max(160),
  /** The worn model it was baked from (project path). */
  model: z.string().min(1).max(400),
  /** Files, relative to the index. */
  image: z.string().min(1).max(300),
  normalMap: z.string().min(1).max(300),
  depth: z.string().min(1).max(300),
  /** What the layer was made from; a different one means bake again. */
  baked: z.string().max(120),
  /** Drawings where some of the item shows (0 means it is hidden or outside everywhere). */
  shown: z.number().int().min(0).optional(),
  /** Drawings of the sheet (drawn directions). */
  drawings: z.number().int().min(0).optional(),
})
export type BakedGearLayer = z.infer<typeof BakedGearLayerSchema>

export const BakedGearIndexSchema = z.strictObject({
  format: formatField(BAKED_GEAR_FORMAT),
  version: z.literal(BAKED_GEAR_VERSION).default(BAKED_GEAR_VERSION),
  /** The character's sheet (relative to the index). */
  sheet: z.string().min(1).max(300),
  /** Frame size every layer shares with the sheet. */
  frameWidth: z.number().int().positive(),
  frameHeight: z.number().int().positive(),
  /** Camera distance the depth images are measured from (meters; depth = this + stored offset). */
  layers: z.array(BakedGearLayerSchema).max(512).default([]),
})
export type BakedGearIndex = z.infer<typeof BakedGearIndexSchema>

export function parseBakedGearIndex(text: string): { ok: true; index: BakedGearIndex } | { ok: false; error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  const parsed = BakedGearIndexSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ') }
  return { ok: true, index: parsed.data }
}

export function serializeBakedGearIndex(index: BakedGearIndex): string {
  const { layers, ...rest } = BakedGearIndexSchema.parse(index)
  const head = JSON.stringify({ ...rest, format: BAKED_GEAR_FORMAT, version: BAKED_GEAR_VERSION }, null, 2).replace(/\n}$/, '')
  return `${head},\n  "layers": [${layers.length ? `\n${layers.map((l) => `    ${JSON.stringify(l)}`).join(',\n')}\n  ` : ''}]\n}\n`
}

/** The gear index of a recipe's sheet (project path): recorded, else `<sheet>.gear.json` beside the sheet. */
export function gearIndexPath(recipePath: string, recipe: Pick<BakeRecipe, 'outputs'>, sheetPath: string): string {
  if (recipe.outputs?.gear) {
    const at = resolveFromRecipe(recipePath, recipe.outputs.gear)
    if (at) return at
  }
  return gearIndexForSheet(sheetPath)
}

/** `assets/sprites/hero.sprite.json` -> `assets/sprites/hero.gear.json`. */
export function gearIndexForSheet(sheetPath: string): string {
  const dir = dirOf(sheetPath)
  const stem = baseOf(sheetPath).replace(/\.sprite\.json$/i, '').replace(/\.json$/i, '')
  return `${dir ? dir + '/' : ''}${stem}.gear.json`
}

/** A file name part from a slot or item ("main-hand", "weapons/iron-sword" -> "weapons--iron-sword"). */
export function fileSafe(text: string): string {
  return text.replace(/[\\/]+/g, '--').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80) || 'item'
}

/** A layer's three files, relative to the index: `<stem>.gear/<slot>--<table>--<id>.png` and friends. */
export function gearLayerFiles(indexPath: string, slot: string, item: string): { image: string; normalMap: string; depth: string } {
  const folder = `${baseOf(indexPath).replace(/\.json$/i, '')}`
  const stem = `${folder}/${fileSafe(slot)}--${fileSafe(item)}`
  return { image: `${stem}.png`, normalMap: `${stem}.normal.png`, depth: `${stem}.depth.png` }
}

/** "slot=table/id" entries of a recipe's `gear` list (bad entries are left out). */
export function recipeGearEntries(list: readonly string[]): { slot: string; item: string }[] {
  const out: { slot: string; item: string }[] = []
  for (const entry of list) {
    const at = entry.indexOf('=')
    if (at <= 0) continue
    const slot = entry.slice(0, at).trim()
    const item = entry.slice(at + 1).trim()
    if (slot && item.includes('/')) out.push({ slot, item })
  }
  return out
}

/** Whether a recipe bakes gear at all (`gear: false` does not; models without a skeleton do not by default). */
export function recipeWantsGear(recipe: Pick<BakeRecipe, 'gear'>, skinned: boolean): boolean {
  if (recipe.gear === false) return false
  if (Array.isArray(recipe.gear)) return recipe.gear.length > 0
  return skinned
}

/** Whether a changed file is a model sidecar (its `gear` moves items without changing the character). */
export function gearDependsOn(path: string): boolean {
  return path.toLowerCase().endsWith('.motion.json')
}

/**
 * What a model file contributes to the character's fingerprint: a sidecar
 * without its `gear` (null: hash the bytes, as before gear existed).
 */
export function sidecarHashText(file: string, bytes: Uint8Array): string | null {
  if (!gearDependsOn(file)) return null
  try {
    const raw = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>
    if (!raw || typeof raw !== 'object' || !('gear' in raw)) return null
    const { gear: _gear, ...rest } = raw
    void _gear
    return JSON.stringify(rest)
  } catch {
    return null
  }
}

// --- depth ---------------------------------------------------------------------------------------

/** How far behind its owner an outline or line pixel counts (meters): a surface at the same place wins. */
export const LINE_PUSH = 0.035

/**
 * Depth (meters from the camera plane) of every finished pixel of a drawing,
 * 0 where it is empty or unknown: fill, highlight, line and eye pixels the
 * surface's; outline pixels their nearest covered neighbour's pushed back a
 * little; strokes along their line; smears far behind (anything covers them).
 */
export function frameDepth(frame: ShadedFrame, cells: Cells, overlay: FrameOverlay | null = null): Float32Array {
  const { width: w, height: h } = frame
  const n = w * h
  const out = new Float32Array(n)
  let far = 0
  for (let i = 0; i < n; i++) if (cells.depth[i]! > far) far = cells.depth[i]!
  const strokes = overlay?.strokes ?? []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const k = frame.kind[i]!
      if (!k) continue
      if (k === KIND_STROKE && strokes.length) {
        out[i] = strokeDepth(strokes, x + 0.5, y + 0.5)
        continue
      }
      if (k === KIND_SMEAR) {
        out[i] = (far || 1) + 10
        continue
      }
      const d = cells.cls[i] ? cells.depth[i]! : 0
      if (k !== KIND_OUTLINE && d > 0) {
        out[i] = d
        continue
      }
      // Outline (or a pixel the clean-ups or flicker repair filled): the nearest covered neighbour's.
      let best = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((!dx && !dy) || x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h) continue
          const j = (y + dy) * w + x + dx
          const dj = cells.cls[j] ? cells.depth[j]! : 0
          if (dj > 0 && (!best || dj < best)) best = dj
        }
      }
      out[i] = best ? best + (k === KIND_OUTLINE ? LINE_PUSH : 0) : 0
    }
  }
  return out
}

function strokeDepth(strokes: NonNullable<FrameOverlay['strokes']>, px: number, py: number): number {
  let best = Infinity
  let depth = 0
  for (const s of strokes) {
    const vx = s.x1 - s.x0
    const vy = s.y1 - s.y0
    const len2 = vx * vx + vy * vy
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - s.x0) * vx + (py - s.y0) * vy) / len2)) : 0
    const dx = s.x0 + vx * t - px
    const dy = s.y0 + vy * t - py
    const d2 = dx * dx + dy * dy
    if (d2 < best) {
      best = d2
      depth = s.d0 + (s.d1 - s.d0) * t
    }
  }
  return depth
}

/**
 * Hides an item's pixels where the body is in front (in place): a pixel
 * stays where the body has none, or where the item is nearer. Returns how
 * many pixels of the item stay. Unknown depths (0) let the item show.
 */
export function occludeByBody(item: ShadedFrame, itemDepth: Float32Array, body: ShadedFrame, bodyDepth: Float32Array): number {
  let kept = 0
  for (let i = 0; i < item.kind.length; i++) {
    if (!item.kind[i]) continue
    const b = body.kind[i] ? bodyDepth[i]! : 0
    const d = itemDepth[i]!
    if (b > 0 && d > 0 && b < d) {
      item.pixels[i] = 0
      item.kind[i] = 0
      item.normal.fill(0, i * 4, i * 4 + 4)
      continue
    }
    kept++
  }
  return kept
}

/** Mirror image of a depth array (frame width `w`). */
export function mirrorDepth(depth: Float32Array, w: number): Float32Array {
  const h = depth.length / w
  const out = new Float32Array(depth.length)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = depth[y * w + (w - 1 - x)]!
  return out
}

/** Depth stored as 16 bits (red high, green low) in half-millimeters around `ref`; alpha 0 where unknown. */
export function encodeDepth(depth: Float32Array, ref: number): Uint8Array {
  const out = new Uint8Array(depth.length * 4)
  for (let i = 0; i < depth.length; i++) {
    const d = depth[i]!
    if (!(d > 0)) continue
    const v = Math.max(1, Math.min(65535, Math.round((d - ref) * 2000) + 32768))
    out[i * 4] = v >> 8
    out[i * 4 + 1] = v & 255
    out[i * 4 + 3] = 255
  }
  return out
}

/** The stored value of a depth pixel (larger = farther), 0 where unknown. */
export const depthValue = (rgba: Uint8Array | Uint8ClampedArray, i: number): number => (rgba[i * 4 + 3]! ? (rgba[i * 4]! << 8) | rgba[i * 4 + 1]! : 0)

// --- composing ----------------------------------------------------------------------------------

export interface GearLayerPixels {
  rgba: Uint8Array | Uint8ClampedArray
  normal: Uint8Array | Uint8ClampedArray | null
  depth: Uint8Array | Uint8ClampedArray | null
}

/**
 * Lays worn layers over a character's sheet (whole images of one size, in
 * place): at each pixel the nearest item pixel wins (items already know where
 * the body is in front of them), else the body stays. Returns how many pixels
 * changed.
 */
export function composeGear(image: Uint8Array | Uint8ClampedArray, normal: Uint8Array | Uint8ClampedArray | null, layers: readonly GearLayerPixels[]): number {
  if (!layers.length) return 0
  const n = image.length / 4
  let changed = 0
  for (let i = 0; i < n; i++) {
    let win = -1
    let winDepth = Infinity
    for (let l = 0; l < layers.length; l++) {
      const layer = layers[l]!
      if (layer.rgba[i * 4 + 3]! < 8) continue
      const d = layer.depth ? depthValue(layer.depth, i) || 65536 : 65536 + l
      if (win < 0 || d < winDepth) {
        win = l
        winDepth = d
      }
    }
    if (win < 0) continue
    const layer = layers[win]!
    const o = i * 4
    image[o] = layer.rgba[o]!
    image[o + 1] = layer.rgba[o + 1]!
    image[o + 2] = layer.rgba[o + 2]!
    image[o + 3] = layer.rgba[o + 3]!
    if (normal) {
      if (layer.normal && layer.normal[o + 3]) {
        normal[o] = layer.normal[o]!
        normal[o + 1] = layer.normal[o + 1]!
        normal[o + 2] = layer.normal[o + 2]!
        normal[o + 3] = layer.normal[o + 3]!
      } else {
        normal[o] = 128
        normal[o + 1] = 128
        normal[o + 2] = 255
        normal[o + 3] = 255
      }
    }
    changed++
  }
  return changed
}

// --- recolors -----------------------------------------------------------------------------------

const parseHex = (hex: string): [number, number, number] | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const v = parseInt(m[1]!, 16)
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

/**
 * Recolors a baked layer (in place) by `[from, to]` swaps (an item's `wornColors`): a color equal to
 * a `from` becomes its `to` exactly; other colors near a `from` in hue (the
 * tones of its ramp: shadows, highlights, its outline) move with it, keeping
 * their lightness steps, so an iron sword becomes a gold one fully shaded.
 */
export function recolorBaked(rgba: Uint8Array | Uint8ClampedArray, swaps: readonly (readonly [string, string])[]): void {
  const pairs = swaps.map(([from, to]) => ({ from: parseHex(from), to: parseHex(to) })).filter((p): p is { from: [number, number, number]; to: [number, number, number] } => !!p.from && !!p.to)
  if (!pairs.length) return
  const labs = pairs.map((p) => ({ from: rgbToOklab(...p.from), to: rgbToOklab(...p.to), exactFrom: p.from, exactTo: p.to }))
  const memo = new Map<number, number>()
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3]! < 8) continue
    const key = (rgba[i]! << 16) | (rgba[i + 1]! << 8) | rgba[i + 2]!
    let out = memo.get(key)
    if (out === undefined) {
      out = key
      const r = rgba[i]!
      const g = rgba[i + 1]!
      const b = rgba[i + 2]!
      const exact = labs.find((p) => p.exactFrom[0] === r && p.exactFrom[1] === g && p.exactFrom[2] === b)
      if (exact) out = (exact.exactTo[0] << 16) | (exact.exactTo[1] << 8) | exact.exactTo[2]
      else {
        const lab = rgbToOklab(r, g, b)
        let best: (typeof labs)[number] | null = null
        let bestD = Infinity
        for (const p of labs) {
          // Same family: close in hue and colorfulness (a, b), any lightness within a ramp's reach.
          const dab = Math.hypot(lab[1] - p.from[1], lab[2] - p.from[2])
          const dl = Math.abs(lab[0] - p.from[0])
          const d = dab + dl * 0.25
          if (dab < 0.06 + 0.25 * Math.hypot(p.from[1], p.from[2]) && dl < 0.45 && d < bestD) [best, bestD] = [p, d]
        }
        if (best) {
          const L = Math.max(0, Math.min(1, best.to[0] + (lab[0] - best.from[0]) * (best.to[0] > 0.05 ? Math.min(1.4, best.to[0] / Math.max(0.05, best.from[0])) : 1)))
          const chroma = Math.hypot(best.from[1], best.from[2]) > 0.02 ? Math.hypot(lab[1], lab[2]) / Math.hypot(best.from[1], best.from[2]) : 1
          const rgb = oklabToRgb(L, best.to[1] * Math.min(1.6, chroma), best.to[2] * Math.min(1.6, chroma))
          out = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2]
        }
      }
      memo.set(key, out)
    }
    rgba[i] = (out >> 16) & 255
    rgba[i + 1] = (out >> 8) & 255
    rgba[i + 2] = out & 255
  }
}
