/**
 * Bringing an experiment into the game: what changed, in plain words, and
 * putting only the chosen parts in (docs/design/2026-12-10-experiments.md).
 *
 * Three-way: `base` is the game as it was when the experiment began, `exp`
 * the experiment now, `mine` the game now. Only what the experiment changed
 * is offered; a part the user's game changed too since the base is `both`.
 * Applying starts from `mine` and puts in the chosen parts only, so nothing
 * else the user did meanwhile is touched.
 *
 * Scenes go object by object (and their settings key by key, their layers by
 * id); other JSON documents entry by entry; everything else whole.
 * Pure: the caller reads and writes the files (main/experiments/merge-files.ts).
 */
import { documentOfFile } from '../document-files'

export type PartGroup = 'objects' | 'art' | 'code'
export type PartChange = 'added' | 'removed' | 'changed'

export interface MergePart {
  /** Stable within one look at the changes: `<file>#<kind>:<key>`. */
  id: string
  /** The project file (for a tile map or terrain: its document; the files of its folder come with it). */
  file: string
  group: PartGroup
  kind: 'object' | 'setting' | 'layer' | 'entry' | 'file'
  /** Entity id, setting key, layer id, entry key; null for a whole file. */
  key: string | null
  /** What it is: "Moon", "Sky", "Jump (controls)", "hero.png". */
  title: string
  change: PartChange
  /** What happened to it, in a few plain words: "brighter, moved". */
  words: string
  /** The user's game changed the same thing since the experiment began. */
  both: boolean
  /** Where it lives, for a heading ("main" scene, "controls.json"). */
  where: string
  /** Files of the part besides `file` (a tile map's data folder). */
  extra?: string[]
  /** Other selectable parts linked from a document or script. */
  related?: string[]
  /** Some references were computed, ambiguous or unavailable. */
  checkReferences?: boolean
  /** Advisory for a removal, never used to decide what to merge. */
  loadedInPlay?: boolean
}

/** What the user chose for a part that is brought in: the experiment's version, or (for `both`) keeping theirs. */
export type PartChoice = 'experiment' | 'mine'

/** Follow selected objects into their related assets. Never preselect a
 * conflicting change, or follow it into dependencies of the version left out. */
export function relatedChoices(parts: readonly MergePart[], choices: Record<string, PartChoice | 'out'>) {
  const byId = new Map(parts.map(p => [p.id, p]))
  const stack = parts.filter(p => choices[p.id] === 'experiment')
  const seen = new Set(stack.map(p => p.id))
  const include: MergePart[] = []
  const conflicts: MergePart[] = []
  while (stack.length) {
    for (const id of stack.pop()!.related ?? []) {
      const part = byId.get(id)
      if (!part || part.change === 'removed' || seen.has(id)) continue
      seen.add(id)
      if (part.both) conflicts.push(part)
      else {
        include.push(part)
        stack.push(part)
      }
    }
  }
  return { include, conflicts }
}

// --- files ---------------------------------------------------------------------------------------

const ART = /\.(png|jpe?g|webp|gif|bmp|tga|aseprite|ase|psd|glb|gltf|fbx|obj|vox|ogg|mp3|wav|m4a|flac|opus|ttf|otf|woff2?|hdr|exr|ktx2)$/i
const ART_DOCS = /\.(pixel|sprite|rig|anims|animator|bake|pixelstyle|motion|material|effect|sound|character)\.json$/i
const OBJECT_DOCS = /\.(object|tilemap|terrain)\.json$/i
const SCENE = /\.scene\.json$/i

export function groupOf(path: string): PartGroup {
  if (SCENE.test(path) || OBJECT_DOCS.test(path)) return 'objects'
  if (ART.test(path) || ART_DOCS.test(path)) return 'art'
  return 'code'
}

export const isScene = (path: string): boolean => SCENE.test(path)
export const isImage = (path: string): boolean => /\.(png|jpe?g|webp|gif|bmp)$/i.test(path)
/** Merged entry by entry: JSON documents of the code and settings group. */
export const isEntryDoc = (path: string): boolean => /\.json$/i.test(path) && groupOf(path) === 'code' && !/\.board\.json$/i.test(path)
const fileName = (path: string) => path.split('/').pop() ?? path
const sceneName = (path: string) => fileName(path).replace(SCENE, '')

/** The document a changed file is part of (a tile map's chunk goes with the tile map). */
export const partFileOf = (path: string): string => documentOfFile(path) ?? path

// --- values --------------------------------------------------------------------------------------

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((v, i) => same(v, other[i]))
  }
  const ka = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined)
  const kb = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined)
  return ka.length === kb.length && ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const vec = (v: unknown): number[] | null => (Array.isArray(v) && v.every((n) => typeof n === 'number') ? (v as number[]) : null)
const short = (v: unknown): string => {
  if (typeof v === 'number') return String(Math.round(v * 100) / 100)
  if (typeof v === 'string') return v.length > 18 ? `${v.slice(0, 17)}…` : v
  if (typeof v === 'boolean') return v ? 'on' : 'off'
  return '…'
}
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s)
const spaced = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase()
const list = (words: string[], max = 3) => {
  const unique = [...new Set(words.filter(Boolean))]
  return unique.length > max ? `${unique.slice(0, max).join(', ')} and more` : unique.join(', ')
}

const COMPONENT_WORDS: Record<string, string> = {
  mesh: 'shape', model: 'model', sprite: 'picture', light: 'light', camera: 'camera', body: 'physics', collider: 'collision',
  effect: 'effect', sound: 'sound', tilemap: 'tile map', terrain: 'terrain', water: 'water', path: 'path', joint: 'joint', sequence: 'sequence',
}
const componentWord = (key: string) => COMPONENT_WORDS[key] ?? spaced(key)

function moreOrLess(before: unknown, after: unknown, up: string, down: string): string | null {
  const a = num(before)
  const b = num(after)
  if (a === null || b === null || a === b) return null
  return b > a ? up : down
}

/** A changed component in a few words ("brighter", "new color", "Wander: speed 2 → 4"). */
function componentWords(key: string, before: unknown, after: unknown): string[] {
  if (key === 'behaviors') {
    before ??= {}
    after ??= {}
  }
  if (before === undefined) return [`${componentWord(key)} added`]
  if (after === undefined) return [`${componentWord(key)} removed`]
  if (key === 'behaviors' && isObj(before) && isObj(after)) {
    const out: string[] = []
    for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const a = before[name]
      const b = after[name]
      if (same(a, b)) continue
      if (a === undefined) out.push(`${name} added`)
      else if (b === undefined) out.push(`${name} removed`)
      else if (isObj(a) && isObj(b)) {
        const params = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((p) => !same(a[p], b[p]))
        const shown = params.slice(0, 2).map((p) => (typeof b[p] === 'object' || typeof a[p] === 'object' ? spaced(p) : `${spaced(p)} ${short(a[p])} → ${short(b[p])}`))
        out.push(`${name}: ${shown.join(', ')}${params.length > 2 ? '…' : ''}`)
      } else out.push(`${name} changed`)
    }
    return out
  }
  if (!isObj(before) || !isObj(after)) return [`${componentWord(key)} changed`]
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !same(before[k], after[k]))
  const out: string[] = []
  for (const field of changed) {
    const a = before[field]
    const b = after[field]
    if (/intensity|brightness|strength|glow|emissive/i.test(field)) out.push(moreOrLess(a, b, key === 'light' ? 'brighter' : `more ${spaced(field)}`, key === 'light' ? 'dimmer' : `less ${spaced(field)}`) ?? `${spaced(field)} changed`)
    else if (/color|tint/i.test(field)) out.push(key === 'light' ? 'new light color' : 'new color')
    else if (/range|distance|radius/i.test(field) && key === 'light') out.push(moreOrLess(a, b, 'reaches further', 'reaches less') ?? 'light changed')
    else if (/^(src|image|file|model|url|sheet|texture|map|path)$/i.test(field)) out.push(key === 'sprite' ? 'new picture' : key === 'model' ? 'new model' : `new ${componentWord(key)}`)
    else if (/speed/i.test(field)) out.push(moreOrLess(a, b, 'faster', 'slower') ?? `${spaced(field)} changed`)
    else if (typeof a === 'number' && typeof b === 'number') out.push(`${componentWord(key)}: ${spaced(field)} ${short(a)} → ${short(b)}`)
    else out.push(`${componentWord(key)} changed`)
  }
  return out.length ? out : [`${componentWord(key)} changed`]
}

/** How an object changed, in plain words. */
export function entityWords(before: Record<string, unknown>, after: Record<string, unknown>): string {
  const out: string[] = []
  if (before.name !== after.name && typeof after.name === 'string') out.push(`renamed from ${short(before.name)}`)
  const ta = isObj(before.transform) ? before.transform : {}
  const tb = isObj(after.transform) ? after.transform : {}
  if (!same(ta.position, tb.position)) out.push('moved')
  if (!same(ta.rotation, tb.rotation)) out.push('turned')
  if (!same(ta.scale, tb.scale)) {
    const a = vec(ta.scale)
    const b = vec(tb.scale)
    const size = (v: number[]) => v.reduce((s, n) => s * Math.abs(n), 1)
    out.push(a && b && size(a) !== size(b) ? (size(b) > size(a) ? 'bigger' : 'smaller') : 'resized')
  }
  if (before.enabled !== after.enabled) out.push(after.enabled === false ? 'turned off' : 'turned on')
  if (before.parent !== after.parent) out.push('moved in the list of objects')
  if (before.layer !== after.layer) out.push('on another layer')
  const ca = isObj(before.components) ? before.components : {}
  const cb = isObj(after.components) ? after.components : {}
  for (const key of new Set([...Object.keys(ca), ...Object.keys(cb)])) if (!same(ca[key], cb[key])) out.push(...componentWords(key, ca[key], cb[key]))
  return list(out) || 'changed'
}

const SETTING_TITLES: Record<string, string> = {
  background: 'Background color', ambientColor: 'Fill light', ambientIntensity: 'Fill light', sky: 'Sky', fog: 'Fog', look: 'Look',
  mood: 'Mood', quality: 'Quality', weather: 'Weather and wind', sound: 'Sounds', light2d: '2D light', screen: 'Screen effects',
  '@gravity': 'Gravity', '@name': 'Scene name', '@mode': '2D or 3D', '@sort2d': 'Drawing order',
}
const settingTitle = (key: string) => SETTING_TITLES[key] ?? cap(spaced(key.replace(/^@/, '')))

function settingWords(key: string, before: unknown, after: unknown): string {
  if (before === undefined) return 'added'
  if (after === undefined) return 'removed'
  if (key === 'ambientIntensity') return moreOrLess(before, after, 'brighter', 'darker') ?? 'changed'
  if (/color|background/i.test(key)) return 'new color'
  if (isObj(before) && isObj(after)) {
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !same(before[k], after[k]))
    return list(fields.map((f) => (/intensity|strength|density|amount/i.test(f) ? moreOrLess(before[f], after[f], `more ${spaced(f)}`, `less ${spaced(f)}`) ?? spaced(f) : spaced(f))))
  }
  if (typeof before === 'number' && typeof after === 'number') return `${short(before)} → ${short(after)}`
  return 'changed'
}

// --- keyed collections -----------------------------------------------------------------------------

type Keyed = Map<string, Record<string, unknown>>
const keyedBy = (items: unknown, key: 'id' | 'name'): Keyed | null => {
  if (!Array.isArray(items) || !items.length || !items.every((i) => isObj(i) && typeof i[key] === 'string')) return null
  const map: Keyed = new Map()
  for (const item of items as Record<string, unknown>[]) {
    if (map.has(item[key] as string)) return null
    map.set(item[key] as string, item)
  }
  return map
}
const keyedArray = (items: unknown): Keyed => (Array.isArray(items) ? new Map((items as Record<string, unknown>[]).filter((i) => isObj(i) && typeof i.id === 'string').map((i) => [i.id as string, i])) : new Map())

/** Ids whose item the experiment changed, with how. */
function changedKeys(base: Keyed, exp: Keyed): { key: string; change: PartChange }[] {
  const out: { key: string; change: PartChange }[] = []
  for (const [key, item] of exp) {
    const was = base.get(key)
    if (!was) out.push({ key, change: 'added' })
    else if (!same(was, item)) out.push({ key, change: 'changed' })
  }
  for (const key of base.keys()) if (!exp.has(key)) out.push({ key, change: 'removed' })
  return out
}
/** The user's game changed this item since the base (any change, also adding one with the same id). */
const mineChanged = (base: Keyed, mine: Keyed, key: string, exp: Keyed): boolean => {
  const b = base.get(key)
  const m = mine.get(key)
  if (!b) return !!m && !same(m, exp.get(key))
  return !same(b, m)
}

/** Puts the experiment's version of keyed items into `mine`'s list: changed ones in place, added ones after their neighbour, removed ones out. */
function applyKeyed(mineItems: Record<string, unknown>[], exp: Keyed, expOrder: string[], picks: { key: string; change: PartChange }[], field: 'id' | 'name' = 'id'): Record<string, unknown>[] {
  let out = mineItems.slice()
  for (const { key, change } of picks) {
    const index = out.findIndex((i) => i[field] === key)
    if (change === 'removed') {
      if (index >= 0) out.splice(index, 1)
      continue
    }
    const item = exp.get(key)!
    if (index >= 0) {
      out[index] = item
      continue
    }
    // After the nearest item before it in the experiment's order that is here; first when none is.
    const at = expOrder.indexOf(key)
    let after = -1
    for (let i = at - 1; i >= 0 && after < 0; i--) after = out.findIndex((x) => x[field] === expOrder[i])
    out = [...out.slice(0, after + 1), item, ...out.slice(after + 1)]
  }
  return out
}

// --- scenes ---------------------------------------------------------------------------------------

const SCENE_SKIP = new Set(['format', 'version', 'entities', 'environment', 'layers'])

/** The parts of a scene file the experiment changed. Texts that don't parse are one whole-file part. */
export function sceneParts(file: string, base: string | null, exp: string | null, mine: string | null): MergePart[] {
  const where = sceneName(file)
  const whole = (): MergePart[] => (same(base, exp) ? [] : [filePart(file, base, exp, mine)])
  if (base === null || exp === null) return whole()
  const b = parse(base)
  const e = parse(exp)
  const m = mine === null ? null : parse(mine)
  if (!isObj(b) || !isObj(e) || (mine !== null && !isObj(m))) return whole()
  const mo = isObj(m) ? m : {}
  const parts: MergePart[] = []
  const be = keyedArray(b.entities)
  const ee = keyedArray(e.entities)
  const me = keyedArray(mo.entities)
  for (const { key, change } of changedKeys(be, ee)) {
    const item = ee.get(key) ?? be.get(key)!
    const name = typeof item.name === 'string' && item.name ? item.name : 'Object'
    const words = change === 'added' ? 'added' : change === 'removed' ? 'removed' : entityWords(be.get(key)!, ee.get(key)!)
    parts.push({ id: `${file}#object:${key}`, file, group: 'objects', kind: 'object', key, title: name, change, words, both: m !== null && mineChanged(be, me, key, ee), where })
  }
  const benv = isObj(b.environment) ? b.environment : {}
  const eenv = isObj(e.environment) ? e.environment : {}
  const menv = isObj(mo.environment) ? mo.environment : {}
  const settings = new Map<string, string[]>()
  for (const key of new Set([...Object.keys(benv), ...Object.keys(eenv)])) {
    if (same(benv[key], eenv[key])) continue
    const title = settingTitle(key)
    settings.set(title, [...(settings.get(title) ?? []), key])
  }
  for (const key of Object.keys(e)) if (!SCENE_SKIP.has(key) && !same(b[key], e[key])) settings.set(settingTitle(`@${key}`), [`@${key}`])
  for (const [title, keys] of settings) {
    const value = (o: Record<string, unknown>, env: Record<string, unknown>, k: string) => (k.startsWith('@') ? o[k.slice(1)] : env[k])
    const words = list(keys.map((k) => settingWords(k, value(b, benv, k), value(e, eenv, k))))
    const both = m !== null && keys.some((k) => !same(value(b, benv, k), value(mo, menv, k)))
    parts.push({ id: `${file}#setting:${keys.join('+')}`, file, group: 'objects', kind: 'setting', key: keys.join('+'), title, change: 'changed', words, both, where })
  }
  const bl = keyedArray(b.layers)
  const el = keyedArray(e.layers)
  const ml = keyedArray(mo.layers)
  for (const { key, change } of changedKeys(bl, el)) {
    const item = el.get(key) ?? bl.get(key)!
    parts.push({ id: `${file}#layer:${key}`, file, group: 'objects', kind: 'layer', key, title: `Layer ${typeof item.name === 'string' ? item.name : key}`, change, words: change === 'changed' ? 'changed' : change, both: m !== null && mineChanged(bl, ml, key, el), where })
  }
  return parts
}

/** The scene with the chosen parts put in; null when the result is not a scene object. */
export function applyScene(base: string, exp: string, mine: string, chosen: ReadonlyMap<string, PartChoice>, parts: readonly MergePart[]): string | null {
  const e = parse(exp)
  const m = parse(mine)
  if (!isObj(e) || !isObj(m)) return null
  const picks = parts.filter((p) => chosen.get(p.id) === 'experiment')
  const pick = (kind: MergePart['kind']) => picks.filter((p) => p.kind === kind).map((p) => ({ key: p.key!, change: p.change }))
  const out: Record<string, unknown> = { ...m }
  const ee = keyedArray(e.entities)
  const order = Array.isArray(e.entities) ? (e.entities as Record<string, unknown>[]).map((i) => i.id as string) : []
  let entities = applyKeyed(Array.isArray(m.entities) ? (m.entities as Record<string, unknown>[]) : [], ee, order, pick('object'))
  // Nothing may point at an object that is not there: its children move up to the top.
  const ids = new Set(entities.map((i) => i.id))
  entities = entities.map((i) => (typeof i.parent === 'string' && !ids.has(i.parent) ? { ...i, parent: null } : i))
  out.entities = entities
  const env = { ...(isObj(m.environment) ? m.environment : {}) }
  const eenv = isObj(e.environment) ? e.environment : {}
  for (const part of picks.filter((p) => p.kind === 'setting')) {
    for (const key of part.key!.split('+')) {
      if (key.startsWith('@')) {
        const field = key.slice(1)
        if (e[field] === undefined) delete out[field]
        else out[field] = e[field]
      } else if (eenv[key] === undefined) delete env[key]
      else env[key] = eenv[key]
    }
  }
  if (isObj(m.environment) || Object.keys(env).length) out.environment = env
  const layers = pick('layer')
  if (layers.length) {
    const el = keyedArray(e.layers)
    const lorder = Array.isArray(e.layers) ? (e.layers as Record<string, unknown>[]).map((i) => i.id as string) : []
    const merged = applyKeyed(Array.isArray(m.layers) ? (m.layers as Record<string, unknown>[]) : [], el, lorder, layers)
    if (merged.length) out.layers = merged
    else delete out.layers
  }
  void base
  return `${JSON.stringify(out, null, 2)}\n`
}

// --- JSON documents, entry by entry ----------------------------------------------------------------

function parse(text: string | null): unknown {
  if (text === null) return null
  try { return JSON.parse(text) } catch { return undefined }
}

/** Entries of a JSON document: `key` for a top-level value, `key/name` for an item of a list of named things. */
function entriesOf(doc: Record<string, unknown>): Map<string, { value: unknown; title: string }> {
  const out = new Map<string, { value: unknown; title: string }>()
  for (const [key, value] of Object.entries(doc)) {
    const byId = keyedBy(value, 'id') ?? keyedBy(value, 'name')
    if (byId) {
      for (const [id, item] of byId) out.set(`${key}/${id}`, { value: item, title: typeof item.name === 'string' ? item.name : typeof item.label === 'string' ? item.label : id })
      out.set(`${key}/`, { value: [...byId.keys()], title: cap(spaced(key)) })
    } else out.set(key, { value, title: cap(spaced(key)) })
  }
  return out
}

export function entryParts(file: string, base: string | null, exp: string | null, mine: string | null): MergePart[] {
  const b = parse(base)
  const e = parse(exp)
  const m = parse(mine)
  if (!isObj(b) || !isObj(e) || (mine !== null && !isObj(m))) return same(base, exp) ? [] : [filePart(file, base, exp, mine)]
  const be = entriesOf(b)
  const ee = entriesOf(e)
  const me = isObj(m) ? entriesOf(m) : new Map<string, { value: unknown; title: string }>()
  const parts: MergePart[] = []
  const where = fileName(file)
  for (const key of new Set([...be.keys(), ...ee.keys()])) {
    // The order of a list's items is not a part of its own: added and removed items carry it.
    if (key.endsWith('/')) continue
    const was = be.get(key)
    const now = ee.get(key)
    if (same(was?.value, now?.value)) continue
    const change: PartChange = !was ? 'added' : !now ? 'removed' : 'changed'
    const mineNow = me.get(key)
    const both = m !== null && (was ? !same(was.value, mineNow?.value) : !!mineNow && !same(mineNow.value, now?.value))
    const words = change !== 'changed' ? change : typeof was?.value === 'number' && typeof now?.value === 'number' ? `${short(was.value)} → ${short(now.value)}` : 'changed'
    parts.push({ id: `${file}#entry:${key}`, file, group: 'code', kind: 'entry', key, title: (now ?? was)!.title, change, words, both, where })
  }
  return parts
}

/** The document with the chosen entries put in, keeping its other entries as they are in `mine`. */
export function applyEntries(exp: string, mine: string, chosen: ReadonlyMap<string, PartChoice>, parts: readonly MergePart[]): string | null {
  const e = parse(exp)
  const m = parse(mine)
  if (!isObj(e) || !isObj(m)) return null
  const out: Record<string, unknown> = { ...m }
  const lists = new Map<string, { key: string; change: PartChange }[]>()
  for (const part of parts) {
    if (chosen.get(part.id) !== 'experiment' || part.kind !== 'entry') continue
    const key = part.key!
    const slash = key.indexOf('/')
    if (slash < 0) {
      if (e[key] === undefined) delete out[key]
      else out[key] = e[key]
      continue
    }
    const listKey = key.slice(0, slash)
    lists.set(listKey, [...(lists.get(listKey) ?? []), { key: key.slice(slash + 1), change: part.change }])
  }
  for (const [listKey, picks] of lists) {
    const field = keyedBy(e[listKey], 'id') ? 'id' : 'name'
    const exp = keyedBy(e[listKey], field) ?? new Map<string, Record<string, unknown>>()
    const items = (Array.isArray(out[listKey]) ? out[listKey] : []) as Record<string, unknown>[]
    out[listKey] = applyKeyed(items, exp, [...exp.keys()], picks, field)
  }
  return `${JSON.stringify(out, null, 2)}
`
}

// --- whole files ----------------------------------------------------------------------------------

export function filePart(file: string, base: string | Uint8Array | null, exp: string | Uint8Array | null, mine: string | Uint8Array | null, extra?: string[]): MergePart {
  const change: PartChange = base === null ? 'added' : exp === null ? 'removed' : 'changed'
  const both = base === null ? mine !== null && !sameBytes(mine, exp) : !sameBytes(base, mine)
  const group = groupOf(file)
  const doc = /\.(tilemap|terrain|object)\.json$/i.exec(file)?.[1]
  const title = doc ? `${cap(doc === 'object' ? 'reusable object' : doc === 'tilemap' ? 'tile map' : doc)} ${fileName(file).replace(/\.[a-z]+\.json$/i, '')}` : fileName(file)
  const where = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : 'the game folder'
  return { id: `${file}#file:`, file, group, kind: 'file', key: null, title, change, words: change, both, where, ...(extra?.length ? { extra } : {}) }
}

function sameBytes(a: string | Uint8Array | null, b: string | Uint8Array | null): boolean {
  if (a === null || b === null) return a === b
  if (typeof a === 'string' && typeof b === 'string') return a === b
  const x = typeof a === 'string' ? new TextEncoder().encode(a) : a
  const y = typeof b === 'string' ? new TextEncoder().encode(b) : b
  if (x.length !== y.length) return false
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
  return true
}

/** The parts of one changed file (texts for JSON documents, bytes or null otherwise). */
export function partsOfFile(file: string, base: string | null, exp: string | null, mine: string | null): MergePart[] {
  if (isScene(file)) return sceneParts(file, base, exp, mine)
  if (isEntryDoc(file)) return entryParts(file, base, exp, mine)
  return same(base, exp) ? [] : [filePart(file, base, exp, mine)]
}

/** Groups in the order the screen shows them, with their headings. */
export const GROUPS: { id: PartGroup; title: string }[] = [
  { id: 'objects', title: 'Objects' },
  { id: 'art', title: 'Art' },
  { id: 'code', title: 'Code and settings' },
]

/** A short name for an experiment, from what the user asked ("Make a night version of the whole game" -> "Night version"). */
export function experimentName(text: string): string {
  let words = text.trim().split('\n')[0]!.replace(/[“”"']/g, '').trim()
  words = words.replace(/^(?:(?:please|can you|could you|let'?s|lets|try|maybe|i want|i'd like|we need)\s+(?:to\s+)?)+/i, '')
  words = words.replace(/^(?:make|create|build|add|give|do|try|redo|rework|remake|change|turn|rewrite|design)\s+(?:me\s+|it\s+|us\s+)?/i, '')
  words = words.replace(/^(?:a|an|the|some)\s+/i, '')
  words = words.split(/\s+(?:of the whole|for the whole|of the|for the|in the|so that|so|that|which|where|with|because|and then|then)\s+|[,.;:!?(]/i)[0]!.trim()
  if (words.length > 28) words = `${words.slice(0, 28).replace(/\s+\S*$/, '')}`
  return words ? words[0]!.toUpperCase() + words.slice(1) : 'Experiment'
}

