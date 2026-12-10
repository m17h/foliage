/**
 * An item's look: the art drawn on a character when it is worn (its row's
 * `worn` field, else its picture). A plain picture is one drawing for every
 * facing; a sprite sheet (a pixel document's export) holds one drawing per
 * facing and piece, found by name (an animation's or a list frame's):
 * `<part>@<facing>`, `<facing>`, `<part>`, else the first frame.
 *
 * `wornColors` recolors it exactly (palette swap: iron, gold and cursed
 * swords share one drawing).
 */
import { frameIndex, isSpriteSheetPath, parseSpriteSheet, sheetFrames } from '../sprite'
import { cropImage, type PixelImage } from '../rig/image'
import type { RigView, Vec2 } from '../rig/format'
import type { RigLoadIO } from '../rig/load'
import { resolveFrom } from '../rig/load'

export interface GearLookFrame {
  image: PixelImage
  /** Grip: the point (image pixels, y down) that goes where the slot says. */
  pivot: Vec2
}

export interface GearLook {
  /** Cache key: the file and its colors. */
  key: string
  path: string
  frames: GearLookFrame[]
  /** Frame index by name (animation names and list frame names). */
  names: Map<string, number>
  /** Project files it was read from (to read it again when one changes). */
  files?: string[]
}

/** A from → to color pair of `wornColors` ("#rrggbb"). */
export type ColorSwap = [string, string]

const HEX6 = /^#[0-9a-f]{6}$/i

/** The pairs of a `wornColors` value (a list of { from, to }, or of [from, to]); bad entries are left out. */
export function colorSwaps(value: unknown): ColorSwap[] {
  if (!Array.isArray(value)) return []
  const out: ColorSwap[] = []
  for (const v of value) {
    const from = Array.isArray(v) ? v[0] : v && typeof v === 'object' ? (v as Record<string, unknown>).from : undefined
    const to = Array.isArray(v) ? v[1] : v && typeof v === 'object' ? (v as Record<string, unknown>).to : undefined
    const norm = (c: unknown) => (typeof c === 'string' && /^#[0-9a-f]{3}$/i.test(c) ? `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}` : c)
    const f = norm(from)
    const t = norm(to)
    if (typeof f === 'string' && typeof t === 'string' && HEX6.test(f) && HEX6.test(t)) out.push([f.toLowerCase(), t.toLowerCase()])
  }
  return out
}

/** The image with exact colors swapped (alpha kept). */
export function recolorImage(image: PixelImage, swaps: readonly ColorSwap[]): PixelImage {
  if (!swaps.length) return image
  const map = new Map<number, [number, number, number]>()
  for (const [from, to] of swaps) {
    const f = parseInt(from.slice(1), 16)
    const t = parseInt(to.slice(1), 16)
    map.set(f, [(t >> 16) & 255, (t >> 8) & 255, t & 255])
  }
  const data = new Uint8ClampedArray(image.data)
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue
    const hit = map.get((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!)
    if (hit) [data[i], data[i + 1], data[i + 2]] = hit
  }
  return { width: image.width, height: image.height, data }
}

/** Opaque colors of a look, most used first (for recoloring by hand). */
export function lookColors(look: GearLook, limit = 24): string[] {
  const counts = new Map<number, number>()
  for (const f of look.frames) {
    const d = f.image.data
    for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 0) {
      const c = (d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!
      counts.set(c, (counts.get(c) ?? 0) + 1)
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([c]) => `#${c.toString(16).padStart(6, '0')}`)
}

/** Key of a look file with its colors. */
export function lookKey(path: string, swaps: readonly ColorSwap[]): string {
  return swaps.length ? `${path}|${swaps.map(([a, b]) => a + b).join('')}` : path
}

/** Reads a look (a picture or a sprite sheet, project-relative). Rejects when it cannot be read. */
export async function loadLook(path: string, io: RigLoadIO, swaps: readonly ColorSwap[] = []): Promise<GearLook> {
  const names = new Map<string, number>()
  const frames: GearLookFrame[] = []
  const files = [path]
  if (isSpriteSheetPath(path)) {
    const parsed = parseSpriteSheet(await io.readText(path))
    if (!parsed.ok) throw new Error(`${path} is not a valid sprite sheet: ${parsed.error}`)
    const sheet = parsed.sheet
    const imagePath = resolveFrom(path, sheet.image)
    if (!imagePath) throw new Error(`${path}: its image is outside the project`)
    const image = await io.readImage(imagePath)
    files.push(imagePath)
    const rects = sheetFrames(sheet, image.width, image.height)
    for (const r of rects) {
      frames.push({ image: recolorImage(cropImage(image, r.x, r.y, r.width, r.height), swaps), pivot: [r.pivot[0] * r.width, (1 - r.pivot[1]) * r.height] })
    }
    if (sheet.frames?.type === 'list') sheet.frames.frames.forEach((f, i) => names.set(f.name, i))
    for (const [name, anim] of Object.entries(sheet.animations)) {
      const i = frameIndex(sheet, anim.frames[0]!, rects.length)
      if (i >= 0 && !names.has(name)) names.set(name, i)
    }
  } else {
    const image = recolorImage(await io.readImage(path), swaps)
    frames.push({ image, pivot: [image.width / 2, image.height / 2] })
  }
  if (!frames.length) throw new Error(`${path} has no frames`)
  return { key: lookKey(path, swaps), path, frames, names, files }
}

/**
 * The drawing of a look for a piece on `part` seen from `view`: `<part>@<view>`, `<view>`, `<part>`,
 * else the first frame. `exact` says whether a drawing named for the facing was found.
 */
export function lookFrame(look: GearLook, part: string, view: RigView | null): { index: number; exact: boolean } {
  const v = view ?? 'right'
  for (const name of [`${part}@${v}`, v]) {
    const i = look.names.get(name)
    if (i !== undefined) return { index: i, exact: true }
  }
  const i = look.names.get(part)
  if (i !== undefined) return { index: i, exact: !look.names.size || ![...look.names.keys()].some((n) => n.includes('@') || isFacingName(n)) }
  // One drawing for every facing (a plain picture, or a sheet without facing names) is as meant.
  return { index: 0, exact: ![...look.names.keys()].some((n) => isFacingName(n) || n.includes('@')) }
}

const FACINGS = new Set(['right', 'down-right', 'down', 'down-left', 'left', 'up-left', 'up', 'up-right'])
function isFacingName(name: string): boolean {
  return FACINGS.has(name)
}
