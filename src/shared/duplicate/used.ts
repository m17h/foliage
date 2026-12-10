/**
 * Which assets of the project an object uses, and who else uses them: shown
 * under its name in the inspector, so two objects that look the same can be
 * told apart by what they are linked to. The same rules as Duplicate as
 * unique (rules.ts): what an object is made of, not what it points at, and no
 * built-in art (nothing can change it, and its own section names it).
 */
import type { Entity } from '../scene'
import { COPY_KEY, copyOfEntity } from '../objects/format'
import { mapStrings } from './json-text'
import { assetKind, isMadeOf, splitAssetPath, type AssetKind } from './rules'

export interface UsedAsset {
  /** Project path as the object names it. */
  path: string
  /** The same for every file of one asset (bat.png, bat.sprite.json and bat.pixel.json are one). */
  key: string
  /** "bat". */
  name: string
  kind: AssetKind
}

/** What an object is mostly known by comes first. */
const ORDER: readonly UsedAsset['kind'][] = ['character', 'bake', 'pixel', 'sprite', 'image', 'model', 'tilemap', 'terrain', 'effect', 'material', 'paint', 'sound']
const rank = (kind: UsedAsset['kind']) => { const i = ORDER.indexOf(kind); return i < 0 ? ORDER.length : i }

export function assetOf(path: string): UsedAsset {
  const { folder, stem } = splitAssetPath(path)
  return { path, key: `${folder}/${stem}`.toLowerCase(), name: stem, kind: assetKind(path) }
}

const cache = new WeakMap<object, readonly string[]>()
/** File names in an object's settings (kept per settings object: moving things costs nothing). */
function namesIn(components: Entity['components']): readonly string[] {
  let names = cache.get(components)
  if (!names) {
    const found = new Set<string>()
    for (const [key, value] of Object.entries(components)) {
      if (key === COPY_KEY) continue
      mapStrings(value as unknown, (text, path) => {
        if (text.length < 500 && !text.startsWith('builtin:') && /\.[a-z0-9]{2,5}$/i.test(text) && isMadeOf('object', text, path)) found.add(text)
        return undefined
      })
    }
    cache.set(components, (names = [...found]))
  }
  return names
}

/** The files these objects are made of, most telling first, one per asset. (Their link to a reusable object is the caller's.) */
export function assetsUsed(entities: readonly Pick<Entity, 'components'>[], exists: (path: string) => boolean): UsedAsset[] {
  const out = new Map<string, UsedAsset>()
  for (const entity of entities) {
    for (const name of namesIn(entity.components)) {
      if (!exists(name)) continue
      const asset = assetOf(name)
      if (!out.has(asset.key)) out.set(asset.key, asset)
    }
  }
  return [...out.values()].sort((a, b) => rank(a.kind) - rank(b.kind))
}

/** Objects of a scene that use an asset, parts of a placed reusable object counted as that object. */
export function usersOf(entities: readonly Entity[], key: string, exists: (path: string) => boolean): string[] {
  const copies = new Set(entities.filter((e) => copyOfEntity(e)).map((e) => e.id))
  const owner = (id: string) => {
    for (let i = id.indexOf('/'); i > 0; i = id.indexOf('/', i + 1)) if (copies.has(id.slice(0, i))) return id.slice(0, i)
    return id
  }
  const out = new Set<string>()
  for (const e of entities) if (namesIn(e.components).some((name) => assetOf(name).key === key && exists(name))) out.add(owner(e.id))
  return [...out]
}
