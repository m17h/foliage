/**
 * Export names that never overwrite somebody's file. A new document's first
 * save writes its export (image, sheet, normal map) next to it; when those
 * names are taken by files the document didn't write (the image it was
 * imported from, a sheet made for that image, unrelated art), the export
 * moves to the first free "<base>-pixel", "<base>-pixel-2"... names. Only an
 * explicit request may write over an existing file.
 */
import { resolveDocRelative } from './compose'
import type { PixelExportSettings } from './format'

/** Project paths a set of export settings writes, relative to the document. */
export function exportTargets(docPath: string, settings: Pick<PixelExportSettings, 'image' | 'sheet' | 'normalMap' | 'imageOnly'>): string[] {
  const names = [settings.image, ...(settings.imageOnly ? [] : [settings.sheet]), ...(settings.normalMap ? [settings.normalMap] : [])]
  return names.map((n) => resolveDocRelative(docPath, n)).filter((p): p is string => !!p)
}

/** The export renamed to `<base><suffix>` (keeping folders and the `_n` normal-map convention). */
export function renameExport(settings: PixelExportSettings, base: string): PixelExportSettings {
  const folder = (name: string) => (name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '')
  return {
    ...settings,
    image: `${folder(settings.image)}${base}.png`,
    sheet: `${folder(settings.sheet)}${base}.sprite.json`,
    normalMap: settings.normalMap ? `${folder(settings.normalMap)}${base}_n.png` : null,
  }
}

/** Base names to try, in order: "hero", "hero-pixel", "hero-pixel-2", ... */
export function* exportBaseCandidates(base: string): Generator<string> {
  yield base
  yield `${base}-pixel`
  for (let n = 2; n < 1000; n++) yield `${base}-pixel-${n}`
}

/**
 * Settings whose files are all free (`taken(path)` false), trying the
 * current names first. Async so callers can ask the disk.
 */
export async function freeExportSettings(docPath: string, settings: PixelExportSettings, taken: (path: string) => boolean | Promise<boolean>): Promise<PixelExportSettings> {
  const stem = settings.image.split('/').pop()!.replace(/\.png$/i, '')
  for (const base of exportBaseCandidates(stem)) {
    const candidate = base === stem ? settings : renameExport(settings, base)
    let free = true
    for (const target of exportTargets(docPath, candidate)) {
      if (await taken(target)) {
        free = false
        break
      }
    }
    if (free) return candidate
  }
  throw new Error('No free export file name was found.')
}

/** "art/hero.png" -> "hero"; "art/hero.sprite.json" -> "hero". */
export function sourceStem(path: string): string {
  return path.split('/').pop()!.replace(/(\.sprite)?\.json$|\.[^./]+$/i, '')
}
