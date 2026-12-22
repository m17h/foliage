/**
 * Pixel art documents (`<name>.pixel.json`): layered, animated, indexed
 * pixel art kept in the project and edited by the user (Pixel Studio) and by
 * agents (engine tools, paint scripts).
 *
 * Storage: ONE file holds everything (metadata and every cel's pixels), so
 * pixel data and metadata can never disagree, and the existing atomic write
 * (temp file + rename) makes every save all-or-nothing: an interrupted save
 * leaves the previous version intact. Cels are indexed bytes (one palette
 * index per pixel), zlib-compressed and base64-encoded, one cel per line, so
 * a change to one frame of one layer changes one line in git. A cel equal to
 * an earlier frame of the same layer is stored as "=<frame>".
 *
 * Saving also writes the export (flattened sprite sheet PNG, `*.sprite.json`,
 * optional normal map) next to the document; see `export.ts`. Exports are
 * derived files: the document never depends on them to load, and they are
 * rewritten whenever they differ from what the document produces.
 *
 * Pixel values: 0 is transparent; n (1..255) is `palette[n - 1]`. Palette
 * indices shown to users and agents are these pixel values.
 */
import { z } from 'zod'
import { formatField } from '../naming'
import { base64ToBytes, bytesToBase64 } from './base64'
import { isHexColor, parseHex, toHex, type Rgba } from './color'
import { deflate, inflate } from './zlib'
import { CYCLE_MODES, DEFAULT_CYCLE_SPEED, type CycleMode } from '../color-cycle'

export const PIXEL_FILE_SUFFIX = '.pixel.json'
export const PIXEL_FORMAT = 'foliage.pixel'
export const PIXEL_VERSION = 1

export const PIXEL_LIMITS = {
  maxSize: 1024,
  maxLayers: 64,
  maxFrames: 256,
  maxColors: 255,
  maxAnimations: 256,
  maxScripts: 64,
  maxScriptLength: 500_000,
  maxTags: 16,
} as const

export const BLEND_MODES = ['normal', 'multiply', 'screen', 'add', 'overlay'] as const
export type BlendMode = (typeof BLEND_MODES)[number]

import { GRID_KEEP, GRID_TRANSPARENT, assignKeys } from './keys'
export { GRID_KEEP, GRID_TRANSPARENT, assignKeys }

export interface PaletteColor {
  name: string
  color: Rgba
  /** Single character used for this color in text grids (unique, never "." or "~"). */
  key: string
}

/** Palette indices (pixel values) from darkest to lightest. */
export interface Ramp {
  name: string
  colors: number[]
  /**
   * The ramp's colors move along it over time (color cycling: water, lava,
   * runes; shared/color-cycle.ts). Pixels drawn in its colors, in order, flow
   * from the first color towards the last (`reverse`: the other way). Saved
   * into the exported sheet's `cycles`.
   */
  cycle?: RampCycle
}

/** How a ramp cycles its colors (see `Ramp.cycle`). */
export interface RampCycle {
  /** Steps per second. */
  speed: number
  mode: CycleMode
  /** 0 steady .. 1 very uneven timing (fire). */
  unevenness: number
  /** Blend between steps (rarely right for pixel art). */
  smooth: boolean
  /** Flow from the last color towards the first. */
  reverse: boolean
  /** Off: kept, but the colors stay as drawn. */
  on: boolean
}

/** A ramp's cycle with every setting filled in. */
export function rampCycle(partial: Partial<RampCycle> = {}): RampCycle {
  return {
    speed: Math.max(0, Math.min(60, partial.speed ?? DEFAULT_CYCLE_SPEED)),
    mode: partial.mode && CYCLE_MODES.includes(partial.mode) ? partial.mode : 'loop',
    unevenness: Math.max(0, Math.min(1, partial.unevenness ?? 0)),
    smooth: partial.smooth ?? false,
    reverse: partial.reverse ?? false,
    on: partial.on ?? true,
  }
}

export interface PixelLayer {
  id: string
  name: string
  visible: boolean
  /** 0..1 */
  opacity: number
  blend: BlendMode
  locked: boolean
  /**
   * Who locked it: "ai" when Claude locked it (Claude may unlock it again).
   * Absent means the user (older documents too): only the user can unlock it.
   */
  lockedBy?: 'ai'
  /** Free tags, e.g. "part:arm-left", "reference", "noexport". */
  tags: string[]
}

export interface PixelFrame {
  /** Milliseconds this frame shows. */
  duration: number
  /** The user approved this frame: Claude may not change it (the user still can). */
  approved?: boolean
}

export interface PixelAnimation {
  name: string
  /** First and last frame index (inclusive). */
  from: number
  to: number
  loop: boolean
  direction: 'forward' | 'pingpong'
  /** The user approved the whole animation: Claude may not change its frames or the tag. */
  approved?: boolean
}

export interface PixelScript {
  id: string
  name: string
  /** JavaScript run in the paint-script sandbox. */
  source: string
  seed: number
  /** Layers this script drew last time it ran. */
  layers: string[]
  /** Shared paint modules (`*.paint.js` project paths) evaluated before the script. */
  uses: string[]
}

export interface PixelExportSettings {
  /** Write the export on every save. */
  enabled: boolean
  /** Paths relative to the document's folder. */
  image: string
  sheet: string
  /** Normal map image; null for none. */
  normalMap: string | null
  pixelsPerUnit: number
  /** Frames per row in the sheet; 0 picks a layout that keeps the image roughly square. */
  columns: number
  /** Normal map shape: bevel width in pixels, how much brightness adds relief, overall strength. */
  normal: { bevel: number; detail: number; strength: number }
  /** Directional sheets: show missing left-facing directions by mirroring the right-facing ones (default true; false for handed characters). */
  mirror?: boolean
  /** Write only the image (and normal map), no `*.sprite.json`: for images used as they are, like the parts of a layered character. */
  imageOnly?: boolean
}

/**
 * A reference image (a sketch, a painting, an AI picture) kept with the
 * document but never exported. `crop` (in image pixels, null = whole image)
 * maps onto the canvas rectangle `x, y, width, height` (canvas pixels), so
 * previews and comparisons line the two up exactly.
 */
export interface PixelReference {
  id: string
  /** Image path relative to the document's folder. */
  image: string
  visible: boolean
  opacity: number
  crop: { x: number; y: number; w: number; h: number } | null
  x: number
  y: number
  width: number
  height: number
  /** Frame the reference belongs to (null: every frame). */
  frame: number | null
}

export interface PixelDoc {
  width: number
  height: number
  palette: PaletteColor[]
  ramps: Ramp[]
  layers: PixelLayer[]
  frames: PixelFrame[]
  /** Pixels per layer id, one entry per frame (null: empty). Treated as immutable: edits replace arrays. */
  cels: Record<string, (Uint8Array | null)[]>
  animations: PixelAnimation[]
  /** Point that sits on the entity position, [0,0] bottom-left .. [1,1] top-right (like sprite sheets). */
  pivot: [number, number]
  /** Where light comes from, as a direction in image space: [-1, -1] is top-left. */
  light: [number, number]
  export: PixelExportSettings
  references: PixelReference[]
  scripts: PixelScript[]
  /** Free notes (style rules, what the art is for). */
  notes: string
}

// --- helpers -------------------------------------------------------------------------------

export function isPixelDocPath(path: string): boolean {
  return path.toLowerCase().endsWith(PIXEL_FILE_SUFFIX)
}

/** "art/hero.pixel.json" -> "hero". */
export function pixelDocBaseName(path: string): string {
  const name = path.replaceAll('\\', '/').split('/').pop() ?? path
  return name.slice(0, name.length - PIXEL_FILE_SUFFIX.length) || 'art'
}

export function defaultExport(base: string, normalMap = false, pixelsPerUnit = 16): PixelExportSettings {
  return {
    enabled: true,
    image: `${base}.png`,
    sheet: `${base}.sprite.json`,
    normalMap: normalMap ? `${base}_n.png` : null,
    pixelsPerUnit,
    columns: 0,
    normal: { bevel: 2, detail: 0.35, strength: 2.2 },
  }
}

let idCounter = 0
/** Short layer/script id, unique within a document. */
export function newId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  for (let n = used.size + 1; ; n++) {
    const id = `${prefix}${n}`
    if (!used.has(id)) return id
    if (n > 100_000) return `${prefix}${Date.now().toString(36)}${idCounter++}`
  }
}

export function createPixelDoc(options: {
  width: number
  height: number
  palette?: { name: string; color: string | Rgba; key?: string }[]
  ramps?: Ramp[]
  layers?: string[]
  frames?: number
  frameDuration?: number
  base?: string
  normalMap?: boolean
  pixelsPerUnit?: number
  pivot?: [number, number]
}): PixelDoc {
  const width = clampInt(options.width, 1, PIXEL_LIMITS.maxSize)
  const height = clampInt(options.height, 1, PIXEL_LIMITS.maxSize)
  const colors = (options.palette ?? []).slice(0, PIXEL_LIMITS.maxColors)
  const keys = assignKeys(colors)
  const palette: PaletteColor[] = colors.map((c, i) => ({
    name: c.name,
    color: typeof c.color === 'string' ? parseHex(c.color) : c.color,
    key: keys[i]!,
  }))
  const layerNames = options.layers?.length ? options.layers : ['Layer 1']
  const layers: PixelLayer[] = layerNames.map((name, i) => ({ id: `l${i + 1}`, name, visible: true, opacity: 1, blend: 'normal', locked: false, tags: [] }))
  const frameCount = clampInt(options.frames ?? 1, 1, PIXEL_LIMITS.maxFrames)
  const frames = Array.from({ length: frameCount }, () => ({ duration: clampInt(options.frameDuration ?? 100, 10, 60_000) }))
  const cels: PixelDoc['cels'] = {}
  for (const layer of layers) cels[layer.id] = frames.map(() => null)
  return {
    width,
    height,
    palette,
    ramps: options.ramps ?? [],
    layers,
    frames,
    cels,
    animations: [],
    pivot: options.pivot ?? [0.5, 0],
    light: [-1, -1],
    export: defaultExport(options.base ?? 'art', options.normalMap ?? false, options.pixelsPerUnit ?? 16),
    references: [],
    scripts: [],
    notes: '',
  }
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(Number.isFinite(v) ? v : lo)))
}

/** RGBA of every pixel value as packed numbers: lut[0] = transparent, lut[n] = palette[n-1]. */
export function paletteLut(palette: readonly PaletteColor[]): Uint32Array {
  const lut = new Uint32Array(256)
  palette.forEach((p, i) => {
    lut[i + 1] = ((p.color[0] << 24) | (p.color[1] << 16) | (p.color[2] << 8) | p.color[3]) >>> 0
  })
  return lut
}

export function layerById(doc: PixelDoc, id: string): PixelLayer | undefined {
  return doc.layers.find((l) => l.id === id)
}

export function celOf(doc: PixelDoc, layerId: string, frame: number): Uint8Array | null {
  return doc.cels[layerId]?.[frame] ?? null
}

// --- file schema ------------------------------------------------------------------------------

const Hex = z.string().refine(isHexColor, 'must be a hex color like #3b8f86')
const finite = z.number()

const FileSchema = z.object({
  format: formatField(PIXEL_FORMAT),
  version: z.number().int().min(1).max(PIXEL_VERSION).default(PIXEL_VERSION),
  width: z.number().int().min(1).max(PIXEL_LIMITS.maxSize),
  height: z.number().int().min(1).max(PIXEL_LIMITS.maxSize),
  palette: z.array(z.object({ name: z.string().max(60).catch('color'), color: Hex, key: z.string().max(4).optional() })).default([]),
  ramps: z.array(z.object({
    name: z.string().max(60),
    colors: z.array(z.number().int().min(1).max(255)).max(32),
    cycle: z.object({
      speed: finite.min(0).max(60).catch(8).default(8),
      mode: z.enum(CYCLE_MODES).catch('loop').default('loop'),
      unevenness: finite.min(0).max(1).catch(0).default(0),
      smooth: z.boolean().catch(false).default(false),
      reverse: z.boolean().catch(false).default(false),
      on: z.boolean().catch(true).default(true),
    }).optional().catch(undefined),
  })).catch([]).default([]),
  layers: z.array(z.object({
    id: z.string().min(1).max(40),
    name: z.string().max(80).catch('Layer'),
    visible: z.boolean().catch(true).default(true),
    opacity: finite.min(0).max(1).catch(1).default(1),
    blend: z.enum(BLEND_MODES).catch('normal').default('normal'),
    locked: z.boolean().catch(false).default(false),
    lockedBy: z.literal('ai').optional().catch(undefined),
    tags: z.array(z.string().min(1).max(60)).max(PIXEL_LIMITS.maxTags).catch([]).default([]),
    cels: z.array(z.string()).default([]),
  })).min(1).max(PIXEL_LIMITS.maxLayers),
  frames: z.array(z.object({ duration: finite.min(10).max(60_000).catch(100).default(100), approved: z.boolean().optional().catch(undefined) })).min(1).max(PIXEL_LIMITS.maxFrames),
  animations: z.array(z.object({
    name: z.string().min(1).max(60),
    from: z.number().int().min(0),
    to: z.number().int().min(0),
    loop: z.boolean().catch(true).default(true),
    direction: z.enum(['forward', 'pingpong']).catch('forward').default('forward'),
    approved: z.boolean().optional().catch(undefined),
  })).max(PIXEL_LIMITS.maxAnimations).catch([]).default([]),
  pivot: z.tuple([finite, finite]).catch([0.5, 0]).default([0.5, 0]),
  light: z.tuple([finite, finite]).catch([-1, -1]).default([-1, -1]),
  export: z.object({
    enabled: z.boolean().catch(true).default(true),
    image: z.string().min(1).max(300),
    sheet: z.string().min(1).max(300),
    normalMap: z.string().min(1).max(300).nullable().catch(null).default(null),
    pixelsPerUnit: finite.positive().max(10_000).catch(16).default(16),
    columns: z.number().int().min(0).max(256).catch(0).default(0),
    mirror: z.boolean().optional().catch(undefined),
    normal: z.object({
      bevel: finite.min(0).max(16).catch(2).default(2),
      detail: finite.min(0).max(4).catch(0.35).default(0.35),
      strength: finite.min(0).max(16).catch(2.2).default(2.2),
    }).catch({ bevel: 2, detail: 0.35, strength: 2.2 }).default({ bevel: 2, detail: 0.35, strength: 2.2 }),
    imageOnly: z.boolean().optional().catch(undefined),
  }).optional(),
  references: z.array(z.object({
    id: z.string().min(1).max(40),
    image: z.string().min(1).max(300),
    visible: z.boolean().catch(true).default(true),
    opacity: finite.min(0).max(1).catch(0.5).default(0.5),
    crop: z.object({ x: finite.min(0), y: finite.min(0), w: finite.positive(), h: finite.positive() }).nullable().catch(null).default(null),
    x: finite.catch(0).default(0),
    y: finite.catch(0).default(0),
    width: finite.positive().optional(),
    height: finite.positive().optional(),
    frame: z.number().int().min(0).nullable().catch(null).default(null),
  })).max(16).catch([]).default([]),
  scripts: z.array(z.object({
    id: z.string().min(1).max(40),
    name: z.string().max(80).catch('script'),
    source: z.string().max(PIXEL_LIMITS.maxScriptLength),
    seed: z.number().int().catch(1).default(1),
    layers: z.array(z.string()).max(PIXEL_LIMITS.maxLayers).catch([]).default([]),
    uses: z.array(z.string().min(1).max(300)).max(64).catch([]).default([]),
  })).max(PIXEL_LIMITS.maxScripts).catch([]).default([]),
  notes: z.string().max(20_000).catch('').default(''),
})

export type PixelParseResult =
  | { ok: true; doc: PixelDoc; warnings: string[] }
  | { ok: false; error: string }

const CEL_PREFIX = 'z'

// Cels are immutable once in a document, so their encoding and hash are computed once.
const encodedCels = new WeakMap<Uint8Array, string>()
const celHashes = new WeakMap<Uint8Array, number>()

export function encodeCel(cel: Uint8Array): string {
  let text = encodedCels.get(cel)
  if (text === undefined) {
    text = CEL_PREFIX + bytesToBase64(deflate(cel, { level: 6 }))
    encodedCels.set(cel, text)
  }
  return text
}

/** FNV-1a hash of a cel (cached). */
export function celHash(cel: Uint8Array): number {
  let h = celHashes.get(cel)
  if (h === undefined) {
    h = 0x811c9dc5
    for (let i = 0; i < cel.length; i++) h = Math.imul(h ^ cel[i]!, 0x01000193)
    h >>>= 0
    celHashes.set(cel, h)
  }
  return h
}

export function decodeCel(text: string, size: number): Uint8Array {
  if (!text.startsWith(CEL_PREFIX)) throw new Error('unknown cel encoding')
  const bytes = inflate(base64ToBytes(text.slice(1)), size, size)
  if (bytes.length !== size) throw new Error(`cel has ${bytes.length} pixels, expected ${size}`)
  return bytes
}

const isEmpty = (cel: Uint8Array) => {
  for (let i = 0; i < cel.length; i++) if (cel[i]) return false
  return true
}

/**
 * Parses a document. Never throws. Lenient where it can be without losing
 * art: missing optional fields get defaults, broken cels become empty (with a
 * warning), unknown fields are ignored. Fails only when the file is not a
 * document at all.
 */
export function parsePixelDoc(text: string, base = 'art'): PixelParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` }
  }
  const parsed = FileSchema.safeParse(raw)
  if (!parsed.success) {
    const error = parsed.error.issues.slice(0, 6).map((i) => `${i.path.length ? i.path.join('.') : '(root)'}: ${i.message}`).join('\n')
    return { ok: false, error }
  }
  const f = parsed.data
  const warnings: string[] = []
  const size = f.width * f.height
  let palette = f.palette
  if (palette.length > PIXEL_LIMITS.maxColors) {
    warnings.push(`The palette had ${palette.length} colors; only the first ${PIXEL_LIMITS.maxColors} were kept.`)
    palette = palette.slice(0, PIXEL_LIMITS.maxColors)
  }
  const keys = assignKeys(palette)
  const layers: PixelLayer[] = []
  const cels: PixelDoc['cels'] = {}
  const seen = new Set<string>()
  for (const layer of f.layers) {
    let id = layer.id
    if (seen.has(id)) {
      id = newId('l', seen)
      warnings.push(`Layer "${layer.name}" had a duplicate id; it is now ${id}.`)
    }
    seen.add(id)
    layers.push({ id, name: layer.name, visible: layer.visible, opacity: layer.opacity, blend: layer.blend, locked: layer.locked, ...(layer.locked && layer.lockedBy ? { lockedBy: layer.lockedBy } : {}), tags: layer.tags })
    const list: (Uint8Array | null)[] = []
    for (let i = 0; i < f.frames.length; i++) {
      const entry = layer.cels[i] ?? ''
      if (!entry) {
        list.push(null)
        continue
      }
      if (entry.startsWith('=')) {
        const ref = Number(entry.slice(1))
        if (Number.isInteger(ref) && ref >= 0 && ref < i) list.push(list[ref] ?? null)
        else {
          warnings.push(`Layer "${layer.name}" frame ${i} referred to frame ${entry.slice(1)}; it was left empty.`)
          list.push(null)
        }
        continue
      }
      try {
        const cel = decodeCel(entry, size)
        let bad = 0
        for (let p = 0; p < cel.length; p++) {
          if (cel[p]! > palette.length) {
            cel[p] = 0
            bad++
          }
        }
        // Loading already has the encoding: saving an untouched cel costs nothing.
        if (!bad) encodedCels.set(cel, entry)
        if (bad) warnings.push(`Layer "${layer.name}" frame ${i} used ${bad} pixels with colors outside the palette; they were cleared.`)
        list.push(isEmpty(cel) ? null : cel)
      } catch (err) {
        warnings.push(`Layer "${layer.name}" frame ${i} could not be read (${(err as Error).message}); it was left empty.`)
        list.push(null)
      }
    }
    if (layer.cels.length > f.frames.length) warnings.push(`Layer "${layer.name}" had cels for ${layer.cels.length} frames; the extra ones were dropped.`)
    cels[id] = list
  }
  const frameCount = f.frames.length
  const animations: PixelAnimation[] = []
  for (const a of f.animations) {
    const from = Math.min(a.from, a.to)
    const to = Math.max(a.from, a.to)
    if (to >= frameCount) {
      warnings.push(`Animation "${a.name}" went past the last frame; it was shortened.`)
      if (from >= frameCount) continue
    }
    if (animations.some((x) => x.name === a.name)) continue
    animations.push({ name: a.name, from, to: Math.min(to, frameCount - 1), loop: a.loop, direction: a.direction, ...(a.approved ? { approved: true } : {}) })
  }
  const ramps: Ramp[] = f.ramps.map((r) => ({ name: r.name, colors: r.colors.filter((c) => c <= palette.length), ...(r.cycle ? { cycle: rampCycle(r.cycle) } : {}) })).filter((r) => r.colors.length)
  const scripts = f.scripts.map((s) => ({ ...s, layers: s.layers.filter((id) => seen.has(id)) }))
  const doc: PixelDoc = {
    width: f.width,
    height: f.height,
    palette: palette.map((p, i) => ({ name: p.name, color: parseHex(p.color), key: keys[i]! })),
    ramps,
    layers,
    frames: f.frames.map((fr) => ({ duration: Math.round(fr.duration), ...(fr.approved ? { approved: true } : {}) })),
    cels,
    animations,
    pivot: f.pivot,
    light: f.light,
    export: f.export ?? defaultExport(base),
    references: f.references.map((r) => ({ ...r, width: r.width ?? f.width, height: r.height ?? f.height })),
    scripts,
    notes: f.notes,
  }
  return { ok: true, doc, warnings }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** Problems that make a document invalid to save (the store refuses such edits). Empty when fine. */
export function validatePixelDoc(doc: PixelDoc): string[] {
  const errors: string[] = []
  if (!Number.isInteger(doc.width) || !Number.isInteger(doc.height) || doc.width < 1 || doc.height < 1 ||
    doc.width > PIXEL_LIMITS.maxSize || doc.height > PIXEL_LIMITS.maxSize) errors.push(`Canvas size must be 1..${PIXEL_LIMITS.maxSize}.`)
  if (doc.palette.length > PIXEL_LIMITS.maxColors) errors.push(`At most ${PIXEL_LIMITS.maxColors} palette colors.`)
  if (!doc.layers.length || doc.layers.length > PIXEL_LIMITS.maxLayers) errors.push(`A document has 1..${PIXEL_LIMITS.maxLayers} layers.`)
  if (!doc.frames.length || doc.frames.length > PIXEL_LIMITS.maxFrames) errors.push(`A document has 1..${PIXEL_LIMITS.maxFrames} frames.`)
  const ids = new Set<string>()
  const size = doc.width * doc.height
  for (const layer of doc.layers) {
    if (ids.has(layer.id)) errors.push(`Duplicate layer id ${layer.id}.`)
    ids.add(layer.id)
    const list = doc.cels[layer.id]
    if (!list || list.length !== doc.frames.length) {
      errors.push(`Layer ${layer.id} must have one cel per frame.`)
      continue
    }
    for (const cel of list) if (cel && cel.length !== size) errors.push(`A cel of layer ${layer.id} has the wrong size.`)
  }
  const keys = new Set<string>()
  for (const p of doc.palette) {
    if ([...p.key].length !== 1 || p.key === GRID_TRANSPARENT || p.key === GRID_KEEP || !p.key.trim()) errors.push(`Palette color "${p.name}" needs a single-character key other than "." and "~".`)
    if (keys.has(p.key)) errors.push(`Palette key "${p.key}" is used twice.`)
    keys.add(p.key)
  }
  for (const a of doc.animations) if (a.from < 0 || a.to >= doc.frames.length || a.from > a.to) errors.push(`Animation "${a.name}" has a bad frame range.`)
  return errors
}

/**
 * Serializes a document: stable key order, one cel per line, identical cels
 * of a layer written once. Deterministic, so unchanged art gives identical text.
 */
export function serializePixelDoc(doc: PixelDoc): string {
  const errors = validatePixelDoc(doc)
  if (errors.length) throw new Error(`Cannot save the pixel document: ${errors.join(' ')}`)
  const j = (v: unknown) => JSON.stringify(v)
  const lines: string[] = ['{']
  const field = (key: string, value: string, last = false) => lines.push(`  ${j(key)}: ${value}${last ? '' : ','}`)
  field('format', j(PIXEL_FORMAT))
  field('version', j(PIXEL_VERSION))
  field('width', j(doc.width))
  field('height', j(doc.height))
  field('palette', doc.palette.length
    ? `[\n${doc.palette.map((p) => `    ${j({ name: p.name, color: toHex(p.color), key: p.key })}`).join(',\n')}\n  ]`
    : '[]')
  field('ramps', doc.ramps.length ? `[\n${doc.ramps.map((r) => `    ${j(r)}`).join(',\n')}\n  ]` : '[]')
  field('frames', `[${doc.frames.map((f) => j({ duration: f.duration, ...(f.approved ? { approved: true } : {}) })).join(', ')}]`)
  field('animations', doc.animations.length ? `[\n${doc.animations.map((a) => `    ${j({ name: a.name, from: a.from, to: a.to, loop: a.loop, direction: a.direction, ...(a.approved ? { approved: true } : {}) })}`).join(',\n')}\n  ]` : '[]')
  field('pivot', j(doc.pivot))
  field('light', j(doc.light))
  field('export', j(doc.export))
  field('references', doc.references.length ? `[\n${doc.references.map((r) => `    ${j(r)}`).join(',\n')}\n  ]` : '[]')
  field('notes', j(doc.notes))
  field('scripts', doc.scripts.length
    ? `[\n${doc.scripts.map((s) => `    ${j({ id: s.id, name: s.name, seed: s.seed, layers: s.layers, uses: s.uses, source: s.source })}`).join(',\n')}\n  ]`
    : '[]')
  const layerTexts = doc.layers.map((layer) => {
    const list = doc.cels[layer.id] ?? []
    const encoded: string[] = []
    list.forEach((cel, i) => {
      if (!cel || isEmpty(cel)) {
        encoded.push('')
        return
      }
      const same = list.findIndex((other, k) => k < i && other && (other === cel || (celHash(other) === celHash(cel) && sameBytes(other, cel))))
      encoded.push(same >= 0 ? `=${same}` : encodeCel(cel))
    })
    const head = j({ id: layer.id, name: layer.name, visible: layer.visible, opacity: layer.opacity, blend: layer.blend, locked: layer.locked, ...(layer.locked && layer.lockedBy ? { lockedBy: layer.lockedBy } : {}), tags: layer.tags })
    return `    ${head.slice(0, -1)},\n      "cels": [\n${encoded.map((c) => `        ${j(c)}`).join(',\n')}\n      ]\n    }`
  })
  field('layers', `[\n${layerTexts.join(',\n')}\n  ]`, true)
  lines.push('}')
  return lines.join('\n') + '\n'
}
