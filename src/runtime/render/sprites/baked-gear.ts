/**
 * Gear on baked characters in the game (docs/design/2026-12-10-baked-gear.md):
 * a baked sheet wearing items is its own asset, `hero.sprite.json#gear=...`,
 * composed in the background from the sheet and the worn items' baked layers
 * (`hero.gear.json` beside the sheet), pixel by pixel: the nearest item pixel
 * wins (items already know where the body is in front of them), else the body.
 * Colors and normal map both; recolors (`wornColors`) shift each item's ramps.
 */
import { composeGear, gearIndexForSheet, parseBakedGearIndex, recolorBaked, type GearLayerPixels } from '@shared/bake/gear'
import type { PixelImage } from '@shared/rig/image'
import type { ColorSwap } from '@shared/gear/look'

const KEY_MARK = '#gear='

/** What a baked sheet wears: slot -> item ("table/id") and its recolors. */
export type BakedWorn = Record<string, { item: string; colors?: ColorSwap[] }>

/** Asset key of a baked sheet wearing `worn` (the plain path when it wears nothing). */
export function bakedGearKey(path: string, worn: BakedWorn | null | undefined): string {
  const entries = Object.entries(worn ?? {}).sort(([a], [b]) => a.localeCompare(b))
  if (!entries.length) return path
  return `${path}${KEY_MARK}${JSON.stringify(Object.fromEntries(entries.map(([slot, w]) => [slot, w.colors?.length ? { item: w.item, colors: w.colors } : { item: w.item }])))}`
}

export function isBakedGearKey(key: string): boolean {
  return key.includes(KEY_MARK)
}

export function parseBakedGearKey(key: string): { path: string; worn: BakedWorn } {
  const at = key.indexOf(KEY_MARK)
  if (at < 0) return { path: key, worn: {} }
  try {
    return { path: key.slice(0, at), worn: JSON.parse(key.slice(at + KEY_MARK.length)) as BakedWorn }
  } catch {
    return { path: key.slice(0, at), worn: {} }
  }
}

export interface BakedGearIO {
  readText(path: string): Promise<string>
  readPixels(path: string): Promise<PixelImage>
  resolve(from: string, relative: string): string | null
}

export interface ComposedBakedGear {
  image: PixelImage
  normal: PixelImage | null
  /** Files it was made from (a change to any reloads it). */
  files: string[]
  problems: string[]
  /** Slots shown. */
  shown: string[]
}

/**
 * Composes `worn` over the sheet's image and normal map (already loaded).
 * Never rejects: what can't be shown is a problem.
 */
export async function composeBakedGear(sheetPath: string, image: PixelImage, normal: PixelImage | null, worn: BakedWorn, io: BakedGearIO): Promise<ComposedBakedGear> {
  const indexPath = gearIndexForSheet(sheetPath)
  const files = [indexPath]
  const problems: string[] = []
  const out = { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) }
  const outNormal = normal ? { width: normal.width, height: normal.height, data: new Uint8ClampedArray(normal.data) } : null
  let text: string
  try {
    text = await io.readText(indexPath)
  } catch {
    problems.push(`it wears ${Object.values(worn).map((w) => w.item).join(', ')}, but no gear is baked for it yet (${indexPath}); gear shows once the editor has baked it`)
    return { image: out, normal: outNormal, files, problems, shown: [] }
  }
  const parsed = parseBakedGearIndex(text)
  if (!parsed.ok) {
    problems.push(`its gear index ${indexPath} can't be read (${parsed.error})`)
    return { image: out, normal: outNormal, files, problems, shown: [] }
  }
  const layers: GearLayerPixels[] = []
  const shown: string[] = []
  for (const [slot, w] of Object.entries(worn).sort(([a], [b]) => a.localeCompare(b))) {
    const layer = parsed.index.layers.find((l) => l.slot === slot && l.item === w.item) ?? parsed.index.layers.find((l) => l.item === w.item)
    if (!layer) {
      problems.push(`${w.item} (${slot}) is not baked for this character yet: it needs a worn model, and its slot must show`)
      continue
    }
    const at = (rel: string) => io.resolve(indexPath, rel)
    const paths = [at(layer.image), at(layer.normalMap), at(layer.depth)]
    for (const p of paths) if (p) files.push(p)
    try {
      const [rgba, n, depth] = await Promise.all(paths.map((p) => (p ? io.readPixels(p) : Promise.reject(new Error('outside the project')))))
      if (rgba!.width !== image.width || rgba!.height !== image.height) {
        problems.push(`the baked ${w.item} is ${rgba!.width}x${rgba!.height} but the sheet is ${image.width}x${image.height} (it is baked again with the character)`)
        continue
      }
      const colors = new Uint8ClampedArray(rgba!.data)
      if (w.colors?.length) recolorBaked(colors, w.colors)
      layers.push({ rgba: colors, normal: n && n.width === image.width ? n.data : null, depth: depth && depth.width === image.width ? depth.data : null })
      shown.push(slot)
    } catch (error) {
      problems.push(`the baked ${w.item} could not be loaded (${error instanceof Error ? error.message : String(error)})`)
    }
  }
  composeGear(out.data, outNormal?.data ?? null, layers)
  return { image: out, normal: outNormal, files, problems, shown }
}
