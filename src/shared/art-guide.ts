/** Optional, game-wide art direction. Keep the guide separate from the
 * runtime palette. Saving notes for a legacy or 3D game must never repaint it. */
import { z } from 'zod'
import { KIT_MATERIALS } from './kit2d/looks'
import { PALETTE_GROUPS, paletteColors, type PaletteDoc } from './kit2d/palette'
import { toHex } from './pixel/color'
import type { PixelDoc } from './pixel/format'
import { builtinPalette } from './pixel/palettes'
import { builtinStyle } from './pixel/styles'

export const GUIDE_FILE = 'art/game.artdirection.json'
export const GUIDE_LIMIT = 140
export const GUIDE_FIELDS = [
  { key: 'proportions', label: 'Proportions', hint: 'Large heads, short legs, oversized tools' },
  { key: 'lighting', label: 'Lighting', hint: 'Warm sun from the left, cool shadows' },
  { key: 'outlines', label: 'Outlines', hint: 'Dark plum edges, softer near the light' },
  { key: 'texture', label: 'Texture density', hint: 'Sparse dots on stone, broad leaves' },
  { key: 'architecture', label: 'Architecture', hint: 'Steep roofs, curved doors, timber beams' },
  { key: 'environment', label: 'Environment and references', hint: 'River meadows like the opening scene' },
  { key: 'interface', label: 'Menus and HUD', hint: 'Cream paper, round buttons, ink icons' },
  { key: 'animation', label: 'Animation', hint: 'Springy steps and a slow breathing idle' },
] as const

type Note = typeof GUIDE_FIELDS[number]['key']
export type GuideKey = Note | 'style'
export type ArtGuide = Partial<Record<GuideKey, string>>
const keys: GuideKey[] = ['style', ...GUIDE_FIELDS.map((f) => f.key)]
const note = z.string().trim().min(1).max(GUIDE_LIMIT).regex(/^[^\u0000-\u001f\u007f]*$/, 'Use one line.')
const style = z.string().max(60).refine((s) => builtinStyle(s)?.name === s, 'Choose a built-in pixel style.')
// Strict reads keep newer or malformed documents intact, including on a partial update.
const FileSchema = z.strictObject({
  format: z.literal('foliage.artdirection'), version: z.literal(1), style: style.optional(),
  ...Object.fromEntries(GUIDE_FIELDS.map(({ key }) => [key, note.optional()])),
})
export const GuidePatchSchema = z.strictObject({
  preview: z.boolean().optional(), style: style.nullish(),
  ...Object.fromEntries(GUIDE_FIELDS.map(({ key }) => [key, note.nullish()])),
})
export type GuidePatch = Partial<Record<GuideKey, string | null>> & { preview?: boolean }

export function parseGuide(text: string | null): ArtGuide {
  if (text === null) return {}
  let raw: unknown
  try { raw = JSON.parse(text) } catch { throw new Error(GUIDE_FILE + ' contains invalid JSON. Check the file and reopen Art direction.') }
  const result = FileSchema.safeParse(raw)
  if (!result.success) throw new Error(GUIDE_FILE + ' — ' + result.error.issues.slice(0, 3).map((e) => [e.path.join('.'), e.message].filter(Boolean).join(' · ')).join('. '))
  const { format: _format, version: _version, ...guide } = result.data
  return guide
}

export function serializeGuide(guide: ArtGuide): string {
  return JSON.stringify(FileSchema.parse({ format: 'foliage.artdirection', version: 1, ...guide }), null, 2) + '\n'
}

export function patchGuide(before: ArtGuide, input: GuidePatch): ArtGuide {
  const patch: GuidePatch = GuidePatchSchema.parse(input)
  const result = { ...before }
  for (const key of keys) {
    const value = patch[key]
    if (value === null) delete result[key]
    else if (value !== undefined) result[key] = value
  }
  return result
}

export function changedGuideFields(a: ArtGuide, b: ArtGuide): GuideKey[] {
  return keys.filter((key) => a[key] !== b[key])
}

/** Rebase untouched fields onto the newest save. A competing edit always
 * needs an explicit choice, even if one side removed the value. */
export function mergeGuide(before: ArtGuide, draft: ArtGuide, current: ArtGuide) {
  const guide = { ...current }
  const conflicts: GuideKey[] = []
  for (const key of changedGuideFields(before, draft)) {
    if (before[key] !== current[key] && draft[key] !== current[key]) conflicts.push(key)
    if (draft[key] === undefined) delete guide[key]
    else guide[key] = draft[key]
  }
  return { guide, conflicts }
}

/** Actual material colors, including manual overrides, brightness and tint. */
export function worldColors(palette: PaletteDoc): Record<string, string> {
  const colors = paletteColors(palette)
  return Object.fromEntries(PALETTE_GROUPS.map(({ id, anchor }) => [id, colors.get(anchor) ?? KIT_MATERIALS[anchor]]))
}

/** A style default never changes existing documents, imports or explicit palettes. */
export async function defaultPixelStyle(read: (path: string) => Promise<string | null>): Promise<string | undefined> {
  try { return parseGuide(await read(GUIDE_FILE)).style } catch { return undefined }
}

/** Compare document settings only. Visual choices in the notes still need human judgment. */
export function checkPixelStyle(doc: Pick<PixelDoc, 'palette' | 'light' | 'export'>, guide: ArtGuide) {
  const style = guide.style && builtinStyle(guide.style)
  if (!style || typeof style.palette !== 'string') return []
  const palette = builtinPalette(style.palette)
  if (!palette) return []
  const allowed = new Set(palette.colors.map((p) => p.color.toLowerCase()))
  const unique = new Set(doc.palette.map((p) => toHex(p.color).toLowerCase()))
  const outside = Array.from(unique).filter((hex) => !allowed.has(hex))
  const sameLight = doc.light[0] === style.light[0] && doc.light[1] === style.light[1]
  return [
    { label: 'Palette', match: !outside.length, detail: outside.length ? outside.length + ' colors outside ' + palette.name + ' · ' + outside.slice(0, 4).join(', ') : 'All colors in ' + palette.name },
    { label: 'Light', match: sameLight, detail: doc.light.join(', ') + (sameLight ? '' : ' · guide ' + style.light.join(', ')) },
    { label: 'Scale', match: doc.export.pixelsPerUnit === style.pixelsPerUnit, detail: doc.export.pixelsPerUnit + ' px/unit' + (doc.export.pixelsPerUnit === style.pixelsPerUnit ? '' : ' · guide ' + style.pixelsPerUnit) },
  ]
}
