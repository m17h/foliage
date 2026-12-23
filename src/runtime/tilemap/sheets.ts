/**
 * Outside tilesets a map uses (see shared/tilemap/imported.ts): loaded from
 * the project (a `.tileset.json` and its image, or a plain image), turned
 * into atlases, and offered to the map's resolver next to the built-in one.
 */
import { decodePng } from '@shared/pixel/png'
import { builtinAtlas, type TileAtlas } from '@shared/tilemap/art/atlas'
import { MapResolver, type AtlasSource } from '@shared/tilemap/autotile'
import { importedAtlas, sheetsOf, tilesetImagePath, TilesetFileSchema, type TilesetFile } from '@shared/tilemap/imported'
import { requestBuiltinAtlas } from './atlas-cache'
import { tilePixels, type TilemapDoc } from '@shared/tilemap/format'

export type ReadBytes = (path: string) => Promise<Uint8Array | null>

const cache = new Map<string, Promise<TileAtlas | null>>()
/** Why a sheet the map names doesn't draw, in words. */
const problems = new Map<string, string>()

/** What is wrong with the sheets a map uses (those tried so far), a line each. */
export function sheetProblems(doc: Pick<TilemapDoc, 'terrains' | 'tiles'>): string[] {
  return sheetsOf(doc.terrains, doc.tiles).flatMap((path) => (problems.has(path) ? [`${path}: ${problems.get(path)!}`] : []))
}

function dirOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i < 0 ? '' : path.slice(0, i + 1)
}

/** Loads one sheet (cached per path, look and view; `forget` drops it when its files change). */
export function loadSheet(path: string, doc: Pick<TilemapDoc, 'look' | 'view'>, read: ReadBytes): Promise<TileAtlas | null> {
  const key = `${path}|${doc.look}|${doc.view}`
  let p = cache.get(key)
  if (!p) {
    problems.delete(path)
    const wrong = (why: string): null => {
      problems.set(path, why)
      console.warn(`Tile set "${path}" is not drawn: ${why}`)
      return null
    }
    p = (async () => {
      try {
        let file: TilesetFile | null = null
        let image = path
        if (path.toLowerCase().endsWith('.tileset.json')) {
          const bytes = await read(path)
          if (!bytes) return wrong('there is no such file')
          const parsed = TilesetFileSchema.safeParse(JSON.parse(new TextDecoder().decode(bytes)))
          if (!parsed.success) return wrong(parsed.error.issues.slice(0, 4).map((i) => `${i.path.join('.') || 'the file'}: ${i.message}`).join('; '))
          file = parsed.data
          image = tilesetImagePath(path, file.image)
        }
        const png = await read(image)
        if (!png) return wrong(`its picture "${image}" is not there`)
        const decoded = decodePng(png)
        return importedAtlas(path, decoded, file, { tile: tilePixels(doc.look), look: doc.look, view: doc.view })
      } catch (error) {
        return wrong(error instanceof Error ? error.message : String(error))
      }
    })()
    cache.set(key, p)
  }
  return p
}

/** Drops cached sheets made from a changed file. */
export function forgetSheet(changedPath: string): void {
  for (const key of [...cache.keys()]) {
    const path = key.slice(0, key.indexOf('|'))
    if (path === changedPath || changedPath.startsWith(dirOf(path)) && /\.(png|tileset\.json)$/i.test(changedPath)) cache.delete(key)
  }
}

/** A stand-in for the built-in atlas while it is on its way: meanings resolve (colliders, queries), nothing draws. */
export function waitingAtlas(doc: TilemapDoc): TileAtlas {
  return { look: doc.look, view: doc.view, tile: tilePixels(doc.look), width: 1, height: 1, pixels: new Uint8ClampedArray(4), normals: new Uint8ClampedArray(4), slots: [], pics: [], terrains: new Map(), buildMs: 0 }
}

/**
 * The atlases and lookups for a map: the built-in atlas, then each loaded sheet.
 * `waiting`: the built-in atlas is not here yet (use a stand-in rather than building it now).
 */
export function atlasSource(doc: TilemapDoc, sheets: ReadonlyMap<string, TileAtlas>, waiting = false): AtlasSource {
  const list: TileAtlas[] = [waiting ? waitingAtlas(doc) : builtinAtlas(doc.look, doc.view)]
  const index = new Map<string, number>()
  for (const [path, atlas] of sheets) {
    index.set(path, list.length)
    list.push(atlas)
  }
  return {
    atlases: list,
    importedTerrain(source) {
      const path = source.slice(0, source.lastIndexOf('#'))
      const i = index.get(path)
      if (i === undefined) return null
      const pics = list[i]!.terrains.get(source) ?? [...list[i]!.terrains.values()][0]
      return pics ? { atlas: i, pics } : null
    },
    tile(ref) {
      if (ref.startsWith('builtin/')) return null
      const cut = ref.lastIndexOf('/')
      const i = index.get(ref.slice(0, cut))
      const n = Number(ref.slice(cut + 1))
      if (i === undefined || !Number.isInteger(n) || n < 0 || n >= list[i]!.pics.length) return null
      return { atlas: i, pic: n }
    },
  }
}

/** A resolver with every sheet the map uses loaded (CPU pictures, tools). */
export async function loadedResolver(doc: TilemapDoc, read: ReadBytes): Promise<MapResolver> {
  await requestBuiltinAtlas(doc.look, doc.view)
  const sheets = new Map<string, TileAtlas>()
  for (const path of sheetsOf(doc.terrains, doc.tiles)) {
    const atlas = await loadSheet(path, doc, read)
    if (atlas) sheets.set(path, atlas)
  }
  return new MapResolver(doc, atlasSource(doc, sheets))
}
