/**
 * Linking copies to their reusable object.
 *
 * On disk a copy is one entity with `copyOf` (file, id, changes, removed).
 * In memory (editor and game) it is expanded: the root keeps the copy's id,
 * name, parent, enabled flag and transform and takes the original's root
 * components; every other entity of the original becomes a part with the id
 * `<copy id>/<part path>`. Copies nested inside reusable objects expand the
 * same way, so a part path can be "top/lid".
 *
 * Saving does the reverse (`compact`): what a copy does differently from its
 * original is found by comparing, not tracked, so every way of editing a
 * copy (inspector, gizmo, the AI's tools) is a change. When an original
 * changes, open documents are compacted against the old version and
 * expanded with the new one (`rebase`), so copies follow every setting they
 * did not change themselves.
 */
import { EntitySchema, type Components, type Entity } from '../scene'
import { COPY_KEY, PART_SEPARATOR, copyOfEntity, objectRoot, type CopyOf, type ObjectDoc } from './format'

/** Where object files come from: the editor's library or the game's. */
export interface ObjectSource {
  /** The object a link names: by its path, else (renamed or moved) by its id. */
  resolve(link: { file: string; id?: string }): { path: string; doc: ObjectDoc } | null
}

export interface TemplatePart {
  /** "" for the root, else the part path ("lid", "top/lid"). */
  path: string
  /** Path of the parent part ("" = the root); null for the root. */
  parent: string | null
  entity: Entity
}

export interface Template {
  /** Project-relative path the object was found at. */
  file: string
  id?: string
  name: string
  /** Root first, then every part in the original's order (nested copies expanded). */
  parts: TemplatePart[]
  byPath: Map<string, TemplatePart>
  /** Every object file this one is built from (itself included), for change tracking. */
  uses: Set<string>
}

export interface LinkProblem {
  /** Entity id of the copy. */
  id: string
  file: string
  message: string
}

const MAX_DEPTH = 12

// --- values ---------------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Structural equality of JSON values (object key order ignored; numbers within 1e-9). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((v, i) => sameValue(v, b[i]))
  }
  if (isRecord(a) && isRecord(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined)
    const kb = Object.keys(b).filter((k) => b[k] !== undefined)
    if (ka.length !== kb.length) return false
    return ka.every((k) => Object.hasOwn(b, k) && sameValue(a[k], b[k]))
  }
  return false
}

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T))

// --- change keys -----------------------------------------------------------------------------

/** "lid:mesh.color" -> { part: "lid", setting: "mesh.color" }; "mesh.color" -> { part: "", ... }. */
export function splitChangeKey(key: string): { part: string; setting: string } {
  const at = key.indexOf(PART_SEPARATOR)
  return at < 0 ? { part: '', setting: key } : { part: key.slice(0, at), setting: key.slice(at + 1) }
}

export function changeKey(part: string, setting: string): string {
  return part ? `${part}${PART_SEPARATOR}${setting}` : setting
}

/** Settings that always belong to the copy's root itself (never compared with the original). */
const ROOT_OWN = new Set(['name', 'enabled', 'transform.position', 'transform.rotation', 'transform.scale'])

/** Value of a setting on an entity (undefined when absent). */
export function readSetting(entity: Entity, setting: string): unknown {
  if (setting === 'name') return entity.name
  if (setting === 'enabled') return entity.enabled
  if (setting.startsWith('transform.')) return (entity.transform as Record<string, unknown>)[setting.slice(10)]
  const components = entity.components as Record<string, unknown>
  const dot = setting.indexOf('.')
  if (dot < 0) return components[setting]
  const key = setting.slice(0, dot)
  const rest = setting.slice(dot + 1)
  const value = components[key]
  if (!isRecord(value)) return undefined
  if (key === 'behaviors') {
    const d = rest.indexOf('.')
    if (d < 0) return value[rest]
    const params = value[rest.slice(0, d)]
    return isRecord(params) ? params[rest.slice(d + 1)] : undefined
  }
  return value[rest]
}

/** A copy of `entity` with one setting set (`undefined`/null at component level removes it). */
export function writeSetting(entity: Entity, setting: string, value: unknown): Entity {
  const next: Entity = { ...entity }
  if (setting === 'name') {
    if (typeof value === 'string') next.name = value
    return next
  }
  if (setting === 'enabled') {
    if (typeof value === 'boolean') next.enabled = value
    return next
  }
  if (setting.startsWith('transform.')) {
    const field = setting.slice(10)
    if (Array.isArray(value) && value.length === 3) next.transform = { ...entity.transform, [field]: clone(value) }
    return next
  }
  const components: Record<string, unknown> = { ...(entity.components as Record<string, unknown>) }
  const dot = setting.indexOf('.')
  if (dot < 0) {
    if (value === null || value === undefined) delete components[setting]
    else components[setting] = clone(value)
  } else {
    const key = setting.slice(0, dot)
    const rest = setting.slice(dot + 1)
    const current = isRecord(components[key]) ? { ...(components[key] as Record<string, unknown>) } : {}
    if (key === 'behaviors') {
      const d = rest.indexOf('.')
      if (d < 0) {
        if (value === null || value === undefined) delete current[rest]
        else current[rest] = clone(value)
      } else {
        const name = rest.slice(0, d)
        const params = isRecord(current[name]) ? { ...(current[name] as Record<string, unknown>) } : {}
        if (value === undefined) delete params[rest.slice(d + 1)]
        else params[rest.slice(d + 1)] = clone(value)
        current[name] = params
      }
    } else if (value === undefined) delete current[rest]
    else current[rest] = clone(value)
    components[key] = current
  }
  next.components = components as Components
  return next
}

/** What `actual` does differently from `original`, as settings. */
export function diffEntity(actual: Entity, original: Entity, root: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!root) {
    if (actual.name !== original.name) out.name = actual.name
    if (actual.enabled !== original.enabled) out.enabled = actual.enabled
    for (const field of ['position', 'rotation', 'scale'] as const) {
      if (!sameValue(actual.transform[field], original.transform[field])) out[`transform.${field}`] = clone(actual.transform[field])
    }
  }
  const a = actual.components as Record<string, unknown>
  const t = original.components as Record<string, unknown>
  const keys = new Set([...Object.keys(t), ...Object.keys(a)])
  keys.delete(COPY_KEY)
  for (const key of keys) {
    const av = a[key]
    const tv = t[key]
    if (av === undefined && tv === undefined) continue
    if (av === undefined) out[key] = null
    else if (tv === undefined) out[key] = clone(av)
    else if (sameValue(av, tv)) continue
    else if (key === 'behaviors' && isRecord(av) && isRecord(tv)) {
      for (const name of new Set([...Object.keys(tv), ...Object.keys(av)])) {
        const pa = av[name]
        const pt = tv[name]
        if (pa === undefined && pt === undefined) continue
        if (pa === undefined) out[`behaviors.${name}`] = null
        else if (pt === undefined) out[`behaviors.${name}`] = clone(pa)
        else if (sameValue(pa, pt)) continue
        else if (isRecord(pa) && isRecord(pt) && Object.keys(pt).every((k) => pt[k] === undefined || Object.hasOwn(pa, k))) {
          for (const k of Object.keys(pa)) if (!sameValue(pa[k], pt[k])) out[`behaviors.${name}.${k}`] = clone(pa[k])
        } else out[`behaviors.${name}`] = clone(pa)
      }
    } else if (isRecord(av) && isRecord(tv) && Object.keys(tv).every((k) => tv[k] === undefined || Object.hasOwn(av, k))) {
      for (const k of Object.keys(av)) if (!sameValue(av[k], tv[k])) out[`${key}.${k}`] = clone(av[k])
    } else out[key] = clone(av)
  }
  return out
}

/** Whole components / behaviors first, then single fields, so a field change lands on the replaced value. */
function settingRank(setting: string): number {
  if (setting.startsWith('behaviors.')) return setting.split('.').length > 2 ? 1 : 0
  return setting.includes('.') && !setting.startsWith('transform.') ? 1 : 0
}

/** The original's entity with this copy's changes applied. */
export function applyChanges(original: Entity, changes: Record<string, unknown>): Entity {
  let next = clone(original)
  const settings = Object.keys(changes).sort((a, b) => settingRank(a) - settingRank(b))
  for (const setting of settings) next = writeSetting(next, setting, changes[setting])
  return next
}

function normalized(entity: Entity): Entity {
  const parsed = EntitySchema.safeParse(entity)
  return parsed.success ? (parsed.data as Entity) : entity
}

// --- ids ----------------------------------------------------------------------------------------

export function partId(rootId: string, path: string): string {
  return path ? `${rootId}/${path}` : rootId
}

/**
 * Copy roots that own `id`, outermost first: for "e1/top/lid" the entities
 * "e1" and "e1/top" when both are copies. `isCopy` says whether an id is a
 * copy root in the document.
 */
export function ownersOf(id: string, isCopy: (id: string) => boolean): string[] {
  const out: string[] = []
  let at = id.indexOf('/')
  while (at > 0) {
    const prefix = id.slice(0, at)
    if (isCopy(prefix)) out.push(prefix)
    at = id.indexOf('/', at + 1)
  }
  return out
}

// --- templates ----------------------------------------------------------------------------------

/**
 * Templates, expansion and compaction against one version of the object
 * files. Make a new context when object files change (templates are cached).
 */
export class LinkContext {
  private readonly templates = new Map<string, Template | { error: string }>()

  constructor(readonly source: ObjectSource) {}

  /** The expanded original a link points to, or why there is none. */
  template(link: { file: string; id?: string }, chain: readonly string[] = []): Template | { error: string } {
    const resolved = this.source.resolve(link)
    if (!resolved) return { error: `The reusable object "${link.file}" was not found.` }
    if (chain.includes(resolved.path)) return { error: `"${resolved.path}" contains a copy of itself (${[...chain, resolved.path].join(' > ')}).` }
    if (chain.length >= MAX_DEPTH) return { error: `Copies are nested more than ${MAX_DEPTH} levels deep (${chain.join(' > ')}).` }
    const cached = this.templates.get(resolved.path)
    if (cached) return cached
    const built = this.build(resolved.path, resolved.doc, [...chain, resolved.path])
    // Errors that depend on the chain (cycles) are not cached for other chains.
    if (!('error' in built) || chain.length === 0) this.templates.set(resolved.path, built)
    return built
  }

  private build(path: string, doc: ObjectDoc, chain: string[]): Template | { error: string } {
    const root = objectRoot(doc)
    const problems: LinkProblem[] = []
    const uses = new Set<string>([path])
    const expanded = this.expandWith(doc.entities, chain, problems, uses)
    if (problems.length) return { error: `${path}: ${problems[0]!.message}` }
    const parts: TemplatePart[] = []
    const pathOf = (id: string | null): string | null => (id === null ? null : id === root.id ? '' : id)
    const rootEntity = expanded.find((e) => e.id === root.id)
    if (!rootEntity) return { error: `${path}: the root entity is missing.` }
    parts.push({ path: '', parent: null, entity: rootEntity })
    for (const entity of expanded) {
      if (entity.id === root.id) continue
      parts.push({ path: entity.id, parent: pathOf(entity.parent) ?? '', entity })
    }
    return { file: path, id: doc.id, name: doc.name || root.name, parts, byPath: new Map(parts.map((p) => [p.path, p])), uses }
  }

  /** Expands every copy in a list of entities (a scene's or an object's). */
  expand(entities: readonly Entity[]): { entities: Entity[]; problems: LinkProblem[] } {
    const problems: LinkProblem[] = []
    return { entities: this.expandWith(entities, [], problems, new Set()), problems }
  }

  private expandWith(entities: readonly Entity[], chain: readonly string[], problems: LinkProblem[], uses: Set<string>): Entity[] {
    const out: Entity[] = []
    const unresolved = new Set<string>()
    for (const entity of entities) {
      const link = copyOfEntity(entity)
      if (!link) {
        out.push(entity)
        continue
      }
      const template = this.template(link, chain)
      if ('error' in template) {
        problems.push({ id: entity.id, file: link.file, message: template.error })
        unresolved.add(entity.id)
        out.push(entity)
        continue
      }
      for (const file of template.uses) uses.add(file)
      out.push(...instantiate(template, entity, link))
    }
    if (unresolved.size) addPlaceholders(out, unresolved)
    return out
  }

  /** The document form: each top-level copy back to one entity with its changes. */
  compact(entities: readonly Entity[]): Entity[] {
    const byId = new Map(entities.map((e) => [e.id, e]))
    const isCopy = (id: string) => !!byId.get(id) && !!copyOfEntity(byId.get(id)!)
    const out: Entity[] = []
    /** Top-level copy root id -> its template (null: unresolved, written back as it is). */
    const roots = new Map<string, Template | null>()
    for (const entity of entities) {
      const link = copyOfEntity(entity)
      if (!link || ownersOf(entity.id, isCopy).length) continue
      const template = this.template(link)
      roots.set(entity.id, 'error' in template ? null : template)
    }
    for (const entity of entities) {
      const owners = ownersOf(entity.id, isCopy)
      const owner = owners[0]
      if (owner !== undefined && roots.has(owner)) {
        // A part (or a leftover placeholder) of a top-level copy: written as changes on the copy.
        const template = roots.get(owner)
        if (template === null) continue
        if (template && template.byPath.has(entity.id.slice(owner.length + 1))) continue
        if (entity.components && (entity.components as Record<string, unknown>)[PLACEHOLDER]) continue
        // Not a part of the original (any more): an ordinary entity under the copy.
        out.push(entity)
        continue
      }
      if (!roots.has(entity.id)) {
        if ((entity.components as Record<string, unknown>)[PLACEHOLDER]) continue
        out.push(entity)
        continue
      }
      const template = roots.get(entity.id)
      if (!template) {
        out.push(entity)
        continue
      }
      out.push(compactCopy(entity, template, byId))
    }
    return out
  }

  /** Changes of one copy, keyed like `copyOf.changes`, plus the parts it removed. */
  changesOf(entities: readonly Entity[], rootId: string): { changes: Record<string, unknown>; removed: string[]; template: Template } | null {
    const byId = new Map(entities.map((e) => [e.id, e]))
    const root = byId.get(rootId)
    const link = root && copyOfEntity(root)
    if (!root || !link) return null
    const template = this.template(link)
    if ('error' in template) return null
    const compacted = copyOfEntity(compactCopy(root, template, byId))!
    return { changes: compacted.changes ?? {}, removed: compacted.removed ?? [], template }
  }
}

/** Marks entities made up to hold children of parts whose original is missing. Never saved. */
export const PLACEHOLDER = '__placeholderPart'

function addPlaceholders(out: Entity[], unresolved: Set<string>): void {
  const ids = new Set(out.map((e) => e.id))
  for (let i = 0; i < out.length; i++) {
    const parent = out[i]!.parent
    if (parent === null || ids.has(parent)) continue
    const owner = [...unresolved].find((root) => parent.startsWith(`${root}/`))
    if (!owner) continue
    // Make the missing chain of parts up to the copy root.
    const chain: string[] = []
    for (let cursor = parent; cursor !== owner && !ids.has(cursor); cursor = cursor.slice(0, cursor.lastIndexOf('/'))) chain.push(cursor)
    for (const id of chain.reverse()) {
      const up = id.slice(0, id.lastIndexOf('/'))
      out.push({ id, name: id.slice(id.lastIndexOf('/') + 1), parent: up, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { [PLACEHOLDER]: true } as Components })
      ids.add(id)
    }
  }
}

/** Root and parts of one copy, from its template and its changes. */
export function instantiate(template: Template, copy: Entity, link: CopyOf): Entity[] {
  const changes = link.changes ?? {}
  const byPart = new Map<string, Record<string, unknown>>()
  for (const [key, value] of Object.entries(changes)) {
    const { part, setting } = splitChangeKey(key)
    if (!part && ROOT_OWN.has(setting)) continue
    let bucket = byPart.get(part)
    if (!bucket) byPart.set(part, (bucket = {}))
    bucket[setting] = value
  }
  const removed = new Set(link.removed ?? [])
  const gone = (path: string) => {
    for (let p = path; p; p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') if (removed.has(p)) return true
    return false
  }
  const out: Entity[] = []
  const root = template.parts[0]!
  const rootChanged = applyChanges(root.entity, byPart.get('') ?? {})
  const rootComponents = { ...(rootChanged.components as Record<string, unknown>), [COPY_KEY]: { file: template.file, ...(template.id ? { id: template.id } : {}) } }
  out.push({ id: copy.id, name: copy.name, parent: copy.parent, enabled: copy.enabled, transform: copy.transform, components: normalized({ ...rootChanged, components: rootComponents as Components }).components })
  const kept = new Set<string>([''])
  for (const part of template.parts) {
    if (!part.path || gone(part.path) || !kept.has(part.parent ?? '')) continue
    kept.add(part.path)
    const entity = applyChanges(part.entity, byPart.get(part.path) ?? {})
    out.push(normalized({ ...entity, id: partId(copy.id, part.path), parent: part.parent ? partId(copy.id, part.parent) : copy.id }))
  }
  return out
}

function compactCopy(root: Entity, template: Template, byId: Map<string, Entity>): Entity {
  const changes: Record<string, unknown> = {}
  for (const [setting, value] of Object.entries(diffEntity(root, template.parts[0]!.entity, true))) changes[setting] = value
  const removed: string[] = []
  const removedSet = new Set<string>()
  for (const part of template.parts) {
    if (!part.path) continue
    const actual = byId.get(partId(root.id, part.path))
    if (!actual) {
      // Only the topmost removed part is listed (its children go with it).
      const parent = part.parent ?? ''
      if (!removedSet.has(parent)) removed.push(part.path)
      removedSet.add(part.path)
      continue
    }
    for (const [setting, value] of Object.entries(diffEntity(actual, part.entity, false))) changes[changeKey(part.path, setting)] = value
  }
  const link: CopyOf = { file: template.file, ...(template.id ? { id: template.id } : {}) }
  if (Object.keys(changes).length) link.changes = changes
  if (removed.length) link.removed = removed
  return { id: root.id, name: root.name, parent: root.parent, enabled: root.enabled, transform: root.transform, components: { [COPY_KEY]: link } as Components }
}

/** Compacts against the old originals and expands with the new ones (an original changed on disk). */
export function rebase(entities: readonly Entity[], before: LinkContext, after: LinkContext): { entities: Entity[]; problems: LinkProblem[] } {
  return after.expand(before.compact(entities))
}

/** Plain list of the object files a list of entities links to (directly; nested ones come with templates). */
export function linkedFiles(entities: readonly Entity[]): string[] {
  const files = new Set<string>()
  for (const e of entities) {
    const link = copyOfEntity(e)
    if (link) files.add(link.file)
  }
  return [...files]
}
