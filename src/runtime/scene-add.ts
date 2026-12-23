/**
 * `game.addScene`: another scene's objects in the running one, as one spawned tree. Ids stay as the file has
 * them, so what names an object by id (a door's target, links) still finds it; ids already in use get new
 * ones, and everything in the added scene that names them follows.
 */
import type { Entity as SceneEntity, SceneDoc } from '@shared/scene'
import type { ParamSpec } from '@shared/behavior'
import type { EntitySpec } from './api'
import { specSourceIds } from './spec-sources'

/** What names an object in the components other than behaviors: links' and sequences' targets, a beam's end, a camera cut. */
const NAMING = new Set(['to', 'target', 'camera'])

/**
 * The scene as spawn data: a root of its own with the scene's objects under it, kept nested. `params`: a
 * behavior's settings, to tell the ones that hold an object ("box" may be an id here and a word there).
 */
export function sceneSpec(doc: Pick<SceneDoc, 'name' | 'entities'>, taken: (id: string) => boolean, params: (behavior: string) => Record<string, ParamSpec> | undefined): EntitySpec {
  const renamed = new Map<string, string>()
  const used = new Set(doc.entities.map((e) => e.id))
  for (const { id } of doc.entities) {
    if (!taken(id)) continue
    let n = 2
    while (taken(`${id}-${n}`) || used.has(`${id}-${n}`)) n++
    used.add(`${id}-${n}`)
    renamed.set(id, `${id}-${n}`)
  }
  /** Object names in a value: a string stands for one where `names` says so. */
  const follow = (value: unknown, names: (key: string) => boolean, key = ''): unknown => {
    if (typeof value === 'string') return names(key) ? (renamed.get(value) ?? value) : value
    if (Array.isArray(value)) return value.map((v) => follow(v, names, key))
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, follow(v, names, k)]))
    return value
  }
  const components = (c: SceneEntity['components']): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...c }
    for (const part of ['links', 'sequence', 'effect'] as const) if (c[part] !== undefined) out[part] = follow(c[part], (key) => NAMING.has(key))
    if (c.behaviors) {
      out.behaviors = Object.fromEntries(
        Object.entries(c.behaviors as Record<string, Record<string, unknown>>).map(([name, values]) => {
          const specs = params(name) ?? {}
          return [name, Object.fromEntries(Object.entries(values).map(([key, value]) => {
            const spec = specs[key]
            if (spec?.type === 'entity') return [key, follow(value, () => true)]
            if (spec?.type !== 'list') return [key, value]
            return [key, follow(value, (field) => spec.item?.type === 'entity' || spec.fields?.[field]?.type === 'entity')]
          }))]
        }),
      )
    }
    return out
  }
  const node = (e: SceneEntity): EntitySpec => {
    const spec: EntitySpec = {
      id: renamed.get(e.id) ?? e.id,
      name: e.name,
      enabled: e.enabled,
      transform: e.transform,
      components: (renamed.size ? components(e.components) : e.components) as EntitySpec['components'],
      children: [],
    }
    specSourceIds.set(spec, e.id)
    return spec
  }
  const byId = new Map(doc.entities.map((e) => [e.id, node(e)]))
  const root: EntitySpec = { name: doc.name, children: [] }
  for (const e of doc.entities) ((e.parent ? byId.get(e.parent) : undefined) ?? root).children!.push(byId.get(e.id)!)
  return root
}
