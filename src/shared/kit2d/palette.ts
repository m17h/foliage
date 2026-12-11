/**
 * The game palette (`art/palette.json`): the built-in 2D art (tiles of every
 * tile map and the 2D kit's props, plants and buildings) repainted in this
 * game's own colors, so the world looks like the same artist made the whole
 * game instead of every game sharing the kit's bright defaults.
 *
 *   {
 *     "format": "foliage.palette", "version": 1,
 *     "preset": "dusk",                        where the colors came from (informational)
 *     "colors": { "grass": "#4f7040", ... },   one color per group (grass, leaves, earth...)
 *     "materials": { "roof-slate": "#..." },   single kit materials, after the groups (full control)
 *     "saturation": 0.85, "brightness": -0.1,  the whole world a little greyer and darker
 *     "tint": "#c070a0", "tintAmount": 0.12,   every world color drawn toward one light
 *     "tiles": "painted"                       the crafted ground art (default) or "classic"
 *   }
 *
 * A group's color moves its anchor material; the other materials of the group
 * keep their relation to it (leaf-dark stays darker than leaf). Saturation,
 * brightness and tint act on world materials only: characters, creatures,
 * pickups and glowing things keep their own colors so they stand out.
 *
 * A project without the file looks exactly as before (kit colors, classic
 * tiles). New 2D projects start with one. Everything that draws built-in art
 * reads the active palette (`setActivePalette`): the editor and the game set
 * it from the file; caches of drawn tiles and kit sheets are keyed by
 * `paletteKey()`, so a change draws them again and never mixes palettes.
 */
import { z } from 'zod'
import { formatField } from '../naming'
import { oklabToRgb, parseHex, rgbToOklab, rgbToOklch, oklchToRgb, toHex } from '../pixel/color'
import { KIT_EMISSIVE, KIT_LOOK_IDS, KIT_LOOKS, KIT_MATERIALS, isKitMaterial, kitRamp, type KitLook, type KitLookId, type KitMaterial } from './looks'

export const PALETTE_FILE = 'art/palette.json'
export const PALETTE_FORMAT = 'foliage.palette'

export interface PaletteGroup {
  id: string
  name: string
  /** The material the group's color sets; the others follow it. */
  anchor: KitMaterial
  members: readonly KitMaterial[]
}

export const PALETTE_GROUPS: readonly PaletteGroup[] = [
  { id: 'grass', name: 'Grass', anchor: 'grass', members: ['grass', 'grass-dry', 'moss', 'reed'] },
  { id: 'leaves', name: 'Leaves', anchor: 'leaf', members: ['leaf', 'leaf-light', 'leaf-dark', 'pine'] },
  { id: 'earth', name: 'Paths and soil', anchor: 'path', members: ['path', 'dirt', 'mud'] },
  { id: 'sand', name: 'Sand', anchor: 'sand', members: ['sand'] },
  { id: 'stone', name: 'Stone', anchor: 'stone', members: ['stone', 'stone-dark', 'cobble', 'rock', 'marble'] },
  { id: 'water', name: 'Water', anchor: 'water', members: ['water', 'water-deep'] },
  { id: 'wood', name: 'Wood', anchor: 'wood', members: ['wood', 'bark', 'bark-light', 'plank', 'plank-dark', 'log'] },
  { id: 'roofs', name: 'Roofs', anchor: 'roof-red', members: ['roof-red', 'roof-slate', 'roof-green'] },
  { id: 'walls', name: 'Walls', anchor: 'plaster', members: ['plaster', 'brick'] },
  { id: 'snow', name: 'Snow and ice', anchor: 'snow', members: ['snow', 'ice'] },
]

export const PALETTE_GROUP_IDS = PALETTE_GROUPS.map((g) => g.id)

/**
 * World materials: what saturation, brightness and tint act on (ground, plants, stone, wood,
 * buildings, crops, flowers). Not people, creatures, treasure or glowing things.
 */
export const WORLD_MATERIALS: ReadonlySet<string> = new Set<string>([
  ...PALETTE_GROUPS.flatMap((g) => g.members),
  'leaf-autumn', 'leaf-dead', 'thatch', 'glass', 'window-dark', 'paper', 'rope',
  'wheat', 'pumpkin', 'carrot', 'cabbage', 'apple', 'bread', 'cheese', 'meat',
  'flower-red', 'flower-yellow', 'flower-white', 'flower-blue', 'flower-pink', 'mushroom-red', 'mushroom-brown', 'bone',
])

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'A color like "#5a8a3c"')

export const PaletteDocSchema = z.object({
  format: formatField(PALETTE_FORMAT),
  version: z.literal(1).default(1),
  /** The preset the colors started from (shown in the editor; the colors are what count). */
  preset: z.string().max(40).optional(),
  /** One color per group (`PALETTE_GROUPS` ids). */
  colors: z.record(z.string(), Hex).default({}),
  /** Single kit materials (names in the 2D kit reference), applied after the groups. */
  materials: z.record(z.string(), Hex).default({}),
  /** World colors greyer (0) .. as they are (1) .. stronger (2). */
  saturation: z.number().min(0).max(2).optional(),
  /** World colors darker (-1) .. lighter (1); 0 as they are. */
  brightness: z.number().min(-1).max(1).optional(),
  /** Every world color drawn toward this one (the light of the place), by `tintAmount`. */
  tint: Hex.optional(),
  tintAmount: z.number().min(0).max(1).optional(),
  /** Ground art of built-in tiles: "painted" (crafted, the default) or "classic" (as tile maps were drawn before palettes). */
  tiles: z.enum(['painted', 'classic']).optional(),
})
export type PaletteDoc = z.infer<typeof PaletteDocSchema>
export type PaletteInput = z.input<typeof PaletteDocSchema>

export interface PalettePreset {
  id: string
  name: string
  description: string
  doc: Omit<PaletteInput, 'format' | 'version' | 'preset'>
}

/** Starting points: a mood each, from colors of real places and good games (never one game's palette). */
export const PALETTE_PRESETS: readonly PalettePreset[] = [
  { id: 'kit', name: 'Bright', description: 'The 2D kit\'s own bright colors.', doc: {} },
  {
    id: 'storybook', name: 'Storybook', description: 'Soft, warm and slightly muted: cozy villages and farms.',
    doc: { colors: { grass: '#76a04c', leaves: '#558f45', earth: '#c69f6c', stone: '#a29a8e', water: '#4f97b5', wood: '#8d6646', roofs: '#b9573d', walls: '#e6d4ae' }, saturation: 0.88, tint: '#ffd9a0', tintAmount: 0.07 },
  },
  {
    id: 'meadow', name: 'Lush meadow', description: 'Deep fresh greens, clear water, warm paths.',
    doc: { colors: { grass: '#5c9b41', leaves: '#3f8a3e', earth: '#bb8c5c', water: '#3c90bb' }, saturation: 0.96 },
  },
  {
    id: 'golden', name: 'Golden afternoon', description: 'Low warm sun: yellow-greens, honey paths, gold light on everything.',
    doc: { colors: { grass: '#88a53f', leaves: '#679a38', earth: '#d1a062', sand: '#e7c98b', water: '#4a98be' }, tint: '#ffc870', tintAmount: 0.14 },
  },
  {
    id: 'autumn', name: 'Autumn', description: 'Olive grass, orange and red leaves, damp brown earth.',
    doc: { colors: { grass: '#8c9748', leaves: '#c8742c', earth: '#a97b52', wood: '#8a5a3a', roofs: '#9b3f2d' }, tint: '#ffb070', tintAmount: 0.08 },
  },
  {
    id: 'earthy', name: 'Muted and earthy', description: 'Mossy olive greens, grey-brown stone and soil: grounded and natural.',
    doc: { colors: { grass: '#5d7340', leaves: '#425f37', earth: '#8f775a', stone: '#7b7a72', water: '#3f6b79', wood: '#6b5341', roofs: '#8b4b3b', walls: '#bcac8c' }, saturation: 0.82, brightness: -0.04 },
  },
  {
    id: 'dusk', name: 'Dusk', description: 'Cooling greens, violet stone, rose light: evening.',
    doc: { colors: { grass: '#52754a', leaves: '#3d6247', earth: '#9b7c66', stone: '#7b758a', water: '#4b6b9b', wood: '#6f5149', roofs: '#9b4b4a', walls: '#c9b1a3' }, saturation: 0.86, brightness: -0.08, tint: '#c070a0', tintAmount: 0.12 },
  },
  {
    id: 'winter', name: 'Winter', description: 'Pale cold greens, blue shadows, bright snow.',
    doc: { colors: { grass: '#8ba18b', leaves: '#3e6b5b', earth: '#9b8b82', stone: '#8b93a5', water: '#5b8bb1', snow: '#eef4fa' }, saturation: 0.75, tint: '#a0c0ff', tintAmount: 0.1 },
  },
  {
    id: 'desert', name: 'Desert', description: 'Dry grass, red-gold sand and stone, turquoise water.',
    doc: { colors: { grass: '#a9a14b', leaves: '#6b8b3b', earth: '#d5a569', sand: '#e9c991', stone: '#c1a181', water: '#3ba1b1' }, tint: '#ffd090', tintAmount: 0.08 },
  },
  {
    id: 'tropical', name: 'Tropical', description: 'Vivid greens, white sand, turquoise sea.',
    doc: { colors: { grass: '#4fa93d', leaves: '#2f9b49', sand: '#f0dca1', water: '#2fb1c1', earth: '#c99b61' }, saturation: 1.1 },
  },
  {
    id: 'haunted', name: 'Haunted', description: 'Dark blue-green, ashen stone, violet gloom.',
    doc: { colors: { grass: '#3f5b4b', leaves: '#2f4b41', earth: '#6b5b5b', stone: '#5f5b6b', water: '#2b4b5b', wood: '#4f3f3f', roofs: '#4b3b51', walls: '#8b8191' }, saturation: 0.7, brightness: -0.12, tint: '#8070c0', tintAmount: 0.12 },
  },
]

export function palettePreset(id: string): PalettePreset | undefined {
  return PALETTE_PRESETS.find((p) => p.id === id)
}

/** A palette document from a preset (or the plain default: kit colors with the painted tiles). */
export function presetDoc(id = 'kit'): PaletteDoc {
  const preset = palettePreset(id) ?? PALETTE_PRESETS[0]!
  return PaletteDocSchema.parse({ ...structuredClone(preset.doc), preset: preset.id })
}

export function parsePalette(value: unknown): { doc: PaletteDoc | null; error: string | null } {
  const r = PaletteDocSchema.safeParse(value)
  if (r.success) return { doc: r.data, error: null }
  return { doc: null, error: `${PALETTE_FILE}: ${r.error.issues.map((i) => `${i.path.join('.') || 'file'}: ${i.message}`).join('; ')}` }
}

// --- colors ---------------------------------------------------------------------------------

const oklch = (hex: string) => {
  const c = parseHex(hex)
  return rgbToOklch(c[0], c[1], c[2])
}

const fromOklch = (L: number, C: number, h: number) => toHex([...oklchToRgb(Math.max(0, Math.min(1, L)), Math.max(0, C), ((h % 360) + 360) % 360), 255])

/** A member moved the way its group's anchor moved (lightness and hue added, chroma scaled; greys get chroma added). */
function follow(memberHex: string, anchorFrom: string, anchorTo: string): string {
  const [L0, C0, h0] = oklch(anchorFrom)
  const [L1, C1, h1] = oklch(anchorTo)
  const [Lm, Cm, hm] = oklch(memberHex)
  const chroma = C0 < 0.03 ? Cm + (C1 - C0) : Cm * Math.min(3, C1 / C0)
  return fromOklch(Lm + (L1 - L0), chroma, hm + (h1 - h0))
}

/** Saturation, brightness and tint on one world color. */
function adjust(hex: string, doc: PaletteDoc): string {
  const sat = doc.saturation ?? 1
  const bright = doc.brightness ?? 0
  const amount = doc.tint ? (doc.tintAmount ?? 0.1) : 0
  if (sat === 1 && bright === 0 && amount === 0) return hex
  let [L, C, h] = oklch(hex)
  C *= sat
  L += bright * 0.3
  let out = fromOklch(L, C, h)
  if (amount > 0) {
    const c = parseHex(out)
    const t = parseHex(doc.tint!)
    const a = rgbToOklab(c[0], c[1], c[2])
    const b = rgbToOklab(t[0], t[1], t[2])
    // Hue and chroma move toward the light; lightness only a little (a tint is not a fog).
    const mixed = oklabToRgb(a[0] + (b[0] - a[0]) * amount * 0.3, a[1] + (b[1] - a[1]) * amount, a[2] + (b[2] - a[2]) * amount)
    out = toHex([...mixed, 255])
  }
  return out
}

/** The base color of every material the palette changes (material -> hex). */
export function paletteColors(doc: PaletteDoc): Map<string, string> {
  const out = new Map<string, string>()
  for (const g of PALETTE_GROUPS) {
    const to = doc.colors[g.id]
    if (!to) continue
    const from = KIT_MATERIALS[g.anchor]
    for (const m of g.members) out.set(m, m === g.anchor ? to.toLowerCase() : follow(KIT_MATERIALS[m], from, to))
  }
  for (const [m, hex] of Object.entries(doc.materials)) if (isKitMaterial(m)) out.set(m, hex.toLowerCase())
  for (const m of WORLD_MATERIALS) {
    if (!isKitMaterial(m)) continue
    const base = out.get(m) ?? KIT_MATERIALS[m]
    const adjusted = adjust(base, doc)
    if (adjusted !== KIT_MATERIALS[m] || out.has(m)) out.set(m, adjusted)
  }
  return out
}

/** The kit looks with a palette's ramps. */
export function paletteLooks(doc: PaletteDoc): Record<KitLookId, KitLook> {
  const colors = paletteColors(doc)
  const out = {} as Record<KitLookId, KitLook>
  for (const id of KIT_LOOK_IDS) {
    const look = KIT_LOOKS[id]
    const ramps = { ...look.ramps } as Record<KitMaterial, readonly string[]>
    for (const [m, hex] of colors) if (isKitMaterial(m)) ramps[m] = kitRamp(hex, look.bands, look.hueShift, KIT_EMISSIVE.has(m))
    out[id] = { ...look, ramps }
  }
  return out
}

/** The color a group shows in the editor (its own, or what its anchor is with the palette's adjustments). */
export function groupColor(doc: PaletteDoc | null, group: PaletteGroup): string {
  if (!doc) return KIT_MATERIALS[group.anchor]
  return paletteColors(doc).get(group.anchor) ?? KIT_MATERIALS[group.anchor]
}

// --- the active palette -----------------------------------------------------------------------

interface Active {
  doc: PaletteDoc
  key: string
  looks: Record<KitLookId, KitLook>
}

let active: Active | null = null
const listeners = new Set<() => void>()

/** A short stable fingerprint of a palette ('' for none). */
export function paletteFingerprint(doc: PaletteDoc | null): string {
  if (!doc) return ''
  const sorted = (o: Record<string, string>) => Object.keys(o).sort().map((k) => `${k}=${o[k]!.toLowerCase()}`).join(',')
  const text = [sorted(doc.colors), sorted(doc.materials), doc.saturation ?? 1, doc.brightness ?? 0, doc.tint ?? '', doc.tint ? (doc.tintAmount ?? 0.1) : 0, doc.tiles ?? 'painted'].join('|')
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `p${(h >>> 0).toString(36)}`
}

/** Sets the palette everything draws built-in art with (null: the kit's colors, classic tiles). Returns whether it changed. */
export function setActivePalette(doc: PaletteDoc | null): boolean {
  const key = paletteFingerprint(doc)
  if (key === (active?.key ?? '')) {
    if (active && doc) active.doc = doc
    return false
  }
  active = doc ? { doc, key, looks: paletteLooks(doc) } : null
  for (const fn of [...listeners]) fn()
  return true
}

export function activePalette(): PaletteDoc | null {
  return active?.doc ?? null
}

/** Fingerprint of the active palette ('' when there is none): part of every cache key of drawn built-in art. */
export function paletteKey(): string {
  return active?.key ?? ''
}

/** A kit look with the active palette's colors. */
export function kitLook(id: KitLookId): KitLook {
  return active?.looks[id] ?? KIT_LOOKS[id]
}

/** Built-in tiles are drawn with the crafted ("painted") ground art. */
export function paintedTiles(): boolean {
  return !!active && active.doc.tiles !== 'classic'
}

/** Hears palette changes (returns the way to stop). */
export function onPaletteChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/**
 * Reads the project's palette file and makes it the active palette: none when the file is missing
 * (the kit's colors), the previous one kept when it is broken. Returns a problem to show, or null.
 */
export async function applyPaletteFile(read: (path: string) => Promise<string | null>): Promise<string | null> {
  let text: string | null = null
  try {
    text = await read(PALETTE_FILE)
  } catch {
    text = null
  }
  if (text === null || !text.trim()) {
    setActivePalette(null)
    return null
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    return `${PALETTE_FILE} is not valid JSON (${error instanceof Error ? error.message : String(error)}); the colors stay as they were.`
  }
  const { doc, error } = parsePalette(json)
  if (!doc) return error
  setActivePalette(doc)
  return null
}

// --- changes from Claude ----------------------------------------------------------------------

/** What `set_environment` / `tilemap_create` `palette` take: a preset id, fields merged over the palette, or null (the kit's colors). */
export const PaletteInputSchema = z.union([z.string().max(40), z.record(z.string(), z.unknown()), z.null()])
export type PaletteInputValue = z.infer<typeof PaletteInputSchema>

const presetList = () => PALETTE_PRESETS.map((p) => p.id).join(', ')

/**
 * A palette change merged over the current palette: a preset id starts from that preset; an
 * object's `preset` does too, then its fields go over it (`colors` and `materials` key by key,
 * a null value removes one); null goes back to the kit's own colors (painted tiles stay).
 */
export function mergePaletteInput(current: PaletteDoc | null, input: PaletteInputValue): { doc: PaletteDoc | null; error: string | null } {
  const tiles = current?.tiles
  if (input === null) return { doc: { ...presetDoc('kit'), ...(tiles ? { tiles } : {}) }, error: null }
  if (typeof input === 'string') {
    if (!palettePreset(input)) return { doc: null, error: `palette: no preset "${input}"; presets: ${presetList()} (or give colors).` }
    return { doc: { ...presetDoc(input), ...(tiles ? { tiles } : {}) }, error: null }
  }
  const o = input as Record<string, unknown>
  if (typeof o.preset === 'string' && !palettePreset(o.preset)) return { doc: null, error: `palette: no preset "${o.preset}"; presets: ${presetList()}.` }
  const base: PaletteDoc = typeof o.preset === 'string' ? { ...presetDoc(o.preset), ...(tiles ? { tiles } : {}) } : (current ?? presetDoc('kit'))
  const unknownGroups = Object.keys((o.colors as object) ?? {}).filter((k) => !PALETTE_GROUP_IDS.includes(k))
  if (unknownGroups.length) return { doc: null, error: `palette.colors: no group ${unknownGroups.map((k) => `"${k}"`).join(', ')}; groups: ${PALETTE_GROUP_IDS.join(', ')} (single kit materials go in "materials").` }
  const mergeMap = (was: Record<string, string>, patch: unknown) => {
    if (patch === undefined) return was
    if (patch === null) return {}
    const out = { ...was }
    for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
      if (v === null) delete out[k]
      else out[k] = v as string
    }
    return out
  }
  const next: Record<string, unknown> = { ...base, colors: mergeMap(base.colors, o.colors), materials: mergeMap(base.materials, o.materials) }
  for (const k of ['saturation', 'brightness', 'tint', 'tintAmount', 'tiles'] as const) {
    if (!(k in o)) continue
    if (o[k] === null) delete next[k]
    else next[k] = o[k]
  }
  const r = parsePalette(next)
  return r.doc ? { doc: r.doc, error: null } : { doc: null, error: r.error?.replace(PALETTE_FILE, 'palette') ?? 'palette: not valid' }
}

/** One line on a palette for Claude and the editor. */
export function paletteSummary(doc: PaletteDoc | null): string {
  if (!doc) return 'Palette: none (the 2D kit\'s own bright colors, classic tiles). Give the game its own with set_environment palette.'
  const preset = doc.preset ? palettePreset(doc.preset)?.name ?? doc.preset : null
  const colors = PALETTE_GROUPS.map((g) => `${g.id} ${groupColor(doc, g)}`).join(', ')
  const extra = [doc.saturation !== undefined && doc.saturation !== 1 ? `saturation ${doc.saturation}` : '', doc.brightness ? `brightness ${doc.brightness}` : '', doc.tint ? `tint ${doc.tint} at ${doc.tintAmount ?? 0.1}` : '', Object.keys(doc.materials).length ? `${Object.keys(doc.materials).length} single materials` : ''].filter(Boolean).join(', ')
  return `Palette (${PALETTE_FILE}${preset ? `, from "${preset}"` : ''}; ${doc.tiles === 'classic' ? 'classic' : 'painted'} tiles): ${colors}${extra ? `; ${extra}` : ''}. Built-in tiles and 2D kit things in every scene use it.`
}
